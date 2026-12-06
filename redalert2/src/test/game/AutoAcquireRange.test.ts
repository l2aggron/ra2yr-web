import { describe, expect, test } from 'bun:test';
// AttackTrait / Weapon sit in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { MissionControlRules } from '@/game/rules/MissionControlRules';
import { ArmedTrait } from '@/game/gameobject/trait/ArmedTrait';
import { AttackTask } from '@/game/gameobject/task/AttackTask';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { NotifyDamage } from '@/game/gameobject/trait/interface/NotifyDamage';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';
import { VhpScan } from '@/game/type/VhpScan';

// Task yr-auto-acquire-range: how far an idle unit scans, and how far a unit
// under fire will answer its attacker.

// No bridge anywhere in these scenarios; RangeHelper asks every cell.
const tileOccupation: any = {
    calculateTilesForGameObject: (tile: any) => [tile],
    getBridgeOnTile: () => undefined,
};

// RangeHelper measures in leptons through three.js vectors; 256 leptons per tile.
const worldPos = (x: number) => ({
    x, y: 0, z: 0,
    distanceTo(other: any) {
        return Math.hypot(this.x - other.x, this.y - other.y, this.z - other.z);
    },
});

const armed = (guardRange: number, primaryRange?: number, secondaryRange?: number): ArmedTrait => {
    const gameObject: any = {
        name: 'TEST',
        veteranLevel: VeteranLevel.None,
        explodes: false,
        art: {},
        rules: { guardRange, combatDamage: {} },
    };
    const trait = new ArmedTrait(gameObject, { guardRange, combatDamage: {} } as any);
    (trait as any).primaryWeapon = primaryRange === undefined ? undefined : { range: primaryRange };
    (trait as any).secondaryWeapon = secondaryRange === undefined ? undefined : { range: secondaryRange };
    return trait;
};

describe('AC-1 AC-2 the area-guard scan radius is retail GetGuardRange(1) @0x707E60', () => {
    test('a type with no GuardRange scans twice its weapon range', () => {
        // A Grizzly: 90mm Range=5 -> 10 tiles, not the 9 the halved formula gave.
        expect(armed(0, 5).computeGuardScanRange()).toBe(10);
    });

    test('GuardRange wins outright when the type sets one, it is not maxed with the weapon range', () => {
        // Retail reads type->GuardRange and only falls back to the weapons when it is 0.
        expect(armed(3, 5).computeGuardScanRange()).toBe(6);
    });

    test('the longer of the two weapon slots is doubled, not just the selected one', () => {
        expect(armed(0, 4, 7).computeGuardScanRange()).toBe(14);
    });

    test('the doubled range is capped at 4096 leptons, which is 16 tiles', () => {
        expect(armed(0, 10).computeGuardScanRange()).toBe(16);
        expect(armed(30, 5).computeGuardScanRange()).toBe(16);
    });
});

// A unit standing still, shot from a distance, with nothing else queued.
function victimScenario(ownerIsAi: boolean, sight: number, weaponRange: number) {
    const weapon = {
        range: weaponRange,
        minRange: 0,
        rules: { neverUse: false, drainWeapon: false, cellRangefinding: false, limboLaunch: false, range: weaponRange },
        projectileRules: { arcing: false, vertical: false, subjectToElevation: false, isAntiAir: false },
        warhead: { rules: { verses: new Map(), temporal: false, ivanBomb: false } },
        targeting: { canTarget: () => true },
    };
    const victim: any = {
        name: 'MTNK',
        tile: { rx: 0, ry: 0, z: 0 },
        position: { tileElevation: 0, worldPosition: worldPos(0) },
        sight,
        owner: { isAi: ownerIsAi, isNeutral: false, isCombatant: () => true, hasThreatNode: true },
        rules: {
            // Retail ThreatCoefficients @0x70CD10 reads the five weights from
            // the shooter's own type (TechnoTypeClass+0x2C8..+0x2E8) while its
            // house carries the threat-node flag (HouseClass+0x1FB). Only the
            // special-threat term is live here.
            threatCoefficients: {
                targetEffectiveness: 0, targetSpecialThreat: 1, myEffectiveness: 0,
                targetStrength: 0, targetDistance: 0,
            },
            canRetaliate: true, canPassiveAquire: true, opportunityFire: true, harvester: false,
            armor: undefined, vhpScan: VhpScan.None, distributedFire: false, movementZone: undefined,
            detectDisguise: false, deployFire: false, airstrikeTeamType: undefined, needsEngineer: false,
            airRangeBonus: 0,
        },
        primaryWeapon: weapon,
        secondaryWeapon: undefined,
        getFoundation: () => ({ width: 1, height: 1 }),
        isUnit: () => true, isBuilding: () => false, isInfantry: () => false, isVehicle: () => true,
        isAircraft: () => false, isTechno: () => true, isOverlay: () => false,
        unitOrderTrait: {
            hasTasks: () => false,
            getTasks: () => [],
            getCurrentTask: () => undefined,
            addTask: () => undefined,
        },
    };
    return victim;
}

// Leptons per tile is 256; distance2 measures centre to centre in leptons.
const attackerAt = (tiles: number): any => ({
    name: 'MTNK',
    tile: { rx: tiles, ry: 0, z: 0 },
    position: { tileElevation: 0, worldPosition: worldPos(256 * tiles) },
    owner: { isNeutral: false, isAi: false },
    rules: {
        civilian: false, insignificant: false, threatPosed: 10, specialThreatValue: 0,
        harvester: false, missileSpawn: false, armor: undefined, airRangeBonus: 0,
    },
    healthTrait: { health: 100, maxHitPoints: 100, getHitPoints: () => 100 },
    getFoundation: () => ({ width: 1, height: 1 }),
    isUnit: () => true, isBuilding: () => false, isInfantry: () => false, isVehicle: () => true,
    isAircraft: () => false, isTechno: () => true, isOverlay: () => false,
});

const world = (): any => ({
    areFriendly: () => false,
    isValidTarget: () => true,
    createTarget: (obj: any, tile: any) => ({ obj, tile }),
    // An empty map for the passive scan that runs in the same tick.
    map: { technosByTile: { queryRange: () => [] } },
    rules: {
        // The constructor's mission controls: every mission Retaliate=yes, so
        // the answer is decided by distance and threat alone (5.4zf).
        missionControl: () => new MissionControlRules(),
        elevationModel: { getBonus: () => 0, bonusCap: 0 },
        general: {
            threatPerOccupant: 10,
            normalTargetingDelay: 27,
            guardAreaTargetingDelay: 36,
            paradrop: { paradropPlane: 'PDPLANE' },
        },
    },
});

const retaliatesFrom = (ownerIsAi: boolean, distance: number): boolean => {
    const trait = new AttackTrait({} as any, tileOccupation);
    const victim = victimScenario(ownerIsAi, 8, 5);
    const attacker = attackerAt(distance);
    trait[NotifyDamage.onDamage](victim, world(), 10, { obj: attacker, weapon: { warhead: { rules: {} } } });
    return (trait as any).retaliateTarget === attacker;
};

describe('AC-3 AC-4 AC-5 how far a unit answers its attacker — retail ReceiveDamage @0x701900', () => {
    test('a human-controlled unit answers an attacker within Sight + 0.5 tiles', () => {
        expect(retaliatesFrom(false, 4)).toBe(true);
        expect(retaliatesFrom(false, 8)).toBe(true);
    });

    test('a human-controlled unit gives up past Sight + 0.5 tiles', () => {
        expect(retaliatesFrom(false, 9)).toBe(false);
        expect(retaliatesFrom(false, 16)).toBe(false);
    });

    test('an AI-owned unit answers from any distance — retail applies the Sight cut-off only to a house that IsControlledByHuman @0x50B730', () => {
        expect(retaliatesFrom(true, 9)).toBe(true);
        expect(retaliatesFrom(true, 16)).toBe(true);
        expect(retaliatesFrom(true, 40)).toBe(true);
    });

    test('an attacker inside weapon range is answered whatever the Sight says', () => {
        const trait = new AttackTrait({} as any, tileOccupation);
        // Sight 1 is shorter than the 5-tile weapon: retail's IsCloseEnough branch
        // still lets the shot be answered.
        const victim = victimScenario(false, 1, 5);
        const attacker = attackerAt(4);
        trait[NotifyDamage.onDamage](victim, world(), 10, { obj: attacker, weapon: { warhead: { rules: {} } } });
        expect((trait as any).retaliateTarget).toBe(attacker);
    });
});

// A unit under an order: retail ReceiveDamage @0x701900 answers a hit that
// passes CanRetaliate @0x7087C0 with Override_Mission(Attack, attacker) (vtable
// +0x1F4): the running mission is suspended, the attack runs as a full one
// (approach included), and Restore_Mission picks the order up afterwards.
// CanRetaliate tests the current mission's `Retaliate=` for every house (out/
// TechnoClass_ValidateAttackTarget_0x7087C0.c:24-25): a move passes it, a
// harvest or a hunt does not.
describe('AC-7 AC-8 AC-9 an AI unit on an order answers its attacker and then resumes the order', () => {
    // The unit's real order queue, holding a running move the way MoveOrder leaves it.
    const orderedVictim = (ownerIsAi: boolean) => {
        const victim = victimScenario(ownerIsAi, 8, 5);
        victim.rules.movementZone = 0;
        victim.moveTrait = { isDisabled: () => false };
        const orders = new UnitOrderTrait(victim);
        const destination = { rx: -20, ry: 0 };
        const move = new MoveTask({} as any, destination, false, { closeEnoughTiles: 2 });
        move.status = TaskStatus.Running;
        orders.addTask(move);
        victim.unitOrderTrait = orders;
        return { victim, orders, move, destination };
    };

    // createAttackTask is stubbed so the test reads the options the
    // retaliation was queued with, not AttackTask's own pathing.
    // The record is an AttackTask by prototype, so UnitOrderTrait.canResume
    // treats it as the real thing once it runs.
    class RecordingAttackTrait extends AttackTrait {
        public createAttackTask(game: any, target: any, tile: any, weapon: any, options: any): any {
            const record = Object.create(AttackTask.prototype);
            return Object.assign(record, {
                marker: 'attack', target, options, status: TaskStatus.NotStarted, children: [], cancellable: true,
                cancel() {
                    if (this.status === TaskStatus.Running) this.status = TaskStatus.Cancelling;
                },
                duplicate: () => this.createAttackTask(game, target, tile, weapon, options),
            });
        }
    }

    const hitWhileMoving = (ownerIsAi: boolean, distance: number) => {
        const scene = orderedVictim(ownerIsAi);
        const trait = new RecordingAttackTrait({} as any, tileOccupation);
        const attacker = attackerAt(distance);
        trait[NotifyDamage.onDamage](scene.victim, world(), 10, { obj: attacker, weapon: { warhead: { rules: {} } } });
        trait[NotifyTick.onTick](scene.victim, world());
        return { ...scene, trait, attacker, tasks: scene.orders.getTasks() };
    };

    test('the move is suspended and a full attack on the attacker runs next, free to approach and turn', () => {
        const { tasks, move, attacker, trait } = hitWhileMoving(true, 12);
        expect(move.isCancelling()).toBe(true);
        expect(tasks[1]?.marker).toBe('attack');
        expect(tasks[1].target).toBe(attacker);
        expect(tasks[1].options.holdGround).toBe(false);
        expect(tasks[1].options.disallowTurning).toBe(false);
        expect((trait as any).opportunityFireTask).toBeUndefined();
    });

    test('after the attack the same move order resumes, to the same destination', () => {
        const { tasks, destination } = hitWhileMoving(true, 12);
        expect(tasks).toHaveLength(3);
        expect(tasks[2]).toBeInstanceOf(MoveTask);
        expect(tasks[2].targetTile).toBe(destination);
        expect(tasks[2].isRunning()).toBe(false);
    });

    test('once the answer runs, a further hit from the same attacker does not suspend it again', () => {
        const scene = hitWhileMoving(true, 12);
        const queue = (scene.orders as any).tasks;
        // The move has finished its step and left the queue; the answer runs.
        queue.shift();
        const attack = queue[0];
        attack.status = TaskStatus.Running;
        scene.trait[NotifyDamage.onDamage](scene.victim, world(), 10, { obj: scene.attacker, weapon: { warhead: { rules: {} } } });
        scene.trait[NotifyTick.onTick](scene.victim, world());
        const tasks = scene.orders.getTasks();
        expect(tasks).toHaveLength(2);
        expect(tasks[0]).toBe(attack);
        expect(tasks[1]).toBeInstanceOf(MoveTask);
    });

    // What runs once the cancelled task has finished its step.
    const live = (orders: UnitOrderTrait) => orders.getTasks().filter((task: any) => !task.isCancelling());
    // The cancelled front task finishes; the next one starts and takes its target.
    const advance = (orders: UnitOrderTrait, trait: AttackTrait) => {
        const queue = (orders as any).tasks;
        while (queue[0]?.isCancelling()) queue.shift();
        queue[0].status = TaskStatus.Running;
        (trait as any).currentTarget = { obj: queue[0].target };
    };
    const hitBy = (scene: any, attacker: any) => {
        scene.trait[NotifyDamage.onDamage](scene.victim, world(), 10, { obj: attacker, weapon: { warhead: { rules: {} } } });
        scene.trait[NotifyTick.onTick](scene.victim, world());
    };

    // Retail FootClass::Override_Mission 0x4D8F40 (gamemd.exe.c:180616) and
    // TechnoClass 0x7013A0 (:635091) overwrite the one saved order: a second
    // override saves Attack(Y) and the original Move is gone.
    test('a second attacker overrides the answer: the queue is [attack Z, resumed attack Y], the Move is gone', () => {
        const scene = hitWhileMoving(true, 12);
        const y = scene.attacker;
        advance(scene.orders, scene.trait);
        const z = attackerAt(12);
        hitBy(scene, z);
        const tasks = live(scene.orders) as any[];
        expect(tasks).toHaveLength(2);
        expect(tasks[0].target).toBe(z);
        expect(tasks[1].target).toBe(y);
        expect(tasks[1].status).toBe(TaskStatus.NotStarted);
        expect(scene.orders.getTasks().some((task) => task instanceof MoveTask)).toBe(false);
    });

    test('equal-threat attackers hitting in turn keep the queue bounded', () => {
        const scene = hitWhileMoving(true, 12);
        const attackers = [scene.attacker, attackerAt(12)];
        for (let round = 1; round <= 10; round++) {
            advance(scene.orders, scene.trait);
            hitBy(scene, attackers[round % 2]);
            expect(live(scene.orders)).toHaveLength(2);
            expect(scene.orders.getTasks().length).toBeLessThanOrEqual(3);
        }
    });

    test('an AI unit on an Attack order on T, hit by Y, attacks Y and then resumes the attack on T', () => {
        const victim = victimScenario(true, 8, 5);
        victim.rules.movementZone = 0;
        victim.moveTrait = { isDisabled: () => false };
        const orders = new UnitOrderTrait(victim);
        victim.unitOrderTrait = orders;
        const trait = new RecordingAttackTrait({} as any, tileOccupation);
        const t = attackerAt(6);
        const attackT = trait.createAttackTask({}, t, t.tile, victim.primaryWeapon, {});
        attackT.status = TaskStatus.Running;
        orders.addTask(attackT);
        (trait as any).currentTarget = { obj: t };
        const y = attackerAt(12);
        hitBy({ trait, victim }, y);
        const tasks = orders.getTasks() as any[];
        expect(attackT.isCancelling()).toBe(true);
        expect(tasks).toHaveLength(3);
        expect(tasks[1].target).toBe(y);
        expect(tasks[1].options.holdGround).toBe(false);
        expect(tasks[2].target).toBe(t);
        expect(tasks[2].status).toBe(TaskStatus.NotStarted);
    });

    test('a human-controlled unit on the move keeps its order; the answer, if any, is opportunity fire', () => {
        const { tasks, move, trait } = hitWhileMoving(false, 4);
        expect(move.isCancelling()).toBe(false);
        expect(tasks).toEqual([move]);
        expect((trait as any).opportunityFireTask?.marker).toBe('attack');
    });
});
