import { describe, expect, test } from 'bun:test';
// AttackTrait sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { CombatDamageRules } from '@/game/rules/CombatDamageRules';
import { IqRules } from '@/game/rules/IqRules';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { AiDifficulty } from '@/game/gameopts/GameOpts';
import { VeteranAbility } from '@/game/gameobject/unit/VeteranAbility';
import { RangeHelper } from '@/game/gameobject/unit/RangeHelper';
import { shouldAutoCrush, shouldTryAutoCrush, isAutoCrushingOn } from '@/game/gameobject/unit/crush';
import { AutoCrushTrait } from '@/game/gameobject/trait/AutoCrushTrait';
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { DockTrait } from '@/game/gameobject/trait/DockTrait';
import { DockableTrait } from '@/game/gameobject/trait/DockableTrait';
import { NotifyDamage } from '@/game/gameobject/trait/interface/NotifyDamage';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { MoveTargetTask } from '@/game/gameobject/task/move/MoveTargetTask';
import { GatherOreTask } from '@/game/gameobject/task/harvester/GatherOreTask';
import { WaitTicksTask } from '@/game/gameobject/task/system/WaitTicksTask';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { Vector3 } from '@/game/math/Vector3';

// Task 5.4f yr-auto-crush. Retail UnitClass::ReceiveDamage 0x737C90 calls
// UnitClass::ShouldCrashIt 0x7438F0 at 0x738583 (RA2YR_ReSource gamemd.exe.c:
// 678823-678834, 686560-686591) for a damaged vehicle that survived, has no
// Team, is not tethered (+0x418), is not allied with the attacker and whose
// house is not human-controlled (HouseClass::IsControlledByHuman 0x50B730).
// When the decision holds it calls SetDestination(attacker, 1) and
// QueueMission(Move): the vehicle drives at the attacker. The same
// ReceiveDamage has already made the attacker its target (TechnoClass::
// ReceiveDamage 0x701900, Override_Mission(Attack, attacker)) when
// ValidateAttackTarget 0x7087C0 passes it (c:635985; it reads the mission's
// `Retaliate=`, and stock [Harvest], [Hunt], [Sleep] say no), and the unit's
// per-frame firing 0x736DF0 has no mission gate, so it shoots on the way.

/** Verbatim keys from kflow/sources/gamemd-decompile/cache/rulesmd.ini. */
const COMBAT_DAMAGE_INI = `
[CombatDamage]
Crush=1.8               ; if this close (cells) to crushable target, then crush instead of firing upon it (computer only)
PlayerAutoCrush=no      ; Will player controlled units automatically try to crush enemy infantry?
PlayerScatter=no        ; Will player units scatter, of their own accord, from threats and damage?
`;
const IQ_INI = `
[IQ]
MaxIQLevels=5           ; the maximum number of discrete IQ levels
AutoCrush=2             ; automatically try to crush antogonists if possible
`;
const TYPES_INI = `
[HTNK]
Name=Rhino Heavy Tank
Strength=400
Crusher=yes

[HARV]
Name=War Miner
Strength=1000
Crusher=yes
Harvester=yes
AutoCrush=yes

[CMIN]
Name=Chrono Miner
Strength=1000
Crusher=yes
Harvester=yes
AutoCrush=yes
`;

const section = (ini: string, name: string) => new IniFile(ini).getSection(name) as any;

describe('AC-1: [CombatDamage] Crush is held as trunc(value x 256) leptons', () => {
    test('AC-1: the stock Crush=1.8 reads as 460 leptons', () => {
        expect(new CombatDamageRules().readIni(section(COMBAT_DAMAGE_INI, 'CombatDamage')).crush).toBe(460);
    });
    test('AC-1: a [CombatDamage] with no Crush key keeps the constructor value 384 (1.5 cells)', () => {
        expect(new CombatDamageRules().readIni(section('[CombatDamage]\nC4Delay=0.03\n', 'CombatDamage')).crush).toBe(384);
    });
});

describe('AC-2: the auto-crush keys are read', () => {
    test('AC-2: PlayerAutoCrush is false by default and for the stock no', () => {
        expect(new CombatDamageRules().readIni(section('[CombatDamage]\nC4Delay=0.03\n', 'CombatDamage')).playerAutoCrush).toBe(false);
        expect(new CombatDamageRules().readIni(section(COMBAT_DAMAGE_INI, 'CombatDamage')).playerAutoCrush).toBe(false);
        expect(new CombatDamageRules().readIni(section('[CombatDamage]\nPlayerAutoCrush=yes\n', 'CombatDamage')).playerAutoCrush).toBe(true);
    });
    test('AC-2: [IQ] AutoCrush defaults to 2 and reads its value', () => {
        expect(new IqRules().autoCrush).toBe(2);
        expect(new IqRules().readIni(section('[IQ]\nMaxIQLevels=5\n', 'IQ')).autoCrush).toBe(2);
        expect(new IqRules().readIni(section(IQ_INI, 'IQ')).autoCrush).toBe(2);
        expect(new IqRules().readIni(section('[IQ]\nAutoCrush=4\n', 'IQ')).autoCrush).toBe(4);
    });
    test('AC-2: the per-type AutoCrush is true for stock HARV and CMIN, false where the type leaves it out', () => {
        const type = (name: string) => new TechnoRules(ObjectType.Vehicle, section(TYPES_INI, name), 0, {});
        expect(type('HARV').autoCrush).toBe(true);
        expect(type('CMIN').autoCrush).toBe(true);
        expect(type('HTNK').autoCrush).toBe(false);
    });
});

// ---------------------------------------------------------------------------
// Fixtures for the predicate and the trait.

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
const HUMAN = house('Human', { isAi: false, iq: 0, aiDifficulty: undefined });
const THIRD = house('Third');

function world(extra: { allied?: [any, any][]; playerAutoCrush?: boolean } = {}): any {
    const allied = (a: any, b: any) => a === b ||
        (extra.allied ?? []).some(([p, q]) => (p === a && q === b) || (p === b && q === a));
    return {
        areFriendly: (a: any, b: any) => allied(a.owner, b.owner),
        alliances: { areAllied: (a: any, b: any) => allied(a, b) },
        isValidTarget: () => true,
        map: { tileOccupation: {} },
        rules: {
            combatDamage: { crush: CRUSH, playerAutoCrush: !!extra.playerAutoCrush },
            iq: { autoCrush: 2 },
            general: { harvesterLoadRate: 2, harvesterDumpRate: 0.016, tiberiumShortScan: 6, tiberiumLongScan: 32 },
        },
    };
}

/** A damaged vehicle at leptons (x, z), height h. */
function vehicle(owner: any, x = 0, z = 0, h = 0, rules: any = {}): any {
    const unit: any = {
        name: 'HTNK',
        owner,
        crusher: true,
        rules: { crusher: true, autoCrush: false, movementZone: undefined, canPassiveAquire: false, ...rules },
        tile: { rx: Math.floor(x / LEPTONS), ry: Math.floor(z / LEPTONS), z: 0 },
        onBridge: false,
        position: { worldPosition: new Vector3(x, h, z) },
        healthTrait: { getHitPoints: () => 200, health: 50 },
        moveTrait: { isDisabled: () => false, isIdle: () => true },
        isTechno: () => true, isUnit: () => true, isVehicle: () => true, isInfantry: () => false,
        isBuilding: () => false, isAircraft: () => false,
        isSpawned: true,
        resetGuardModeToIdle: () => {},
    };
    unit.unitOrderTrait = new UnitOrderTrait(unit);
    return unit;
}

/** An infantryman (the attacker / crush target) at leptons (x, z), height h. */
function infantry(owner: any, x: number, z = 0, h = 0, rules: any = {}): any {
    return {
        name: 'E1',
        owner,
        rules: { crushable: true, ...rules },
        tile: { rx: Math.floor(x / LEPTONS), ry: Math.floor(z / LEPTONS), z: 0 },
        onBridge: false,
        position: { worldPosition: new Vector3(x, h, z) },
        moveTrait: { isIdle: () => true, currentWaypoint: undefined },
        isTechno: () => true, isUnit: () => true, isVehicle: () => false, isInfantry: () => true,
        isBuilding: () => false, isAircraft: () => false,
    };
}

const range = new RangeHelper({} as any);
const decide = (unit: any, target: any, game = world()) => shouldAutoCrush(unit, target, game, range);

describe('AC-3: no crusher, no auto-crush', () => {
    test('AC-3: a unit with Crusher=no and no CRUSHER ability returns false', () => {
        const unit = vehicle(AI);
        unit.crusher = false;
        unit.rules.crusher = false;
        expect(decide(unit, infantry(ENEMY, 128))).toBe(false);
    });
    test('AC-3: Crusher=yes alone passes', () => {
        expect(decide(vehicle(AI), infantry(ENEMY, 128))).toBe(true);
    });
    test('AC-3: the CRUSHER veteran ability alone passes', () => {
        const unit = vehicle(AI);
        unit.crusher = false;
        unit.rules.crusher = false;
        unit.veteranTrait = { hasVeteranAbility: (a: VeteranAbility) => a === VeteranAbility.CRUSHER };
        expect(decide(unit, infantry(ENEMY, 128))).toBe(true);
    });
});

describe('AC-4: the crush predicate must accept the target', () => {
    test('AC-4: a Crushable=no target returns false', () => {
        expect(decide(vehicle(AI), infantry(ENEMY, 128, 0, 0, { crushable: false }))).toBe(false);
    });
    test('AC-4: an allied target returns false', () => {
        expect(decide(vehicle(AI), infantry(ENEMY, 128), world({ allied: [[AI, ENEMY]] }))).toBe(false);
    });
});

describe('AC-5/AC-6: the truncated 3D lepton distance against Crush', () => {
    test('AC-5: a target exactly Crush leptons away passes', () => {
        expect(decide(vehicle(AI), infantry(ENEMY, CRUSH))).toBe(true);
    });
    test('AC-5: the fraction is truncated, as Math::RoundToInt (_ftol) does', () => {
        expect(decide(vehicle(AI), infantry(ENEMY, CRUSH + 0.9))).toBe(true);
    });
    test('AC-6: a target Crush + 1 leptons away fails', () => {
        expect(decide(vehicle(AI), infantry(ENEMY, CRUSH + 1))).toBe(false);
    });
    test('AC-6: the height counts - 400 across and 300 up is 500 leptons, out of reach', () => {
        expect(decide(vehicle(AI), infantry(ENEMY, 400, 0, 300))).toBe(false);
        expect(decide(vehicle(AI), infantry(ENEMY, 400, 0, 0))).toBe(true);
    });
});

describe('AC-7: an Easy house never auto-crushes', () => {
    test('AC-7: aiDifficulty Easy returns false', () => {
        expect(decide(vehicle(house('Easy', { aiDifficulty: AiDifficulty.Easy })), infantry(ENEMY, 128))).toBe(false);
    });
    test('AC-7: Medium and Brutal pass', () => {
        expect(decide(vehicle(house('Medium', { aiDifficulty: AiDifficulty.Medium })), infantry(ENEMY, 128))).toBe(true);
        expect(decide(vehicle(house('Brutal', { aiDifficulty: AiDifficulty.Brutal })), infantry(ENEMY, 128))).toBe(true);
    });
});

describe('AC-8: a computer house needs [IQ] AutoCrush', () => {
    test('AC-8: IQ 1 is below AutoCrush=2 and returns false', () => {
        expect(decide(vehicle(house('Dim', { iq: 1 })), infantry(ENEMY, 128))).toBe(false);
    });
    test('AC-8: IQ 2 equals AutoCrush=2 and passes', () => {
        expect(decide(vehicle(house('Bright', { iq: 2 })), infantry(ENEMY, 128))).toBe(true);
    });
});

describe('SPEC-CRUSH-23: the human branch of the decision (unreachable from the one call)', () => {
    test('a human crusher without PlayerAutoCrush or the type AutoCrush returns false', () => {
        expect(decide(vehicle(HUMAN), infantry(ENEMY, 128))).toBe(false);
    });
    test('a human crusher with the type AutoCrush passes, the IQ test skipped', () => {
        expect(decide(vehicle(HUMAN, 0, 0, 0, { autoCrush: true }), infantry(ENEMY, 128))).toBe(true);
    });
    test('a human crusher with PlayerAutoCrush=yes passes', () => {
        expect(decide(vehicle(HUMAN), infantry(ENEMY, 128), world({ playerAutoCrush: true }))).toBe(true);
    });
});

describe('AC-9: a target disguised as the owner is not driven at', () => {
    const disguised = (as: any) => {
        const spy = infantry(ENEMY, 128);
        spy.disguiseTrait = { getDisguise: () => ({ rules: {}, owner: as }) };
        return spy;
    };
    test('AC-9: disguised as the crusher\'s own house returns false', () => {
        expect(decide(vehicle(AI), disguised(AI))).toBe(false);
    });
    test('AC-9: disguised as a house allied to the crusher returns false', () => {
        expect(decide(vehicle(AI), disguised(THIRD), world({ allied: [[AI, THIRD]] }))).toBe(false);
    });
    test('AC-9: disguised as an unrelated house passes', () => {
        expect(decide(vehicle(AI), disguised(THIRD))).toBe(true);
    });
    test('AC-9: a disguise the owner has detected passes', () => {
        const owner = house('Seer', { sharedDetectDisguiseTrait: { has: () => true } });
        expect(decide(vehicle(owner), disguised(owner))).toBe(true);
    });
});

// ---------------------------------------------------------------------------
// The caller and the order.

const hit = (unit: any, attacker: any, game = world()) =>
    new AutoCrushTrait()[NotifyDamage.onDamage](unit, game, 10, { obj: attacker, player: attacker.owner, weapon: {} });

/**
 * An AI harvester docked at a refinery through the real DockTrait, with a
 * cancellable running task standing for the unload (ReturnOreTask and its
 * wait are both cancellable).
 */
function dockedHarvester(): { harv: any; unload: WaitTicksTask; refinery: any } {
    const harv = vehicle(AI, 0, 0, 0, { harvester: true, autoCrush: true });
    harv.harvesterTrait = {};
    const dockable = new DockableTrait();
    harv.traits = { find: (type: any) => (type === DockableTrait ? dockable : undefined), get: () => dockable };
    const refinery: any = { name: 'NAREFN', isSpawned: true };
    refinery.dockTrait = new DockTrait(refinery, {} as any, 1, [{ x: 0, z: 0 }]);
    refinery.dockTrait.dockUnitAt(harv, 0);
    const unload = new WaitTicksTask(100);
    unload.status = TaskStatus.Running;
    harv.unitOrderTrait.addTask(unload);
    return { harv, unload, refinery };
}

const kinds = (unit: any) => unit.unitOrderTrait.getTasks().map((t: any) => t.constructor);
const firstLive = (unit: any) => unit.unitOrderTrait.getTasks().find((t: any) => !t.isCancelling());

describe('AC-10: a damaged AI vehicle drives at an attacker it can crush', () => {
    test('AC-10: an idle AI Rhino hit by a GI one cell away gets a MoveTargetTask on that GI', () => {
        const rhino = vehicle(AI);
        const gi = infantry(ENEMY, LEPTONS);
        hit(rhino, gi);
        expect(kinds(rhino)).toEqual([MoveTargetTask]);
        expect(rhino.unitOrderTrait.getTasks()[0].getTargetLinesConfig(rhino).target).toBe(gi);
        expect(isAutoCrushingOn(rhino, gi)).toBe(true);
    });
    test('AC-10: a busy Rhino drops its order - the running task cancels, a queued one goes, the move is first', () => {
        const rhino = vehicle(AI);
        const running = new WaitTicksTask(100);
        running.status = TaskStatus.Running;
        const queued = new WaitTicksTask(100);
        rhino.unitOrderTrait.addTasks(running, queued);
        const gi = infantry(ENEMY, LEPTONS);
        hit(rhino, gi);
        expect(kinds(rhino)).toEqual([WaitTicksTask, MoveTargetTask]);
        expect(running.status).toBe(TaskStatus.Cancelling);
        expect(firstLive(rhino)).toBeInstanceOf(MoveTargetTask);
        expect(isAutoCrushingOn(rhino, gi)).toBe(true);
    });
    test('AC-10: a second hit from the same attacker does not stack a second move', () => {
        const rhino = vehicle(AI);
        const gi = infantry(ENEMY, LEPTONS);
        hit(rhino, gi);
        const first = rhino.unitOrderTrait.getTasks()[0];
        hit(rhino, gi);
        expect(rhino.unitOrderTrait.getTasks()).toEqual([first]);
    });
    test('AC-10: an allied attacker gets no order', () => {
        const rhino = vehicle(AI);
        hit(rhino, infantry(ENEMY, LEPTONS), world({ allied: [[AI, ENEMY]] }));
        expect(kinds(rhino)).toEqual([]);
    });
    test('AC-10: an attacker three cells away gets no order', () => {
        const rhino = vehicle(AI);
        hit(rhino, infantry(ENEMY, 3 * LEPTONS));
        expect(kinds(rhino)).toEqual([]);
    });
    test('AC-10: a vehicle the hit killed gets no order', () => {
        const rhino = vehicle(AI);
        rhino.healthTrait = { getHitPoints: () => 0, health: 0 };
        hit(rhino, infantry(ENEMY, LEPTONS));
        expect(kinds(rhino)).toEqual([]);
    });
    test('AC-10: a vehicle held by a task that may not be cancelled (the tether) gets no order', () => {
        const rhino = vehicle(AI);
        const held = new WaitTicksTask(100).setCancellable(false);
        held.status = TaskStatus.Running;
        rhino.unitOrderTrait.addTask(held);
        hit(rhino, infantry(ENEMY, LEPTONS));
        expect(rhino.unitOrderTrait.getTasks()).toEqual([held]);
    });
    test('AC-10: a harvester docked at its refinery (the tether) keeps its unload', () => {
        const { harv, unload } = dockedHarvester();
        hit(harv, infantry(ENEMY, LEPTONS));
        expect(harv.unitOrderTrait.getTasks()).toEqual([unload]);
        expect(unload.status).toBe(TaskStatus.Running);
    });
    test('control: the same harvester off the dock gets the order', () => {
        const { harv, unload, refinery } = dockedHarvester();
        refinery.dockTrait.undockUnit(harv);
        hit(harv, infantry(ENEMY, LEPTONS));
        expect(unload.status).toBe(TaskStatus.Cancelling);
        expect(kinds(harv)).toEqual([WaitTicksTask, MoveTargetTask, GatherOreTask]);
    });
    test('control: a dock that left the map holds nobody', () => {
        const { harv, unload, refinery } = dockedHarvester();
        refinery.isSpawned = false;
        hit(harv, infantry(ENEMY, LEPTONS));
        expect(unload.status).toBe(TaskStatus.Cancelling);
    });
    test('the caller gate: no attacker, no order', () => {
        expect(shouldTryAutoCrush(vehicle(AI), undefined, world())).toBe(false);
    });
});

describe('AC-11: the attacker is shot on the move while the vehicle drives at it', () => {
    /** An AttackTrait whose weapon choice and task factory are stubbed, recording the attacks it makes. */
    function countingAttackTrait(): { trait: any; attacks: { target: any; options: any; task: any }[] } {
        const trait: any = new AttackTrait({} as any, {} as any);
        const attacks: { target: any; options: any; task: any }[] = [];
        trait.selectWeaponVersus = () => ({ warhead: { rules: {} } });
        trait.shouldRetaliate = () => true;
        trait.createAttackTask = (_game: any, target: any, _tile: any, _weapon: any, options: any) => {
            const task = new WaitTicksTask(1);
            attacks.push({ target, options, task });
            return task;
        };
        return { trait, attacks };
    }
    const killerOf = (attacker: any) => ({ obj: attacker, player: attacker.owner, weapon: { warhead: {} } });

    test('AC-11: the hit that starts the auto-crush is answered as opportunity fire beside the move', () => {
        const rhino = vehicle(AI);
        const { trait, attacks } = countingAttackTrait();
        const gi = infantry(ENEMY, LEPTONS);
        const game = world();
        // The trait order ObjectFactory builds: AttackTrait hears the hit first.
        trait[NotifyDamage.onDamage](rhino, game, 10, killerOf(gi));
        new AutoCrushTrait()[NotifyDamage.onDamage](rhino, game, 10, killerOf(gi));
        trait[NotifyTick.onTick](rhino, game);
        expect(attacks.map((a) => a.target)).toEqual([gi]);
        // Fire on the move: the shot holds no ground of its own and never turns the hull.
        expect(attacks[0].options).toMatchObject({ holdGround: true, disallowTurning: true });
        expect(trait.opportunityFireTask).toBe(attacks[0].task);
        expect(kinds(rhino)).toEqual([MoveTargetTask]);
        expect(isAutoCrushingOn(rhino, gi)).toBe(true);
    });
    test('AC-11: a later hit while the move runs is answered the same way, the move is not suspended', () => {
        const rhino = vehicle(AI);
        const { trait, attacks } = countingAttackTrait();
        const gi = infantry(ENEMY, LEPTONS);
        const game = world();
        hit(rhino, gi, game);
        const move = rhino.unitOrderTrait.getTasks()[0];
        // The move is under way: an order override (SPEC-TGT-27) looks at a running task.
        move.status = TaskStatus.Running;
        trait[NotifyDamage.onDamage](rhino, game, 10, killerOf(gi));
        expect(trait.retaliateTarget).toBe(gi);
        new AutoCrushTrait()[NotifyDamage.onDamage](rhino, game, 10, killerOf(gi));
        trait[NotifyTick.onTick](rhino, game);
        expect(attacks.map((a) => a.target)).toEqual([gi]);
        expect(trait.opportunityFireTask).toBe(attacks[0].task);
        expect(rhino.unitOrderTrait.getTasks()).toEqual([move]);
        expect(move.status).toBe(TaskStatus.Running);
    });
    test('AC-11: with passive acquire on, the answer still goes to the attacker being driven at', () => {
        const rhino = vehicle(AI, 0, 0, 0, { canPassiveAquire: true, opportunityFire: true });
        rhino.primaryWeapon = { rules: {} };
        const { trait, attacks } = countingAttackTrait();
        const scans: number[] = [];
        trait.scanForTarget = () => {
            scans.push(1);
            return {};
        };
        const gi = infantry(ENEMY, LEPTONS);
        const game = world();
        trait[NotifyDamage.onDamage](rhino, game, 10, killerOf(gi));
        new AutoCrushTrait()[NotifyDamage.onDamage](rhino, game, 10, killerOf(gi));
        trait[NotifyTick.onTick](rhino, game);
        expect(attacks.map((a) => a.target)).toEqual([gi]);
        // The held answer is the unit's target: no passive scan runs beside it.
        expect(scans).toEqual([]);
    });
    // Task 5.4zf flipped this control: retail decides on every hit
    // (UnitClass::ReceiveDamage 0x737C90). A hit from an attacker beyond Crush
    // fails ShouldCrashIt, and the Override_Mission(Attack) that
    // TechnoClass::ReceiveDamage 0x701900 made stands: the unit stops for a
    // full attack and the crush move is the saved order behind it.
    test('5.4zf: a different attacker beyond Crush suspends the running move for an attack on it', () => {
        const rhino = vehicle(AI);
        const { trait, attacks } = countingAttackTrait();
        rhino.attackTrait = trait;
        const gi = infantry(ENEMY, LEPTONS);
        const other = infantry(ENEMY, 5 * LEPTONS);
        hit(rhino, gi);
        const move = rhino.unitOrderTrait.getTasks()[0];
        move.status = TaskStatus.Running;
        trait[NotifyDamage.onDamage](rhino, world(), 10, killerOf(other));
        new AutoCrushTrait()[NotifyDamage.onDamage](rhino, world(), 10, killerOf(other));
        trait[NotifyTick.onTick](rhino, world());
        expect(attacks.map((a) => a.target)).toEqual([other]);
        expect(attacks[0].options).toMatchObject({ holdGround: false, disallowTurning: false });
        expect(trait.opportunityFireTask).toBeUndefined();
        expect(move.status).toBe(TaskStatus.Cancelling);
        const live = rhino.unitOrderTrait.getTasks().filter((t: any) => !t.isCancelling());
        expect(live[0]).toBe(attacks[0].task);
        expect(live[1]).toBeInstanceOf(MoveTargetTask);
        expect(live[1].getTargetLinesConfig(rhino).target).toBe(gi);
    });
    test('control: without the auto-crush move the same hit is answered as an order of its own', () => {
        const rhino = vehicle(AI);
        const { trait, attacks } = countingAttackTrait();
        const gi = infantry(ENEMY, LEPTONS);
        trait[NotifyDamage.onDamage](rhino, world(), 10, killerOf(gi));
        trait[NotifyTick.onTick](rhino, world());
        expect(attacks.map((a) => a.target)).toEqual([gi]);
        expect(trait.opportunityFireTask).toBeUndefined();
        expect(rhino.unitOrderTrait.getTasks()).toEqual([attacks[0].task]);
    });
});

describe('AC-12: a human-controlled vehicle never gets the order', () => {
    test('AC-12: a human Rhino hit by a GI one cell away keeps its queue', () => {
        const rhino = vehicle(HUMAN);
        hit(rhino, infantry(ENEMY, LEPTONS));
        expect(kinds(rhino)).toEqual([]);
    });
    test('AC-12: a human HARV with AutoCrush=yes and PlayerAutoCrush=yes keeps its queue', () => {
        const harv = vehicle(HUMAN, 0, 0, 0, { autoCrush: true, harvester: true });
        harv.harvesterTrait = {};
        hit(harv, infantry(ENEMY, LEPTONS), world({ playerAutoCrush: true }));
        expect(kinds(harv)).toEqual([]);
    });
});

describe('AC-13: a harvester goes back to gathering after the drive', () => {
    test('AC-13: an AI harvester gets [MoveTargetTask, GatherOreTask]', () => {
        const harv = vehicle(AI, 0, 0, 0, { harvester: true, autoCrush: true });
        harv.harvesterTrait = {};
        hit(harv, infantry(ENEMY, LEPTONS));
        expect(kinds(harv)).toEqual([MoveTargetTask, GatherOreTask]);
    });
    test('AC-13: a non-harvester gets the move alone', () => {
        const rhino = vehicle(AI);
        hit(rhino, infantry(ENEMY, LEPTONS));
        expect(kinds(rhino)).toEqual([MoveTargetTask]);
    });
});
