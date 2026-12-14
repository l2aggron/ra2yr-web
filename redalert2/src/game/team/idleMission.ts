import { Mission } from "@/game/type/Mission";

/**
 * EnterIdleMode(initial = 0, 1) of retail gamemd.exe 1.001 (vtable +0x484), the order a team gives
 * a member that leaves (LiberateMember 0x6EA870 c:618702-618705) or arrives (UpdateMembers
 * 0x6EBAD0 c:619659-619663, after SetDestination(0)): UnitClass 0x738970 (c:679272-679396),
 * InfantryClass 0x51CBA0 (c:239471-239548), AircraftClass 0x4176F0
 * (kflow/sources/gamemd-decompile/out/AircraftClass-EnterIdleMode-0x4176F0.c, `:N` = its line).
 * Each function returns the mission retail passes to QueueMission (vtable +0x1E8), or KEEP where
 * retail returns first or skips the QueueMission. `idleOrder` maps that onto the port's queue.
 * Spec: kflow/specs/teams-scripts.md SPEC-TEAM-73..79. `c:N` and `asm:N` are lines of
 * kflow/sources/gamemd-decompile/RA2YR_ReSource/decompile-results/gamemd.exe.c and .asm.
 *
 * The Foot base 0x4D82B0 (c:180047-180186) that all three call first changes no input of the
 * choice. ceiling: its effects are not ported: the +0x6B3 re-entry guard, Scatter (vtable +0x174)
 * on +0x687, the piggyback end, the NavQueue (+0x58C: SetDestination of its head, c:180115-180129;
 * a team member never has one in the port), the Patrol step 0x4DC8C0, the walk of an infantryman
 * back to +0x218 (YRpp ArchiveTarget), and SetSpeedPercentage(0.0) (vtable +0x544, c:180171).
 * Upgrade path: a NavQueue and an archive target on Foot, when a script action writes them.
 * ceiling: ProcessExitQueue 0x4DA030 (c:181425-181440), which pops the +0x5B0 list into an empty
 * NavCom, has no list in the port. Upgrade path: the same as the NavQueue.
 * ceiling: Mission Wait (28) has no task in the port, so the Wait returns of the unit and the
 * infantryman (c:679293-679297, c:239482) never hold.
 */

/** Retail queues no mission, or the one the port's queue already runs. */
export const KEEP = -1;
export type IdleChoice = Mission | typeof KEEP;

/** What EnterIdleMode reads of a member; Team.ts builds it from the port's object. */
export interface IdleView {
    /** HouseClass::IsControlledByHuman 0x50B730 of the owner (ReSource House::IsCurrentPlayer). */
    human: boolean;
    /** HouseClass+0x24C IQ. */
    iq: number;
    /** FootClass+0x5D4 Team is set. LiberateMember clears it before the call (c:618674). */
    inTeam: boolean;
    /** IsArmed (vtable +0x2AC = 0x701120), and for an aircraft GetWeapon(0)->WeaponType. */
    armed: boolean;
    /**
     * GetCurrentMission (vtable +0x184) and CurrentMission (+0xAC): one value in the port
     * (Team.ts `missionOf`), so a test of +0xAC after the return on Guard and Area Guard cannot
     * hold. A first task that is a passive AttackTask reads as Guard or Area Guard (Team.ts).
     */
    mission: Mission;
    /**
     * QueuedMission (+0xB4), the pending switch (SPEC-TEAM-93): none while the first task is live,
     * else the mission of the first live task.
     */
    queuedMission: Mission | undefined;
    /** HaveMegaMission (vtable +0x4AC = 0x4DF1C0: MegaMission +0x5C4 is not -1). */
    megaMission: boolean;
    /** NavCom (+0x5A4) is set. */
    hasNavCom: boolean;
    /** TarCom (+0x2B4) is set. */
    hasTarget: boolean;
    /** RadioClass "has a contact" 0x65AE30. */
    hasRadioContact: boolean;
    /** HasAbility(GuardArea = 16) 0x70D0D0 OR TechnoType+0xD39 `DefaultToGuardArea` (asm:1357517-1357523). */
    defaultToGuardArea: boolean;
    /** UnitType+0xE0E `Harvester`. */
    harvester: boolean;
    /** The LandType of the member's cell (CellClass+0xEC) is Tiberium. */
    onOre: boolean;
    /** TechnoType+0x404 `DeploysInto` is set. */
    deploysInto: boolean;
    /** InfantryType+0xEC3 `Engineer`. */
    engineer: boolean;
    /** An aircraft above the ground layer. */
    inAir: boolean;
    /** +0x2FC Ammo; -1 is unlimited. */
    ammo: number;
    /** +0x118 the passenger count. */
    passengers: number;
    /** AircraftType+0x3E8 `Dock` has an entry. */
    hasDocks: boolean;
    /** TechnoType+0xE0D `AirportBound`. */
    airportBound: boolean;
}

/** What EnterIdleMode reads of the rules (Rules satisfies it through Team.ts). */
export interface IdleRules {
    /** `[IQ] GuardArea`, Rules+0x1440. */
    guardArea: number;
    /** GetMissionControl 0x5B3A00: `Zombie` (+5) and `Paralyzed` (+7). */
    missionControl(mission: Mission): { zombie: boolean; paralyzed: boolean };
}

/**
 * The return of an armed unit (c:679341-679347, asm:1419900-1419925) and of an infantryman
 * (c:239503-239509, asm:505706-505714): the mission is Guard or Area Guard, or its record has
 * `Paralyzed` or `Zombie`. GetCurrentMission is never -1 in the port.
 */
function standsIdle(v: IdleView, rules: IdleRules): boolean {
    const control = rules.missionControl(v.mission);
    return v.mission === Mission.Guard || v.mission === Mission.AreaGuard || control.zombie || control.paralyzed;
}

/**
 * UnitClass::EnterIdleMode 0x738970 (SPEC-TEAM-75, -76).
 * ceiling: ReleaseLocomotor 0x70FEE0 on a LocomotorTarget (+0x2AC, c:679298-679299), and
 * SendToFirstLink (vtable +0x274, RadioCommand 3) of a unit on Move with no NavCom on its cell
 * centre (c:679300-679307), are not ported; the Guard paths release a held object through the
 * Stop. Upgrade path: both with the Magnetron's team row and a radio command table.
 * ceiling: the loaner Unload (+0x3D4, c:679359-679363), the Weeder (+0xE0F, LandType Weeds),
 * IsDeploying (+0x68C, folded into Unload with DeploysInto), the Area Guard bars +0x2D8 and
 * +0x2DC and BunkerLinkedItem +0x2E4 (c:679354-679357), and the Bunker test of the end
 * (c:679383-679391) have no field in the port, and no stock unit reaches them. Upgrade path: row 1.7.
 */
export function vehicleIdleMission(v: IdleView, rules: IdleRules): IdleChoice {
    if (v.megaMission) {
        return KEEP;
    }
    let choice: IdleChoice;
    if (v.hasNavCom) {
        choice = Mission.Move;
    }
    else if (v.harvester) {
        // c:679316-679337: SetTarget(0) and SetDestination(0) follow; the port's Stop does both.
        if (v.hasRadioContact || v.mission === Mission.Harvest || v.queuedMission === Mission.Harvest) {
            return KEEP;
        }
        choice = v.human && !v.onOre ? Mission.Guard : Mission.Harvest;
    }
    else if (v.armed) {
        if (standsIdle(v, rules)) {
            return KEEP;
        }
        const areaGuard = (v.iq >= rules.guardArea || v.defaultToGuardArea) && !v.inTeam;
        choice = areaGuard ? Mission.AreaGuard : Mission.Guard;
    }
    else {
        // c:679364-679380: SetTarget(0) and SetDestination(0) follow Guard; the Stop does both.
        // This return never decides the outcome: the end test at c:679392-679394 also gives KEEP
        // on Unload and Area Guard. Kept in retail's order for fidelity.
        if ((v.mission === Mission.Unload && v.deploysInto) || v.mission === Mission.AreaGuard) {
            return KEEP;
        }
        choice = Mission.Guard;
    }
    // c:679392-679394: no QueueMission while +0xAC is Patrol, Area Guard, Unload or Eaten.
    const unqueued = [Mission.Patrol, Mission.AreaGuard, Mission.Unload, Mission.Eaten];
    return unqueued.includes(v.mission) ? KEEP : choice;
}

/**
 * InfantryClass::EnterIdleMode 0x51CBA0 (SPEC-TEAM-77).
 * ceiling: a slave (+0x2DC, c:239524-239528) and `VehicleThief` (+0xEC6) have no field the
 * choice reads; an AI slave picks as any unarmed infantryman (Guard). Upgrade path: the slave
 * owner on the infantryman, and a VehicleThief rules key.
 */
export function infantryIdleMission(v: IdleView, rules: IdleRules): IdleChoice {
    if (v.megaMission) {
        return KEEP;
    }
    // c:239484-239502: Attack, Sabotage, Capture or Move, the mission the queue already runs.
    if (v.hasTarget) {
        return v.mission === Mission.Sabotage || v.mission === Mission.Capture ? v.mission : Mission.Attack;
    }
    if (v.hasNavCom) {
        return v.mission === Mission.Sabotage || v.mission === Mission.Capture ? v.mission : Mission.Move;
    }
    if (standsIdle(v, rules)) {
        return KEEP;
    }
    let choice: Mission;
    if (v.human || v.inTeam) {
        // c:239510-239519.
        choice = v.defaultToGuardArea && !v.inTeam ? Mission.AreaGuard : Mission.Guard;
    }
    else if (v.iq >= rules.guardArea) {
        // c:239521-239540.
        choice = v.armed || v.engineer ? Mission.AreaGuard : Mission.Guard;
    }
    else {
        choice = Mission.Guard;
    }
    // c:239544-239546: no QueueMission while +0xAC is Patrol or Area Guard.
    return v.mission === Mission.Patrol ? KEEP : choice;
}

/**
 * AircraftClass::EnterIdleMode 0x4176F0 (SPEC-TEAM-78). Move is the landing cell (0x41A160),
 * Enter the dock (TryNearestDockBuilding, vtable +0x528) or, for `AirportBound` with none, Crash.
 * ceiling: MissionIsOverriden (:96-105) has no field; the Airstrike (+0x294) of the paradrop and
 * spy plane exits (:106-115) is always 0. A loaner (+0x3D4: :137-145, :175-188, :211-216) and the
 * LiberateMember of an airborne member from here (:161-167) are not ported. "On the ground" is
 * the zone (InWhichLayer 2; Landing_Altitude and `MissileSpawn` are not read, :131-133). The dock
 * search is not ported: a type with `Dock=` lands, and Team.ts gives it the Stop, after which
 * WingedLocomotor.tickStationary docks or crashes an `AirportBound` aircraft. Upgrade path: row
 * 1.6b-2b-4 (the dock search, the loaner, the override).
 */
export function aircraftIdleMission(v: IdleView, _rules: IdleRules): IdleChoice {
    const exits = [Mission.Retreat, Mission.ParadropApproach, Mission.ParadropOverfly, Mission.SpyplaneApproach, Mission.SpyplaneOverfly];
    if (exits.includes(v.mission) || v.queuedMission === Mission.ParadropApproach || v.queuedMission === Mission.SpyplaneApproach) {
        return KEEP;
    }
    const fallback = !v.human && !v.inTeam && v.armed ? Mission.AreaGuard : Mission.Guard;
    let choice: Mission;
    if (!v.inAir) {
        choice = fallback;
    }
    else if (v.passengers > 0) {
        choice = Mission.Move;
    }
    else if (!v.armed) {
        if (v.inTeam) {
            return KEEP;
        }
        choice = Mission.Move;
    }
    else if ((v.ammo !== 0 && v.hasTarget && v.mission === Mission.Attack) || v.queuedMission === Mission.Attack) {
        choice = Mission.Attack;
    }
    else if ((v.hasNavCom && v.mission === Mission.Enter) || !v.hasDocks) {
        choice = fallback;
    }
    else {
        choice = Mission.Enter;
    }
    // :227-243: an armed aircraft at Ammo 0 with no contact docks, or crashes when AirportBound.
    if (v.ammo === 0 && v.armed && !v.hasRadioContact && (v.hasDocks || v.airportBound)) {
        choice = Mission.Enter;
    }
    // :244-246: a contact gives Enter, the dock link the port's queue already runs.
    return v.hasRadioContact ? KEEP : choice;
}

/** The port's answer to a choice: keep the queue, or the Stop then `guardMode`, or the Stop then a GatherOreTask. */
export type IdleOrder = "keep" | "guard" | "areaGuard" | "harvest";

/**
 * QueueMission of the choice on the port's queue (SPEC-TEAM-73): Guard is the Stop with `guardMode`
 * off, Area Guard the Stop with it on, Harvest the Stop and a GatherOreTask. An aircraft's landing
 * cell (Move) and dock (Enter) are the Stop with `guardMode` off. Every other mission is one the
 * queue already runs, so the queue stays.
 * ceiling: Retreat, Hunt and Unload come only from a loaner, which the port has none of. Upgrade
 * path: row 1.7.
 */
export function idleOrder(choice: IdleChoice, aircraft: boolean): IdleOrder {
    switch (choice) {
        case Mission.Guard:
            return "guard";
        case Mission.AreaGuard:
            return "areaGuard";
        case Mission.Harvest:
            return "harvest";
        case Mission.Move:
        case Mission.Enter:
            return aircraft ? "guard" : "keep";
        default:
            return "keep";
    }
}
