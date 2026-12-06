import { describe, expect, spyOn, test } from 'bun:test';
// AttackTrait sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { AiDifficulty } from '@/game/gameopts/GameOpts';
import { readMissionControls } from '@/game/rules/MissionControlRules';
import { Mission } from '@/game/type/Mission';
import { AUTO_CRUSH_TARGET, autoCrushTargetOf } from '@/game/gameobject/unit/crush';
import { AutoCrushTrait } from '@/game/gameobject/trait/AutoCrushTrait';
import { AttackState, AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { NotifyDamage } from '@/game/gameobject/trait/interface/NotifyDamage';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { AttackTask } from '@/game/gameobject/task/AttackTask';
import { HuntTask } from '@/game/gameobject/task/HuntTask';
import { MoveTargetTask } from '@/game/gameobject/task/move/MoveTargetTask';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { GatherOreTask } from '@/game/gameobject/task/harvester/GatherOreTask';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { Vector3 } from '@/game/math/Vector3';

// Task 5.4zf yr-auto-crush-per-hit. Retail UnitClass::ReceiveDamage 0x737C90
// decides the auto-crush on every hit: it first runs TechnoClass::ReceiveDamage
// 0x701900, whose ValidateAttackTarget 0x7087C0 (out/
// TechnoClass_ValidateAttackTarget_0x7087C0.c:24-25, gamemd.exe.asm:
// 1338133-1338137) tests the current mission's `Retaliate=` for every house and,
// when it passes, calls Override_Mission(Attack, attacker) (out/
// TechnoClass_ReceiveDamage_0x701900.c:568, :631). Then ShouldCrashIt 0x7438F0
// measures the attacker anew; when it holds, SetDestination(attacker) and
// QueueMission(Move) follow, when it fails the Attack stands and the crush move
// becomes the saved mission.

/** Verbatim mission sections of kflow/sources/gamemd-decompile/cache/rulesmd.ini that matter here. */
const MISSIONS_INI = `
[Sleep]
Recruitable=no
Zombie=yes
Retaliate=no
Scatter=no
Rate=1

[Attack]
Rate=.016
AARate=.016
Scatter=no

[Move]
Rate=.016

[Guard]
Rate=.030
AARate=.016

[Harvest]
Retaliate=no
Recruitable=no
Scatter=no
Rate=.016

[Hunt]
Recruitable=no
Retaliate=no
Rate=.016
`;
const CONTROLS = readMissionControls(new IniFile(MISSIONS_INI) as any);

const LEPTONS = 256;
const CRUSH = 460;

function house(name: string, extra: any = {}): any {
    return {
        name, isAi: true, isNeutral: false, iq: 5, aiDifficulty: AiDifficulty.Brutal,
        isCombatant: () => true,
        ...extra,
    };
}
const AI = house('AI');
const ENEMY = house('Enemy');

function world(): any {
    return {
        areFriendly: (a: any, b: any) => a.owner === b.owner,
        alliances: { areAllied: (a: any, b: any) => a === b },
        isValidTarget: (obj: any) => !obj.isDestroyed,
        createTarget: (obj: any, tile: any) => ({ obj, tile, getBridge: () => undefined }),
        map: { tileOccupation: {}, tiles: {} },
        rules: {
            combatDamage: { crush: CRUSH, playerAutoCrush: false },
            iq: { autoCrush: 2 },
            general: { harvesterLoadRate: 2, harvesterDumpRate: 0.016, tiberiumShortScan: 6, tiberiumLongScan: 32 },
            missionControl: (mission: Mission) => CONTROLS[mission],
        },
    };
}

const WEAPON = { rules: {}, warhead: { rules: {} }, hasBurstsLeft: () => false };

/**
 * An AttackTrait whose weapon choice, threat score and task factory are
 * stubbed; the gates of shouldRetaliate and the queue logic run for real.
 * `threat` scores an object for ThreatCoefficients (CanRetaliate's comparison).
 */
function attackTrait(threat: (target: any) => number = () => 1): any {
    const trait: any = new AttackTrait({} as any, {} as any);
    trait.selectWeaponVersus = () => WEAPON;
    trait.threatCoefficients = (_unit: any, target: any) => threat(target);
    trait.createAttackTask = (game: any, target: any, tile: any, weapon: any, options: any) => {
        // The real task with its firing stubbed: it stays on its target until a
        // test ends it. onStart and onEnd stay real, so the trait's attack
        // state and target move as they do in the game.
        const task: any = new AttackTask(game, game.createTarget(target, tile), weapon, options);
        task.onTick = () => false;
        return task;
    };
    return trait;
}

/** An AI Rhino at leptons (x, z), with its AttackTrait and AutoCrushTrait. */
function rhino(threat?: (target: any) => number, rules: any = {}): any {
    const unit: any = {
        name: 'HTNK',
        owner: AI,
        crusher: true,
        rules: {
            crusher: true, autoCrush: false, movementZone: undefined, canPassiveAquire: false,
            canRetaliate: true, detectDisguise: false, ...rules,
        },
        tile: { rx: 0, ry: 0, z: 0 },
        onBridge: false,
        position: { worldPosition: new Vector3(0, 0, 0) },
        healthTrait: { getHitPoints: () => 200, health: 50 },
        moveTrait: { isDisabled: () => false, isIdle: () => true, currentWaypoint: undefined },
        primaryWeapon: WEAPON,
        traits: { find: () => undefined, filter: () => [] },
        isTechno: () => true, isUnit: () => true, isVehicle: () => true, isInfantry: () => false,
        isBuilding: () => false, isAircraft: () => false,
        isSpawned: true,
        resetGuardModeToIdle: () => {},
    };
    unit.unitOrderTrait = new UnitOrderTrait(unit);
    unit.attackTrait = attackTrait(threat);
    unit.autoCrushTrait = new AutoCrushTrait();
    return unit;
}

/** An infantryman at x leptons east of the Rhino. */
function gi(x: number, name = 'E1'): any {
    return {
        name,
        owner: ENEMY,
        rules: { crushable: true, missileSpawn: false },
        tile: { rx: Math.floor(x / LEPTONS), ry: 0, z: 0 },
        onBridge: false,
        position: { worldPosition: new Vector3(x, 0, 0) },
        moveTrait: { isIdle: () => true, currentWaypoint: undefined },
        isDestroyed: false,
        isTechno: () => true, isUnit: () => true, isVehicle: () => false, isInfantry: () => true,
        isBuilding: () => false, isAircraft: () => false,
    };
}

/** A tank at x leptons east of the Rhino; Crushable=no, so never a crush target. */
function tank(x: number): any {
    return { ...gi(x, 'MTNK'), rules: { crushable: false, missileSpawn: false }, isVehicle: () => true, isInfantry: () => false };
}

const source = (attacker: any) => ({ obj: attacker, player: attacker.owner, weapon: WEAPON });

/** One hit through the two traits, in ObjectFactory's order: AttackTrait hears it first. */
function hit(unit: any, attacker: any, game: any): void {
    unit.attackTrait[NotifyDamage.onDamage](unit, game, 10, source(attacker));
    unit.autoCrushTrait[NotifyDamage.onDamage](unit, game, 10, source(attacker));
}
const tick = (unit: any, game: any) => unit.attackTrait[NotifyTick.onTick](unit, game);

const live = (unit: any) => unit.unitOrderTrait.getTasks().filter((t: any) => t.status !== TaskStatus.Cancelling);
const targetOf = (task: any) => (task instanceof AttackTask ? (task as any).target.obj : task.getTargetLinesConfig({}).target);

/**
 * A Rhino on a running crush move on `a`, answering `a` with opportunity fire
 * as the first hit leaves it (the 5.4f AC-11 state).
 */
function crushingOn(a: any, game: any, threat?: (target: any) => number): { unit: any; move: any } {
    const unit = rhino(threat);
    hit(unit, a, game);
    tick(unit, game);
    const move = unit.unitOrderTrait.getTasks()[0];
    expect(move).toBeInstanceOf(MoveTargetTask);
    // The move is under way; the opportunity fire on `a` holds `a` as the target.
    move.status = TaskStatus.Running;
    const trait = unit.attackTrait;
    expect(trait.opportunityFireTask).toBeInstanceOf(AttackTask);
    trait.opportunityFireTask.status = TaskStatus.Running;
    trait.attackState = AttackState.Firing;
    trait.currentTarget = game.createTarget(a, a.tile);
    return { unit, move };
}

describe('AC-3: a mission that states Retaliate=no refuses the answer', () => {
    const decide = (unit: any, attacker: any, game = world()) =>
        unit.attackTrait.shouldRetaliate(unit, game, 10, attacker, WEAPON.warhead);
    test('AC-3: a computer unit on a GatherOreTask ([Harvest] Retaliate=no) returns false', () => {
        const unit = rhino();
        unit.unitOrderTrait.addTask(new GatherOreTask(world(), undefined));
        expect(decide(unit, gi(3 * LEPTONS))).toBe(false);
    });
    test('AC-3: a computer unit on a HuntTask ([Hunt] Retaliate=no) returns false', () => {
        const unit = rhino();
        unit.unitOrderTrait.addTask(new HuntTask(world()));
        expect(decide(unit, gi(3 * LEPTONS))).toBe(false);
    });
    test('AC-3: a human unit on a GatherOreTask returns false too - the gate is for every house', () => {
        const unit = rhino();
        unit.owner = house('Human', { isAi: false, iq: 0, aiDifficulty: undefined });
        unit.unitOrderTrait.addTask(new GatherOreTask(world(), undefined));
        expect(decide(unit, gi(LEPTONS))).toBe(false);
    });
});

describe('AC-4: a mission that states Retaliate=yes leaves the decision to the other terms', () => {
    const decide = (unit: any, attacker: any, game = world()) =>
        unit.attackTrait.shouldRetaliate(unit, game, 10, attacker, WEAPON.warhead);
    test('AC-4: an idle unit (Guard) and a unit on a MoveTask (Move) return true', () => {
        const idle = rhino();
        expect(decide(idle, gi(3 * LEPTONS))).toBe(true);
        const moving = rhino();
        moving.unitOrderTrait.addTask(new MoveTask(world() as any, { rx: 5, ry: 0 } as any, false));
        expect(decide(moving, gi(3 * LEPTONS))).toBe(true);
    });
    test('AC-4: on Move, an allied attacker still returns false', () => {
        const unit = rhino();
        unit.unitOrderTrait.addTask(new MoveTask(world() as any, { rx: 5, ry: 0 } as any, false));
        const friend = gi(3 * LEPTONS);
        friend.owner = AI;
        expect(decide(unit, friend)).toBe(false);
    });
    test('AC-4: on Move, an attacker that scores below the current target returns false', () => {
        const a = gi(LEPTONS);
        const b = tank(4 * LEPTONS);
        const unit = rhino((target) => (target === b ? 1 : 5));
        unit.unitOrderTrait.addTask(new MoveTask(world() as any, { rx: 5, ry: 0 } as any, false));
        unit.attackTrait.currentTarget = { obj: a };
        expect(decide(unit, b)).toBe(false);
    });
});

describe('AC-5/AC-6/AC-7: a hit that fails the crush verdict and passes shouldRetaliate overrides the crush move', () => {
    test('AC-5: the next tick makes an AttackTask on B the first live task', () => {
        const game = world();
        const a = gi(LEPTONS);
        const b = tank(4 * LEPTONS);
        const { unit, move } = crushingOn(a, game);
        hit(unit, b, game);
        tick(unit, game);
        const [first] = live(unit);
        expect(first).toBeInstanceOf(AttackTask);
        expect(targetOf(first)).toBe(b);
        // The crush move is cancelled: it finishes its step and leaves the queue.
        expect(move.status).toBe(TaskStatus.Cancelling);
        expect(unit.unitOrderTrait.getTasks()[0]).toBe(move);
    });
    test('AC-6: the marked MoveTargetTask on A is queued second', () => {
        const game = world();
        const a = gi(LEPTONS);
        const b = tank(4 * LEPTONS);
        const { unit, move } = crushingOn(a, game);
        hit(unit, b, game);
        tick(unit, game);
        const [, second] = live(unit);
        expect(second).toBeInstanceOf(MoveTargetTask);
        expect(second).not.toBe(move);
        expect(second[AUTO_CRUSH_TARGET]).toBe(a);
        expect(targetOf(second)).toBe(a);
        expect(live(unit)).toHaveLength(2);
    });
    test('AC-7: when the attack ends, the live order is the marked crush move on A', () => {
        const game = world();
        const a = gi(LEPTONS);
        const b = tank(4 * LEPTONS);
        const { unit, move } = crushingOn(a, game);
        hit(unit, b, game);
        tick(unit, game);
        const [attack, resumed] = live(unit);
        // Stand-in lifecycles: the cancelled move finishes its step at once, the
        // attack runs until `attackOver`, the resumed move keeps going.
        let attackOver = false;
        move.onTick = () => true;
        move.onEnd = () => {};
        attack.onStart = () => {};
        attack.onTick = () => attackOver;
        attack.onEnd = () => {};
        resumed.onStart = () => {};
        resumed.onTick = () => false;
        unit.unitOrderTrait[NotifyTick.onTick](unit, game);
        expect(unit.unitOrderTrait.getTasks()).toEqual([attack, resumed]);
        expect(autoCrushTargetOf(unit)).toBeUndefined();
        attackOver = true;
        unit.unitOrderTrait[NotifyTick.onTick](unit, game);
        expect(unit.unitOrderTrait.getTasks()).toEqual([resumed]);
        expect(resumed.status).toBe(TaskStatus.Running);
        expect(autoCrushTargetOf(unit)).toBe(a);
    });
    test('AC-5: the dropped opportunity fire leaves no stale attack state behind', () => {
        const game = world();
        const a = gi(LEPTONS);
        const b = tank(4 * LEPTONS);
        const { unit } = crushingOn(a, game);
        const trait = unit.attackTrait;
        const answer = trait.opportunityFireTask;
        hit(unit, b, game);
        tick(unit, game);
        expect(trait.opportunityFireTask).toBeUndefined();
        expect(answer.status).toBe(TaskStatus.Cancelled);
        // The answer's onEnd ran: no Firing state and no hold on A, which would
        // otherwise read as an answer to A (isAnsweringOverride) and as the
        // target a further hit must outscore (canDropCurrentTarget).
        expect(trait.attackState).toBe(AttackState.Idle);
        expect(trait.currentTarget).toBeUndefined();
        expect(trait.isAnsweringHit()).toBe(false);
    });
    test('AC-5: a harvester keeps its GatherOreTask behind the resumed move', () => {
        const game = world();
        const a = gi(LEPTONS);
        const b = tank(4 * LEPTONS);
        const unit = rhino();
        unit.harvesterTrait = {};
        hit(unit, a, game);
        tick(unit, game);
        const move = unit.unitOrderTrait.getTasks()[0];
        move.status = TaskStatus.Running;
        hit(unit, b, game);
        tick(unit, game);
        expect(live(unit).map((t: any) => t.constructor)).toEqual([AttackTask, MoveTargetTask, GatherOreTask]);
    });
});

describe('AC-5/AC-6: a refused hit while the crush move still waits behind a cancelling task', () => {
    /**
     * An AI Rhino on a running MoveTask, hit by GI A inside Crush: the MoveTask
     * starts cancelling and the crush move on A waits behind it. Then Grizzly B
     * hits from beyond Crush before the crush move has started.
     */
    function waitingCrush(game: any): { unit: any; a: any; b: any; order: any; crush: any } {
        const a = gi(LEPTONS);
        const b = tank(4 * LEPTONS);
        const unit = rhino();
        const order: any = new MoveTask(game, { rx: 5, ry: 0 } as any, false);
        unit.unitOrderTrait.addTask(order);
        order.status = TaskStatus.Running;
        hit(unit, a, game);
        tick(unit, game);
        const [, crush] = unit.unitOrderTrait.getTasks();
        expect(order.status).toBe(TaskStatus.Cancelling);
        expect(crush).toBeInstanceOf(MoveTargetTask);
        expect(crush[AUTO_CRUSH_TARGET]).toBe(a);
        expect(crush.status).toBe(TaskStatus.NotStarted);
        // The opportunity fire answering A is under way, as in crushingOn.
        const trait = unit.attackTrait;
        expect(trait.opportunityFireTask).toBeInstanceOf(AttackTask);
        trait.opportunityFireTask.status = TaskStatus.Running;
        trait.attackState = AttackState.Firing;
        trait.currentTarget = game.createTarget(a, a.tile);
        hit(unit, b, game);
        // Stand-in lifecycles: the cancelled order finishes its step on the next
        // order tick, the crush move then starts and keeps going.
        order.onTick = () => true;
        order.onEnd = () => {};
        crush.onStart = () => {};
        crush.onTick = () => false;
        return { unit, a, b, order, crush };
    }
    test('AC-5: the answer to B waits while the crush move has not started', () => {
        const game = world();
        const { unit, b, order, crush } = waitingCrush(game);
        tick(unit, game);
        // Nothing is overridden yet: the cancelling order is still first.
        expect(unit.unitOrderTrait.getTasks()).toEqual([order, crush]);
        expect(unit.attackTrait.crushOverrideTarget).toBe(b);
        expect(unit.attackTrait.isAnsweringHit()).toBe(true);
    });
    test('AC-5/AC-6: once the crush move starts, an AttackTask on B is first and the marked crush move on A second', () => {
        const game = world();
        const { unit, a, b, crush } = waitingCrush(game);
        tick(unit, game);
        unit.unitOrderTrait[NotifyTick.onTick](unit, game);
        expect(unit.unitOrderTrait.getTasks()).toEqual([crush]);
        expect(crush.status).toBe(TaskStatus.Running);
        tick(unit, game);
        const [first, second] = live(unit);
        expect(first).toBeInstanceOf(AttackTask);
        expect(targetOf(first)).toBe(b);
        expect(second).toBeInstanceOf(MoveTargetTask);
        expect(second).not.toBe(crush);
        expect(second[AUTO_CRUSH_TARGET]).toBe(a);
        expect(live(unit)).toHaveLength(2);
        expect(crush.status).toBe(TaskStatus.Cancelling);
        expect(unit.attackTrait.crushOverrideTarget).toBeUndefined();
    });
    test('AC-5: B is destroyed while the answer waits - the hold ends with no answer', () => {
        const game = world();
        const { unit, b, order, crush } = waitingCrush(game);
        tick(unit, game);
        expect(unit.attackTrait.crushOverrideTarget).toBe(b);
        b.isDestroyed = true;
        tick(unit, game);
        expect(unit.unitOrderTrait.getTasks()).toEqual([order, crush]);
        expect(unit.attackTrait.crushOverrideTarget).toBeUndefined();
        expect(unit.attackTrait.crushOverrideMove).toBeUndefined();
        expect(unit.attackTrait.retaliateTarget).toBeUndefined();
    });
});

describe('AC-5: a refused hit whose override cannot run falls back to the ordinary answer', () => {
    test('AC-5: the crush move cannot be cancelled - B becomes the retaliate target', () => {
        const game = world();
        const a = gi(LEPTONS);
        const b = tank(4 * LEPTONS);
        const { unit, move } = crushingOn(a, game);
        move.setCancellable(false);
        hit(unit, b, game);
        tick(unit, game);
        expect(unit.unitOrderTrait.getTasks()).toEqual([move]);
        expect(move.status).toBe(TaskStatus.Running);
        expect(unit.attackTrait.crushOverrideTarget).toBeUndefined();
        expect(unit.attackTrait.retaliateTarget).toBe(b);
    });
    test('AC-5: the live order is no longer the crush move the hit found - B becomes the retaliate target', () => {
        const game = world();
        const a = gi(LEPTONS);
        const b = tank(4 * LEPTONS);
        const c = gi(2 * LEPTONS - 100, 'E1b');
        const { unit, move } = crushingOn(a, game);
        hit(unit, b, game);
        // Before the next tick GI C hits from inside Crush: the crush move on A
        // starts cancelling and a crush move on C replaces it.
        hit(unit, c, game);
        const [, other] = unit.unitOrderTrait.getTasks();
        expect(other[AUTO_CRUSH_TARGET]).toBe(c);
        tick(unit, game);
        // The crush move on C is not overridden for B on this tick.
        expect(unit.unitOrderTrait.getTasks()).toEqual([move, other]);
        expect(unit.attackTrait.crushOverrideTarget).toBeUndefined();
        expect(unit.attackTrait.retaliateTarget).toBe(b);
    });
    test('AC-5: the unit has no weapon against B - the hit is dropped', () => {
        const game = world();
        const a = gi(LEPTONS);
        const b = tank(4 * LEPTONS);
        const { unit, move } = crushingOn(a, game);
        hit(unit, b, game);
        unit.attackTrait.selectWeaponVersus = () => undefined;
        tick(unit, game);
        expect(unit.unitOrderTrait.getTasks()).toEqual([move]);
        expect(unit.attackTrait.crushOverrideTarget).toBeUndefined();
        expect(unit.attackTrait.retaliateTarget).toBeUndefined();
    });
});

describe('AC-8: a hit that fails shouldRetaliate leaves the crush move alone', () => {
    test('AC-8: B scores below the GI being answered - the move stays first and running', () => {
        const game = world();
        const a = gi(LEPTONS);
        const b = tank(4 * LEPTONS);
        const { unit, move } = crushingOn(a, game, (target) => (target === b ? 1 : 5));
        const answer = unit.attackTrait.opportunityFireTask;
        hit(unit, b, game);
        tick(unit, game);
        expect(unit.unitOrderTrait.getTasks()).toEqual([move]);
        expect(move.status).toBe(TaskStatus.Running);
        expect(unit.attackTrait.opportunityFireTask).toBe(answer);
        expect(unit.attackTrait.crushOverrideTarget).toBeUndefined();
    });
});

describe('AC-9/AC-10: the crush target hits again', () => {
    test('AC-9: from beyond Crush, the engine overrides with an AttackTask on A', () => {
        const game = world();
        const a = gi(LEPTONS);
        const { unit, move } = crushingOn(a, game);
        a.position.worldPosition = new Vector3(CRUSH + 1, 0, 0);
        hit(unit, a, game);
        tick(unit, game);
        const [first, second] = live(unit);
        expect(first).toBeInstanceOf(AttackTask);
        expect(targetOf(first)).toBe(a);
        expect(second).toBeInstanceOf(MoveTargetTask);
        expect(second[AUTO_CRUSH_TARGET]).toBe(a);
        expect(move.status).toBe(TaskStatus.Cancelling);
    });
    test('AC-10: from inside Crush, the move keeps running', () => {
        const game = world();
        const a = gi(LEPTONS);
        const { unit, move } = crushingOn(a, game);
        a.position.worldPosition = new Vector3(CRUSH, 0, 0);
        hit(unit, a, game);
        tick(unit, game);
        expect(unit.unitOrderTrait.getTasks()).toEqual([move]);
        expect(move.status).toBe(TaskStatus.Running);
        expect(autoCrushTargetOf(unit)).toBe(a);
    });
    test('control: a different attacker inside Crush gets a crush move of its own (the 5.4f order)', () => {
        const game = world();
        const a = gi(LEPTONS);
        const c = gi(2 * LEPTONS - 100, 'E1b');
        const { unit, move } = crushingOn(a, game);
        hit(unit, c, game);
        tick(unit, game);
        expect(move.status).toBe(TaskStatus.Cancelling);
        const [first] = live(unit);
        expect(first).toBeInstanceOf(MoveTargetTask);
        expect(first[AUTO_CRUSH_TARGET]).toBe(c);
    });
});

describe('AC-11: a resumed crush move whose target is destroyed ends in place', () => {
    test('AC-11: the crush move resumed after the attack on its destroyed attacker finishes on its first tick without moving', () => {
        const game = world();
        const a = gi(LEPTONS);
        const { unit, move } = crushingOn(a, game);
        // A hits again from beyond Crush: the override path queues the attack
        // on A first and the marked duplicate of the crush move second (AC-9).
        a.position.worldPosition = new Vector3(CRUSH + 1, 0, 0);
        hit(unit, a, game);
        tick(unit, game);
        const [attack, resumed] = live(unit);
        expect(attack).toBeInstanceOf(AttackTask);
        expect(targetOf(attack)).toBe(a);
        expect(resumed).toBeInstanceOf(MoveTargetTask);
        expect(resumed[AUTO_CRUSH_TARGET]).toBe(a);
        // Stand-in lifecycles for the cancelled move and the attack, which runs
        // until A is destroyed. The resumed move keeps its own.
        move.onTick = () => true;
        move.onEnd = () => {};
        attack.onStart = () => {};
        attack.onTick = () => !!a.isDestroyed;
        attack.onEnd = () => {};
        unit.unitOrderTrait[NotifyTick.onTick](unit, game);
        expect(unit.unitOrderTrait.getTasks()).toEqual([attack, resumed]);
        expect(resumed.status).toBe(TaskStatus.NotStarted);
        a.isDestroyed = true;
        // MoveTask.onStart plans the path (locomotor, target offset) and
        // MoveTask.onEnd closes the move: neither may run for this move.
        const onStart = spyOn(MoveTask.prototype, 'onStart').mockImplementation(() => {});
        const onEnd = spyOn(MoveTask.prototype, 'onEnd').mockImplementation(() => {});
        let calls: number[];
        try {
            unit.unitOrderTrait[NotifyTick.onTick](unit, game);
        }
        finally {
            calls = [onStart.mock.calls.length, onEnd.mock.calls.length];
            onStart.mockRestore();
            onEnd.mockRestore();
        }
        expect(resumed.status).toBe(TaskStatus.Finished);
        expect(unit.unitOrderTrait.getTasks()).toEqual([]);
        expect(calls).toEqual([0, 0]);
    });
    test('AC-11: the duplicate of an unmarked MoveTargetTask carries no mark', () => {
        const a = gi(LEPTONS);
        const plain = new MoveTargetTask(world(), a);
        const copy: any = plain.duplicate();
        expect(copy).toBeInstanceOf(MoveTargetTask);
        expect(copy[AUTO_CRUSH_TARGET]).toBeUndefined();
        expect(copy.getTargetLinesConfig({}).target).toBe(a);
    });
});

describe('AC-12/AC-13: a computer harvester on its ore, hit by a GI inside Crush', () => {
    function harvester(): any {
        const unit = rhino(undefined, { harvester: true, autoCrush: true });
        unit.name = 'HARV';
        unit.harvesterTrait = {};
        unit.unitOrderTrait.addTask(new GatherOreTask(world(), undefined));
        return unit;
    }
    test('AC-12: the crush move is queued', () => {
        const game = world();
        const unit = harvester();
        const a = gi(LEPTONS);
        hit(unit, a, game);
        tick(unit, game);
        expect(live(unit).map((t: any) => t.constructor)).toEqual([MoveTargetTask, GatherOreTask]);
        expect(autoCrushTargetOf(unit)).toBe(a);
    });
    test('AC-13: the AttackTrait records no retaliateTarget and no opportunity fire answer', () => {
        const game = world();
        const unit = harvester();
        const a = gi(LEPTONS);
        unit.attackTrait[NotifyDamage.onDamage](unit, game, 10, source(a));
        expect(unit.attackTrait.retaliateTarget).toBeUndefined();
        unit.autoCrushTrait[NotifyDamage.onDamage](unit, game, 10, source(a));
        tick(unit, game);
        expect(unit.attackTrait.retaliateTarget).toBeUndefined();
        expect(unit.attackTrait.opportunityFireTask).toBeUndefined();
        expect(unit.attackTrait.crushOverrideTarget).toBeUndefined();
    });
});
