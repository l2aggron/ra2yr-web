import { isWallObject } from "@/game/map/TileOccupation";
import { GameMath } from "@/game/math/GameMath";
import { MovementZone } from "@/game/type/MovementZone";
import { StanceType } from "@/game/gameobject/infantry/StanceType";
import { Coords } from "@/game/Coords";
import { VeteranAbility } from "@/game/gameobject/unit/VeteranAbility";
import { VeteranLevel } from "@/game/gameobject/unit/VeteranLevel";
import { AiDifficulty } from "@/game/gameopts/GameOpts";
import { TaskStatus } from "@/game/gameobject/task/system/TaskStatus";
import { DockableTrait } from "@/game/gameobject/trait/DockableTrait";
import { Mission } from "@/game/type/Mission";
import { HealthLevel } from "@/game/gameobject/unit/HealthLevel";

/**
 * Retail UnitClass::TryCrushCell (gamemd.exe 0x7416A0) skips a victim whose
 * DistSq2D from the crusher is >= 0x4000, i.e. 128 leptons - half a cell.
 */
export const CRUSH_RANGE_LEPTONS_SQ = 0x4000;

interface CrushRules {
    crushable?: boolean;
    omniCrusher?: boolean;
    omniCrushResistant?: boolean;
    deployedCrushable?: boolean;
    movementZone?: MovementZone;
}

interface CrushObject {
    rules: CrushRules;
    isTechno?(): boolean;
    isBuilding?(): boolean;
    isInfantry?(): boolean;
    stance?: StanceType;
    invulnerableTrait?: { isActive(): boolean };
    deployerTrait?: { isDeployedUncrushable(): boolean };
    magnetizedTrait?: { isActive(): boolean };
}

/**
 * Retail TechnoClass+0x2A4, the deployed-uncrushable flag. InfantryClass::
 * SequenceAI (0x520AE0) writes it when a sequence ENDS, and only for a type
 * that states `DeployedCrushable=no`: the end of Deploy (0x1B) sets it, the end
 * of Undeploy (0x1F) clears it (InfantryClass_SequenceAI_0x520AE0.c:126-137).
 * The stance flips at the order instead, so the flag is DeployerTrait's own
 * timed state, not the stance.
 */
export function isDeployedUncrushable(target: CrushObject): boolean {
    return (!!target.isInfantry?.() &&
        target.rules.deployedCrushable === false &&
        !!target.deployerTrait?.isDeployedUncrushable());
}

/**
 * Retail UnitClass::TryCrushCell (0x7416A0) skips a victim whose IsFallingDown
 * (ObjectClass+0x8D) is set: a paradropping infantryman, and an object a
 * Magnetron holds or has let go of. In this engine the Magnetron's victim is
 * airborne from the lift to the landing (MagnetizedTrait), so its active state
 * is the falling state.
 */
export function isFallingDown(target: CrushObject): boolean {
    return ((!!target.isInfantry?.() && target.stance === StanceType.Paradrop) ||
        !!target.magnetizedTrait?.isActive());
}

/**
 * The killer info the crush pass hands Game.destroyObject. `crush` marks the
 * cause: retail's crush is Destroy -> RegisterDestruction -> Mark -> Limbo ->
 * UnInit with no ReceiveDamage, so whatever the damage path does at death
 * (DieSound, DeathWeapon, crew, debris) does not happen. DeathType.Crush alone
 * cannot say so: the Chronosphere landing sets it too (ChronoSphereEffect) to
 * drop the infantry death sequence, and that kill is not a crush.
 */
export interface CrushKiller {
    player: any;
    obj: any;
    crush: true;
}

export function crushKiller(crusher: { owner: any }): CrushKiller {
    return { player: crusher.owner, obj: crusher, crush: true };
}

export function isCrushKill(killer: unknown): boolean {
    return (killer as Partial<CrushKiller> | undefined)?.crush === true;
}

interface ForwardsTilter {
    crushFlag?: boolean;
    rocking?: { facing: number; speed: number };
    applyRockingSpeed(facing: number, speed: number): void;
}

/**
 * Retail TechnoClass+0x334 RockingForwardsPerFrame ("positive pushes ass up")
 * on this engine's one-axis rocker: a rock at facing 0 pivots on the front edge
 * and lifts the rear, a rock at facing 180 lifts the nose (Warhead.rockVehicle
 * passes the direction away from the blast). A speed already in flight on that
 * axis is kept and offset, as retail's `+=` does. A result that pushes the
 * other end up restarts the rock about the other pivot: written as a negative
 * speed on the live pivot it would only swing the hull back to level, where
 * Vehicle.tickRocking ends the rock, and the other end would never rise.
 * ceiling: the restart drops the live tilt to level in one frame, where
 * retail's signed angle swings through level; a signed tilt in Vehicle.rocking
 * would carry it over.
 */
function writeForwardsTilt(vehicle: ForwardsTilter, speed: (current: number) => number): void {
    const live = vehicle.rocking;
    const current = live?.facing === 0 ? live.speed : live?.facing === 180 ? -live.speed : 0;
    const next = speed(current);
    const facing = next > 0 || (next === 0 && live?.facing !== 180) ? 0 : 180;
    if (live && (live.facing === 0 || live.facing === 180) && live.facing !== facing) {
        vehicle.rocking = undefined;
    }
    vehicle.applyRockingSpeed(facing, facing === 0 ? next : -next);
}

/**
 * Retail UnitClass::UpdatePosition (0x739EC0) on the wall crush:
 * `RockingForwardsPerFrame += 0.02` (UnitClass_FUN739ec0_0x739EC0.c:505), with
 * no TiltsWhenCrushes test.
 */
export const WALL_CRUSH_TILT_SPEED = 0.02;
export function tiltOnWallCrush(vehicle: ForwardsTilter): void {
    vehicle.crushFlag = false;
    writeForwardsTilt(vehicle, (current) => current + WALL_CRUSH_TILT_SPEED);
}

/**
 * Retail DriveLocomotionClass::ProcessCollision (0x4B0F20) as the crusher
 * enters a cell holding a `Wall=yes` overlay: `RockingForwardsPerFrame =
 * -0.05`, nose up, only WHEN the type states TiltsWhenCrushes (+0xD2B,
 * DriveLocomotionClass_ProcessCollision_0x4B0F20.c:514-519). This is the one
 * reader of the key on the wall path.
 */
export const WALL_APPROACH_TILT_SPEED = -0.05;
interface ApproachingCrusher extends ForwardsTilter {
    rules: { movementZone?: MovementZone; tiltsWhenCrushes?: boolean };
}
export function tiltOnWallApproach(vehicle: ApproachingCrusher): void {
    if (crushesAllWalls(vehicle.rules.movementZone)) vehicle.crushFlag = true;
    if (vehicle.rules.tiltsWhenCrushes) writeForwardsTilt(vehicle, () => WALL_APPROACH_TILT_SPEED);
}

/**
 * Retail DriveLocomotionClass::ProcessCollision (0x4B0F20) as the crusher
 * enters a cell holding a vehicle: WHEN CellClass::GetUnit(0) (0x47EBA0, the
 * ground layer's first UnitClass) is set and the mover's MovementZone
 * (+0x5B4) is CrusherAll, `RockingForwardsPerFrame = -0.05`, nose up, only
 * WHEN its type states TiltsWhenCrushes (+0xD2B,
 * DriveLocomotionClass_ProcessCollision_0x4B0F20.c:522-528). The flag +0x6B5 is independent of the tilt.
 */
export const CRUSH_APPROACH_TILT_SPEED = -0.05;
export function tiltOnCrushApproach(vehicle: ApproachingCrusher): void {
    vehicle.crushFlag = true;
    if (vehicle.rules.tiltsWhenCrushes) writeForwardsTilt(vehicle, () => CRUSH_APPROACH_TILT_SPEED);
}

interface ScatterCandidate {
    rules: { fraidycat?: boolean };
    owner: { isAi?: boolean; isNeutral?: boolean };
    stance?: StanceType;
    moveTrait: { isMoving(): boolean };
    veteranTrait?: { hasVeteranAbility(ability: VeteranAbility): boolean };
}

/** What `currentMission` reads of a unit (Techno satisfies it). */
export interface MissionCarrier {
    unitOrderTrait: { getTasks(): readonly { getMission(): Mission }[] };
    /** Techno.guardMode: the port's Area Guard of a unit with no task. */
    guardMode?: boolean;
}

interface CrushWarnCandidate extends ScatterCandidate, MissionCarrier {}

/** The mission table as Rules.missionControl serves it. */
export interface MissionControlTable {
    missionControl(mission: Mission): { scatter: boolean; retaliate: boolean };
}

/**
 * Retail CurrentMission (MissionClass+0xAC), the index GetMissionControl
 * 0x5B3A00 reads (the record 0xA8E3A8 + CurrentMission x 0x20). This engine
 * has no mission layer: the current mission is the one the unit's first task
 * reports (Task.getMission), whatever the task's status, and a unit with no
 * task is on Area Guard while its `guardMode` is on, else on Guard
 * (SPEC-TEAM-71). A mission the map line gave and that stands with no order
 * (Sleep, Harmless, Sticky) is a StandingMissionTask in the queue.
 * ceiling: a building reports the mission of its own tasks, so Construction
 * and Selling (stock `Retaliate=no`, `Scatter=no`) are never current here -
 * a building builds up under WaitForBuildUpTask (Guard) and is sold with no
 * task at all. A building mission layer would report them here.
 */
export function currentMission(unit: MissionCarrier): Mission {
    const task = unit.unitOrderTrait.getTasks()[0];
    if (task) {
        return task.getMission();
    }
    return unit.guardMode ? Mission.AreaGuard : Mission.Guard;
}

/**
 * Retail `GetMissionControl(this)[9]`, the `Scatter=` key of the unit's
 * current mission, as InfantryClass::Scatter 0x51D0D0 tests it
 * (asm:506214-506221).
 */
export function missionAllowsScatter(unit: MissionCarrier, rules: MissionControlTable): boolean {
    return rules.missionControl(currentMission(unit)).scatter;
}

/**
 * Retail `GetMissionControl(this)[8]`, the `Retaliate=` key of the unit's
 * current mission, as TechnoClass::ValidateAttackTarget 0x7087C0 tests it
 * (gamemd.exe.asm:1338133-1338137, loc_708867; out/
 * TechnoClass_ValidateAttackTarget_0x7087C0.c:24-25). Both branches of the
 * House::IsCurrentPlayer test before it reach loc_708867, so the gate holds
 * for every house. Stock `Retaliate=no`: Sleep, Retreat, Enter, Capture,
 * Eaten, Harvest, Hunt, Unload, Construction, Selling, Harmless.
 */
export function missionAllowsRetaliate(unit: MissionCarrier, rules: MissionControlTable): boolean {
    return rules.missionControl(currentMission(unit)).retaliate;
}

/**
 * InfantryClass::Scatter 0x51D0D0 (asm:506179-506193): a human house's
 * infantryman in a deployed sequence (Deploy..DeployedIdle, 27..30) stays.
 * This engine's deployed stance flips at the deploy and undeploy orders, so it
 * stands for that range. A human house is neither AI nor neutral
 * (BerserkTrait's convention).
 */
function staysDeployed(infantry: ScatterCandidate): boolean {
    const human = !infantry.owner.isAi && !infantry.owner.isNeutral;
    return human && infantry.stance === StanceType.Deployed;
}

interface ScatterFilterObject {
    isTechno?(): boolean;
    veteranLevel?: VeteranLevel;
}

interface ScatterFilterOccupant extends ScatterFilterObject {
    owner: { iq: number };
    veteranTrait?: { hasVeteranAbility(ability: VeteranAbility): boolean };
}

/**
 * Retail CellClass::ScatterContent (0x481670, RA2YR_ReSource gamemd.exe.c:
 * 103508-103610, asm:220046-220249) for a caller that passes a4 == 0, as the
 * crush warn does (UnitClass::TryCrushCell 0x7416A0,
 * out/UnitClass_TryCrushCell_0x7416A0.c:94). The function calls an occupant's
 * ObjectClass::Scatter only IF one of these holds:
 * 1. a techno in the cell's list is elite, VeterancyStruct >= 2.0
 *    (TechnoClass+0x150, asm:220088-220092); the first one opens the cell for
 *    every occupant, of any house;
 * 2. `[CombatDamage] PlayerScatter=yes` (Rules+0x17ED);
 * 3. the occupant has the SCATTER ability (TechnoClass::HasAbility,
 *    asm:220201): veteran from VeteranAbilities, elite from either list
 *    (TechnoRules.eliteAbilities holds both);
 * 4. the occupant's house IQ (HouseClass+0x24C) >= `[IQ] Scatter`
 *    (Rules+0x144C, asm:220204-220207).
 * `cellOccupants` is the list the cell holds on the warned level (the bridge
 * deck when a5 is set); the occupant's own Scatter then runs its own filter
 * (scattersFromCrushWarning for an infantryman).
 */
export function passesScatterContentFilter(
    occupant: ScatterFilterOccupant,
    cellOccupants: readonly ScatterFilterObject[],
    playerScatter: boolean,
    iqScatter: number,
): boolean {
    return (cellOccupants.some((obj) => !!obj.isTechno?.() && (obj.veteranLevel ?? VeteranLevel.None) >= VeteranLevel.Elite) ||
        playerScatter ||
        !!occupant.veteranTrait?.hasVeteranAbility(VeteranAbility.SCATTER) ||
        occupant.owner.iq >= iqScatter);
}

/**
 * Retail InfantryClass::Scatter (0x51D0D0, RA2YR_ReSource gamemd.exe.c:
 * 239714-239763, asm:506145-506290) as the crush warn calls it:
 * UnitClass::TryCrushCell (0x7416A0) -> CellClass::ScatterContent (0x481670)
 * with an empty coordinate, ignoreMission=1 and the third argument 0, for an
 * infantryman that passed the cell's filter (passesScatterContentFilter).
 * AircraftClass::Mission_Attack 0x417FE0 passes the same values
 * (scatterCellContent).
 * - A human house's deployed infantryman stays (staysDeployed).
 * - WHILE the locomotor Is_Moving, ignoreMission is cleared (asm:506205-506212)
 *   and the infantryman goes only WHEN its mission's MissionControl states
 *   `Scatter=yes` (missionAllowsScatter, asm:506214-506221; stock `Scatter=no`
 *   in [Sleep], [Sticky], [Attack], [Capture], [Harvest], [Unload],
 *   [Construction], [Selling]), WHEN its type states `Fraidycat=yes`
 *   (InfantryTypeClass+0xEBF), and for a human house only WHEN it also has the
 *   SCATTER veteran ability or `[CombatDamage] PlayerScatter=yes`
 *   (Rules+0x17ED).
 * - A standing infantryman goes whatever it is doing: ignoreMission is still
 *   set, so the mission's key is not read.
 * - `ignoreMission = false` is the call InfantryClass::ReceiveDamage 0x517FA0
 *   makes, Scatter(attacker's coordinate, 0, 0) (asm:499390-499398): the
 *   flag is clear from the start, so the standing infantryman takes the moving
 *   branch's tests too - mission `Scatter=yes`, `Fraidycat=yes`, and for a
 *   human house SCATTER or PlayerScatter. The `Target` test at
 *   asm:506194-506200 (a non-Fraidycat with a Target stays) is covered by
 *   the Fraidycat test that follows it.
 * ceiling: with ignoreMission clear (the moving branch, and every call with
 * `ignoreMission = false`), a human house's infantryman without SCATTER and
 * with PlayerScatter off also needs a Team (FootClass+0x5D4,
 * asm:506246-506278; a standing one called with ignoreMission set skips that
 * test); this engine has
 * no team layer, so that test is always false here and the infantryman stays,
 * which is what retail does for a unit with no team. A team layer adds the
 * test at this place.
 * ceiling: every branch also needs the current sequence to be interruptible
 * (none, Undeploy, or a set byte in the table 0x7EAF7C); this engine has no
 * sequence table here, so the test is not made. A sequence layer adds it at
 * this place.
 */
export function scattersFromCrushWarning(infantry: CrushWarnCandidate, playerScatter: boolean, rules: MissionControlTable, ignoreMission: boolean = true): boolean {
    if (staysDeployed(infantry)) {
        return false;
    }
    if (ignoreMission && !infantry.moveTrait.isMoving()) {
        return true;
    }
    if (!missionAllowsScatter(infantry, rules)) {
        return false;
    }
    if (!infantry.rules.fraidycat) {
        return false;
    }
    const human = !infantry.owner.isAi && !infantry.owner.isNeutral;
    return (!human ||
        playerScatter ||
        !!infantry.veteranTrait?.hasVeteranAbility(VeteranAbility.SCATTER));
}

/** Retail's panic ceiling: InfantryClass::ReceiveDamage 0x517FA0 stores 300 for a sum of 300 or more. */
export const PANIC_MAX_FRAMES = 300;
/**
 * The panic counter (InfantryClass+0x6D4) at which the infantryman shows the
 * Panic sequence (task doc yr-fraidycat-receive-damage, planner's decode).
 */
export const PANIC_SEQUENCE_FRAMES = 200;
/**
 * InfantryClass::ProcessIdleDeploy 0x5200B0 (asm:511126, `cmp [esi+6D4h], 32h;
 * jle`): a Fraidycat runs again only WHILE its panic is above 50.
 */
export const PANIC_RUN_FRAMES = 50;
/**
 * InfantryClass::ProcessIdleDeploy 0x5200B0 (asm 511050-511087, `cmp eax, 32h`):
 * a non-Fraidycat lies down (sequence 5) WHILE its panic is 50 or more and
 * gets up (sequence 7) below it.
 */
export const PANIC_PRONE_FRAMES = 50;

interface PanicHit {
    /** The hit has an attacker object (param_4 of 0x517FA0 is set). */
    attacker: boolean;
    /** `Fraidycat=yes` (InfantryTypeClass+0xEBF). */
    fraidycat: boolean;
    /** `Fearless=yes` (InfantryTypeClass+0xEBC) or the FEARLESS ability (HasAbility 13). */
    fearless: boolean;
    /** The health after the hit, against ConditionYellow and ConditionRed. */
    level: HealthLevel;
}

/**
 * The panic counter (InfantryClass+0x6D4) after a hit the infantryman
 * survives, InfantryClass::ReceiveDamage 0x517FA0
 * (out/InfantryClass_ReceiveDamage_0x517FA0.c:94-122). No Random call.
 * - With an attacker and a counter below 100: a Fraidycat takes 300 (Fearless
 *   or not, the type test comes first); any other infantryman takes 100 unless
 *   it is Fearless (type or ability), which keeps its counter.
 * - Otherwise (no attacker, or a counter of 100 or more): a Fearless
 *   infantryman keeps its counter; any other adds 50, 25 above ConditionRed
 *   (Rules+0x1708), halved to 12 above ConditionYellow (Rules+0x1700, an
 *   unsigned `/ 2`), and the sum stops at 300.
 */
export function nextPanicFrames(frames: number, hit: PanicHit): number {
    if (hit.attacker && frames < 100) {
        if (hit.fraidycat) {
            return PANIC_MAX_FRAMES;
        }
        return hit.fearless ? frames : 100;
    }
    if (hit.fearless) {
        return frames;
    }
    let step = 50;
    if (hit.level !== HealthLevel.Red) {
        step = 25;
    }
    if (hit.level === HealthLevel.Green) {
        step = step >>> 1;
    }
    return Math.min(frames + step, PANIC_MAX_FRAMES);
}

/** Retail `dbl_7E2818`: the radians-to-DirStruct factor, -65536 / 2pi. */
const RADIANS_TO_DIR16 = -10430.06004058427;

/**
 * The first neighbour InfantryClass::Scatter 0x51D0D0 tries when it is given
 * a coordinate (asm:506282-506332), as an index into the adjacency table
 * 0x89F688 (0 = north, clockwise). The bearing runs from `attacker` to
 * `self`, away from the attacker:
 * `CalcAngle(attacker.Y - self.Y, self.X - attacker.X)`, minus pi/2, times
 * -65536/2pi, cut to a 16-bit direction by Math::RoundToInt (0x7C5F00, which
 * chops: Math.trunc), then to eight octants by `((dir16 >> 12) + 1) >> 1 & 7`.
 * `roll` is `Random::Range(0, 4)` on the synchronised generator; the sweep
 * starts at `octant + roll - 2`. Positions are leptons, x east and y south
 * (retail's coordinate X and Y, this engine's worldPosition x and z); retail
 * coordinates are whole leptons, so the inputs are floored.
 */
export function fleeFacing8(self: { x: number; y: number }, attacker: { x: number; y: number }, roll: number): number {
    const selfX = Math.floor(self.x);
    const selfY = Math.floor(self.y);
    const attackerX = Math.floor(attacker.x);
    const attackerY = Math.floor(attacker.y);
    // ceiling: GameMath.atan2 is a polynomial (~1e-5 rad error), so a bearing within ~1e-5 rad of a
    // sector boundary can land in the neighbouring sector. Upgrade path: an exact integer bearing.
    const angle = attackerY === selfY && selfX === attackerX ? 0 : GameMath.atan2(attackerY - selfY, selfX - attackerX); // atan2(0,0) = 0 as in retail
    const dir16 = Math.trunc((angle - Math.PI / 2) * RADIANS_TO_DIR16) & 0xffff;
    const octant = (((dir16 >> 12) + 1) >> 1) & 7;
    return (octant + roll - 2) & 7;
}

interface DamageScatterVictim extends ScatterCandidate {
    isUnit(): boolean;
    isInfantry(): boolean;
    isAircraft(): boolean;
    unitOrderTrait: { hasTasks(): boolean };
    limboData?: unknown;
}

/**
 * The scatter step at the end of retail TechnoClass::ReceiveDamage (0x701900,
 * out/TechnoClass_ReceiveDamage_0x701900.c:565-667, gamemd.exe.asm:
 * 1329013-1329248). It runs only for a hit that is not negative and did not
 * kill (the caller's gate, with the Iron Curtain and Temporal early exits),
 * and calls the victim's Scatter(empty coordinate, ignoreMission=1, 0) at
 * vtable +0x174. No Random call decides it.
 * - `answering`: CanRetaliate 0x7087C0 held and the victim took the answer
 *   (Override_Mission(Attack)); it then has a Target, which the step tests,
 *   so it stays.
 * - Otherwise (asm:1329160-1329239) the victim goes only IF it is a Foot that
 *   is not an aircraft (WhatAmI 2), is not moving (locomotor Is_Moving), and
 *   has no Target and no Destination in a mission whose MissionControl
 *   `Scatter=yes`. A human house (IsControlledByHuman 0x50B730) needs
 *   `[CombatDamage] PlayerScatter=yes` (Rules+0x17ED) or the SCATTER ability;
 *   an AI or neutral house always goes.
 * - InfantryClass::Scatter 0x51D0D0 then runs its own filter: a human
 *   house's deployed infantryman stays (staysDeployed). The victim stands
 *   here, so ignoreMission is still set and the mission's key is not read.
 * - A victim in limbo stays: the tank dug into a Tank Bunker
 *   (EnterBunkerTask -> Game.limboObject) is out of the sim, and a
 *   PenetratesBunker hit reaches it; a ScatterTask queued then would run
 *   before the exit task TankBunkerTrait queues when the bunker lets it out.
 *   ceiling: retail reaches the same result by its own tests, which are
 *   unread here - the tether flag (TechnoClass+0x418) and
 *   UnitClass::Scatter 0x743A50; reading them may replace this limbo test.
 * This engine has no mission layer: an idle unit (no task)
 * stands in for a Guard-class mission with `Scatter=yes`, no Target and no
 * Destination.
 * ceiling: four retail tests have no stand-in here - the mission's own
 * `Scatter=` key, the tether flag (TechnoClass+0x418), branch A's own scatter
 * when CanRetaliate holds but a human house declines the answer past
 * `Sight + 0.5` cells (it then needs PlayerScatter or SCATTER, with no house
 * test), and UnitClass::Scatter 0x743A50, which is unread: a vehicle takes the
 * generic ScatterTask. A mission layer would add the first three here.
 */
export function scattersFromDamage(victim: DamageScatterVictim, playerScatter: boolean, answering: boolean): boolean {
    if (answering) {
        return false;
    }
    if (!victim.isUnit() || victim.isAircraft() || victim.limboData) {
        return false;
    }
    if (victim.unitOrderTrait.hasTasks() || victim.moveTrait.isMoving()) {
        return false;
    }
    const human = !victim.owner.isAi && !victim.owner.isNeutral;
    if (human && !playerScatter && !victim.veteranTrait?.hasVeteranAbility(VeteranAbility.SCATTER)) {
        return false;
    }
    return !victim.isInfantry() || !staysDeployed(victim);
}

/**
 * Retail ObjectClass::IsCrushable (gamemd.exe 0x5F6CD0): two branches sharing
 * the alliance and iron-curtain tests. The first ignores `Crushable` and the
 * deployed flag for an `OmniCrusher`, but never reaches a building and is
 * vetoed by `OmniCrushResistant`; the second is the ordinary `Crushable` test
 * and does not look at the crusher's type at all - `Crusher=yes` is the
 * caller's gate, not the predicate's.
 *
 * `ignoreAlliance` carries this engine's Chronosphere carve-out: a teleporting
 * unit crushes whatever it lands on, which retail has no analogue for.
 */
export function isCrushableBy(target: CrushObject, crusher: CrushObject, game: {
    areFriendly(a: any, b: any): boolean;
}, ignoreAlliance: boolean = false): boolean {
    if (!target.isTechno?.()) {
        return false;
    }
    if (!ignoreAlliance && game.areFriendly(target, crusher)) {
        return false;
    }
    if (target.invulnerableTrait?.isActive()) {
        return false;
    }
    if (crusher.rules.omniCrusher &&
        !target.rules.omniCrushResistant &&
        !target.isBuilding?.()) {
        return true;
    }
    return !!target.rules.crushable && !isDeployedUncrushable(target);
}

/** The centre of a tile, in leptons, on the ground plane. */
export function tileCenterLeptons(tile: {
    rx: number;
    ry: number;
}): {
    x: number;
    y: number;
} {
    const half = Coords.LEPTONS_PER_TILE / 2;
    return {
        x: tile.rx * Coords.LEPTONS_PER_TILE + half,
        y: tile.ry * Coords.LEPTONS_PER_TILE + half
    };
}

/**
 * The distance gate of UnitClass::TryCrushCell. Retail runs the crush at the
 * end of the cell step, with the crusher standing on the cell centre
 * (UpdatePosition is TS's Per_Cell_Process, entered with PCP_END), and skips a
 * victim 128 leptons or more away from it. This engine fires the same pass the
 * moment the mover crosses the tile boundary, so the gate is measured from the
 * centre of the cell being entered - where retail's crusher stands when it asks
 * - rather than from the mover's own coordinates, which are still at the edge.
 * The five infantry sub-cells sit 0 or ~90 leptons from that centre, so they all
 * pass; an object registered on the cell but already on its way off it does not.
 */
export function withinCrushRange(tileCenter: {
    x: number;
    y: number;
}, target: {
    position: {
        worldPosition: {
            x: number;
            z: number;
        };
    };
}): boolean {
    const dx = target.position.worldPosition.x - tileCenter.x;
    const dy = target.position.worldPosition.z - tileCenter.y;
    return dx * dx + dy * dy < CRUSH_RANGE_LEPTONS_SQ;
}

/**
 * Retail's wall crush, inside UnitClass::UpdatePosition (0x739EC0): an overlay
 * goes down when it is `Crushable=yes`, or when it is a wall and the crusher's
 * MovementZone is CrusherAll. Overlays are cell data, never objects, so they
 * never reach IsCrushable and carry no alliance or iron-curtain test.
 * ceiling: the port keeps placed walls as buildings until it models cell ownership.
 */
export function isCrushableOverlay(overlay: CrushObject, crusher: CrushObject & { crusher: boolean }): boolean {
    return ((crusher.crusher && !!overlay.rules.crushable) ||
        (isWallObject(overlay) && crushesAllWalls(crusher.rules.movementZone)));
}

/**
 * Retail CellClass::IsClearToMove (0x4834A0) decides a `Wall=yes` overlay by
 * the mover's MovementZone, not by `Crusher=`: CrusherAll walks through any
 * wall, Crusher and AmphibiousCrusher only through a `Crushable=yes` one.
 * This is the one bit of that rule the engine's SpeedType-keyed passability
 * graph cannot already express - a Rhino and a Battle Fortress are both
 * `SpeedType=Track`, and only the second flattens a Kremlin wall - so it is
 * what enters the graph key beside the speed type.
 *
 * The Destroyer zones, which retail also lets past any wall, stay out: retail
 * routes such a unit through and then has it shoot the wall down, and this
 * engine has no wall-attack leg, so a free pass would send every Rhino at a
 * Kremlin wall it cannot remove.
 */
export function crushesAllWalls(movementZone: MovementZone | undefined): boolean {
    return movementZone === MovementZone.CrusherAll;
}

interface AutoCrushHouse {
    isAi?: boolean;
    isNeutral?: boolean;
    iq: number;
    aiDifficulty?: AiDifficulty;
    sharedDetectDisguiseTrait?: { has(obj: any): boolean };
}

interface AutoCrushGame {
    areFriendly(a: any, b: any): boolean;
    alliances: { areAllied(a: any, b: any): boolean };
    rules: {
        combatDamage: { crush: number; playerAutoCrush: boolean };
        iq: { autoCrush: number };
    };
}

/**
 * Retail HouseClass::IsControlledByHuman (0x50B730): in a skirmish or network
 * game the house's IsHumanPlayer (+0x1EC). This engine's human house is the one
 * that is neither AI nor neutral (BerserkTrait's convention, scattersFromCrushWarning).
 */
export function isHumanHouse(owner: { isAi?: boolean; isNeutral?: boolean }): boolean {
    return !owner.isAi && !owner.isNeutral;
}

/** Retail UnitClass::ApproachTarget (0x7414E0). The hit response has its own gates. */
export function drivesOntoTarget(unit: any, target: CrushObject, game: {
    areFriendly(a: any, b: any): boolean;
    rules: { combatDamage: { crush: number } };
}, rangeHelper: { distance3(source: any, target: any): number },
{ hasDestination, selfAcquired }: { hasDestination: boolean; selfAcquired: boolean }): boolean {
    const human = isHumanHouse(unit.owner);
    if (unit.rules.omniCrusher && !(human && selfAcquired)) {
        return isCrushableBy(target, unit, game);
    }
    return !human && !hasDestination &&
        (unit.crusher || !!unit.veteranTrait?.hasVeteranAbility(VeteranAbility.CRUSHER)) &&
        isCrushableBy(target, unit, game) &&
        Math.trunc(rangeHelper.distance3(target, unit)) < game.rules.combatDamage.crush;
}

/**
 * Retail TechnoClass::IsDisguisedAs(house), vtable +0xC8 (InfantryClass
 * 0x5227F0, UnitClass 0x746750): true while the techno is disguised, is not
 * allied with `house`, stands where `house` does not sense it, and its
 * DisguisedAsHouse (+0x51C) is unset, `house` or an ally of `house`. This
 * engine's detection is the owner's shared detect-disguise set, which stands
 * for the sensed cell.
 */
function isDisguisedAs(target: any, house: AutoCrushHouse, game: AutoCrushGame): boolean {
    const disguise = target.disguiseTrait?.getDisguise?.();
    if (!disguise) {
        return false;
    }
    if (target.owner === house || game.alliances.areAllied(target.owner, house)) {
        return false;
    }
    if (house.sharedDetectDisguiseTrait?.has(target)) {
        return false;
    }
    return (!disguise.owner || disguise.owner === house || game.alliances.areAllied(house, disguise.owner));
}

/**
 * Retail UnitClass::ShouldCrashIt (gamemd.exe 0x7438F0, RA2YR_ReSource
 * gamemd.exe.c:686560-686591): whether a vehicle drives at `target` to crush
 * it. The terms, in retail order, each one short-circuiting:
 * 1. the type states `Crusher=yes` (+0xD28) or the unit has the CRUSHER
 *    ability (TechnoClass::HasAbility 0x70D0D0, ability 17);
 * 2. ObjectClass::IsCrushable(target, this) (0x5F6CD0, isCrushableBy);
 * 3. the distance between the two centre coords (vtable +0x48 GetCoords),
 *    sqrt(dx^2+dy^2+dz^2) truncated by Math::RoundToInt (_ftol), is at most
 *    `[CombatDamage] Crush` (Rules+0x1728);
 * 4. a human house also needs `PlayerAutoCrush` (Rules+0x17EB) or the type's
 *    `AutoCrush` (+0xD2D);
 * 5. the owner's AIDifficulty (HouseClass+0x184) is not Easy (2);
 * 6. a computer house's IQ (+0x24C) is at least `[IQ] AutoCrush` (Rules+0x1448);
 * 7. the target is not disguised as the owner's house (vtable +0xC8).
 * The distance is RangeHelper.distance3, the 3D lepton distance between the
 * world positions. ceiling: this engine's height level is 104.5 leptons
 * (Coords.tileHeightToWorld) where retail's is 104, so a cliff-top target
 * reads half a lepton per level farther; exact only on flat ground.
 */
export function shouldAutoCrush(unit: any, target: any, game: AutoCrushGame, rangeHelper: {
    distance3(source: any, target: any): number;
}): boolean {
    const owner: AutoCrushHouse = unit.owner;
    const human = isHumanHouse(owner);
    return ((!!unit.crusher || !!unit.veteranTrait?.hasVeteranAbility(VeteranAbility.CRUSHER)) &&
        !!target &&
        isCrushableBy(target, unit, game) &&
        Math.trunc(rangeHelper.distance3(target, unit)) <= game.rules.combatDamage.crush &&
        (!human || game.rules.combatDamage.playerAutoCrush || !!unit.rules.autoCrush) &&
        owner.aiDifficulty !== AiDifficulty.Easy &&
        (human || owner.iq >= game.rules.iq.autoCrush) &&
        !isDisguisedAs(target, owner, game));
}

/**
 * The gate UnitClass::ReceiveDamage (0x737C90) runs before ShouldCrashIt, at
 * 0x738535-0x73856F (RA2YR_ReSource gamemd.exe.c:678823-678830): the hit did
 * not destroy the unit, the unit has no Team (+0x5D4), there is an attacker,
 * the unit is not tethered (+0x418), its house is not allied with the
 * attacker (Object::IsAlliedWithObjectHouse) and its house is not
 * human-controlled (0x50B730). The last test is why the human half of
 * ShouldCrashIt is never reached.
 * ceiling: this engine has no tether flag. Two tests stand for it: a unit
 * docked at a building (DockTrait.isDocked - a harvester unloading, a unit on
 * the repair pad), and a unit whose order may not be cancelled, which a new
 * order could not replace anyway. Where retail raises +0x418 has not been
 * read, so the two tests may hold a unit for less or more time than the flag
 * does. A tether flag kept by the docking tasks would replace both.
 * ceiling: a team member never auto-crushes in retail; this engine keeps no
 * Team on a unit, so every computer vehicle qualifies. A team reference on the
 * unit would add the test here.
 */
export function shouldTryAutoCrush(unit: any, attacker: any, game: { areFriendly(a: any, b: any): boolean }): boolean {
    if (!attacker || !(unit.healthTrait?.getHitPoints() > 0)) {
        return false;
    }
    const dock = unit.traits?.find(DockableTrait)?.dock;
    if (dock?.isSpawned && dock.dockTrait?.isDocked(unit)) {
        return false;
    }
    const current = unit.unitOrderTrait?.getCurrentTask();
    if (current && (!current.cancellable || current.children.some((child: any) => !child.cancellable))) {
        return false;
    }
    return !game.areFriendly(unit, attacker) && !isHumanHouse(unit.owner);
}

/**
 * The crush half of UnitClass::ReceiveDamage 0x737C90 for one hit
 * (out/UnitClass_ReceiveDamage_0x737C90.c:82-102): the caller's gate
 * (shouldTryAutoCrush) and UnitClass::ShouldCrashIt 0x7438F0
 * (shouldAutoCrush), which measures the attacker anew on every hit. True means
 * the hit queues the crush move on `attacker`.
 * ceiling: MoveTargetTask follows its target's tile and movement, so an
 * attacker without a movement trait (a Crushable=yes building) is not driven
 * at, where retail's SetDestination takes any object. A plain MoveTask onto
 * the attacker's cell would cover it.
 */
export function autoCrushVerdict(unit: any, attacker: any, game: any, rangeHelper: {
    distance3(source: any, target: any): number;
}): boolean {
    return (shouldTryAutoCrush(unit, attacker, game) &&
        !!attacker.moveTrait &&
        shouldAutoCrush(unit, attacker, game, rangeHelper));
}

/**
 * The mark AutoCrushTrait puts on the move it queues: the attacker it drives at.
 */
export const AUTO_CRUSH_TARGET = "autoCrushTarget";

/**
 * True while the unit's live order - the first task in its queue that is not
 * being cancelled, the one UnitOrderTrait runs next - is an auto-crush move on
 * `attacker`. AutoCrushTrait asks it so that a further hit from the same
 * attacker does not queue the move again.
 */
export function isAutoCrushingOn(unit: any, attacker: any): boolean {
    return !!attacker && autoCrushTargetOf(unit) === attacker;
}

/**
 * The attacker the unit's live order drives at to crush it - the
 * AUTO_CRUSH_TARGET mark on the first task in its queue that is not being
 * cancelled - or undefined while the live order is anything else. A crush
 * move that an override attack suspended sits second behind that attack, so
 * it does not count until the attack is over.
 */
export function autoCrushTargetOf(unit: any): any {
    const live = unit.unitOrderTrait?.getTasks().find((task: any) => task.status !== TaskStatus.Cancelling);
    return live?.[AUTO_CRUSH_TARGET];
}
