import { describe, expect, test } from 'bun:test';
// AttackTrait / AttackTask sit in the task-module import cycle; HarvesterTrait first
// gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { AttackState } from '@/game/gameobject/trait/AttackTrait';
import { AttackTask } from '@/game/gameobject/task/AttackTask';
import { WaitTicksTask } from '@/game/gameobject/task/system/WaitTicksTask';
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

// Task yr-prism-tower-support-retail. Retail references:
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
        rules: { general: { prism } },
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

/** A master Prism Tower whose AttackTask is parked at PrepareToFire against `target`. */
function masterAttack(game: any, master: any, target: any): { task: AttackTask; shots: number[] } {
    const shots: number[] = [];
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
        fire: (_t: any, _g: any, mult: number) => shots.push(mult),
    };
    master.primaryWeapon = primary;
    master.isInfantry = () => false;
    master.isVehicle = () => false;
    master.direction = 0;
    master.armedTrait = { isEquippedWithWeapon: () => true };
    master.attackTrait.attackState = AttackState.PrepareToFire;
    master.attackTrait.setCurrentTarget = () => {};
    master.unitOrderTrait.getCurrentTask = () => undefined;
    master.art.fireUp = DELAYED_FIRE;
    const task = new AttackTask(game, game.createTarget(target, target.tile), primary);
    const t: any = task;
    t.rangeHelper = { isInWeaponRange: () => true, isInRange2: () => true };
    t.losHelper = { hasLineOfSight: () => true };
    t.isBridgeCrossFireIllegal = () => false;
    t.lastInRangeTargetPosition.copy(target.position.worldPosition);
    t.lastInRangeSelfPosition.copy(master.position.worldPosition);
    task.onTargetChange(master);
    return { task, shots };
}

function enemy(): any {
    const e: any = {
        owner: { name: 'enemy' },
        tile: { rx: 5, ry: 10, z: 0 },
        position: { worldPosition: Coords.tile3dToWorld(5.5, 10.5, 0) },
        isTechno: () => true, isUnit: () => false, isBuilding: () => false,
        warpedOutTrait: { isInvulnerable: () => false },
        invulnerableTrait: { isActive: () => false },
    };
    return e;
}

describe('AttackTask drives the master (AC-3, AC-6, AC-9, AC-10, AC-11)', () => {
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
        expect(task.children[0]).toBeInstanceOf(WaitTicksTask);
        expect(master.prismTrait.stage).toBe(PrismStage.Master);
    });

    test('AC-10 / AC-11 the master shot carries 1 + n x modifier and cancels no supporter', () => {
        const game = fakeGame(prismRules({ supportModifier: 1.5 }));
        const owner = fakeOwner();
        const master = tower(owner, 10, 10);
        const b = tower(owner, 12, 10);
        const c = tower(owner, 13, 10);
        const cancelled: any[] = [];
        for (const s of [b, c]) {
            s.unitOrderTrait.getCurrentTask = () => ({ cancel: () => cancelled.push(s) });
        }
        const { task, shots } = masterAttack(game, master, enemy());
        task.onTick(master);
        task.onTick(master);
        task.onTick(master);
        expect(master.attackTrait.attackState).toBe(AttackState.FireUp);
        // The FireUp wait is over: the next tick fires.
        task.children.length = 0;
        task.onTick(master);
        expect(shots).toEqual([4]);
        expect(master.prismTrait.supportingCount).toBe(0);
        expect(cancelled).toHaveLength(0);
        // Both supporters still charge and still fire their beams.
        expect(b.prismTrait.stage).toBe(PrismStage.Slave);
        expect(c.prismTrait.stage).toBe(PrismStage.Slave);
        tick(game, [b, c], DELAYED_FIRE);
        expect(game.fired.map((f: Fired) => f.from)).toEqual([b, c]);
        // Ending the master's task cancels nobody either.
        task.onEnd(master);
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

describe('AC-12 the support beam is drawn for PrismSupportDuration', () => {
    test('a support beam uses the [General] key, an ordinary laser its LaserDuration', () => {
        // Modded: PrismSupportDuration=30 while [PrismSupport] LaserDuration=15.
        const prism = prismRules({ supportDuration: 30 });
        expect(laserBeamDurationTicks({ laserDuration: 15 }, true, prism)).toBe(30);
        expect(laserBeamDurationTicks({ laserDuration: 15 }, false, prism)).toBe(15);
    });
});
