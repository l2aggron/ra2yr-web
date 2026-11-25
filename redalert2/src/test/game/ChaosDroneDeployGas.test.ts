import { describe, expect, test } from 'bun:test';
// Weapon / trait / task modules sit in an import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { DeployerTrait } from '@/game/gameobject/trait/DeployerTrait';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { DeployOrder } from '@/game/order/DeployOrder';
import { MoveOrder } from '@/game/order/MoveOrder';
import { WaitTicksTask } from '@/game/gameobject/task/system/WaitTicksTask';
import { StanceType } from '@/game/gameobject/infantry/StanceType';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { UnitDeployUndeployEvent } from '@/game/event/UnitDeployUndeployEvent';

// Task yr-chaos-drone-deploy-gas (yr-port 5.4zh). Retail UnitClass::Mission_Unload
// 0x73D630, vehicle branch (gamemd.exe.asm:1427153-1427196): a vehicle with
// DeployFire=yes and IsSimpleDeployer=no, no passengers and no bunker, sets its
// own cell as the target and fires weapon 0 (the Primary) at it when
// GetFireError is 0; the mission comes back after Random(0,2) + 14 ticks. It
// never sets Deployed (only UnitClass::Deploy 0x739AC0 does, on the
// IsSimpleDeployer path). kflow/specs/deploy.md.
//
// Real: TechnoRules parsed from stock rulesmd.ini, DeployOrder, MoveOrder,
// DeployerTrait, UnitOrderTrait and its task runner. Faked: the vehicle, its two
// weapons (a stub that records each fire and reloads by ROF), the game's RNG and
// target factory. The task is reached through DeployOrder only, never imported,
// so each criterion fails by itself on a tree without it.

/** Stock rulesmd.ini (kflow/sources/gamemd-decompile/cache/rulesmd.ini) [CAOS] and [SCHP], the deploy
 * and weapon lines verbatim minus comments, and [ChaosAttack] for its ROF. That file is the ra2md.mix copy
 * (ROF=30); the game loads expandmd01.mix's 1.001 rulesmd.ini, where ROF=45. The cadence tests hold for
 * either: they pin the pass schedule and the cooldown gate, not a ROF. */
const STOCK = `[CAOS]
Name=Chaos Drone
Primary=ChaosAttack
Secondary=VirtualScanner
Armor=light
Speed=8
Crusher=no
BerserkFriendly=yes
CanPassiveAquire=no
CanRetaliate=no
Deployer=yes
DeployFire=yes
Bunkerable=no

[SCHP]
Name=Soviet Siege Chopper
Primary=BlackHawkCannon
Secondary=160mm
JumpJet=yes
IsSimpleDeployer=yes
DeployingAnim=SCHPDEPL
DeployFire=yes
DeployToLand=yes

[ChaosAttack]
Damage=600
ROF=30
Range=3
Projectile=InvisibleLow
Speed=30
Warhead=PsychGasCreate
Report=ChaosDroneAttack
OmniFire=yes
AreaFire=yes
`;
const ini = new IniFile(STOCK);
const rulesOf = (name: string) =>
    new TechnoRules(ObjectType.Vehicle, ini.getSection(name) as any, 0, {} as any);
const CAOS = rulesOf('CAOS');
const SCHP = rulesOf('SCHP');
const CHAOS_ROF = ini.getSection('ChaosAttack')!.getNumber('ROF');

interface Shot { tick: number; weapon: string; target: any }

function weapon(name: string, rof: number, shots: Shot[], game: any) {
    return {
        name,
        rules: { name, rof, areaFire: name === 'ChaosAttack' },
        cooldown: 0,
        getCooldownTicks() { return this.cooldown; },
        resetCooldown() { this.cooldown = rof; },
        fire(target: any, engine: any) {
            shots.push({ tick: engine.currentTick, weapon: name, target });
            this.cooldown = rof;
        },
        tick() { if (this.cooldown > 0) this.cooldown--; },
    };
}

/** A vehicle of `rules` on a plain tile, a game whose generateRandomInt pops `rolls`. */
function stage(rules: TechnoRules, rolls: number[] = [], opts: { onBridge?: boolean } = {}) {
    const shots: Shot[] = [];
    const draws: { tick: number; min: number; max: number }[] = [];
    const events: any[] = [];
    const bridge = { name: 'bridge' };
    const game: any = {
        currentTick: 0,
        events: { dispatch: (e: any) => events.push(e) },
        generateRandomInt: (min: number, max: number) => {
            draws.push({ tick: game.currentTick, min, max });
            return rolls.length ? rolls.shift()! : min;
        },
        createTarget: (obj: any, tile: any) => ({ obj, tile }),
        map: { tileOccupation: { getBridgeOnTile: () => bridge } },
        mapShroudTrait: { getPlayerShroud: () => null },
    };
    const tile = { rx: 40, ry: 50, z: 0 };
    const unit: any = {
        name: 'CAOS',
        rules,
        isSpawned: true,
        isInfantry: () => false,
        isVehicle: () => true,
        isBuilding: () => false,
        isUnit: () => true,
        isTechno: () => true,
        stance: StanceType.None,
        ammo: -1,
        zone: ZoneType.Ground,
        art: { fireUp: 0 },
        isFiring: false,
        onBridge: !!opts.onBridge,
        tile,
        owner: { name: 'p1' },
        moveTrait: { isDisabled: () => false },
        traits: { filter: () => [] },
        resetGuardModeToIdle: () => undefined,
    };
    unit.primaryWeapon = weapon(rules.primary ?? 'ChaosAttack', CHAOS_ROF, shots, game);
    unit.secondaryWeapon = weapon(rules.secondary ?? 'VirtualScanner', 0, shots, game);
    unit.deployerTrait = new DeployerTrait(unit);
    unit.unitOrderTrait = new UnitOrderTrait(unit);
    /** One game tick: orders and tasks first, then the weapons reload (ArmedTrait). */
    const step = (n = 1) => {
        for (let i = 0; i < n; i++) {
            game.currentTick++;
            unit.unitOrderTrait[NotifyTick.onTick](unit, 1);
            unit.primaryWeapon.tick();
            unit.secondaryWeapon.tick();
        }
    };
    const deploy = (queued = false) =>
        unit.unitOrderTrait.addOrder(new DeployOrder(game, false).set(unit, undefined), queued);
    const taskNames = () => unit.unitOrderTrait.getTasks().map((t: any) => t.constructor.name);
    return { game, unit, shots, draws, events, bridge, tile, step, deploy, taskNames };
}

describe('yr-chaos-drone-deploy-gas: CAOS deploy runs the vehicle branch of Mission_Unload 0x73D630', () => {
    test('stock [CAOS] is DeployFire=yes and not IsSimpleDeployer; [SCHP] is both', () => {
        expect(CAOS.deployFire).toBe(true);
        expect(CAOS.isSimpleDeployer).toBe(false);
        expect(SCHP.deployFire).toBe(true);
        expect(SCHP.isSimpleDeployer).toBe(true);
        expect(CHAOS_ROF).toBe(30);
    });

    test('AC-1 the deploy order of a DeployFire, non-simple vehicle returns one UnloadFireTask', () => {
        const s = stage(CAOS);
        const order = new DeployOrder(s.game, false).set(s.unit, undefined) as DeployOrder;
        expect(order.isValid()).toBe(true);
        expect(order.isAllowed()).toBe(true);
        const tasks = order.process()!;
        expect(tasks.map((t: any) => t.constructor.name)).toEqual(['UnloadFireTask']);
    });

    test('AC-2 while the task runs the vehicle is never deployed and no deploy event is sent', () => {
        const s = stage(CAOS);
        s.deploy();
        for (let t = 0; t < 100; t++) {
            s.step();
            expect(s.unit.deployerTrait.isDeployed()).toBe(false);
        }
        expect(s.taskNames()).toEqual(['UnloadFireTask']);
        expect(s.events.filter((e) => e instanceof UnitDeployUndeployEvent)).toEqual([]);
    });

    test('AC-3 a pass with the Primary loaded fires ChaosAttack at the own tile', () => {
        const s = stage(CAOS);
        s.deploy();
        s.step();
        expect(s.shots.length).toBe(1);
        expect(s.shots[0].weapon).toBe('ChaosAttack');
        expect(s.shots[0].target.tile).toBe(s.tile);
        expect(s.shots[0].target.obj).toBeUndefined();
    });

    test('AC-3 on a bridge the own-tile target carries the bridge', () => {
        const s = stage(CAOS, [], { onBridge: true });
        s.deploy();
        s.step();
        expect(s.shots.map((x) => x.weapon)).toEqual(['ChaosAttack']);
        expect(s.shots[0].target.tile).toBe(s.tile);
        expect(s.shots[0].target.obj).toBe(s.bridge);
    });

    test('AC-4 a pass while the attack is disabled (Magnetron lift, SPEC-MAG-8) does not fire, but still draws', () => {
        const s = stage(CAOS, [0, 0, 0]);
        let disabled = true;
        s.unit.attackTrait = { isDisabled: () => disabled };
        s.deploy();
        s.step(28);
        expect(s.draws.map((d) => d.tick)).toEqual([1, 15]);
        expect(s.shots).toEqual([]);
        disabled = false;
        s.step();
        expect(s.shots.map((x) => [x.tick, x.weapon])).toEqual([[29, 'ChaosAttack']]);
    });

    test('AC-4 a pass with the Primary reloading does not fire, and the next loaded pass does', () => {
        // Passes at ticks 1, 15, 29 (rolls 0, 0); the Primary reloads 20 ticks from tick 1.
        const s = stage(CAOS, [0, 0, 0]);
        s.unit.primaryWeapon.cooldown = 20;
        s.deploy();
        s.step(28);
        expect(s.draws.map((d) => d.tick)).toEqual([1, 15]);
        expect(s.shots).toEqual([]);
        s.step();
        expect(s.shots.map((x) => [x.tick, x.weapon])).toEqual([[29, 'ChaosAttack']]);
    });

    test('AC-5 each pass schedules the next one 14 + generateRandomInt(0,2) ticks later', () => {
        const s = stage(CAOS, [0, 2, 1, 2, 0]);
        s.deploy();
        s.step(80);
        expect(s.draws.every((d) => d.min === 0 && d.max === 2)).toBe(true);
        // 1, +14, +16, +15, +16, +14
        expect(s.draws.map((d) => d.tick)).toEqual([1, 15, 31, 46, 62, 76]);
        // ROF 30 from the shot at tick 1 has run out by the pass at 31; the next
        // loaded pass after the shot at 31 is the one at 62.
        expect(s.shots.map((x) => x.tick)).toEqual([1, 31, 62]);
        expect(s.shots.every((x) => x.weapon === 'ChaosAttack')).toBe(true);
    });

    test('AC-6 the first pass runs on the task\'s first tick', () => {
        const s = stage(CAOS, [2]);
        s.deploy();
        s.step();
        expect(s.draws.map((d) => d.tick)).toEqual([1]);
        expect(s.shots.map((x) => x.tick)).toEqual([1]);
    });

    test('AC-7 while the task runs the move order is accepted', () => {
        const s = stage(CAOS);
        s.deploy();
        s.step(20);
        const move = new MoveOrder(s.game, {}, { isSelected: () => false }).set(s.unit, { tile: { rx: 45, ry: 50 } }) as MoveOrder;
        expect(move.isValid()).toBe(true);
        expect(move.isAllowed()).toBe(true);
        expect(s.taskNames()).toEqual(['UnloadFireTask']);
    });

    test('AC-8 a new non-queued order ends the task and the gassing stops', () => {
        const s = stage(CAOS);
        s.deploy();
        s.step(20);
        expect(s.taskNames()).toEqual(['UnloadFireTask']);
        const next: any = {
            orderType: 'Stub',
            isValid: () => true,
            isAllowed: () => true,
            process: () => [new WaitTicksTask(1000)],
            onAdd: () => true,
        };
        s.unit.unitOrderTrait.addOrder(next, false);
        s.step();
        expect(s.taskNames()).toEqual(['WaitTicksTask']);
        const shots = s.shots.length;
        const draws = s.draws.length;
        s.step(100);
        expect(s.shots.length).toBe(shots);
        expect(s.draws.length).toBe(draws);
    });

    test('AC-9 an IsSimpleDeployer vehicle keeps the toggleDeployed path', () => {
        const s = stage(SCHP);
        const tasks = new DeployOrder(s.game, false).set(s.unit, undefined).process()!;
        expect(tasks.map((t: any) => t.constructor.name)).toEqual(['CallbackTask']);
    });
});
