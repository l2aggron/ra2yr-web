import { describe, expect, test } from 'bun:test';
// AttackTrait / AttackTask sit in the task-module import cycle; HarvesterTrait first
// gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { AttackState } from '@/game/gameobject/trait/AttackTrait';
import { AttackTask } from '@/game/gameobject/task/AttackTask';
import { WaitTicksTask } from '@/game/gameobject/task/system/WaitTicksTask';
import { TaskRunner } from '@/game/gameobject/task/system/TaskRunner';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { PrismStage, PrismTrait } from '@/game/gameobject/trait/PrismTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { PrismRules } from '@/game/rules/general/PrismRules';
import { IniFile } from '@/data/IniFile';
import { Weapon } from '@/game/Weapon';
import { WeaponType } from '@/game/WeaponType';
import { FlhCoords } from '@/game/art/FlhCoords';
import { Coords } from '@/game/Coords';
import { Vector3 } from '@/game/math/Vector3';
import { laserBeamDurationTicks } from '@/engine/renderable/fx/laserBeamDuration';

// Tasks yr-prism-tower-support-retail and yr-prism-master-shot-timing. Retail references:
//   RulesClass::LoadFromINI 0x66D530 (the six [General] Prism keys),
//   BuildingClass::Mission_Attack 0x44ACF0 (the recruiting scan, one tower per call),
//   BuildingClass::UpdatePrism 0x4503F0 (the per-frame countdown and the shots),
//   TechnoClass::GetFireError 0x6FC0B0 (REARM while the +0x714 countdown runs).

const PRISM = 'ATESLA';
const DELAYED_FIRE = 28; // [GAPRIS] DelayedFireDelay=28

function prismRules(overrides: Partial<PrismRules> = {}): any {
    return { type: PRISM, supportMax: 8, supportModifier: 1.5, supportDelay: 45, supportDuration: 15, ...overrides };
}

interface Fired { from: any; target: any }

function fakeGame(prism: any = prismRules()): any {
    const fired: Fired[] = [];
    return {
        fired,
        currentTick: 0,
        rules: { general: { prism } },
        generateRandomInt: () => 0,
        createTarget: (obj: any, tile: any) => ({ obj, tile, getBridge: () => undefined, isBridge: () => false, getWorldCoords: () => obj?.position.worldPosition ?? new Vector3() }),
        createProjectile: (_name: string, from: any, _weapon: any, target: any) => {
            fired.push({ from, target });
            return { isAircraft: () => false };
        },
        map: { isWithinHardBounds: () => false },
        events: { dispatch: () => {} },
        isValidTarget: (obj: any) => !!obj,
    };
}

/** [PrismSupport] ROF=45 Range=8 Burst=1 unless overridden. */
function supportWeapon(tower: any, overrides: any = {}): Weapon {
    const rules: any = {
        name: 'PrismSupport', rof: 45, damage: 200, range: 8, minimumRange: 0, burst: 1,
        projectile: 'InvisibleHigh', warhead: 'DummyWarhead', iniSpeed: 100, ...overrides,
    };
    return new Weapon(
        WeaponType.Secondary, tower, rules,
        { rules: {} } as any, { name: 'InvisibleHigh', inviso: true, iniRot: 0 } as any,
        new FlhCoords(), {} as any,
    );
}

let nextId = 1;
function tower(owner: any, rx: number, ry: number, opts: any = {}): any {
    const t: any = {
        id: nextId++,
        name: opts.name ?? PRISM,
        owner,
        isSpawned: true,
        isDestroyed: false,
        rules: { distributedFire: false, radialFireSegments: 0 },
        art: { fireUp: DELAYED_FIRE },
        tile: { rx, ry, z: 0 },
        centerTile: { rx, ry, z: 0 },
        position: {
            worldPosition: Coords.tile3dToWorld(rx + 0.5, ry + 0.5, 0),
            getMapPosition: () => ({ x: rx * 256, y: ry * 256 }),
        },
        tasks: opts.tasks ?? 0,
        unitOrderTrait: { hasTasks: () => t.tasks > 0 },
        attackDisabled: false,
        attackTrait: {
            isDisabled: () => t.attackDisabled,
            isOnCooldown: (b: any) => [b.primaryWeapon, b.secondaryWeapon].some((w: any) => (w?.getCooldownTicks() ?? 0) > 0),
        },
        prismTrait: opts.name && opts.name !== PRISM ? undefined : new PrismTrait(),
        isBuilding: () => true,
        isAircraft: () => false,
        isUnit: () => false,
    };
    t.secondaryWeapon = supportWeapon(t, opts.secondary);
    owner.buildings.push(t);
    return t;
}

function fakeOwner(): any {
    const owner: any = { buildings: [] as any[] };
    owner.getOwnedObjectsByType = () => owner.buildings;
    return owner;
}

function tick(game: any, towers: any[], n = 1): void {
    for (let i = 0; i < n; i++) {
        for (const t of towers) {
            t.prismTrait?.[NotifyTick.onTick](t, game);
            t.secondaryWeapon.tick();
        }
    }
}

describe('AC-1 / AC-2 the [General] keys PrismSupportDelay and PrismSupportDuration', () => {
    test('stock values are read', () => {
        const ini = new IniFile('[General]\nPrismType=ATESLA\nPrismSupportModifier=150%\nPrismSupportMax=8\nPrismSupportDelay=45\nPrismSupportDuration=15\nPrismSupportHeight=420\n');
        const rules = new PrismRules().readIni(ini.getSection('General'));
        expect(rules.supportDelay).toBe(45);
        expect(rules.supportDuration).toBe(15);
    });

    test('modded values are read, not the stock numbers', () => {
        const ini = new IniFile('[General]\nPrismType=ATESLA\nPrismSupportDelay=60\nPrismSupportDuration=30\n');
        const rules = new PrismRules().readIni(ini.getSection('General'));
        expect(rules.supportDelay).toBe(60);
        expect(rules.supportDuration).toBe(30);
    });

    test('absent keys fall back to the RulesClass constructor defaults 100 and 15', () => {
        const ini = new IniFile('[General]\nPrismType=ATESLA\n');
        const rules = new PrismRules().readIni(ini.getSection('General'));
        expect(rules.supportDelay).toBe(100);
        expect(rules.supportDuration).toBe(15);
    });
});

describe('AC-3 / AC-4 / AC-5 the recruiting scan of BuildingClass::Mission_Attack 0x44ACF0', () => {
    test('AC-3 one call recruits exactly one supporter', () => {
        const game = fakeGame();
        const owner = fakeOwner();
        const master = tower(owner, 10, 10);
        const b = tower(owner, 12, 10);
        const c = tower(owner, 13, 10);
        expect(master.prismTrait.prepareMasterShot(master, game)).toBe(true);
        const slaves = [b, c].filter((t) => t.prismTrait.stage === PrismStage.Slave);
        expect(slaves).toHaveLength(1);
        expect(master.prismTrait.supportingCount).toBe(1);
        expect(master.prismTrait.stage).toBe(PrismStage.Idle);
        // The next call takes the next one.
        expect(master.prismTrait.prepareMasterShot(master, game)).toBe(true);
        expect(master.prismTrait.supportingCount).toBe(2);
        expect(c.prismTrait.stage).toBe(PrismStage.Slave);
    });

    test('AC-4 the nearest tower is recruited first, whatever the list order', () => {
        const game = fakeGame();
        const owner = fakeOwner();
        const master = tower(owner, 10, 10);
        const far = tower(owner, 16, 10);
        const near = tower(owner, 11, 10);
        master.prismTrait.prepareMasterShot(master, game);
        expect(near.prismTrait.stage).toBe(PrismStage.Slave);
        expect(far.prismTrait.stage).toBe(PrismStage.Idle);
    });

    test("AC-4 the range is the MASTER's secondary weapon range, measured from the master", () => {
        const game = fakeGame();
        const owner = fakeOwner();
        const master = tower(owner, 10, 10, { secondary: { range: 3 } });
        // The candidate's own support weapon reaches 8 cells; the master's reaches 3.
        const candidate = tower(owner, 15, 10, { secondary: { range: 8 } });
        expect(master.prismTrait.prepareMasterShot(master, game)).toBe(false);
        expect(candidate.prismTrait.stage).toBe(PrismStage.Idle);
        expect(master.prismTrait.stage).toBe(PrismStage.Master);
    });

    test('AC-5 a candidate whose weapon is on cooldown is skipped', () => {
        const game = fakeGame();
        const owner = fakeOwner();
        const master = tower(owner, 10, 10);
        const resting = tower(owner, 11, 10);
        const ready = tower(owner, 14, 10);
        resting.secondaryWeapon.setCooldownTicks(5);
        master.prismTrait.prepareMasterShot(master, game);
        expect(resting.prismTrait.stage).toBe(PrismStage.Idle);
        expect(ready.prismTrait.stage).toBe(PrismStage.Slave);
    });

    test('AC-5 a candidate whose prism countdown runs is skipped', () => {
        // supportMax 1 lets busy turn Master after one recruit instead of taking the master too.
        const game = fakeGame(prismRules({ supportMax: 1 }));
        const owner = fakeOwner();
        const master = tower(owner, 10, 10);
        const other = tower(owner, 15, 10);
        const busy = tower(owner, 14, 10);
        // busy is already charging another master.
        busy.prismTrait.prepareMasterShot(busy, game);
        expect(other.prismTrait.stage).toBe(PrismStage.Slave);
        expect(busy.prismTrait.supportingCount).toBe(1);
        busy.prismTrait.prepareMasterShot(busy, game);
        expect(busy.prismTrait.stage).toBe(PrismStage.Master);
        expect(busy.prismTrait.countdown).toBe(DELAYED_FIRE);
        // Now master scans: busy (Master, countdown 28) and other (Slave) are both skipped.
        expect(master.prismTrait.prepareMasterShot(master, game)).toBe(false);
        expect(master.prismTrait.supportingCount).toBe(0);
    });

    test('AC-5 the remaining retail filters: other type, tasks, disabled attack, the master itself', () => {
        const game = fakeGame();
        const owner = fakeOwner();
        const master = tower(owner, 10, 10);
        const tesla = tower(owner, 11, 10, { name: 'TESLA' });
        const working = tower(owner, 11, 11, { tasks: 1 });
        const unpowered = tower(owner, 10, 11);
        unpowered.attackDisabled = true;
        expect(master.prismTrait.prepareMasterShot(master, game)).toBe(false);
        expect(tesla.prismTrait).toBeUndefined();
        expect(working.prismTrait.stage).toBe(PrismStage.Idle);
        expect(unpowered.prismTrait.stage).toBe(PrismStage.Idle);
    });

    test('PrismSupportMax caps the recruits', () => {
        const game = fakeGame(prismRules({ supportMax: 1 }));
        const owner = fakeOwner();
        const master = tower(owner, 10, 10);
        tower(owner, 11, 10);
        tower(owner, 12, 10);
        expect(master.prismTrait.prepareMasterShot(master, game)).toBe(true);
        expect(master.prismTrait.prepareMasterShot(master, game)).toBe(false);
        expect(master.prismTrait.supportingCount).toBe(1);
        expect(master.prismTrait.stage).toBe(PrismStage.Master);
    });
});

describe('AC-7 / AC-8 / AC-9 the supporter countdown of BuildingClass::UpdatePrism 0x4503F0', () => {
    test('AC-7 a recruited tower fires its beam DelayedFireDelay ticks later, at the master', () => {
        const game = fakeGame();
        const owner = fakeOwner();
        const master = tower(owner, 10, 10);
        const slave = tower(owner, 12, 10);
        master.prismTrait.prepareMasterShot(master, game);
        expect(slave.prismTrait.countdown).toBe(DELAYED_FIRE);
        tick(game, [slave], DELAYED_FIRE - 1);
        expect(game.fired).toHaveLength(0);
        expect(slave.prismTrait.stage).toBe(PrismStage.Slave);
        tick(game, [slave], 1);
        expect(game.fired).toHaveLength(1);
        expect(game.fired[0].from).toBe(slave);
        expect(game.fired[0].target.obj).toBe(master);
        expect(slave.prismTrait.stage).toBe(PrismStage.Idle);
    });

    test('AC-8 after its beam the supporter is offline for PrismSupportDelay, not the weapon ROF', () => {
        // Modded: PrismSupportDelay=60 while [PrismSupport] ROF=45 - the test tells the keys apart.
        const game = fakeGame(prismRules({ supportDelay: 60 }));
        const owner = fakeOwner();
        const master = tower(owner, 10, 10);
        const slave = tower(owner, 12, 10, { secondary: { rof: 45 } });
        master.prismTrait.prepareMasterShot(master, game);
        // The beam goes out on the 28th tick; the weapon is ticked after the
        // trait in this harness, so read the cooldown before the weapon ticks.
        tick(game, [slave], DELAYED_FIRE - 1);
        slave.prismTrait[NotifyTick.onTick](slave, game);
        expect(game.fired).toHaveLength(1);
        expect(slave.secondaryWeapon.getCooldownTicks()).toBe(60);
        expect(slave.attackTrait.isOnCooldown(slave)).toBe(true);
    });

    test('AC-9 a charging supporter reports isCharging, the REARM gate', () => {
        const game = fakeGame();
        const owner = fakeOwner();
        const master = tower(owner, 10, 10);
        const slave = tower(owner, 12, 10);
        expect(slave.prismTrait.isCharging()).toBe(false);
        master.prismTrait.prepareMasterShot(master, game);
        for (let i = 0; i < DELAYED_FIRE - 1; i++) {
            tick(game, [slave]);
            expect(slave.prismTrait.isCharging()).toBe(true);
        }
        tick(game, [slave]);
        expect(slave.prismTrait.isCharging()).toBe(false);
    });
});

describe('AC-10 the damage multiplier of the master shot', () => {
    test('1 + recruits x modifier, then the count resets', () => {
        const game = fakeGame(prismRules({ supportModifier: 1.5 }));
        const owner = fakeOwner();
        const master = tower(owner, 10, 10);
        tower(owner, 11, 10);
        tower(owner, 12, 10);
        while (master.prismTrait.prepareMasterShot(master, game)) { /* one recruit per call */ }
        expect(master.prismTrait.supportingCount).toBe(2);
        expect(master.prismTrait.takeDamageMultiplier(game)).toBe(4);
        expect(master.prismTrait.supportingCount).toBe(0);
        expect(master.prismTrait.takeDamageMultiplier(game)).toBe(1);
    });
});

// ---------------------------------------------------------------- AttackTask wiring

interface Shot { tick: number; multiplier: number; target: any }

/**
 * A master Prism Tower with an AttackTask against `target`, not started yet.
 * `aim` replaces the default Target on the target object (a bare-cell target).
 */
function masterAttack(game: any, master: any, target: any, aim?: any): { task: AttackTask; shots: Shot[] } {
    const shots: Shot[] = [];
    const primary: any = {
        type: WeaponType.Primary,
        range: 8,
        minRange: 0,
        rules: { limboLaunch: false, omniFire: true, suicide: false, spawner: false, fireOnce: false },
        warhead: { rules: { temporal: false } },
        projectileRules: { rot: 0 },
        targeting: { canTarget: () => true },
        getCooldownTicks: () => 0,
        hasBurstsLeft: () => false,
        fire: (t: any, _g: any, multiplier = 1) => shots.push({ tick: game.currentTick, multiplier, target: t }),
    };
    master.primaryWeapon = primary;
    master.isInfantry = () => false;
    master.isVehicle = () => false;
    master.direction = 0;
    master.attackTrait.attackState = AttackState.PrepareToFire;
    master.attackTrait.setCurrentTarget = () => {};
    // AttackTask asks the chooser on every pass; a tower's answer is its Primary.
    master.attackTrait.selectWeaponVersus = () => master.primaryWeapon;
    master.unitOrderTrait.getCurrentTask = () => undefined;
    master.art.fireUp = DELAYED_FIRE;
    const handle = aim ?? game.createTarget(target, target.tile);
    const task = new AttackTask(game, handle, primary);
    const t: any = task;
    t.rangeHelper = { isInWeaponRange: () => true, isInRange2: () => true };
    t.losHelper = { hasLineOfSight: () => true };
    t.isBridgeCrossFireIllegal = () => false;
    t.lastInRangeTargetPosition.copy(handle.getWorldCoords());
    t.lastInRangeSelfPosition.copy(master.position.worldPosition);
    task.onTargetChange(master);
    return { task, shots };
}

function enemy(rx = 5, ry = 10): any {
    const e: any = {
        owner: { name: 'enemy' },
        tile: { rx, ry, z: 0 },
        position: { worldPosition: Coords.tile3dToWorld(rx + 0.5, ry + 0.5, 0) },
        isTechno: () => true, isUnit: () => false, isBuilding: () => false,
        warpedOutTrait: { isInvulnerable: () => false },
        invulnerableTrait: { isActive: () => false },
    };
    return e;
}

/**
 * One game frame in the engine's order: the master's UnitOrderTrait runs its
 * tasks first (it is added to the front of the trait list, ObjectFactory.ts:143),
 * then every tower's PrismTrait counts down - as retail runs Mission_Attack
 * inside TechnoClass_Update before UpdatePrism in BuildingClass::Update 0x43FB20.
 */
const runner = new TaskRunner();
function frame(game: any, master: any, tasks: any[], towers: any[]): void {
    game.currentTick++;
    runner.tick(tasks, master);
    tick(game, towers);
}

/** Frames until the master turns Master; returns the arming tick. */
function frameToArm(game: any, master: any, tasks: any[], towers: any[]): number {
    for (let i = 0; i < 20; i++) {
        frame(game, master, tasks, towers);
        if (master.attackTrait.attackState === AttackState.FireUp) {
            return game.currentTick;
        }
    }
    throw new Error('the master never armed');
}

/** A master with two supporters in reach and its attack task, not started yet. */
function chargingScene(prism: any = prismRules()): any {
    const game = fakeGame(prism);
    const owner = fakeOwner();
    const master = tower(owner, 10, 10);
    const b = tower(owner, 12, 10);
    const c = tower(owner, 13, 10);
    const { task, shots } = masterAttack(game, master, enemy());
    const tasks: any[] = [task];
    const towers = [master, b, c];
    return { game, owner, master, b, c, task, shots, tasks, towers };
}

describe('AttackTask drives the master (support-retail AC-3, AC-6, AC-9, AC-10, AC-11)', () => {
    test('AC-3 / AC-6 one recruit per tick, then FireUp on the tick the scan finds nothing', () => {
        const game = fakeGame();
        const owner = fakeOwner();
        const master = tower(owner, 10, 10);
        const b = tower(owner, 12, 10);
        const c = tower(owner, 13, 10);
        const { task } = masterAttack(game, master, enemy());
        expect(task.onTick(master)).toBe(false);
        expect(master.prismTrait.supportingCount).toBe(1);
        expect(master.attackTrait.attackState).toBe(AttackState.PrepareToFire);
        expect(task.children).toHaveLength(0);
        expect(task.onTick(master)).toBe(false);
        expect(master.prismTrait.supportingCount).toBe(2);
        expect([b, c].every((t) => t.prismTrait.stage === PrismStage.Slave)).toBe(true);
        // Third tick: no candidate left -> FireUp starts on this very tick.
        expect(task.onTick(master)).toBe(false);
        expect(master.attackTrait.attackState).toBe(AttackState.FireUp);
        expect(master.prismTrait.stage).toBe(PrismStage.Master);
    });

    test('AC-10 / AC-11 the master shot carries 1 + n x modifier and cancels no supporter', () => {
        const s = chargingScene(prismRules({ supportModifier: 1.5 }));
        const cancelled: any[] = [];
        for (const t of [s.b, s.c]) {
            t.unitOrderTrait.getCurrentTask = () => ({ cancel: () => cancelled.push(t) });
        }
        frameToArm(s.game, s.master, s.tasks, s.towers);
        for (let i = 0; i < DELAYED_FIRE + 2 && !s.shots.length; i++) {
            frame(s.game, s.master, s.tasks, s.towers);
        }
        expect(s.shots.map((shot: Shot) => shot.multiplier)).toEqual([4]);
        expect(s.master.prismTrait.supportingCount).toBe(0);
        expect(cancelled).toHaveLength(0);
        // Both supporters fired their beams at the master on their own countdowns.
        expect(s.game.fired.map((f: Fired) => f.from)).toEqual([s.b, s.c]);
        expect(s.game.fired.every((f: Fired) => f.target.obj === s.master)).toBe(true);
        // Ending the master's task cancels nobody either.
        s.task.cancel();
        frame(s.game, s.master, s.tasks, s.towers);
        expect(s.tasks).toHaveLength(0);
        expect(cancelled).toHaveLength(0);
    });

    test("AC-9 a charging supporter's own attack does not start its fire sequence", () => {
        const game = fakeGame();
        const owner = fakeOwner();
        const master = tower(owner, 10, 10);
        const slave = tower(owner, 12, 10);
        master.prismTrait.prepareMasterShot(master, game);
        expect(slave.prismTrait.isCharging()).toBe(true);
        const { task, shots } = masterAttack(game, slave, enemy());
        for (let i = 0; i < 5; i++) {
            expect(task.onTick(slave)).toBe(false);
        }
        expect(slave.attackTrait.attackState).toBe(AttackState.PrepareToFire);
        expect(task.children).toHaveLength(0);
        expect(shots).toHaveLength(0);
    });
});

// Task yr-prism-master-shot-timing. Retail: Mission_Attack 0x44ACF0 arms the
// master (+0x714 = DelayedFireDelay, PrismStage 1, gamemd.exe.c:64590-64597)
// inside TechnoClass_Update; BuildingClass::Update 0x43FB20 then calls
// UpdatePrism 0x4503F0 (out/BuildingClass_Update_0x43FB20.c:195, :291), which
// decrements in that same frame and fires the master's shot at zero
// (gamemd.exe.c:68252-68288). A failed GetFireError at zero, or no target,
// fires nothing and leaves SupportingPrisms as it is.
describe('the master shot leaves at countdown zero (master-shot-timing AC-1..AC-10)', () => {
    test('AC-1 the master fires DelayedFireDelay - 1 ticks after arming', () => {
        const s = chargingScene();
        const armTick = frameToArm(s.game, s.master, s.tasks, s.towers);
        for (let i = 0; i < DELAYED_FIRE + 5; i++) {
            frame(s.game, s.master, s.tasks, s.towers);
        }
        expect(s.shots).toHaveLength(1);
        expect(s.shots[0].tick - armTick).toBe(DELAYED_FIRE - 1);
        expect(s.shots[0].multiplier).toBe(4);
    });

    test('AC-2 arming pushes no WaitTicksTask', () => {
        const s = chargingScene();
        frameToArm(s.game, s.master, s.tasks, s.towers);
        expect(s.master.prismTrait.stage).toBe(PrismStage.Master);
        expect(s.task.children.some((child: any) => child instanceof WaitTicksTask)).toBe(false);
        expect(s.task.children).toHaveLength(0);
    });

    test('AC-3 / AC-4 FireUp holds and no shot leaves on every tick of the Master stage', () => {
        const s = chargingScene();
        const armTick = frameToArm(s.game, s.master, s.tasks, s.towers);
        let masterTicks = 0;
        while (s.master.prismTrait.stage === PrismStage.Master && masterTicks < DELAYED_FIRE + 5) {
            expect(s.master.attackTrait.attackState).toBe(AttackState.FireUp);
            expect(s.shots).toHaveLength(0);
            frame(s.game, s.master, s.tasks, s.towers);
            masterTicks++;
        }
        // The stage ended on the frame that fired the shot, never before it.
        expect(s.game.currentTick - armTick).toBe(DELAYED_FIRE - 1);
        expect(s.shots).toHaveLength(1);
    });

    test('AC-5 / AC-6 a failed fire gate at zero fires nothing and keeps the support count', () => {
        const s = chargingScene();
        const armTick = frameToArm(s.game, s.master, s.tasks, s.towers);
        while (s.game.currentTick < armTick + DELAYED_FIRE - 2) {
            frame(s.game, s.master, s.tasks, s.towers);
        }
        // The target leaves weapon range before the last frame of the charge.
        (s.task as any).rangeHelper.isInWeaponRange = () => false;
        frame(s.game, s.master, s.tasks, s.towers);
        expect(s.game.currentTick - armTick).toBe(DELAYED_FIRE - 1);
        expect(s.master.prismTrait.stage).toBe(PrismStage.Idle);
        expect(s.shots).toHaveLength(0);
        expect(s.master.prismTrait.supportingCount).toBe(2);
        expect(s.master.attackTrait.attackState).toBe(AttackState.CheckRange);
        for (let i = 0; i < 5; i++) {
            frame(s.game, s.master, s.tasks, s.towers);
        }
        expect(s.shots).toHaveLength(0);
    });

    test('AC-7 a cancel before the shot keeps the support count', () => {
        const s = chargingScene();
        frameToArm(s.game, s.master, s.tasks, s.towers);
        frame(s.game, s.master, s.tasks, s.towers);
        s.task.cancel();
        frame(s.game, s.master, s.tasks, s.towers);
        expect(s.tasks).toHaveLength(0);
        expect(s.task.status).toBe(TaskStatus.Cancelled);
        expect(s.master.prismTrait.supportingCount).toBe(2);
    });

    test('AC-8 an uncancelled end without a shot drops the support count', () => {
        const s = chargingScene();
        frameToArm(s.game, s.master, s.tasks, s.towers);
        frame(s.game, s.master, s.tasks, s.towers);
        // The target dies during the charge.
        s.game.isValidTarget = () => false;
        for (let i = 0; i < DELAYED_FIRE + 5 && s.tasks.length; i++) {
            frame(s.game, s.master, s.tasks, s.towers);
        }
        expect(s.tasks).toHaveLength(0);
        expect(s.task.status).toBe(TaskStatus.Finished);
        expect(s.shots).toHaveLength(0);
        expect(s.master.prismTrait.supportingCount).toBe(0);
    });

    test('AC-9 a task ended before zero gets no shot at zero', () => {
        const s = chargingScene();
        const armTick = frameToArm(s.game, s.master, s.tasks, s.towers);
        frame(s.game, s.master, s.tasks, s.towers);
        s.task.cancel();
        while (s.game.currentTick < armTick + DELAYED_FIRE + 5) {
            frame(s.game, s.master, s.tasks, s.towers);
        }
        expect(s.tasks).toHaveLength(0);
        expect(s.shots).toHaveLength(0);
        expect(s.master.prismTrait.stage).toBe(PrismStage.Idle);
        expect(s.master.prismTrait.countdown).toBe(0);
    });

    test('AC-10 a later attack counts the kept supporters against PrismSupportMax', () => {
        const game = fakeGame(prismRules({ supportMax: 2 }));
        const owner = fakeOwner();
        const master = tower(owner, 10, 10);
        const b = tower(owner, 12, 10);
        const first = masterAttack(game, master, enemy());
        const tasks: any[] = [first.task];
        const towers = [master, b];
        frameToArm(game, master, tasks, towers);
        expect(master.prismTrait.supportingCount).toBe(1);
        first.task.cancel();
        frame(game, master, tasks, towers);
        expect(tasks).toHaveLength(0);
        expect(master.prismTrait.supportingCount).toBe(1);
        // Let the cancelled charge run out, then two fresh towers come in reach.
        while (master.prismTrait.isCharging()) {
            frame(game, master, tasks, towers);
        }
        const d = tower(owner, 11, 11);
        const e = tower(owner, 11, 9);
        towers.push(d, e);
        const second = masterAttack(game, master, enemy());
        tasks.push(second.task);
        frameToArm(game, master, tasks, towers);
        expect([d, e].filter((t) => t.prismTrait.stage === PrismStage.Slave)).toHaveLength(1);
        expect(master.prismTrait.supportingCount).toBe(2);
    });
});

/**
 * One frame in the order of a passive acquisition: every tower's PrismTrait
 * ticks first, then the master's attack task runs - AttackTrait adds the task
 * and ticks UnitOrderTrait itself (AttackTrait.ts:390-400), and AttackTrait
 * sits after PrismTrait in the building's trait list.
 */
function lateFrame(game: any, master: any, tasks: any[], towers: any[]): void {
    game.currentTick++;
    tick(game, towers);
    runner.tick(tasks, master);
}

// Review 1 of yr-prism-master-shot-timing: the arming tick comes from either
// trait slot, and retail always fires DelayedFireDelay - 1 frames after the
// arming Mission_Attack (UpdatePrism 0x4503F0 runs after it in 0x43FB20).
describe('master-shot-timing fix pass (review 1)', () => {
    test('AC-1 an arming after the PrismTrait tick of the same frame still fires DelayedFireDelay - 1 ticks later', () => {
        const s = chargingScene();
        let armTick = -1;
        for (let i = 0; i < 20 && armTick < 0; i++) {
            lateFrame(s.game, s.master, s.tasks, s.towers);
            if (s.master.attackTrait.attackState === AttackState.FireUp) {
                armTick = s.game.currentTick;
            }
        }
        expect(armTick).toBeGreaterThan(0);
        for (let i = 0; i < DELAYED_FIRE + 5; i++) {
            lateFrame(s.game, s.master, s.tasks, s.towers);
        }
        expect(s.shots).toHaveLength(1);
        expect(s.shots[0].tick - armTick).toBe(DELAYED_FIRE - 1);
        expect(s.shots[0].multiplier).toBe(4);
    });

    test('a force-fire at a tree that is gone at countdown zero fires nothing, keeps the count and ends the attack', () => {
        const game = fakeGame();
        const owner = fakeOwner();
        const master = tower(owner, 10, 10);
        tower(owner, 12, 10);
        tower(owner, 13, 10);
        const cell = { rx: 5, ry: 10, z: 0 };
        const tree = { isOverlay: () => false, isTerrain: () => true, isBridgePlaceholder: () => false };
        const onCell: any[] = [tree];
        game.map.getObjectsOnTile = () => onCell;
        game.map.tileOccupation = { getObjectsOnTile: () => onCell };
        game.isValidTarget = () => true;
        const aim = {
            obj: undefined, tile: cell, getBridge: () => undefined, isBridge: () => false,
            getWorldCoords: () => Coords.tile3dToWorld(5.5, 10.5, 0),
        };
        const { task, shots } = masterAttack(game, master, { tile: cell }, aim);
        const tasks: any[] = [task];
        const towers = owner.buildings;
        const armTick = frameToArm(game, master, tasks, towers);
        expect((task as any).initialIndirectTarget).toBe(true);
        frame(game, master, tasks, towers);
        // The tree burns down during the charge.
        onCell.length = 0;
        while (game.currentTick < armTick + DELAYED_FIRE + 30) {
            frame(game, master, tasks, towers);
        }
        expect(shots).toHaveLength(0);
        expect(master.prismTrait.supportingCount).toBe(0);
        expect(tasks).toHaveLength(0);
        expect(master.prismTrait.stage).toBe(PrismStage.Idle);
    });

    test('a new attack order during the charge takes the shot: one shot, at the original zero tick, at the new target', () => {
        const s = chargingScene();
        const armTick = frameToArm(s.game, s.master, s.tasks, s.towers);
        frame(s.game, s.master, s.tasks, s.towers);
        frame(s.game, s.master, s.tasks, s.towers);
        // UnitOrderTrait.addOrder cancels the running task; the new order's
        // task is pushed once the old one has ended.
        s.task.cancel();
        frame(s.game, s.master, s.tasks, s.towers);
        expect(s.tasks).toHaveLength(0);
        const other = enemy(6, 12);
        const second = masterAttack(s.game, s.master, other);
        s.tasks.push(second.task);
        while (s.game.currentTick < armTick + DELAYED_FIRE + 5) {
            frame(s.game, s.master, s.tasks, s.towers);
        }
        expect(s.shots).toHaveLength(0);
        expect(second.shots).toHaveLength(1);
        expect(second.shots[0].tick - armTick).toBe(DELAYED_FIRE - 1);
        expect(second.shots[0].target.obj).toBe(other);
        expect(second.shots[0].multiplier).toBe(4);
    });

    test("a stale task's clearCharge does not drop the charge another task bound", () => {
        const game = fakeGame(prismRules({ supportMax: 0 }));
        const owner = fakeOwner();
        const master = tower(owner, 10, 10);
        const trait: PrismTrait = master.prismTrait;
        expect(trait.prepareMasterShot(master, game)).toBe(false);
        const calls: string[] = [];
        const oldTask = { releaseChargedShot: () => calls.push('old') };
        const newTask = { releaseChargedShot: () => calls.push('new') };
        trait.bindCharge(oldTask, master);
        trait.bindCharge(newTask, master);
        trait.clearCharge(oldTask);
        tick(game, [master], DELAYED_FIRE);
        expect(calls).toEqual(['new']);
    });
});

describe('AC-12 the support beam is drawn for PrismSupportDuration', () => {
    test('a support beam uses the [General] key, an ordinary laser its LaserDuration', () => {
        // Modded: PrismSupportDuration=30 while [PrismSupport] LaserDuration=15.
        const prism = prismRules({ supportDuration: 30 });
        expect(laserBeamDurationTicks({ laserDuration: 15 }, true, prism)).toBe(30);
        expect(laserBeamDurationTicks({ laserDuration: 15 }, false, prism)).toBe(15);
    });
});
