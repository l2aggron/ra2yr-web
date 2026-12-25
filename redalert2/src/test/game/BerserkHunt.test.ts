import { describe, expect, test } from 'bun:test';
// AttackTrait sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { huntFixture } from './huntFixture';
import { AttackState, AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { BerserkTrait } from '@/game/gameobject/trait/BerserkTrait';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { HuntTask } from '@/game/gameobject/task/HuntTask';
import { Task } from '@/game/gameobject/task/system/Task';
import { TaskRunner } from '@/game/gameobject/task/system/TaskRunner';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { CallbackTask } from '@/game/gameobject/task/system/CallbackTask';
import { NotifyDamage } from '@/game/gameobject/trait/interface/NotifyDamage';
import { VhpScan } from '@/game/type/VhpScan';
import { Vector2 } from '@/game/math/Vector2';
import { IniFile } from '@/data/IniFile';
import { readMissionControls } from '@/game/rules/MissionControlRules';
import { Mission } from '@/game/type/Mission';

// Task yr-berserk-retail-gaps. Retail queues Mission::Hunt on the rising edge
// of berserk for every owner (TechnoClass::ReceiveDamage 0x701900, loc_701DA0:
// `push 0; call [vtbl+0x3C8]` = SetTarget(0), then `push 0; push 0Fh;
// call [vtbl+0x1E8]` = QueueMission(Hunt)). At expiry TechnoClass::Update
// 0x6F9E50:62-73 clears Berzerk, calls SetTarget(0) and queues Hunt for a
// house that is not IsHumanPlayer (HouseClass+0x1EC), Guard otherwise. Hunt is
// the map-wide GreatestThreat 0x6F8DF0 scan with flags 0, which skips the
// own/allied filter while Berzerk is set.

const LEPTONS = 256;
const DELAY = 15; // [General] NormalTargetingDelay as these tests set it

const worldPos = (x: number, y: number) => ({
    x, y, z: 0,
    distanceTo(other: any) {
        return Math.hypot(this.x - other.x, this.y - other.y, this.z - other.z);
    },
});

const tileOccupation: any = {
    calculateTilesForGameObject: (tile: any) => [tile],
    getBridgeOnTile: () => undefined,
};

// hasThreatNode: retail HouseClass+0x1FB, set for every house built from a
// house type; it makes ThreatCoefficients @0x70CD10 read the unit type's own weights.
const HOUSE = { name: 'Hunter', isNeutral: false, isAi: true, hasThreatNode: true };
const ALLY = { name: 'Ally', isNeutral: false, isAi: true, hasThreatNode: true };
const ENEMY = { name: 'Enemy', isNeutral: false, isAi: false, hasThreatNode: true };

/** A techno on tile (rx, ry). `specialThreat` moves its computeThreat score. */
function techno(owner: any, rx: number, ry: number, specialThreat = 0): any {
    return {
        name: 'MTNK',
        owner,
        tile: { rx, ry, z: 0 },
        position: { tileElevation: 0, worldPosition: worldPos(rx * LEPTONS, ry * LEPTONS) },
        rules: {
            civilian: false, insignificant: false, threatPosed: 10, specialThreatValue: specialThreat,
            harvester: false, armor: undefined, vhpScan: VhpScan.None, distributedFire: false, deployFire: false,
            // The type's own weights (TechnoTypeClass+0x2C8..+0x2E8).
            threatCoefficients: {
                targetEffectiveness: 0,
                targetSpecialThreat: 1,
                myEffectiveness: 0,
                targetStrength: 0,
                // Nearer scores higher, so a far winner has to out-score it.
                targetDistance: -1,
            },
        },
        healthTrait: { health: 100, maxHitPoints: 100, getHitPoints: () => 100, getProjectedHitPoints: () => 100 },
        primaryWeapon: undefined,
        secondaryWeapon: undefined,
        getFoundation: () => ({ width: 1, height: 1 }),
        isUnit: () => true, isBuilding: () => false, isInfantry: () => false, isVehicle: () => true,
        isAircraft: () => false, isTechno: () => true, isOverlay: () => false,
    };
}

/**
 * A hunter with one weapon. By default the weapon refuses a friendly target
 * unless the shot is forced, like WeaponTargeting; with `acceptsFriends` it
 * takes any target, so only the scan's own alliance filter can pass a friend over.
 */
function hunter(berserk: boolean, { acceptsFriends = false } = {}): any {
    const unit = techno(HOUSE, 0, 0);
    unit.berserkTrait = { isActive: () => berserk };
    unit.primaryWeapon = {
        range: 5,
        minRange: 0,
        rules: { neverUse: false, drainWeapon: false, cellRangefinding: false, range: 5 },
        warhead: { rules: { verses: new Map() } },
        targeting: {
            canTarget: (target: any, _tile: any, alliances: any, force: boolean) =>
                acceptsFriends || force || !alliances.areFriendly(target, unit),
        },
    };
    return unit;
}

/** A map holding `objects`; queryRange honours the box it is given, as the QuadTree does. */
function scanWorld(objects: any[]): any {
    const allied = (a: any, b: any) => a === b || (a === HOUSE && b === ALLY) || (a === ALLY && b === HOUSE);
    return {
        areFriendly: (a: any, b: any) => allied(a.owner, b.owner),
        isAlliedWithObject: (a: any, b: any) => allied(a.owner, b.owner),
        isValidTarget: () => true,
        map: {
            technosByTile: {
                queryRange: (box: any) => objects.filter((o) => box.containsPoint(new Vector2(o.tile.rx, o.tile.ry))),
            },
        },
        rules: {
            general: {
                paradrop: { paradropPlane: 'PDPLANE' },
            },
        },
    };
}

const huntScan = (unit: any, objects: any[]) => {
    const all = [unit, ...objects];
    const attack = new AttackTrait({} as any, tileOccupation);
    return attack.findGreatestThreat(unit, huntFixture(scanWorld(all), unit, all, attack));
};

describe('AC-2: a berserk hunt scan accepts its own house and its allies', () => {
    test('the only candidates are an own-house unit and an allied unit, and one of them is returned', () => {
        const own = techno(HOUSE, 3, 0);
        const ally = techno(ALLY, 0, 4);
        expect([own, ally]).toContain(huntScan(hunter(true), [own, ally]).target);
    });

    test('an own-house unit alone is returned', () => {
        const own = techno(HOUSE, 3, 0);
        expect(huntScan(hunter(true), [own]).target).toBe(own);
    });

    test('an allied unit alone is returned', () => {
        const ally = techno(ALLY, 3, 0);
        expect(huntScan(hunter(true), [ally]).target).toBe(ally);
    });
});

describe('AC-3: a sane hunt scan never returns its own house or an ally', () => {
    // The weapon here would fire on a friend, so the alliance filter alone has to exclude them.
    const sane = () => hunter(false, { acceptsFriends: true });

    test('own-house and allied units next to it are passed over for an enemy further out', () => {
        const own = techno(HOUSE, 1, 0);
        const ally = techno(ALLY, 0, 1);
        const enemy = techno(ENEMY, 12, 0);
        expect(huntScan(sane(), [own, ally, enemy]).target).toBe(enemy);
    });

    test('with only friends on the map it returns nothing', () => {
        const own = techno(HOUSE, 1, 0);
        const ally = techno(ALLY, 0, 1);
        expect(huntScan(sane(), [own, ally]).target).toBeUndefined();
    });
});

describe('AC-4: the hunt scan has no radius', () => {
    test('the only enemy, 20 tiles away, is returned', () => {
        const enemy = techno(ENEMY, 20, 0);
        const result = huntScan(hunter(false), [enemy]);
        expect(result.target).toBe(enemy);
        expect(result.weapon).toBeDefined();
    });

    test('a berserk hunter finds an own-house unit 20 tiles away', () => {
        const own = techno(HOUSE, 0, 20);
        expect(huntScan(hunter(true), [own]).target).toBe(own);
    });
});

describe('AC-5: the higher computeThreat score wins, not the nearer target', () => {
    // The hunt scan hands ThreatCoefficients @0x70CD10 its own coordinates, and
    // on that branch retail leaves the distance in leptons (gamemd.exe.asm:
    // 1345286-1345324 - it jumps past the `sar eax, 8` at 1345373) while the range
    // subtracted from it is in whole cells. One tile further costs 256 points.
    test('a far, threatening enemy beats a near, harmless one', () => {
        const near = techno(ENEMY, 2, 0, 0);
        // 2100 special threat against 2048 more leptons at -1 per lepton: far scores 52 higher.
        const far = techno(ENEMY, 10, 0, 2100);
        expect(huntScan(hunter(false), [near, far]).target).toBe(far);
    });

    test('a special threat worth less than the extra leptons loses to the nearer target', () => {
        const near = techno(ENEMY, 2, 0, 0);
        // 2000 special threat against 2048 more leptons: far scores 48 lower.
        const far = techno(ENEMY, 10, 0, 2000);
        expect(huntScan(hunter(false), [near, far]).target).toBe(near);
    });

    test('the hunt score is 100000 + special threat - (leptons - Range in whole cells)', () => {
        const unit = hunter(false);
        const far = techno(ENEMY, 10, 0, 2100);
        const trait = new AttackTrait({} as any, tileOccupation);
        // 100000 + 2100 x 1 + (2560 leptons - 5 cells) x -1 = 99545
        expect(trait.computeThreat(far, unit, unit.primaryWeapon, 10 * LEPTONS, scanWorld([unit, far]), true)).toBe(99545);
    });

    test('with equal threat the distance term decides, so the nearer wins', () => {
        const near = techno(ENEMY, 2, 0, 0);
        const far = techno(ENEMY, 10, 0, 0);
        expect(huntScan(hunter(false), [near, far]).target).toBe(near);
    });
});

/**
 * A stand-in attack: runs until cancelled, records the options it was created
 * with. It writes the attack trait's shared state the way AttackTask does -
 * onStart sets attackState CheckRange and the current target
 * (AttackTask.onStart), onEnd sets Idle and clears the target
 * (AttackTask.onEnd) - and it fires only past the same gate: from CheckRange
 * it reaches PrepareToFire, and only in PrepareToFire does it count a shot. An
 * attack left in Idle by another task's onEnd never fires again, as the real
 * one returns false at its `attackState !== PrepareToFire` exit.
 */
class FakeAttack extends Task {
    shots = 0;
    constructor(public target: any, public options: any) {
        super();
    }
    onStart(unit: any): void {
        unit.attackTrait.attackState = AttackState.CheckRange;
        unit.attackTrait.setCurrentTarget(unit, { obj: this.target }, undefined);
    }
    onEnd(unit: any): void {
        unit.attackTrait.attackState = AttackState.Idle;
        unit.attackTrait.setCurrentTarget(unit, undefined, undefined);
    }
    onTick(unit: any): boolean {
        if (this.isCancelling()) {
            return true;
        }
        const attackTrait = unit.attackTrait;
        if (attackTrait.attackState === AttackState.CheckRange) {
            attackTrait.attackState = AttackState.PrepareToFire;
        }
        else if (attackTrait.attackState === AttackState.PrepareToFire) {
            this.shots++;
        }
        return false;
    }
}

/** A live, owned unit with a real order queue and a stubbed attack trait. */
function huntingUnit(owner: any, opts: { scan?: () => any } = {}) {
    const victim = techno(ENEMY, 30, 0);
    const scans: number[] = [];
    const game: any = { currentTick: 0, generateRandomInt: () => 2, rules: { general: { normalTargetingDelay: DELAY }, missionControl: () => ({ rate: .016 }) } };
    const attackTrait: any = {
        currentTarget: undefined,
        attacks: [] as FakeAttack[],
        isDisabled: () => false,
        cancelOpportunityFire: () => undefined,
        setCurrentTarget(_obj: any, target: any) { this.currentTarget = target; },
        findGreatestThreat: () => {
            scans.push(game.currentTick);
            return opts.scan ? opts.scan() : { target: victim, weapon: {} };
        },
        createAttackTask(_game: any, target: any, _tile: any, _weapon: any, options: any) {
            const attack = new FakeAttack(target, options);
            this.attacks.push(attack);
            this.currentTarget = { obj: target };
            return attack;
        },
    };
    const unit: any = {
        name: 'MTNK',
        owner,
        isSpawned: true,
        isDestroyed: false,
        defaultToGuardArea: true,
        guardMode: true,
        guardArea: undefined,
        traits: { filter: () => [] },
        attackTrait,
        resetGuardModeToIdle() { this.guardMode = this.defaultToGuardArea; this.guardArea = undefined; },
    };
    unit.unitOrderTrait = new UnitOrderTrait(unit);
    unit.berserkTrait = new BerserkTrait(unit);
    // Game order: the order queue is the first trait (ObjectFactory adds it to
    // the front), the berserk trait comes after it.
    const tick = () => {
        unit.unitOrderTrait[NotifyTick.onTick](unit, game);
        unit.berserkTrait[NotifyTick.onTick](unit, game);
        game.currentTick++;
    };
    const liveTasks = () => unit.unitOrderTrait.getTasks().filter((t: any) => !t.isCancelling());
    return { unit, game, attackTrait, scans, victim, tick, liveTasks };
}

/** A task that never ends by itself: a stand-in for a move order. */
class Busy extends Task {
    onTick(): boolean {
        return this.isCancelling();
    }
}

describe('AC-1: becoming berserk leaves exactly one task, a HuntTask, for every owner', () => {
    for (const [label, owner] of [
        ['AI', { isAi: true, isNeutral: false }],
        ['human', { isAi: false, isNeutral: false }],
        ['neutral', { isAi: false, isNeutral: true }],
    ] as const) {
        test(`${label} owner: a running order and a queued one give way to one HuntTask`, () => {
            const h = huntingUnit(owner);
            const running = new Busy();
            const queued = new Busy();
            h.unit.unitOrderTrait.addTask(running);
            h.unit.unitOrderTrait.addTask(queued);
            h.tick(); // starts `running`; `queued` stays NotStarted behind it
            expect(running.status).toBe(TaskStatus.Running);
            expect(queued.status).toBe(TaskStatus.NotStarted);
            h.unit.berserkTrait.refresh(600, h.game);
            const live = h.liveTasks();
            expect(live).toHaveLength(1);
            expect(live[0]).toBeInstanceOf(HuntTask);
            expect(h.unit.unitOrderTrait.getTasks()).not.toContain(queued);
            // Retail SetTarget(0) on the rising edge.
            expect(h.attackTrait.currentTarget).toBeUndefined();
        });
    }

    test('an order given while berserk is swallowed and the hunt comes back', () => {
        const h = huntingUnit({ isAi: false, isNeutral: false });
        h.unit.berserkTrait.refresh(600, h.game);
        h.tick();
        // A player order cancels the running tasks the moment it is added (UnitOrderTrait.addOrder).
        h.unit.unitOrderTrait.addOrder({
            isValid: () => true, isAllowed: () => true, process: () => [new Busy()],
            onAdd: () => true, orderType: 'Move',
        } as any);
        for (let i = 0; i < 3; i++) {
            h.tick();
        }
        const live = h.liveTasks();
        expect(live).toHaveLength(1);
        expect(live[0]).toBeInstanceOf(HuntTask);
    });
});

describe('AC-6: a hunt with no target rescans after Hunt Rate plus jitter', () => {
    test('60 frames with nothing to find make 4 scans, each 14 + 2 frames apart', () => {
        const unit: any = techno(ENEMY, 0, 0);
        unit.isSpawned = true;
        const scanTicks: number[] = [];
        const game: any = { currentTick: 0, generateRandomInt: () => 2, rules: { general: { normalTargetingDelay: DELAY }, missionControl: () => ({ rate: .016 }) } };
        unit.attackTrait = {
            isDisabled: () => false,
            findGreatestThreat: () => { scanTicks.push(game.currentTick); return {}; },
        };
        const tasks: Task[] = [new HuntTask(game)];
        const runner = new TaskRunner();
        for (; game.currentTick < 60; game.currentTick++) {
            runner.tick(tasks, unit);
        }
        expect(scanTicks).toEqual([0, 16, 32, 48]);
        expect(tasks).toHaveLength(1); // the hunt is still waiting, not ended
    });
});

describe('AC-7: the attack a berserk hunt starts is forced', () => {
    const firstAttackOptions = (berserk: boolean) => {
        const unit: any = techno(ENEMY, 0, 0);
        unit.isSpawned = true;
        unit.berserkTrait = { isActive: () => berserk };
        const victim = techno(ENEMY, 9, 0);
        const created: any[] = [];
        const game: any = { currentTick: 0, generateRandomInt: () => 2, rules: { general: { normalTargetingDelay: DELAY }, missionControl: () => ({ rate: .016 }) } };
        unit.attackTrait = {
            isDisabled: () => false,
            findGreatestThreat: () => ({ target: victim, weapon: {} }),
            createAttackTask: (_g: any, target: any, _t: any, _w: any, options: any) => {
                const attack = new FakeAttack(target, options);
                created.push(attack);
                return attack;
            },
        };
        const tasks: Task[] = [new HuntTask(game)];
        new TaskRunner().tick(tasks, unit);
        expect(created).toHaveLength(1);
        expect(created[0].target).toBe(victim);
        return created[0].options;
    };

    test('berserk: force is true', () => {
        expect(firstAttackOptions(true).force).toBe(true);
    });

    test('sane: force is false', () => {
        expect(firstAttackOptions(false).force).toBe(false);
    });
});

/** Make the unit berserk for `frames` and tick until the countdown has run out. */
function berserkThenExpire(owner: any, frames = 5) {
    const h = huntingUnit(owner);
    h.unit.berserkTrait.refresh(frames, h.game);
    const berserkHunt = h.liveTasks()[0];
    for (let i = 0; i < frames - 1; i++) {
        h.tick();
    }
    expect(h.unit.berserkTrait.isActive()).toBe(true);
    expect(h.attackTrait.attacks.length).toBeGreaterThan(0);
    // The expiry frame. The berserk trait ticks after the order queue, so what
    // it left is read before the queue moves on.
    h.tick();
    expect(h.unit.berserkTrait.isActive()).toBe(false);
    return { ...h, berserkHunt };
}

describe('AC-8: at expiry the berserk HuntTask is cancelled and the target cleared', () => {
    for (const [label, owner] of [
        ['AI', { isAi: true, isNeutral: false }],
        ['human', { isAi: false, isNeutral: false }],
    ] as const) {
        test(`${label} owner`, () => {
            const h = berserkThenExpire(owner);
            expect(h.berserkHunt).toBeInstanceOf(HuntTask);
            expect(h.berserkHunt.isCancelling()).toBe(true);
            expect(h.attackTrait.attacks[0].isCancelling()).toBe(true);
            expect(h.attackTrait.currentTarget).toBeUndefined();
        });
    }
});

describe('AC-9: an AI-owned or neutral techno hunts again after expiry', () => {
    for (const [label, owner] of [
        ['AI', { isAi: true, isNeutral: false }],
        ['neutral', { isAi: false, isNeutral: true }],
    ] as const) {
        test(`${label} owner gets a new HuntTask, and its next attack is not forced`, () => {
            const h = berserkThenExpire(owner);
            const live = h.liveTasks();
            expect(live).toHaveLength(1);
            expect(live[0]).toBeInstanceOf(HuntTask);
            expect(live[0]).not.toBe(h.berserkHunt);
            const attacksBefore = h.attackTrait.attacks.length;
            for (let i = 0; i < 3; i++) {
                h.tick();
            }
            const next = h.attackTrait.attacks[attacksBefore];
            expect(next).toBeDefined();
            expect(next.options.force).toBe(false);
        });
    }
});

describe('AC-10: a human-owned techno is left idle after expiry', () => {
    test('no task and guardMode false', () => {
        const h = berserkThenExpire({ isAi: false, isNeutral: false });
        expect(h.liveTasks()).toHaveLength(0);
        expect(h.unit.guardMode).toBe(false);
        for (let i = 0; i < 3; i++) {
            h.tick();
        }
        expect(h.unit.unitOrderTrait.getTasks()).toHaveLength(0);
        expect(h.unit.guardMode).toBe(false);
    });
});

describe('a task that may not be cancelled survives the start of berserk', () => {
    // A task queued with setCancellable(false) behind a running one, the shape
    // a reset CallbackTask takes.
    test('the queued reset is kept, and it runs before the hunt', () => {
        const h = huntingUnit({ isAi: true, isNeutral: false });
        let panicked = true;
        const scatter = new Busy();
        const reset = new CallbackTask(() => { panicked = false; }).setCancellable(false);
        h.unit.unitOrderTrait.addTask(scatter);
        h.unit.unitOrderTrait.addTask(reset);
        h.tick();
        expect(reset.status).toBe(TaskStatus.NotStarted);
        h.unit.berserkTrait.refresh(600, h.game);
        expect(h.unit.unitOrderTrait.getTasks()).toContain(reset);
        // The per-tick drop leaves it alone too, until the scatter has ended and it has run.
        for (let i = 0; i < 3; i++) {
            h.tick();
        }
        expect(panicked).toBe(false);
        const live = h.liveTasks();
        expect(live).toHaveLength(1);
        expect(live[0]).toBeInstanceOf(HuntTask);
    });
});

/**
 * A unit with the real order queue, berserk trait and attack trait. The
 * attack trait's weapon choice and its attack tasks are stubbed, and its hunt
 * scan finds nothing, so every attack it records is an answer to a hit.
 */
/**
 * Verbatim from kflow/sources/gamemd-decompile/cache/rulesmd.ini; every other
 * mission keeps the constructor's Retaliate=yes.
 */
const HUNT_MISSIONS = readMissionControls(new IniFile(`
[Hunt]
Recruitable=no
Retaliate=no
Rate=.016
`) as any);

function retaliatingUnit(scan: () => any = () => ({})) {
    const weapon = { range: 5, rules: { range: 5 }, warhead: { rules: { verses: new Map() } } };
    const game: any = {
        currentTick: 0, generateRandomInt: () => 2,
        areFriendly: () => false,
        isAlliedWithObject: () => false,
        isValidTarget: () => true,
        rules: { general: { normalTargetingDelay: DELAY }, missionControl: (mission: Mission) => HUNT_MISSIONS[mission] },
    };
    const attackTrait: any = new AttackTrait({} as any, tileOccupation);
    const attacks: FakeAttack[] = [];
    attackTrait.selectWeaponVersus = () => weapon;
    attackTrait.findGreatestThreat = scan;
    attackTrait.createAttackTask = (_game: any, target: any, _tile: any, _weapon: any, options: any) => {
        const attack = new FakeAttack(target, options);
        attacks.push(attack);
        return attack;
    };
    const unit: any = techno({ isAi: true, isNeutral: false, isCombatant: () => true, hasThreatNode: true }, 0, 0);
    Object.assign(unit, {
        isSpawned: true,
        isDestroyed: false,
        defaultToGuardArea: true,
        guardMode: true,
        guardArea: undefined,
        traits: { filter: () => [] },
        primaryWeapon: weapon,
        moveTrait: { isDisabled: () => false },
        attackTrait,
        resetGuardModeToIdle() { this.guardMode = this.defaultToGuardArea; this.guardArea = undefined; },
    });
    Object.assign(unit.rules, {
        canRetaliate: true, canPassiveAquire: false, opportunityFire: false, movementZone: 9, needsEngineer: false,
        // Every term zero: CanRetaliate's score comparison is a tie, so an AI
        // unit holding a target drops it for its attacker.
        threatCoefficients: {
            targetEffectiveness: 0, targetSpecialThreat: 0, myEffectiveness: 0,
            targetStrength: 0, targetDistance: 0,
        },
    });
    unit.unitOrderTrait = new UnitOrderTrait(unit);
    unit.berserkTrait = new BerserkTrait(unit);
    // Game order: the order queue, then the attack trait, then the berserk trait.
    const tick = () => {
        unit.unitOrderTrait[NotifyTick.onTick](unit, game);
        attackTrait[NotifyTick.onTick](unit, game);
        unit.berserkTrait[NotifyTick.onTick](unit, game);
        game.currentTick++;
    };
    const attacker = techno(ENEMY, 12, 0);
    attacker.rules.missileSpawn = false;
    const hit = () => attackTrait[NotifyDamage.onDamage](unit, game, 10, { obj: attacker, weapon: { warhead: { rules: {} } } });
    const liveTasks = () => unit.unitOrderTrait.getTasks().filter((t: any) => !t.isCancelling());
    return { unit, game, attackTrait, attacks, attacker, tick, hit, liveTasks };
}

// Task 5.4zf flipped AC-14: retail ValidateAttackTarget 0x7087C0 tests the
// current mission's Retaliate= for every house (gamemd.exe.asm:1338133-1338137)
// and stock [Hunt] states Retaliate=no, so a hunting unit answers no hit - in
// or out of berserk. It goes on with its hunt.
describe('AC-14: an AI unit on its hunt does not fire back at an attacker ([Hunt] Retaliate=no)', () => {
    test('5.4zf: after its berserk, the hit gets no answer and the hunt runs on', () => {
        const h = retaliatingUnit();
        h.unit.berserkTrait.refresh(3, h.game);
        for (let i = 0; i < 4; i++) {
            h.tick();
        }
        expect(h.unit.berserkTrait.isActive()).toBe(false);
        const hunt = h.unit.unitOrderTrait.getCurrentTask();
        expect(hunt).toBeInstanceOf(HuntTask);
        expect(hunt.isRunning()).toBe(true);

        h.hit();
        expect(h.attackTrait.retaliateTarget).toBeUndefined();
        for (let i = 0; i < 3; i++) {
            h.tick();
        }
        expect(h.attacks.find((a) => a.target === h.attacker)).toBeUndefined();
        expect(h.unit.unitOrderTrait.getTasks()).toEqual([hunt]);
        expect(hunt.isRunning()).toBe(true);
    });

    test('5.4zf: while berserk, the same hit gets no answer either', () => {
        const h = retaliatingUnit();
        h.unit.berserkTrait.refresh(600, h.game);
        const hunt = h.unit.unitOrderTrait.getCurrentTask();
        h.tick();
        h.hit();
        expect(h.attackTrait.retaliateTarget).toBeUndefined();
        for (let i = 0; i < 3; i++) {
            h.tick();
            expect(h.unit.unitOrderTrait.getTasks().some((t: any) => t instanceof FakeAttack)).toBe(false);
        }
        expect(h.attacks.find((a) => a.target === h.attacker)).toBeUndefined();
        expect(hunt.isRunning()).toBe(true);
        const live = h.liveTasks();
        expect(live).toHaveLength(1);
        expect(live[0]).toBeInstanceOf(HuntTask);
    });
});

describe('a berserk unit under steady fire still fires on its hunt target', () => {
    // Review 2: an enemy hit on a berserk unit that attacks its own (the own
    // victim scores -infinity, WeaponTargeting) qualified for an override, the
    // override cancelled the hunt and the berserk trait restarted it, so under
    // hits every few frames the hunt's attack never got going.
    test('hit every frame for 20 frames: one hunt, one attack on the victim, and that attack is running', () => {
        const victim = techno(HOUSE, 3, 0);
        const h = retaliatingUnit(() => ({ target: victim, weapon: {} }));
        h.unit.berserkTrait.refresh(600, h.game);
        const firstHunt = h.unit.unitOrderTrait.getCurrentTask();
        expect(firstHunt).toBeInstanceOf(HuntTask);
        for (let i = 0; i < 20; i++) {
            h.hit();
            h.tick();
            // The answer never enters the order queue, so it never suspends the hunt.
            expect(h.unit.unitOrderTrait.getTasks().some((t: any) => t instanceof FakeAttack)).toBe(false);
        }
        const live = h.liveTasks();
        expect(live).toHaveLength(1);
        expect(live[0]).toBe(firstHunt);
        const huntAttacks = h.attacks.filter((a) => a.target === victim);
        expect(huntAttacks).toHaveLength(1);
        expect(huntAttacks[0].isRunning()).toBe(true);
        expect(firstHunt.children).toContain(huntAttacks[0]);
    });

    // Review 3: the dropped override left the answer as opportunity fire, and
    // with a HuntTask (not an AttackTask) first in the queue the opportunity
    // block "cancelled" it - a no-op on a task that never started - and ran
    // it. Its onStart and onEnd wrote the attackState and the current target
    // the hunt's own attack shares, so after one answered hit the hunt's attack
    // sat in Idle and never fired again until the berserk ran out.
    test('after hits stop, the hunt attack keeps its target and keeps firing', () => {
        const victim = techno(HOUSE, 3, 0);
        const h = retaliatingUnit(() => ({ target: victim, weapon: {} }));
        // The own victim is no target for the weapon outside a forced attack
        // (WeaponTargeting), so CanRetaliate would score it -infinity and the
        // enemy attacker would out-score the hunt target. Since 5.4zf the hunt's
        // mission (Retaliate=no) refuses every hit before that comparison.
        const weaponVersus = h.attackTrait.selectWeaponVersus;
        h.attackTrait.selectWeaponVersus = (unit: any, target: any, ...rest: any[]) =>
            (target === victim ? undefined : weaponVersus(unit, target, ...rest));
        h.unit.berserkTrait.refresh(600, h.game);
        for (let i = 0; i < 3; i++) {
            h.tick();
        }
        const huntAttack = h.attacks.find((a) => a.target === victim)!;
        expect(huntAttack).toBeDefined();
        for (let i = 0; i < 5; i++) {
            h.hit();
            h.tick();
        }
        const shotsBefore = huntAttack.shots;
        for (let i = 0; i < 10; i++) {
            h.tick();
        }
        expect(huntAttack.shots - shotsBefore).toBe(10);
        expect(h.attackTrait.attackState).not.toBe(AttackState.Idle);
        expect(h.attackTrait.currentTarget?.obj).toBe(victim);
        // 5.4zf: the hunt's mission states Retaliate=no, so no hit got an answer.
        expect(h.attacks.filter((a) => a.target === h.attacker)).toEqual([]);
    });
});

describe('an interruption and the berserk expiry in the same frame leave the right hunts', () => {
    // A ramp scatter (ExitFactoryTask, MoveTask.scatterAhead) or an override
    // suspends the running hunt as duplicate-cancel-requeue. When that lands
    // in the expiry frame, before the berserk trait ticks, the duplicate is
    // already queued, unstarted, when restoreControl runs.
    const interruptThenExpire = (owner: any) => {
        const h = huntingUnit(owner);
        h.unit.berserkTrait.refresh(3, h.game);
        h.tick();
        h.tick();
        expect(h.unit.berserkTrait.getRemainingTicks()).toBe(1);
        const orders = h.unit.unitOrderTrait;
        const hunt = orders.getCurrentTask();
        expect(hunt).toBeInstanceOf(HuntTask);
        const resumed = hunt.duplicate();
        hunt.cancel();
        orders.addTaskNext(resumed);
        // The expiry frame, berserk trait only: the interruption happened earlier in this frame.
        h.unit.berserkTrait[NotifyTick.onTick](h.unit, h.game);
        expect(h.unit.berserkTrait.isActive()).toBe(false);
        const queuedHunts = orders.getTasks().filter((t: any) => t instanceof HuntTask && !t.isCancelling());
        return { queuedHunts, resumed };
    };

    test('AI owner: one HuntTask is queued, the resumed one, not a second beside it', () => {
        const { queuedHunts, resumed } = interruptThenExpire({ isAi: true, isNeutral: false });
        expect(queuedHunts).toEqual([resumed]);
    });

    test('human owner: no HuntTask is left queued (AC-10)', () => {
        const { queuedHunts } = interruptThenExpire({ isAi: false, isNeutral: false });
        expect(queuedHunts).toHaveLength(0);
    });
});
