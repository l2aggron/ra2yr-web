import { isQuietAi } from '../house/isRetailAiHouse';
import { isHumanControlled } from "../house/isHumanControlled";
import { cellObject } from "@/game/team/cellObject";
import { ObjectType } from "@/engine/type/ObjectType";
import { Coords } from "@/game/Coords";
import { isLive, navCom } from "@/game/team/navCom";
import type { Game } from "@/game/Game";
import { MoveToDockTask } from "@/game/gameobject/task/MoveToDockTask";
import { AttackTask } from "@/game/gameobject/task/AttackTask";
import { GatherOreTask } from "@/game/gameobject/task/harvester/GatherOreTask";
import { AttackMoveTask } from "@/game/gameobject/task/move/AttackMoveTask";
import { MoveTask } from "@/game/gameobject/task/move/MoveTask";
import type { Task } from "@/game/gameobject/task/system/Task";
import { TaskStatus } from "@/game/gameobject/task/system/TaskStatus";
import { DockableTrait } from "@/game/gameobject/trait/DockableTrait";
import { ADJACENT_CELL } from "@/game/gameobject/trait/ParasiteableTrait";
import { currentMission, fleeFacing8 } from "@/game/gameobject/unit/crush";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import type { Tile } from "@/game/map/Tile";
import { aircraftIdleMission, idleOrder, infantryIdleMission, vehicleIdleMission, type IdleChoice, type IdleOrder, type IdleRules, type IdleView } from "@/game/team/idleMission";
import { SCRIPT_ACTION_COUNT, scriptActions } from "@/game/team/scriptActions";
import { EnterBuildingTask } from "@/game/gameobject/task/EnterBuildingTask";
import { buildingEntryTask, prepareBuildingEntry } from "./scriptEnterBuilding";
import { GarrisonBuildingTask } from "@/game/gameobject/task/GarrisonBuildingTask";
import { AbsorbIntoBuildingTask } from "@/game/gameobject/task/AbsorbIntoBuildingTask";
import { EnterBunkerTask } from "@/game/gameobject/task/EnterBunkerTask";
import type { TaskForceEntry, TeamType } from "@/game/team/TeamTypes";
import { actionHouse, houseOfType, type TriggerHouse } from "@/game/trigger/triggerHouse";
import { LandType } from "@/game/type/LandType";
import { Mission } from "@/game/type/Mission";
import type { SpeedType } from "@/game/type/SpeedType";
import { pushHashString } from "@/util/math";

/**
 * TeamClass of retail gamemd.exe 1.001: a live team made from a TeamType (yr-port 1.6b-1, 1.6b-2a).
 * This file holds creation (CreateTeam 0x6F09C0 and the constructor 0x6E8A90), the member list
 * (AddMember 0x6EA500, the join test 0x6EA610, LiberateMember 0x6EA870), the count (0x6EA3E0),
 * recruitment (0x6EAA90), the team centre (CalcCenter 0x6EAEE0) and the threat sum, the parts of
 * TeamClass::Update 0x6E9140 that are not the script stepper, the pointer expiry 0x6EAE60 and the
 * destructor 0x6E8DE0. Since 1.6b-2b part 1 also four of the five join tests that were open, SetTarget(0)
 * on the recruit and the idle order a live member gets on leaving. Since 1.6b-2c the regroup cell
 * (Focus +0x40) of the stop 0x6EA0D0 with Safety_Point 0x4CBC40 and FetchALeader 0x6EC3D0, and
 * UpdateMembers 0x6EBAD0. Since 1.6b-2b-2 the mission test 0x5B36E0 of the join test, on the
 * mission model of crush.ts `currentMission`. Since 1.6b-2b-3 the mission EnterIdleMode picks
 * (idleMission.ts), mapped onto the queue in `enterIdleMode`. Since 1.6c the running branch of the
 * update: the suspend gate, the gates of a running team, the regroup form 0x6EB870 and the step,
 * which dispatches through the 65-slot table of scriptActions.ts. Since 1.6d the team target layer:
 * +0x3C, AssignMissionTarget 0x6E9050, +0x82, the copies of +0x3C into an empty Focus and the
 * pointer expiry of both (SPEC-TEAM-94..96); the handlers of script actions 3 and 11 are in
 * scriptActions.ts (SPEC-TEAM-97, -98).
 * Spec: kflow/specs/teams-scripts.md SPEC-TEAM-10..33, -44..-79, -80..-98. `c:N` and `asm:N` are lines of
 * kflow/sources/gamemd-decompile/RA2YR_ReSource/decompile-results/gamemd.exe.c and .asm.
 */

/** What a team reads of a house (Player satisfies it). */
export interface TeamHouse extends TriggerHouse {
    quietAi?: boolean;
    enemyHouse?: TeamHouse;
    isAi: boolean;
    /** HouseClass+0x24C IQ (Player.iq): EnterIdleMode compares it with `[IQ] GuardArea`. */
    readonly iq?: number;
    isInPlayerControl: boolean;
    readonly isNeutral: boolean;
    getOwnedObjectsByType(type: ObjectType, includeLimbo?: boolean): readonly any[];
}

/** What a team reads and writes of a member (Techno satisfies it). */
export interface TeamMember {
    flashTicks?: number;
    readonly id: number;
    readonly name: string;
    readonly type: ObjectType;
    owner: TeamHouse | undefined;
    isDestroyed: boolean;
    isSpawned: boolean;
    inPlayfield?: boolean;
    limboData?: unknown;
    healthTrait?: { getHitPoints(): number };
    secondaryWeapon?: unknown;
    onBridge?: boolean;
    berserkTrait?: { isActive(): boolean };
    c4?: boolean;
    rules: {
        movementZone?: import("@/game/type/MovementZone").MovementZone;
        guardRange?: number;
        airRangeBonus?: number;
        turretCount?: number;
        isGattling?: boolean;
        c4?: boolean;
        vhpScan?: import("@/game/type/VhpScan").VhpScan;
        landTargeting?: number;
        ammo?: number;
        passengers?: number;
        /** TechnoType+0x670 `ThreatPosed`: what GetThreatValue (vtable +0x2C0) of a Foot returns. */
        threatPosed: number;
        /** TechnoType+0x634 `TechLevel`. */
        techLevel: number;
        /** TechnoType+0x404 `DeploysInto` (a BuildingType there; the name here, empty for none). */
        deploysInto: string;
        isSimpleDeployer?: boolean;
        deployer?: boolean;
        /** TechnoType+0x678: the `Speed` byte (TechnoRules.iniSpeedToByte). */
        speedByte: number;
        /** TechnoType+0xCCE `Naval`. */
        naval: boolean;
        speedType?: SpeedType;
        /** TechnoType+0xE0D `AirportBound` (asm:52533-52545): the radio test spares such an aircraft. */
        airportBound?: boolean;
        /** TechnoType+0x5FC `LeadershipRating`: FetchALeader takes the highest (SPEC-TEAM-82). */
        leadershipRating: number;
        /** TechnoType+0xD6A `BalloonHover`: UpdateMembers re-sends such a member (SPEC-TEAM-85). */
        balloonHover?: boolean;
        /** UnitType+0xE0E `Harvester` (EnterIdleMode, SPEC-TEAM-75). */
        harvester?: boolean;
        /** InfantryType+0xEC3 `Engineer` (EnterIdleMode, SPEC-TEAM-77). */
        engineer?: boolean;
        agent?: boolean;
        occupier?: boolean;
        /** AircraftType+0x3E8 `Dock` (EnterIdleMode, SPEC-TEAM-78). */
        dock?: readonly string[];
    };
    /** TechnoType+0xD39 `DefaultToGuardArea` OR the veteran GuardArea ability (Techno.defaultToGuardArea). */
    defaultToGuardArea?: boolean;
    /** The cell the member stands on: its LandType (CellClass+0xEC). */
    tile?: { landType: LandType };
    /** The map tag the object carries (ObjectClass+0x34). */
    tag?: unknown;
    /** FootClass+0x5D4: the team the object is a member of. */
    team?: Team;
    /** +0x214: Group. */
    teamGroup: number;
    /** +0x421: the Recruitable mark A of a map line. */
    recruitableA: boolean;
    /** +0x422: the Recruitable mark B; AddMember writes AreTeamMembersRecruitable here. */
    recruitableB: boolean;
    /** +0x689: the member has reached the team (SPEC-TEAM-45). */
    teamInitiated: boolean;
    position: {
        getMapPosition(): { x: number; y: number } | undefined;
        /** `y` is the height: Location.Z of retail (ObjectClass+0xA4), here 104.5 per level. */
        readonly worldPosition?: { y: number };
        /** The height above the tile in levels; GetHeight (vtable +0x1C8 = 0x5F5F40) is its sign. */
        readonly tileElevation?: number;
    };
    /** ZoneType.Air is IsInAir (vtable +0x54) of the port. */
    zone?: ZoneType;
    /** The locomotor's Is_Moving (+0x674, its vtable +0x10). */
    moveTrait?: { isMoving(): boolean; isDisabled?(): boolean };
    deployerTrait?: { isDeployed(): boolean; setDeployed?(deployed: boolean): void };
    transportReturnCell?: TeamTile;
    transportTrait?: { units: readonly any[] };
    /** +0x425 IsCrashing. */
    isCrashing?: boolean;
    /** +0x2FC Ammo: -1 is unlimited; the port's `undefined` (no AmmoTrait) is the same. */
    ammo?: number;
    /** The WeaponType of GetWeapon(0) (vtable +0x3F8 = 0x70E140), elite included. */
    primaryWeapon?: unknown;
    /** The trait list; the join test finds DockableTrait in it (the radio links). */
    traits?: { find(type: unknown): unknown };
    /** +0x1CC DrainTarget is set (0x70FEB0). */
    drainTrait?: { isActive(): boolean };
    /** +0x2B0 LocomotorSource is set: a Magnetron holds the object in its beam. */
    magnetizedTrait?: { isLifted(): boolean };
    /**
     * Techno +0x271, which the head member's vtable +0x1D8 reads (asm:1344274-1344277 via
     * .rdata:007E247C): the running gate of the update regroups while it is on (SPEC-TEAM-90).
     */
    warpedOutTrait?: { isActive(): boolean };
    /**
     * SetTarget (vtable +0x3C8) of the port. `currentTarget` is a TS-private field of AttackTrait;
     * the team reads it through this structural type, as AttackTrait's own scan does on another unit.
     */
    attackTrait?: {
        chosenWeapon(member: TeamMember, obj: unknown, tile: TeamTile, game: TeamGame): any;
        canAttackThroughDisguise(member: TeamMember, obj: unknown, disguise: unknown, game: TeamGame, force: boolean, passive: boolean, scan: boolean): boolean;
        vhpThreatScore(obj: unknown, member: TeamMember, weapon: unknown, distance: number, game: TeamGame, coordsGiven: boolean): number;
        selectWeaponVersus(member: TeamMember, target: unknown, game: TeamGame, force: boolean, passive: boolean, attackPass: boolean): unknown;
        createAttackTask(game: TeamGame, obj: unknown, tile: TeamTile, weapon: unknown, options: { force: boolean }): Task;
        isFireIllegal(member: TeamMember, target: unknown, game: TeamGame): boolean;
        currentTarget?: AttackTarget;
        dropTarget(obj: TeamMember, target: unknown): void;
    };
    /** Techno.guardMode: with no task, the port's Area Guard (crush.ts `currentMission`). */
    guardMode?: boolean;
    guardArea?: { housePost?: boolean };
    awaitingHouseExit?: boolean;
    /**
     * The order queue: clearOrders + cancelAllTasks make the port's Stop. The tasks stand for the
     * mission (`missionOf`) and the NavCom (+0x5A4) of retail (`navCom`).
     */
    unitOrderTrait?: {
        clearOrders(): void;
        cancelAllTasks(): void;
        getTasks(): readonly TeamTask[];
        addTask(task: Task): void;
        removeTask(task: Task): void;
    };
}

/** A task of a member's order queue, as the join test and UpdateMembers read it (Task satisfies it). */
export interface TeamTask {
    huntEntry?: boolean;
    status: TaskStatus;
    /** The retail mission the task stands for (Task.getMission). */
    getMission(): Mission;
}

/** What a script handler reads of a member (`Team.memberView`). */
export interface TeamMemberView {
    /** Alive (+0x90), with hit points (+0x6C) and not in limbo (+0x81). */
    live: boolean;
    /** TarCom (+0x2B4) is set. */
    hasTarget: boolean;
    /** NavCom (+0x5A4): the cell of the member's live MoveTask. */
    navCom: TeamTile | undefined;
    /** GetCurrentMission (vtable +0x184) as EnterIdleMode reads it (`idleMissionOf`). */
    mission: Mission;
    /** QueuedMission (+0xB4, `queuedMissionOf`): the mission of a pending switch, none without one. */
    queuedMission: Mission | undefined;
    /** ObjectClass::DistanceTo 0x5F6360 from the member to the zone (+0x34); 0 with no zone. */
    zoneDistance: number;
}

/** A building of the owner, as the stop's search reads it (Building satisfies it). */
export interface TeamBuilding {
    readonly id: number;
    isSpawned: boolean;
    limboData?: unknown;
    /** The WeaponType of GetWeapon(0) (vtable +0x3F8 = 0x4526F0 for a building). */
    primaryWeapon?: unknown;
    /** BuildingType+0x16A9 `UnitRepair`. */
    rules: { unitRepair: boolean; wall?: boolean };
    /**
     * getMapPosition is BuildingClass::GetCoords 0x447AC0, the foundation centre: ObjectFactory
     * gives a building the centre offset of Building.getFoundationCenterSpot.
     */
    position: { getMapPosition(): { x: number; y: number } | undefined; readonly worldPosition?: { y: number } };
}

/** A map tile as the team holds it (CellClass). */
export interface TeamTile {
    landType?: LandType;
    onBridgeLandType?: LandType;
    rx: number;
    ry: number;
    /** The tile height in levels (Tile.z); a waypoint tile of the test fakes has none. */
    z?: number;
}

/** An object a team target points at (TeamMember and TeamBuilding satisfy it). */
export interface TeamTargetObject {
    readonly isSpawned?: boolean;
    readonly type?: ObjectType;
    readonly tile?: Partial<TeamTile> & { landType?: LandType };
    getFoundation?(): { width: number; height: number };
    readonly id: number;
    position: { getMapPosition(): { x: number; y: number } | undefined; readonly worldPosition?: { y: number } };
}

/**
 * An AbstractClass pointer of a team target field, +0x3C and the Focus +0x40: a cell or an object
 * (yr-port 1.6d fork h). The hash and the debug view encode it as the zone: a cell as rx, ry, an
 * object as -2 and its id, none as -1.
 */
export type TeamTarget = TeamTile | TeamTargetObject;

/** An object target, not a cell (WhatAmI is not 11). */
export function isTargetObject(target: TeamTarget): target is TeamTargetObject {
    return "position" in target;
}

/** An object on a tile, as the centre's occupancy test reads it (GameObject satisfies it). */
export interface TeamTileObject extends Partial<TeamTargetObject> {
    onBridge?: unknown;
    isTechno(): boolean;
    isTerrain(): boolean;
}

/** What a team reads of the game (Game satisfies it). */
export interface TeamGame {
    orderFireSale?(house: TeamHouse): void;
    isValidTarget(obj: unknown): boolean;
    alliances: { haveSharedIntel(a: unknown, b: unknown): boolean };
    aiTriggers?: import("./AiTriggerSelection").AiTriggerSelection;
    isAlliedWithObject(source: { owner?: TeamHouse }, target: any): boolean;
    createTarget(obj: unknown, tile: TeamTile): unknown;
    /** The retail TeamClass vector, in creation order. */
    teams: Team[];
    isCampaign: boolean;
    currentTick: number;
    teamData?: { readonly teamTypes: readonly TeamType[] };
    rules: {
        getLandRules(land: LandType): { getSpeedModifier(speed: SpeedType): number };
        getBuildingNameByIndex(index: number): string | undefined;
        general: {
            threatPerOccupant: number;
            dissolveUnfilledTeamDelay: number;
            /** `Stray`, Rules+0x171C, leptons (SPEC-TEAM-84). */
            stray: number;
            /** `RelaxedStray`, Rules+0x1720, leptons (SPEC-TEAM-84). */
            relaxedStray: number;
            /** `CloseEnough`, Rules+0x1718, leptons (SPEC-TEAM-86). */
            closeEnoughLeptons: number;
        };
        findCountryByName(text: string): string | undefined;
        getCountryNames(): string[];
        /** `[IQ] GuardArea`, Rules+0x1440 (SPEC-TEAM-79). */
        iq: { guardArea: number };
        ai: { patrolScan: number; pathDelay: number };
        /** GetMissionControl 0x5B3A00: the [MissionControl] record of a mission (SPEC-TEAM-67, -79). */
        missionControl(mission: Mission): { noThreat: boolean; recruitable: boolean; zombie: boolean; paralyzed: boolean };
    };
    flagToWin(): void;
    flagToLose(): void;
    triggers: {
        toggleGlobalVariable(id: string, value: boolean): void;
        toggleLocalVariable(id: string, value: boolean): void;
        raiseTeamLeavesMap(direction: "forward" | "reverse"): void;
        createTeamTag(id: string): { id: string } | undefined;
        tagChanged(object: TeamMember, from: unknown, to: unknown): void;
        releaseTeamTag(tag: { id: string }): void;
        isTagLive(tag: { id: string }): boolean;
    };
    map: {
        getTheaterType(): number;
        getWaypoint(n: number): { rx: number; ry: number } | undefined;
        getTileAtWaypoint(n: number): TeamTile | undefined;
        tiles: { getByMapCoords(rx: number, ry: number): TeamTile | undefined | null };
        /** MapClass::IsWithinUsableArea 0x578540 with 1 as its second argument (SPEC-TEAM-95). */
        isWithinBounds(tile: TeamTile): boolean;
        terrain: {
            readonly movementRegionVersion?: number;
            getPassableSpeed(tile: TeamTile, speedType: SpeedType, isInfantry: boolean, bridgeLevel: boolean, ignoredBlockers?: any[], skipBlockerCheck?: boolean): number;
        };
        tileOccupation: {
            getBridgeOnTile(tile: TeamTile): { tileElevation: number } | undefined;
            getGroundObjectsOnTile(tile: TeamTile): readonly TeamTileObject[];
        };
    };
    getAllPlayers(): readonly any[];
}

/** The six member counts of TeamClass+0x88: one per TaskForce entry. */
const ENTRY_SLOTS = 6;
/** The group a team takes candidates of any group from (0x6EAA90 c:618801). */
const ANY_GROUP = -2;
/** Squared-distance penalty of a candidate of another group (c:618803-618804). */
const OTHER_GROUP_PENALTY = 12800;
/** Script action 8, Unload: a member with mark B off may join while it runs (c:618567-618568). */
const UNLOAD_ACTION = 8;
/** Action house values 4475..4482: the house on start location 0..7 (triggerHouse.ts). */
const START_LOCATION_HOUSE_FIRST = 4475;
/** Script actions 53 and 54 (the two gathers): UpdateMembers reads RelaxedStray (c:619549-619553, c:619580-619584). */
const GATHER_ACTIONS = [53, 54];
/** Script action 3: a next line of this action lets a member count as arrived (c:619589-619602). */
const NEXT_ACTION_ARRIVES = 3;
/** The best cost the building search starts from (c:618326). */
const NO_COST = 0x7fffffff;

export { isHumanControlled };

/**
 * The owner of a team made with no house passed: the TeamType's `House=` (+0xC4), or the house
 * its placeholder names (+0xC8, IsSpecialType / FindOwnerHouse, c:623313-623318).
 * `<Player @ A>`..`<Player @ H>` is the house on start location 0..7, as action house values
 * 4475..4482; `<none>` and a name no HouseType has give no house; any other name is the first
 * house of that HouseType (0x502D30).
 * ceiling: retail resolves `House=` once, at the TeamType read, and an unresolvable text there
 * keeps the owner of an earlier read (c:623844); the port resolves the last text when the team is
 * made. Upgrade path: resolve in the TeamType reader once the houses exist before the read.
 */
export function resolveTeamOwner(game: TeamGame, type: TeamType): TeamHouse | undefined {
    const name = type.houseName;
    if (name === null || name.toLowerCase() === "<none>") {
        return undefined;
    }
    const players = game.getAllPlayers() as TeamHouse[];
    const slot = /^<Player @ ([A-H])>$/i.exec(name);
    if (slot) {
        const index = slot[1].toUpperCase().charCodeAt(0) - 65;
        return actionHouse(START_LOCATION_HOUSE_FIRST + index, { house: undefined, eventHouse: undefined }, players);
    }
    const country = game.rules.findCountryByName(name);
    if (country === undefined) {
        return undefined;
    }
    return houseOfType(game.rules.getCountryNames().indexOf(country), players);
}

/**
 * TeamTypeClass::CreateTeam 0x6F09C0 (c:623308-623342). The owner is `house`, else the TeamType's
 * (resolveTeamOwner); none means no team. Unless `knowWhatImDoing` (the global IKnowWhatImDoing,
 * which trigger action 4 raises around its call, asm:1267616-1267629), `Max` of 0 or more caps the
 * live teams: in a campaign the TeamType's live instances (+0xDC), in any other mode the teams of
 * this TeamType that this house owns (0x5095D0, c:223295-223317).
 */
export function createTeam(game: TeamGame, type: TeamType, house?: TeamHouse, knowWhatImDoing = false): Team | undefined {
    const owner = house ?? resolveTeamOwner(game, type);
    if (!owner) {
        return undefined;
    }
    if (!knowWhatImDoing && type.max >= 0) {
        const live = game.isCampaign
            ? type.liveInstances
            : game.teams.filter((team) => team.type === type && team.owner === owner).length;
        if (live >= type.max) {
            return undefined;
        }
    }
    return new Team(game, type, owner);
}

/** squared 2D distance in int32, as Math::DistSq2D 0x5F6560 (c:419716-419729). */
function distSq(obj: TeamMember, x: number, y: number): number {
    const position = obj.position.getMapPosition();
    const dx = (((position?.x ?? 0) | 0) - x) | 0;
    const dy = (((position?.y ?? 0) | 0) - y) | 0;
    return (Math.imul(dx, dx) + Math.imul(dy, dy)) | 0;
}

/** InLimbo (ObjectClass+0x81), independent of IsInPlayfield (+0x3D5). */
export function isInLimbo(obj: { isSpawned: boolean; limboData?: unknown }): boolean {
    return !obj.isSpawned || (obj.limboData !== undefined && obj.limboData !== null);
}

/**
 * A member the team code walks: alive (+0x90), with hit points (+0x6C) and not in limbo (+0x81).
 * The reinforcement join exception ends before the update (c:619444, c:619464, c:619546, c:619573).
 */
function isLiveMember(obj: TeamMember): boolean {
    return !obj.isDestroyed && (obj.healthTrait?.getHitPoints() ?? 0) !== 0 && !isInLimbo(obj);
}

/**
 * RadioClass "has at least one contact" (0x65AE30, which ReSource names `Team::AllMembersValid`):
 * the walk of the contact list +0xE4 up to its capacity +0xE8 (asm:1041827-1041851).
 * The port's radio contacts are the dock link and the dock reservation of DockableTrait.
 * ceiling: the port keeps no radio contact for the other links retail opens: a unit leaving its
 * factory (ExitFactoryTask), a unit boarding a transport, a tank entering a Tank Bunker. Upgrade
 * path: a contact list on the object, written where those links start and end.
 */
export function hasRadioContact(obj: TeamMember): boolean {
    const radio = obj.traits?.find(DockableTrait) as DockableTrait | undefined;
    return !!(radio?.dock || radio?.reservedDock);
}

/** The zone (+0x34) is an AbstractClass pointer: a cell, or since 1.6b-2a an object (SPEC-TEAM-53). */
export function isMemberZone(zone: TeamTile | TeamMember): zone is TeamMember {
    return "position" in zone;
}

/**
 * FootClass vtable +0x4E0 = 0x4DBFD0 (c:182912-182921; the slot of Unit, Infantry and Aircraft,
 * asm:1713292, asm:1693443, and the AircraftClass vtable 0x7E22A4 holds 0x4DBFD0 there too): true
 * when the type's TechLevel (+0x634) is -1, it has DeploysInto (+0x404), or its Speed byte (+0x678)
 * is 13 or less (ini Speed 5 or less). CalcCenter counts such a member twice under GuardSlower.
 * The function tests GetWeapon(0) (vtable +0x3F8) first, but TechnoClass::GetWeapon 0x70E140
 * (asm:1347380-1347425) returns 0 only for index -1 and none of the three classes overrides it,
 * so that test never holds and a member with no primary weapon is not counted twice for it.
 */
function weighsDouble(obj: TeamMember): boolean {
    const rules = obj.rules;
    return rules.techLevel === -1 || !!rules.deploysInto || rules.speedByte <= 13;
}

/**
 * The closest member's IsCellOccupied (vtable +0x1AC) on the centre cell, called with
 * (cell, -1, -1, 0, 1) (c:619149-619158): a non-zero Move makes that member the zone.
 * ceiling: an approximation of the three overrides (UnitClass 0x73F0A0, InfantryClass 0x51BF90,
 * AircraftClass 0x4196B0, the last a landing test): blocked when the member's speed type has
 * speed 0 on the tile, or a techno or terrain object other than the member stands on it. Not
 * ported: the infantry sub-cells, the Move codes, the bridge level, the aircraft landing rules.
 * Upgrade path: port the three functions when a script action reads the Move code.
 */
function blocksCentre(game: TeamGame, obj: TeamMember, tile: TeamTile): boolean {
    const speedType = obj.rules.speedType;
    if (speedType !== undefined && game.map.terrain.getPassableSpeed(tile, speedType, obj.type === ObjectType.Infantry, false, [], true) <= 0) {
        return true;
    }
    return game.map.tileOccupation.getGroundObjectsOnTile(tile)
        .some((other) => other !== (obj as unknown) && (other.isTechno() || other.isTerrain()));
}

/** A coordinate in leptons, as vtable +0x48 (GetCoords) gives it. */
interface Coord3 {
    x: number;
    y: number;
    z: number;
}

/**
 * GetCoords (vtable +0x48) of a cell or an object. A cell: CellClass 0x486840 (c:107336-107354),
 * the centre (x * 256 + 128, y * 256 + 128) at the floor height. An object: its map position and
 * world height; a building's map position is BuildingClass::GetCoords 0x447AC0, the foundation
 * centre (c:61751-61770).
 * ceiling: the height is the port's world height, 104.5 leptons per level (Coords.tileHeightToWorld)
 * where retail's LevelHeight is 104, and a cell's floor is its tile level with no ramp height at
 * the centre. Exact on flat ground. Upgrade path: the engine on 104 (crush.ts, HoverBobTrait.ts).
 */
export function coordsOf(target: TeamTarget): Coord3 {
    if (!("position" in target)) {
        return { x: (target.rx << 8) + 128, y: (target.ry << 8) + 128, z: Coords.tileHeightToWorld(target.z ?? 0) | 0 };
    }
    const position = target.position.getMapPosition();
    return { x: (position?.x ?? 0) | 0, y: (position?.y ?? 0) | 0, z: (target.position.worldPosition?.y ?? 0) | 0 };
}

/** The cell of a coordinate (Coord::To_Cell: a signed `/ 256`). */
function cellCoords(coord: Coord3): TeamTile {
    return { rx: Math.trunc(coord.x / 256), ry: Math.trunc(coord.y / 256) };
}

/** The 3D distance of two coordinates, `Math::Sqrt` then RoundToInt (0x7C5F00, which chops). */
export function distance3(a: Coord3, b: Coord3): number {
    const dx = a.x - b.x;
    const dy = a.y - b.y;
    const dz = a.z - b.z;
    return Math.trunc(Math.sqrt(dx * dx + dz * dz + dy * dy));
}

/** Leptons: two objects can each stand up to 91 leptons (64 per axis) off the centre of their cell. */
const SUB_CELL_MARGIN = 192;

/** ObjectClass::DistanceTo 0x5F6360 (c:419624-419655), including the foundation allowance. */
export function distanceTo(from: TeamMember, to: TeamTarget | undefined): number {
    if (!to) return 0;
    const distance = distance3(coordsOf(from), coordsOf(to));
    const size = isTargetObject(to) && to.type === ObjectType.Building && to.getFoundation?.();
    return size ? Math.max(0, distance - 64 * (size.width + size.height)) : distance;
}

/**
 * Safety_Point 0x4CBC40 (c:170467-170615; ReSource names it WalkPathfindingLine), called on the
 * leader with (src, dst, start, end): the first cell near `dst` on the side away from `src` that
 * the leader may stand on, or none. The facing `dir` is `(octant + 3) & 7` of the bearing from
 * `src` to `dst`, which is `fleeFacing8(dst, src, 5)`. For each distance d from `start` up to
 * `end` (excluded) the walk starts at `dst + d * AdjacentCell[dir]`, a cell it does not test: an
 * odd `dir` takes 2d steps along `(dir + 3) & 7`, an even one d steps along `(dir + 2) & 7`, then
 * d along `(dir + 4) & 7`. The first stepped cell whose IsCellOccupied (vtable +0x1AC, called with
 * (cell, facing, -1, 0, 1)) gives 0 is the result.
 * ceiling: IsCellOccupied is `blocksCentre`, the approximation of SPEC-TEAM-53; the facing is not
 * read. A cell off the map counts as blocked: retail's MapClass gives a cell for any coordinate.
 * Upgrade path: the three IsCellOccupied overrides (see `blocksCentre`).
 */
function safetyPoint(game: TeamGame, leader: TeamMember, src: TeamTile, dst: TeamTile, start: number, end: number): TeamTile | undefined {
    const dir = fleeFacing8({ x: dst.rx, y: dst.ry }, { x: src.rx, y: src.ry }, 5);
    for (let distance = start; distance < end; distance++) {
        let rx = dst.rx + distance * ADJACENT_CELL[dir][0];
        let ry = dst.ry + distance * ADJACENT_CELL[dir][1];
        const legs: [number, number][] = dir & 1
            ? [[(dir + 3) & 7, 2 * distance]]
            : [[(dir + 2) & 7, distance], [(dir + 4) & 7, distance]];
        for (const [facing, steps] of legs) {
            for (let step = 0; step < steps; step++) {
                rx += ADJACENT_CELL[facing][0];
                ry += ADJACENT_CELL[facing][1];
                const tile = game.map.tiles.getByMapCoords(rx, ry);
                if (tile && !blocksCentre(game, leader, tile)) {
                    return tile;
                }
            }
        }
    }
    return undefined;
}

/**
 * GetCurrentMission (vtable +0x184 = 0x5B3040 for Infantry, Unit, Aircraft and Building,
 * c:362006-362014): CurrentMission (+0xAC), or QueuedMission (+0xB4) when that is -1. The port has
 * one mission model, crush.ts `currentMission` (SPEC-TEAM-71): the mission the first task of the
 * order queue reports, whatever its status, and with no task Area Guard under `guardMode`, else
 * Guard. A member never reads as -1.
 * ceiling: SuspendedMission (+0xB0) has no field. Retail writes it in Override_Mission 0x5B3650
 * (c:362286-362307; the answer to a hit, c:636004) and reads it in Mission_Revert 0x5B36B0;
 * GetCurrentMission and the team code never read it, and LiberateMember sets it to -1
 * (c:618675). The port's suspended order is the task AttackTrait re-queues behind its override
 * attack (`overrideResumedTask`). A leaving member's idle order cancels it with the rest of the
 * queue only when the choice is Guard, Area Guard or Harvest (the Stop, SPEC-TEAM-72, -73); any
 * other choice keeps the queue and the suspended task. Upgrade path: a mission field on the unit.
 */
export function missionOf(obj: TeamMember): Mission {
    const orders = obj.unitOrderTrait;
    const mission = orders ? currentMission({ unitOrderTrait: orders, guardMode: obj.guardMode }) : Mission.Guard;
    // The post walk is the NavQueue leg of Area Guard (0x4D6AA0).
    return obj.guardArea?.housePost && mission === Mission.Move ? Mission.AreaGuard : mission;
}

/** FootClass::CanBeRecruited 0x4DA230. The production count ignores the team's join exceptions. */
export function canBeRecruited(obj: TeamMember, house: TeamHouse, game: TeamGame, defense = false): boolean {
    return obj.owner === house && !isInLimbo(obj) && (!obj.team || (defense && obj.team.type.isBaseDefense)) && obj.recruitableA
        && ((defense && !game.isCampaign) || game.rules.missionControl(missionOf(obj)).recruitable);
}

export { isLive };

// Deployment and yard placement both leave movers heading elsewhere alone (c:80017-80025).
export function canScatterForPlacement(obj: TeamMember, cell: TeamTile): boolean {
    const destination = navCom(obj);
    return !destination || destination === cell;
}

/**
 * GetCurrentMission (vtable +0x184) == 16 || +0xB4 == 16 (c:619569, c:619575-619576): the member's
 * mission (`missionOf`) is Unload, or its QueuedMission (`queuedMissionOf`, SPEC-TEAM-93) is Unload.
 * An unload, a deploy, an undeploy and a deploy-fire all report Unload (Task.getMission). An unload
 * queued behind a task that still runs is not +0xB4: retail's member runs the current mission until
 * it ends, and the order behind it is the port's queue, not a pending switch.
 */
function isUnloading(obj: TeamMember): boolean {
    return missionOf(obj) === Mission.Unload || queuedMissionOf(obj) === Mission.Unload;
}

type AttackTarget = { obj?: unknown; tile?: TeamTile };

function orderedTarget(task: TeamTask): AttackTarget | undefined {
    if (!isLive(task) || !(task instanceof AttackTask) || task.options.passive) return undefined;
    // AttackTask.target is TS-private, like AttackTrait.currentTarget.
    return (task as unknown as { target: AttackTarget }).target;
}

function validTarget(target: AttackTarget | undefined): boolean {
    return !!target && (target.obj as { isSpawned?: boolean } | undefined)?.isSpawned !== false;
}

function removePendingAttacks(member: TeamMember, matches: (target: AttackTarget) => boolean): void {
    const orders = member.unitOrderTrait;
    if (!orders) return;
    for (const task of orders.getTasks()) {
        if (task.status !== TaskStatus.NotStarted || !(task instanceof AttackTask)) continue;
        const target = orderedTarget(task);
        if (target && matches(target)) orders.removeTask(task);
    }
}

/** Read Mission, TarCom and the presence of NavCom for Coordinate_Attack (c:619337-619384). */
function attackState(member: TeamMember) {
    let mission = queuedMissionOf(member) ?? idleMissionOf(member);
    let tarCom = member.attackTrait?.currentTarget;
    let destination = !!navCom(member);
    let stale = false;
    for (const task of member.unitOrderTrait?.getTasks() ?? []) {
        if (task instanceof MoveToDockTask && isLive(task)) {
            mission = Mission.Enter;
            destination = true;
        }
        const target = orderedTarget(task);
        if (!target) continue;
        if (!validTarget(target)) {
            // A running attack can put a fallback cell in currentTarget after its object dies.
            if (task.status === TaskStatus.Running) stale = true;
            continue;
        }
        if (mission !== Mission.Enter) mission = Mission.Attack;
        tarCom = target;
        if (member.type === ObjectType.Aircraft || (task.status === TaskStatus.Running &&
            task instanceof AttackTask && task.children.some(child => child instanceof MoveTask && isLive(child)))) {
            destination = true;
        }
    }
    return { mission: stale ? Mission.Guard : mission, tarCom: stale ? undefined : tarCom, destination };
}

function hasDestination(member: TeamMember): boolean {
    return attackState(member).destination;
}

/** TarCom (+0x2B4) is set. */
function hasTarget(obj: TeamMember): boolean {
    return !!obj.attackTrait?.currentTarget;
}

/**
 * The mission EnterIdleMode reads (idleMission.ts `IdleView.mission`): `missionOf`, except that a
 * first task that is a passive AttackTask (AttackTrait's guard scan) reads as Guard, or Area Guard
 * under `guardMode`. Only the idle choice reads it so; AttackTask.getMission stays Attack, which
 * the Scatter, Retaliate and join tests read (SPEC-TEAM-71).
 * ceiling: retail's guard scan keeps Mission_Guard and sets TarCom; the port runs it as an attack
 * task. Upgrade path: a mission field on the unit (see `missionOf`).
 */
function idleMissionOf(obj: TeamMember): Mission {
    const first = obj.unitOrderTrait?.getTasks()[0] as (TeamTask & { options?: { passive?: boolean } }) | undefined;
    if (first?.options?.passive && first.getMission() === Mission.Attack) {
        return obj.guardMode ? Mission.AreaGuard : Mission.Guard;
    }
    return missionOf(obj);
}

/**
 * QueuedMission (+0xB4, SPEC-TEAM-93): a pending switch, not an order for later. QueueMission writes
 * it and NextMission takes it over on the member's next mission tick (c:362228-362236). The port's
 * matching state is a first task that is no longer live: the first live task is then the mission
 * the member turns to. A live first task gives none. UpdateMembers (`isUnloading`) and EnterIdleMode
 * (`idleView`) read this one stand-in.
 * ceiling: retail's +0xB4 holds a switch for up to one mission tick while the old mission is
 * still current; the port reads it only once the first task is no longer live (Finished,
 * Cancelling or Cancelled). Upgrade path: a mission field on the unit (see `missionOf`).
 */
function queuedMissionOf(obj: TeamMember): Mission | undefined {
    const tasks = obj.unitOrderTrait?.getTasks() ?? [];
    if (tasks.length === 0 || isLive(tasks[0])) {
        return undefined;
    }
    return tasks.find(isLive)?.getMission();
}

/** A CDTimer of the team: the start frame and the time left at that frame (+0x58/+0x60, +0x64/+0x6C). */
export interface TeamTimer {
    start: number;
    left: number;
}

/**
 * The time left of a CDTimer (0x6E9140 c:617576-617587; Locomotor::GetSpeed, which ReSource names so,
 * for the guard timer at c:617753): a start of -1 is a stopped timer that returns its stored value;
 * else 0 once `now - start >= left` (a signed compare), and `left - (now - start)` before. int32.
 */
export function timeLeft(timer: TeamTimer, now: number): number {
    if (timer.start === -1) {
        return timer.left;
    }
    const elapsed = (now - timer.start) | 0;
    return elapsed >= timer.left ? 0 : (timer.left - elapsed) | 0;
}

/**
 * What EnterIdleMode reads of a member. `noDestination` is the SetDestination(0) that
 * UpdateMembers runs before the call (c:619662): the member then reads as having no NavCom.
 * HaveMegaMission is an AttackMoveTask as the first live task.
 */
function idleView(game: TeamGame, obj: TeamMember, noDestination: boolean): IdleView {
    const owner = obj.owner;
    return {
        human: !!owner && isHumanControlled(owner, game.isCampaign),
        iq: owner?.iq ?? 0,
        inTeam: obj.team !== undefined,
        armed: obj.primaryWeapon !== undefined,
        mission: idleMissionOf(obj),
        queuedMission: queuedMissionOf(obj),
        megaMission: obj.unitOrderTrait?.getTasks().find(isLive) instanceof AttackMoveTask,
        hasNavCom: !noDestination && navCom(obj) !== undefined,
        hasTarget: hasTarget(obj),
        hasRadioContact: hasRadioContact(obj),
        defaultToGuardArea: !!obj.defaultToGuardArea,
        harvester: !!obj.rules.harvester,
        onOre: obj.tile?.landType === LandType.Tiberium,
        deploysInto: !!obj.rules.deploysInto,
        engineer: !!obj.rules.engineer,
        inAir: obj.zone === ZoneType.Air,
        ammo: obj.ammo ?? -1,
        passengers: obj.transportTrait?.units.length ?? 0,
        hasDocks: (obj.rules.dock?.length ?? 0) > 0,
        airportBound: !!obj.rules.airportBound,
    };
}

/** Two cells are the same cell. */
function sameCell(a: TeamTile, b: TeamTile): boolean {
    return a.rx === b.rx && a.ry === b.ry;
}

/** Two target pointers are equal: the same cell, or the same object (none equals none). */
export function sameTarget(a: TeamTarget | undefined, b: TeamTarget | undefined): boolean {
    if (!a || !b || isTargetObject(a) || isTargetObject(b)) {
        return a === b;
    }
    return sameCell(a, b);
}

/** A target as hash numbers (SPEC-TEAM-50): a cell is rx, ry; an object -2 and its id; none -1. */
function pushTarget(out: number[], target: TeamTarget | undefined): void {
    if (!target) {
        out.push(-1);
    }
    else if (isTargetObject(target)) {
        out.push(-2, target.id);
    }
    else {
        out.push(target.rx, target.ry);
    }
}

/** A target as a JSON value of `debugTeams`: [rx, ry], { object: id } or null. */
function debugTarget(target: TeamTarget | undefined): unknown {
    if (!target) {
        return null;
    }
    return isTargetObject(target) ? { object: target.id } : [target.rx, target.ry];
}

export class Team {
    readonly type: TeamType;
    /** +0x2C. */
    readonly owner: TeamHouse;
    /** +0x50: the frame of the constructor. */
    readonly creationTick: number;
    /**
     * +0x34: the team's zone: the waypoint tile from the constructor, then the centre cell or the
     * closest member (CalcCenter, SPEC-TEAM-51..53).
     */
    zone: TeamTile | TeamMember | undefined;
    /** +0x38: the member CalcCenter found closest to the focus (SPEC-TEAM-52). */
    closestMember: TeamMember | undefined;
    /**
     * +0x40 Focus: a cell or an object (SPEC-TEAM-83, -94). The constructor gives none; the stop
     * 0x6EA0D0 writes the cell its building search picks (c:618389). CalcCenter (0x5F6500) and
     * UpdateMembers read it. A new line and the +0x81 restart clear it (c:617710-617711,
     * c:617716-617723, SPEC-TEAM-91, -92). Since 1.6d AssignMissionTarget writes it
     * (c:617484-617486), an empty Focus takes +0x3C in the step and in UpdateMembers
     * (c:617712-617715, c:619538, SPEC-TEAM-96), and the pointer expiry clears an object Focus
     * (c:618923).
     * ceiling: the other writer, script action 10's handler (c:620971), belongs to row 3.3.
     */
    focus: TeamTarget | undefined;
    /**
     * +0x3C: the team's mission target, a cell or an object (SPEC-TEAM-94). Only AssignMissionTarget
     * 0x6E9050 writes it (and the pointer expiry clears it, c:618926); the constructor gives none.
     */
    missionTarget: TeamTarget | undefined;
    /** +0x4C: the sum of the members' threat values (SPEC-TEAM-55). */
    threat = 0;
    /** +0x70: the tag its members carry. */
    tag: { id: string } | undefined;
    /** +0x88: members per TaskForce entry. */
    readonly counts: number[] = new Array(ENTRY_SLOTS).fill(0);
    /** +0x48: the member total. */
    total = 0;
    /** ScriptClass+0x2C of the team's script (+0x28): the current line, -1 before the first. */
    cursor = -1;
    /** +0x54 and the FootClass+0x5D8 links: the member list, head first. */
    readonly members: TeamMember[] = [];
    readonly sentAt = new Map<number, number>();
    /** The team object was deleted (the port keeps the JS object; retail frees it). */
    isDestroyed = false;

    // The flags of +0x74..+0x84 that the port reads or writes; the rest stay 0 from the constructor.
    // ceiling: +0x75 (cleared by the regroup form, c:619502-619504) has no field and no reader in
    // the port; upgrade path: a field with its first ported reader.
    /** +0x76: GuardSlower wrote "not under strength" here (0x6EA3E0 c:618427-618433). */
    guardSlowerReady = false;
    /** +0x77: forced active; nothing in 1.6b-1 sets it. */
    isForcedActive = false;
    /** +0x78: the team has once been at full strength. */
    isHasBeen = false;
    /** +0x79. */
    isFullStrength = false;
    /** +0x7A: on from the constructor. */
    isUnderStrength = true;
    /** +0x7B: the under-strength verdict changed at a count. */
    isReforming = false;
    /** +0x7D: the member list changed, so the next update counts first. On from the constructor. */
    needsCount = true;
    /** +0x7E: set with +0x7D. */
    justAltered = false;
    /** +0x7F: the script runs. */
    isRunning = false;
    /** +0x80: on from the constructor. The current line has completed; the next update starts the next one. */
    stepCompleted = true;
    /** +0x81: the next update runs the current line again with first-call on (SPEC-TEAM-92). */
    restartLine = false;
    /**
     * +0x82: the team target is a cell outside the usable map. AssignMissionTarget writes it for a
     * cell target, and an object or no target leaves it (c:617488-617504, SPEC-TEAM-95).
     */
    targetOffMap = false;
    /** +0x83: suspended; the update returns while the suspend timer has time left (SPEC-TEAM-25). */
    isSuspended = false;
    /** +0x84: script action 49 registered success; the destructor's AITrigger reads it (row 3.4). */
    isSuccess = false;
    /**
     * +0x58/+0x60: the guard timer of script action 5 (SPEC-TEAM-33). The constructor sets the
     * start to the current frame and the time left to 0 (c:617167-617168).
     */
    guardTimer: TeamTimer;
    /**
     * +0x64/+0x6C: the suspend timer (SPEC-TEAM-25), from the constructor as the guard timer
     * (c:617169-617170). Its only writer is 0x6EC250, the house AI's suspension of low-priority
     * teams (c:619814-619830), called by respondToAttack before recruitment.
     */
    suspendTimer: TeamTimer;

    suspend(frames: number): void {
        while (this.members.length) this.liberateMember(this.members[0]);
        this.justAltered = true;
        this.needsCount = true;
        this.isSuspended = true;
        this.suspendTimer = { start: this.game.currentTick, left: frames };
    }

    /**
     * The constructor 0x6E8A90 (c:617150-617276): the flags of SPEC-TEAM-12, the team at the end
     * of the vector (c:617193-617203), the six counts 0 (c:617248), the zone on the waypoint cell
     * (c:617255-617258), +0xDC + 1 (c:617260), the tag (c:617261-617268), the cursor at -1
     * (c:617269-617271).
     */
    constructor(readonly game: TeamGame, type: TeamType, owner: TeamHouse) {
        this.type = type;
        this.owner = owner;
        this.creationTick = game.currentTick;
        this.guardTimer = { start: game.currentTick, left: 0 };
        this.suspendTimer = { start: game.currentTick, left: 0 };
        game.teams.push(this);
        if (type.waypoint !== -1) {
            this.zone = game.map.getTileAtWaypoint(type.waypoint);
        }
        type.liveInstances++;
        game.aiTriggers?.teamMade(this);
        if (type.tagName !== null) {
            // ceiling: exact id match; retail finds the TagType with `_strcmpi`. Stock tag ids are digits.
            this.tag = game.triggers.createTeamTag(type.tagName);
        }
    }

    /** The flags of +0x74..+0x84 as bits, bit = offset - 0x74 (the hash and AC-8 read it). */
    flagMask(): number {
        const bits: [boolean, number][] = [
            [this.guardSlowerReady, 0x76], [this.isForcedActive, 0x77], [this.isHasBeen, 0x78],
            [this.isFullStrength, 0x79], [this.isUnderStrength, 0x7a], [this.isReforming, 0x7b],
            [this.needsCount, 0x7d], [this.justAltered, 0x7e], [this.isRunning, 0x7f], [this.stepCompleted, 0x80],
            [this.restartLine, 0x81], [this.targetOffMap, 0x82], [this.isSuspended, 0x83], [this.isSuccess, 0x84],
        ];
        return bits.reduce((mask, [on, offset]) => (on ? mask | (1 << (offset - 0x74)) : mask), 0);
    }

    /** 0x6EF4D0. Each member cancels one occurrence, even across repeated entries. */
    missingTypes(): TaskForceEntry[] {
        const missing: TaskForceEntry[] = [];
        for (const entry of this.type.taskForce?.entries ?? []) {
            for (let i = 0; i < entry.count; i++) missing.push(entry);
        }
        for (const member of this.members) {
            const index = missing.findIndex(e => e.type === member.type && e.typeName === member.name);
            if (index >= 0) missing.splice(index, 1);
        }
        return missing;
    }

    /** The index of the first TaskForce entry of the object's type, or the entry count. */
    private entryOf(obj: TeamMember): number {
        const entries = this.type.taskForce?.entries ?? [];
        const index = entries.findIndex((entry) => entry.type === obj.type && entry.typeName === obj.name);
        return index === -1 ? entries.length : index;
    }

    /**
     * The join test 0x6EA610 (c:618531-618580), in retail order. `entry` is the entry index the
     * test writes back through its pointer argument (c:618542-618553), or undefined when it
     * returns before the search. `force` is AddMember's third argument.
     * The first group (c:618531-618541) returns before the search: the same team, dead, no hit
     * points, limbo, another house, and a radio contact unless the object is an aircraft (WhatAmI
     * 2) whose type has AirportBound (+0xE0D) (c:618537-618538, SPEC-TEAM-59). The final AND
     * (c:618570-618580) adds, after mark B: 0x4E0080 (c:618571), the drain 0x70FEB0 (c:618572,
     * SPEC-TEAM-61), +0x2E4 (c:618573), the old team's priority, the aircraft ammo
     * (c:618575-618577, SPEC-TEAM-64), the count, +0x2E4 again (c:618579) and the Magnetron hold
     * +0x2B0 (c:618580, SPEC-TEAM-63).
     * The mission term (c:618556-618561, SPEC-TEAM-68) stands after the entry refusal
     * (c:618554-618555) and before mark A (c:618562): GetCurrentMission (vtable +0x184), and
     * unless it is -1 the `Recruitable` byte of that mission's [MissionControl] record (0x5B36E0,
     * c:362324-362331). `force` does not pass it, and the refusal has written the entry index.
     * The port's mission is `missionOf`.
     * Live entry tasks stand for +0x68F..+0x691 (0x4E0080, c:185588-185591).
     * BunkerLinkedItem +0x2E4 has no code here: a tank in a Tank Bunker is in limbo in the port
     * (EnterBunkerTask), and the limbo test refuses it (SPEC-TEAM-15).
     */
    private validate(obj: TeamMember, force: boolean, knowWhatImDoing = false): { ok: boolean; entry?: number } {
        // Action 7 raises IKnowWhatImDoing only for the limbo check (c:504491-504493, c:618535).
        if (obj.team === this || obj.isDestroyed || !((obj.healthTrait?.getHitPoints() ?? 0) > 0) || (!knowWhatImDoing && isInLimbo(obj)) || obj.owner !== this.owner) {
            return { ok: false };
        }
        if (hasRadioContact(obj) && (obj.type !== ObjectType.Aircraft || !obj.rules.airportBound)) {
            return { ok: false };
        }
        const entries = this.type.taskForce?.entries ?? [];
        const entry = this.entryOf(obj);
        if (entry === entries.length && !force) {
            return { ok: false, entry };
        }
        if (!this.game.rules.missionControl(missionOf(obj)).recruitable) {
            return { ok: false, entry };
        }
        if (!obj.recruitableA && !this.type.autocreate) {
            return { ok: false, entry };
        }
        const unloading = this.cursor !== -1 && this.type.script?.lines[this.cursor]?.action === UNLOAD_ACTION;
        const exempt = unloading || obj.type === ObjectType.Aircraft;
        const oldTeam = obj.team;
        const ok = (obj.recruitableB || !this.type.autocreate || exempt)
            && !obj.drainTrait?.isActive()
            // Line 61 opens radio contact immediately (c:185574), even
            // while the port still has a cancelling scan ahead of entry.
            && !obj.unitOrderTrait?.getTasks().some(task => isLive(task) &&
                (task instanceof EnterBunkerTask || task instanceof AbsorbIntoBuildingTask || task instanceof GarrisonBuildingTask))
            && (!oldTeam || oldTeam.type.priority < this.type.priority)
            // GetWeapon(0)->WeaponType of an aircraft with Ammo 0; -1 (unlimited) passes.
            && (obj.type !== ObjectType.Aircraft || !obj.primaryWeapon || obj.ammo !== 0)
            && (force || this.counts[entry] < entries[entry].count)
            && !obj.magnetizedTrait?.isLifted();
        return { ok, entry };
    }

    /** The join test 0x6EA610 (SPEC-TEAM-15, -59..-64, -68). */
    canJoin(obj: TeamMember, force = false): boolean {
        return this.validate(obj, force).ok;
    }

    /**
     * TeamClass::AddMember 0x6EA500 (c:618480-618512). `force` is the third argument; 0x6EA4F0
     * passes 1, which skips the count and lets a type outside the TaskForce in.
     * After the total rises, the threat sum +0x4C gains the member's threat value (vtable +0x2C0,
     * c:618500-618501) and an empty zone is filled by CalcCenter (c:618502-618503).
     */
    addMember(obj: TeamMember, force = false, knowWhatImDoing = false): boolean {
        const result = this.validate(obj, force, knowWhatImDoing);
        if (!result.ok) {
            return false;
        }
        const entry = result.entry!;
        obj.team?.liberateMember(obj);
        if (!force) {
            this.counts[entry]++;
        }
        obj.teamInitiated = this.members.length === 0;
        this.members.unshift(obj);
        obj.team = this;
        if (obj.guardArea?.housePost) {
            obj.guardArea = undefined;
            obj.guardMode = false;
        }
        if (obj.awaitingHouseExit) obj.awaitingHouseExit = false;
        obj.teamGroup = this.type.teamGroup();
        if (this.tag && !this.game.triggers.isTagLive(this.tag)) {
            this.tag = undefined;
        }
        if (this.tag && (!this.type.onTransOnly || (obj.rules.passengers ?? 0) > 0)) {
            const old = obj.tag;
            obj.tag = this.tag;
            this.game.triggers.tagChanged(obj, old, this.tag);
        }
        this.total++;
        this.threat = (this.threat + obj.rules.threatPosed) | 0;
        if (!this.zone) {
            this.calcCenter();
        }
        this.justAltered = true;
        this.needsCount = true;
        obj.recruitableB = this.type.areTeamMembersRecruitable;
        return true;
    }

    /**
     * TeamClass::LiberateMember 0x6EA870 (c:618608-618718), with the entry argument -1. `quiet` is
     * the fourth argument a4. The tag comes off when it is the team's and the owner is not
     * human-controlled; the entry count and the total drop; the object leaves the list. The
     * threat sum +0x4C loses the member's threat value with the total (c:618679-618682).
     * WHEN `quiet` is off and the object is alive (+0x90), not crashing (+0x425) and not in limbo
     * (+0x81), it gets EnterIdleMode(0,1) through vtable +0x484 (c:618702-618705, SPEC-TEAM-66), with
     * the team already cleared (c:618674): `enterIdleMode`.
     * IF no member left is initiated, THEN the head gets the mark and the zone empties. The two
     * change flags go on.
     * Callers with a4 = 0: the destructor (c:617353), AddMember for the old team (c:618488),
     * SetOwningHouse 0x4DBED0 (c:182886); with a4 = 1: the drain start 0x70FD70 (c:645964) and
     * the stepper. The port passes `quiet` also from Game.unspawnObject: the object leaves the
     * world. Unverified reading (no decompile citation): retail's object is already in limbo
     * there, so the order would not be given.
     * ceiling: the port reads +0x425 as `isCrashing` only. ReleaseLocomotor 0x70FEE0 also sets
     * +0x425 on an airborne Magnetron victim at its release (c:646031-646033), so retail gives a
     * falling victim that leaves a team no idle order, and the port gives it the idle order of
     * `enterIdleMode` (the Stop where the choice is Guard, Area Guard or Harvest). Upgrade
     * path: also test `magnetizedTrait.isActive()` once a falling victim can be a team member.
     * LiberateMember leaves the NavCom (+0x5A4), so a member that was sent keeps driving
     * (0x738970 c:679309-679312, SPEC-TEAM-75).
     * ceiling: the port has no fields for +0x6B8 (set on entry, before the member test,
     * c:618609; only the Weeder reads it, c:684445-684451), +0xB0 SuspendedMission = -1,
     * +0x5A8 LastDestination = 0 and +0x2B8 LastTarget = 0 (c:618675-618677). The port's
     * suspended order is the task AttackTrait holds behind its override attack
     * (`overrideResumedTask`); a Guard or Area Guard idle order cancels it with the queue
     * (`missionOf`, SPEC-TEAM-72).
     */
    liberateMember(obj: TeamMember, quiet = false): void {
        if (obj.team !== this) {
            return;
        }
        if (obj.tag !== undefined && obj.tag === this.tag && obj.owner && !isHumanControlled(obj.owner, this.game.isCampaign)) {
            obj.tag = undefined;
            this.game.triggers.tagChanged(obj, this.tag, undefined);
        }
        const entry = this.entryOf(obj);
        if (entry < (this.type.taskForce?.entries.length ?? 0)) {
            this.counts[entry]--;
        }
        const index = this.members.indexOf(obj);
        if (index !== -1) {
            this.sentAt.delete(obj.id);
            this.members.splice(index, 1);
            this.total--;
            this.threat = (this.threat - obj.rules.threatPosed) | 0;
        }
        obj.team = undefined;
        // IKnowWhatImDoing is 0 here: trigger action 4 adds no member (c:618702).
        if (!quiet && !obj.isDestroyed && !obj.isCrashing && !isInLimbo(obj)) {
            this.enterIdleMode(obj, false);
        }
        if (!this.members.some((member) => member.teamInitiated) && this.members.length > 0) {
            this.members[0].teamInitiated = true;
            this.zone = undefined;
        }
        this.justAltered = true;
        this.needsCount = true;
    }

    /**
     * EnterIdleMode(0,1), vtable +0x484 (SPEC-TEAM-73): the class's choice (idleMission.ts), then
     * `idleOrder` on the queue: Guard is the Stop (clearOrders + cancelAllTasks) with `guardMode`
     * off, Area Guard the Stop with it on, Harvest the Stop and a GatherOreTask (as
     * HarvesterTrait's re-poll queues one); any other choice keeps the queue.
     * ceiling: an armed unit on an ordered attack that gets Guard or Area Guard loses the attack
     * with the Stop; retail keeps its TarCom under Mission_Guard. The guard scan picks a target
     * again after its delay. Upgrade path: Mission_Guard with a held target.
     */
    private enterIdleMode(obj: TeamMember, noDestination: boolean): void {
        const view = idleView(this.game, obj, noDestination);
        const rules: IdleRules = {
            guardArea: this.game.rules.iq.guardArea,
            missionControl: (mission) => this.game.rules.missionControl(mission),
        };
        let choice: IdleChoice;
        if (obj.type === ObjectType.Aircraft) {
            choice = aircraftIdleMission(view, rules);
        }
        else if (obj.type === ObjectType.Infantry) {
            choice = infantryIdleMission(view, rules);
        }
        else {
            choice = vehicleIdleMission(view, rules);
        }
        this.applyIdleOrder(obj, idleOrder(choice, obj.type === ObjectType.Aircraft));
    }

    /**
     * QueueMission of an idle order on the port's queue (SPEC-TEAM-73): "keep" leaves the queue; any
     * other order is the Stop (clearOrders + cancelAllTasks), then a GatherOreTask for "harvest", else
     * `guardMode` on for "areaGuard" and off for "guard". Action 11 (scriptActions.ts) gives its
     * QueueMission through the "guard" order.
     */
    applyIdleOrder(obj: TeamMember, order: IdleOrder): void {
        if (order === "keep") {
            return;
        }
        obj.unitOrderTrait?.clearOrders();
        obj.unitOrderTrait?.cancelAllTasks();
        if (order === "harvest") {
            obj.unitOrderTrait?.addTask(new GatherOreTask(this.game as unknown as Game, undefined));
        }
        else {
            obj.guardMode = order === "areaGuard";
        }
    }

    /**
     * QueueMission(Guard) then SetDestination(0), as the regroup form gives them (c:619477-619478).
     * QueueMission is a no-op when the current mission already is the new one and +0xB4 is -1 or the
     * same (c:362263-362271): here the mission EnterIdleMode reads (`idleMissionOf`, so the guard
     * scan's passive attack counts as Guard) and `queuedMissionOf`. Otherwise it is the "guard"
     * order: the Stop with `guardMode` off, which also cancels the MoveTask that stands for the
     * NavCom.
     * ceiling: in the no-op case a NavCom queued behind the first task stays; retail's
     * SetDestination(0) clears it. Upgrade path: a destination field on the unit.
     * ceiling: QueueMission also writes nothing when the current mission is Selling (19), or when it
     * is Wait (28) and the new mission is Guard (c:362263). No port task reports either mission, so
     * the gate is not ported. Upgrade path: the gate, with the first task that reports 19 or 28.
     */
    private queueGuard(obj: TeamMember): void {
        const queued = queuedMissionOf(obj);
        if (idleMissionOf(obj) === Mission.Guard && (queued === undefined || queued === Mission.Guard)) {
            return;
        }
        this.applyIdleOrder(obj, "guard");
    }

    /**
     * The count 0x6EA3E0 (c:618407-618460). Returns false when it destroyed the team.
     */
    countStrength(): boolean {
        const wasUnder = this.isUnderStrength;
        const sum = (this.type.taskForce?.entries ?? []).reduce((total, entry) => total + entry.count, 0);
        if (this.total > 0) {
            this.isFullStrength = this.total === sum;
            if (this.isFullStrength) {
                this.isHasBeen = true;
            }
            if (this.type.reinforce) {
                // `v2 / 3` is a signed int division (c:618423).
                this.isUnderStrength = sum <= 2 ? this.total < sum : this.total <= Math.trunc(sum / 3);
            }
            else {
                this.isUnderStrength = !this.isHasBeen;
            }
            if (this.type.guardSlower) {
                this.guardSlowerReady = !this.isUnderStrength;
            }
            this.justAltered = false;
            this.needsCount = false;
        }
        else {
            this.guardSlowerReady = false;
            this.isUnderStrength = true;
            this.isFullStrength = false;
            this.zone = undefined;
            if (this.isHasBeen) {
                if (this.targetOffMap) this.game.triggers.raiseTeamLeavesMap("reverse");
                this.destroy();
                return false;
            }
        }
        if (wasUnder !== this.isUnderStrength) {
            this.isReforming = true;
        }
        return true;
    }

    /**
     * The stop of 0x6EA0D0 (c:618307-618390): the script stops with the cursor at -1. A team with
     * no member loses its zone; a team with members runs CalcCenter, and an empty zone then takes
     * the closest member, or the stop ends there when there is none.
     * Then the regroup cell (SPEC-TEAM-80, -81, -83). The anchor is the zone's cell, the best cost
     * 0x7FFFFFFF (c:618318-618330). Each building of the owner (+0x6C, the count +0x78 read once)
     * that is not in limbo (+0x81) and whose GetWeapon(0) (vtable +0x3F8) has no WeaponType costs
     * the chopped 3D distance from its coordinates to the zone's, times the threat of its cell + 1;
     * `UnitRepair` (+0x16A9) halves the cost by a signed `/ 2` (c:618338-618354,
     * asm:1288895-1288906). WHEN a cost is below the best (strict, asm:1288909-1288910), Safety_Point
     * of the leader (FetchALeader, inlined at c:618356-618371) runs from the anchor to the
     * building's cell with (2, 4); a result other than (0,0) becomes the best cost and the cell.
     * Focus = that cell (c:618389), then UpdateMembers (c:618390).
     * ceiling: the threat of the cell (0x56BCD0, c:302797-302810: the house's ThreatPosedEstimates,
     * 130 x 130 entries of 4 x 4 cells at house + 0x59F0 by c:302809, written by 0x509400 and
     * 0x4FA2E0) is 0: the port keeps no threat map. Upgrade path: the house threat map, a new row.
     * ceiling: the buildings are walked in id order (creation order); retail walks the house's
     * building vector, whose order removals change. Upgrade path: a building vector on the house.
     * ceiling: GetWeapon(0) is `primaryWeapon`; BuildingClass 0x4526F0 first tries the weapon of an
     * upgrade (+0x5EC). Upgrade path: upgrade weapons on the building.
     */
    private stop(): void {
        this.isRunning = false;
        this.cursor = -1;
        if (this.total <= 0) {
            this.zone = undefined;
            return;
        }
        this.calcCenter();
        if (!this.zone) {
            if (!this.closestMember) {
                return;
            }
            this.zone = this.closestMember;
        }
        const anchor = coordsOf(this.zone);
        const anchorCell = cellCoords(anchor);
        let best = NO_COST;
        let focusCell = anchorCell;
        const buildings = ([...this.owner.getOwnedObjectsByType(ObjectType.Building, true)] as TeamBuilding[]).sort((a, b) => a.id - b.id);
        for (const building of buildings) {
            // A wall is no candidate: retail places a wall building as its overlay (BuildingTypeClass
            // ToOverlay, building_type.hpp:97; GAWALL is [OverlayTypes] 3 of rulesmd.ini), so it is
            // never in the house's building vector. The port spawns it as a Building.
            if (isInLimbo(building) || building.primaryWeapon || building.rules.wall) {
                continue;
            }
            const at = coordsOf(building);
            const threat = 0;
            let cost = Math.imul(distance3(at, anchor), threat + 1);
            if (building.rules.unitRepair) {
                cost = Math.trunc(cost / 2);
            }
            if (cost < best) {
                const leader = this.fetchLeader();
                const point = leader && safetyPoint(this.game, leader, anchorCell, cellCoords(at), 2, 4);
                if (point && (point.rx !== 0 || point.ry !== 0)) {
                    best = cost;
                    focusCell = point;
                }
            }
        }
        this.focus = this.game.map.tiles.getByMapCoords(focusCell.rx, focusCell.ry) ?? undefined;
        this.updateMembers();
    }

    /**
     * FetchALeader 0x6EC3D0 (c:619901-619929), which the stop inlines: from the list head, the
     * member that is alive (+0x90), has hit points (+0x6C), is not in limbo (+0x81) and is
     * initiated (+0x689) or an aircraft (WhatAmI 2), of the highest `LeadershipRating` (TechnoType
     * +0x5FC), by a strict `>` from -1, so a tie keeps the first. None such gives the list head.
     */
    fetchLeader(): TeamMember | undefined {
        let leader = this.members[0];
        let best = -1;
        for (const member of this.members) {
            const rating = member.rules.leadershipRating;
            if (!member.isDestroyed
                && (member.healthTrait?.getHitPoints() ?? 0) !== 0
                && !isInLimbo(member)
                && (member.teamInitiated || member.type === ObjectType.Aircraft)
                && rating > best) {
                leader = member;
                best = rating;
            }
        }
        return leader;
    }

    /**
     * The distance 0x5F6500 (asm:874483-874534) from a member to the Focus: 2D int32 squared to the
     * Focus's coordinates (a cell centre, or an object's position), 0 with no focus.
     */
    private focusDistance(obj: TeamMember): number {
        if (!this.focus) {
            return 0;
        }
        const at = coordsOf(this.focus);
        return distSq(obj, at.x, at.y);
    }

    /** The action of the current script line (0x691500): -1 at the cursor -1. */
    private currentAction(): number {
        return this.cursor === -1 ? -1 : this.type.script?.lines[this.cursor]?.action ?? -1;
    }

    /** ScriptClass::GetNextAction 0x691540: the action of the line after the cursor, -1 past the end. */
    private nextAction(): number {
        const lines = this.type.script?.lines ?? [];
        return this.cursor + 1 < lines.length ? lines[this.cursor + 1].action : -1;
    }

    /** The cell of a target: the target itself, or the cell an object target stands on. */
    targetTile(target: TeamTarget | undefined): TeamTile | undefined {
        if (!target) {
            return undefined;
        }
        if (!isTargetObject(target)) {
            return target;
        }
        const cell = cellCoords(coordsOf(target));
        return this.game.map.tiles.getByMapCoords(cell.rx, cell.ry) ?? undefined;
    }

    /** The cell of the zone: the zone itself, or the cell a member zone stands on. */
    zoneTile(): TeamTile | undefined {
        return this.targetTile(this.zone);
    }

    /**
     * The stray of the current line: `RelaxedStray` (Rules+0x1720) while the current action is 53
     * or 54, else `Stray` (Rules+0x171C) (SPEC-TEAM-84).
     */
    stray(): number {
        const general = this.game.rules.general;
        return GATHER_ACTIONS.includes(this.currentAction()) ? general.relaxedStray : general.stray;
    }

    /**
     * What a script handler reads of a member. scriptActions.ts imports Team as a type only, so the
     * module-level reads of this file reach it through here: alive, with hit points and not in limbo
     * (`isLiveMember`), TarCom set (`hasTarget`), the NavCom (`navCom`), the mission (`idleMissionOf`,
     * vtable +0x184) and the distance to the zone (0x5F6360).
     */
    memberView(obj: TeamMember): TeamMemberView {
        return {
            live: isLiveMember(obj),
            // Action 11 must see TarCom (+0x2B4) while Hunt's Capture, PlantC4
            // or Garrison runs. Keep idle and regroup checks on attack targets only.
            hasTarget: hasTarget(obj) || !!obj.unitOrderTrait?.getTasks().some(task => task.huntEntry && isLive(task)),
            navCom: navCom(obj),
            mission: idleMissionOf(obj),
            queuedMission: queuedMissionOf(obj),
            zoneDistance: distanceTo(obj, this.zone),
        };
    }

    /**
     * QueueMission(Move) and SetDestination(tile) of retail, by the seam of `navCom`: the
     * Stop, then a MoveTask to the tile. `dropTarget` is the SetTarget(0) that the gather of an
     * uninitiated member adds (c:619563).
     */
    sendTo(obj: TeamMember, tile: TeamTile, dropTarget: boolean, regroupPartB = false): void {
        const attack = obj.attackTrait;
        if (dropTarget && attack?.currentTarget) {
            attack.dropTarget(obj, attack.currentTarget.obj);
        }
        obj.unitOrderTrait?.clearOrders();
        obj.unitOrderTrait?.cancelAllTasks();
        // Only regroup can go on past a blocked member. updateMembers waits for each member
        // inside Stray, so a wider stop could hold a script line forever. MoveTask measures
        // whole cells, while the arrival test measures leptons between two sub-cells.
        // ceiling: retail uses CloseEnough in both cases (c:707019).
        const { closeEnoughLeptons } = this.game.rules.general;
        const limit = regroupPartB ? closeEnoughLeptons
            : Math.max(0, Math.min(closeEnoughLeptons, this.stray() - SUB_CELL_MARGIN));
        const closeEnoughTiles = limit / Coords.LEPTONS_PER_TILE;
        if (obj.team === this) this.sentAt.set(obj.id, this.game.currentTick);
        obj.unitOrderTrait?.addTask(new MoveTask(this.game as unknown as Game, tile as Tile, false, { closeEnoughTiles }));
    }

    // Retail keeps NavCom until PathDelay expires. MoveTask may end immediately,
    // so only regroup part B retains the destination for that time.
    private awaitingPath(member: TeamMember): boolean {
        const sent = this.sentAt.get(member.id);
        return sent !== undefined && this.game.currentTick - sent < this.game.rules.ai.pathDelay;
    }

    /**
     * The gather of a live member that is not initiated, shared by UpdateMembers step 1
     * (c:619544-619567) and part A of the regroup form (c:619444-619460): within `stray` of the zone
     * (0x5F6360) the member gets the initiated mark and the result is true; else, with no NavCom, it
     * gets Move, SetTarget(0) and the zone as its destination, and the result is false.
     */
    gatherAtZone(member: TeamMember, stray: number): boolean {
        if (distanceTo(member, this.zone) <= stray) {
            member.teamInitiated = true;
            return true;
        }
        const zoneTile = this.zoneTile();
        if (!hasDestination(member) && zoneTile) {
            this.sendTo(member, zoneTile, true);
        }
        return false;
    }

    /**
     * AssignMissionTarget 0x6E9050 (c:617449-617507; ReSource names it `TeamClass_SelectMember`,
     * SPEC-TEAM-94, -95), in retail order:
     * 1. IF the new target differs from a non-empty old +0x3C, THEN each member, head first, whose
     *    TarCom (+0x2B4) or NavCom (+0x5A4) is the old target gets QueueMission(Guard)
     *    (`queueGuard`, whose Stop also cancels the MoveTask that stands for the NavCom), and on a
     *    TarCom match SetTarget(0) (`dropTarget`) (c:617461-617483). Retail compares pointers, and
     *    either side may be a cell or an object:
     *    - TarCom: an object target matches the current target's object; a cell target matches a
     *      current target with no object whose cell is that cell. Its `dropTarget` passes that
     *      target's (empty) object, which is what AttackTrait's gate compares.
     *    - NavCom: a live garrison entry matches the building. For moves (`navCom`),
     *      a cell target matches the destination cell and an
     *      object target matches the cell the object stands on (`targetTile`), the cell a move
     *      to the object heads for.
     * 2. The Focus (+0x40) takes the new target WHEN it equals the old +0x3C or is empty
     *    (c:617484-617486). Then +0x3C = the new target (c:617487).
     * 3. A cell target sets +0x82 to "outside the usable area" (c:617488-617504); an object or no
     *    target leaves +0x82.
     * Pointer equality of retail is `sameTarget`: a cell by its coordinates, an object by identity.
     * ceiling: IsWithinUsableArea 0x578540 (ReSource `Type_CheckAmbiguity`, c:313216-313247) is
     * `map.isWithinBounds`, the port's usable rectangle with the height shift; the height term of
     * 0x578540 was not compared with it. Upgrade path: read 0x578540 against MapBounds (fork k).
     * ceiling: with a cell outside, retail also gives every member SetDestination(0)
     * (c:617500-617502); the port does not, because UpdateMembers sends the member to the same cell
     * in the same update (fork j). Upgrade path: a destination field on the unit.
     */
    assignMissionTarget(target: TeamTarget | undefined): void {
        const old = this.missionTarget;
        if (old && !sameTarget(target, old)) {
            const oldObject = isTargetObject(old);
            const oldTile = this.targetTile(old);
            for (const member of [...this.members]) {
                const attack = member.attackTrait;
                const current = attack?.currentTarget;
                const matches = (t?: AttackTarget) => !!t && (oldObject
                    ? t.obj === old
                    : !t.obj && !!t.tile && sameCell(t.tile, old));
                // ceiling: currentTarget stays on the old target until a cancelled approach ends its cell step, so an
                // answer to a hit queued in those ticks is lost. Upgrade path: a TarCom field on the unit.
                const tarCom = matches(current);
                removePendingAttacks(member, matches);
                const nav = navCom(member);
                // An entry order sets NavCom to the building itself (SPEC-TEAM-94).
                const navMatch = (!!nav && !!oldTile && sameCell(nav, oldTile)) ||
                    (oldObject && member.unitOrderTrait?.getTasks().some(task =>
                        task instanceof EnterBuildingTask && isLive(task) && task.target === old));
                if (tarCom || navMatch) {
                    this.queueGuard(member);
                    if (tarCom) {
                        attack!.dropTarget(member, current!.obj);
                    }
                }
            }
        }
        if (!this.focus || sameTarget(this.focus, old)) {
            this.focus = target;
        }
        this.missionTarget = target;
        if (target && !isTargetObject(target)) {
            this.targetOffMap = !this.game.map.isWithinBounds(target);
        }
    }

    /**
     * The regroup form 0x6EB870 (c:619415-619506; ReSource names it `HouseClass_EvaluateTarget`,
     * SPEC-TEAM-89). The result starts true; the members are walked head first, and only a live one
     * (`isLiveMember`) is looked at. The stray is `RelaxedStray` while the current action is 53 or
     * 54, else `Stray`.
     * Part A (c:619444-619460): an uninitiated member gets `gatherAtZone`; it never clears the result.
     * Part B (c:619462-619497), for a member that is initiated or an aircraft: the member is gathered
     * WHEN it is within the stray of the zone, or its mission is Area Guard (11) and it has a TarCom.
     * A gathered member gets QueueMission(Guard) and SetDestination(0) (`queueGuard`) unless its
     * mission is 11. A member that is not gathered and has no NavCom clears the result and gets Move
     * with the zone's cell as its destination (0x4DA020 is a plain copy, c:181408-181411); part B
     * gives no SetTarget(0). A member that is not gathered and has a NavCom keeps the result.
     * The mission read is `idleMissionOf`: retail's guard scan keeps Guard or Area Guard where the
     * port runs a passive AttackTask.
     * ceiling: on a true result retail clears +0x75 (c:619502-619504), which has no field here (see
     * the flags). Upgrade path: a field with its first ported reader.
     */
    regroup(): boolean {
        let result = true;
        const stray = this.stray();
        for (const member of [...this.members]) {
            if (!isLiveMember(member)) {
                continue;
            }
            if (!member.teamInitiated) {
                this.gatherAtZone(member, stray);
            }
            if (!member.teamInitiated && member.type !== ObjectType.Aircraft) {
                continue;
            }
            const areaGuard = idleMissionOf(member) === Mission.AreaGuard;
            if (distanceTo(member, this.zone) <= stray || (areaGuard && hasTarget(member))) {
                if (!areaGuard) {
                    this.queueGuard(member);
                }
            }
            else if (!navCom(member) && !this.awaitingPath(member)) {
                result = false;
                const zoneTile = this.zoneTile();
                if (zoneTile) {
                    this.sendTo(member, zoneTile, false, true);
                }
            }
        }
        return result;
    }

    /** The time left of the guard timer (+0x58/+0x60) at the current frame: script action 5 completes at 0. */
    guardTimeLeft(): number {
        return timeLeft(this.guardTimer, this.game.currentTick);
    }

    /** The loop shared by actions 1 and 46 (c:620227-620235). */
    allOutOfAmmo(): boolean {
        return this.members.every(member => (member.rules.ammo ?? -1) > 0 && (member.ammo ?? -1) <= 0);
    }

    /** Coordinate_Attack 0x6EB490 (SPEC-TEAM-99..102). Only Focus follows an object on the cell. */
    coordinateAttack(): void {
        this.focus ??= this.missionTarget;
        const leader = this.fetchLeader();
        if (leader && leader.type !== ObjectType.Aircraft && this.focus && !isTargetObject(this.focus)) {
            this.focus = cellObject(this.game, this.focus, false) ?? this.focus;
        }
        const obj = this.focus && isTargetObject(this.focus) ? this.focus : undefined;
        const tile = this.targetTile(this.focus);
        const target = tile && this.game.createTarget(obj, tile);
        if (this.game.currentTick % 8 === 4 && leader && leader.attackTrait?.isFireIllegal(leader, target, this.game)) {
            // ceiling: retail always restarts on error 5. Reissuing the same entry cancels the walk here.
            // Actions 0 and 46 can pick another target once the building becomes allied.
            const action = this.currentAction();
            if (obj?.type !== ObjectType.Building ||
                ((action === 0 || action === 46) && this.game.isAlliedWithObject(leader, obj)) ||
                !buildingEntryTask(leader, obj, this.game)) {
                this.restartLine = true;
            }
        }
        if (!this.focus || !leader) {
            this.stepCompleted = true;
            return;
        }
        let able = false;
        const stray = this.stray();
        for (const member of [...this.members]) {
            const live = isLiveMember(member);
            if (live && !member.teamInitiated) this.gatherAtZone(member, stray);
            const aircraft = member.type === ObjectType.Aircraft;
            if (live && (member.teamInitiated || aircraft)) {
                if (tile && obj?.isSpawned !== false) this.orderAttack(member, obj, tile, target);
                if (!aircraft || !member.primaryWeapon || (member.ammo ?? -1) > 0) able = true;
            } else if (this.type.droppod && isInLimbo(member)) {
                able = true;
            }
        }
        if (!able) this.stepCompleted = true;
    }

    private orderAttack(member: TeamMember, obj: TeamTargetObject | undefined, tile: TeamTile, target: unknown): void {
        removePendingAttacks(member, pending => !validTarget(pending));
        const { mission, tarCom } = attackState(member);
        // ceiling: add the Infiltrate branch with action 15 and the Unload exemption with
        // DeployToFire and the AI deployment test of 0x736D50.
        const orders = member.unitOrderTrait;
        // Coordinate_Attack skips missions 7, 8 and 17 (c:619370-619373).
        // A finished task can still report its mission until it leaves the queue.
        if (orders?.getTasks().some(task => {
            if (!isLive(task)) return false;
            const order = task.getMission();
            return task instanceof MoveToDockTask || order === Mission.Enter ||
                order === Mission.Capture || order === Mission.Sabotage;
        })) return;
        const keep = mission === Mission.Attack;
        if (keep && validTarget(tarCom) && tarCom?.obj !== obj) return;

        const attack = member.attackTrait;
        // Infantry Mission_Attack 0x51F3E0 runs before weapon selection.
        const entry = obj?.type === ObjectType.Building && buildingEntryTask(member, obj, this.game);
        if (entry) {
            if (!orders || !prepareBuildingEntry(this, member)) return;
            this.applyIdleOrder(member, "guard");
            if (attack?.currentTarget) attack.dropTarget(member, attack.currentTarget.obj);
            orders.addTask(entry);
            return;
        }
        // TechnoClass::AI, c:630455-630491. The secondary warhead flag
        // at +344 is ElectricAssault (Tesla Trooper charging a coil).
        const secondary = member.secondaryWeapon as { warhead?: { rules: { electricAssault?: boolean } } } | undefined;
        const charge = obj?.type === ObjectType.Building && (obj as any).rules.overpowerable &&
            secondary?.warhead?.rules.electricAssault;
        const allied = obj && this.game.isAlliedWithObject(member, obj);
        const humanAlly = allied && member.owner && isHumanControlled(member.owner, this.game.isCampaign);
        if (allied && !humanAlly && !member.berserkTrait?.isActive() && !charge) {
            if (attack?.currentTarget?.obj === obj) {
                attack.dropTarget(member, obj);
                this.applyIdleOrder(member, "guard");
            } else {
                this.queueGuard(member);
            }
            return;
        }
        if (keep && validTarget(tarCom)) return;
        const force = !obj || !!humanAlly;
        const weapon = attack?.selectWeaponVersus(member, target, this.game, force, false, true);
        if (!attack || !weapon) {
            if (!keep) this.queueGuard(member);
            return;
        }
        // ceiling: Stop releases task-owned radio contacts. A parked aircraft needs a contact
        // list to send command 3 without a docking task (0x65ACB0).
        if (!keep) this.applyIdleOrder(member, "guard");
        member.unitOrderTrait?.addTask(attack.createAttackTask(this.game, obj, tile, weapon, { force }));
    }

    /**
     * UpdateMembers 0x6EBAD0 (c:619511-619672). It returns with no member or with no Focus; the
     * gate 0x6EBF50 (+0x7C) always lets it on. For each member, head first (SPEC-TEAM-84..87):
     * 1. Alive, with hit points, not in limbo and not initiated: the stray is `RelaxedStray` while
     *    the current action is 53 or 54, else `Stray`. Within the stray of the zone (0x5F6360) the
     *    member gets the initiated mark; else, with no NavCom, it gets Move, SetTarget(0) and the
     *    zone as its destination, and "all arrived" goes off (c:619544-619568).
     * 2. Unload as the mission turns "all arrived" off. A dead, limbo, unloading or uninitiated
     *    non-aircraft member is not checked further (c:619569-619579).
     * 3. The stray again, doubled while the member is in the air. The member has arrived WHEN it
     *    is within the stray of the Focus, its height is 0 or more or the next action is 3, and it is
     *    not an aircraft, or its Z is 0 or less, or its cell is the Focus, or the next action is 3
     *    (c:619580-619602). An arrived member on Move whose NavCom is within `CloseEnough` and whose
     *    locomotor stands gets SetDestination(0) and EnterIdleMode(0,1), unless it has a target
     *    (c:619649-619668).
     * 4. A member that has not arrived and has a target under `Aggressive` (TeamType +0xAD) fights:
     *    it is not touched and not counted. Any other gets Move, and with no NavCom the Focus as
     *    its destination; a NavCom other than the Focus is replaced only for `BalloonHover` or an
     *    aircraft whose NavCom is its own cell (c:619604-619627). "All arrived" goes off.
     * 5. A NavCom left turns "all arrived" off, unless an aircraft's NavCom is its own cell or a
     *    `BalloonHover` member is inside the stray (c:619628-619635; +0x14 bit 1 is the Techno flag).
     * WHEN at least one member was checked and all arrived, a running team (+0x7F) sets +0x80
     * (c:619641-619645).
     * With members, an empty Focus first takes +0x3C (c:619538, SPEC-TEAM-96); with both empty the
     * call returns. An object Focus is a destination by its cell (`targetTile`), and the NavCom
     * tests compare with that cell: SetDestination(object) makes retail's NavCom the object, the
     * port's MoveTask goes to the object's cell. The aircraft term "its cell is the Focus" is a
     * pointer compare of a cell with the Focus (c:619597-619598), so it never holds for an object
     * Focus.
     * ceiling: a member zone is a destination by its cell; retail's NavCom then follows the
     * object. Upgrade path: a MoveTask that follows an object.
     * ceiling: +0x68E, which makes a fighting member drop its target (c:619606-619608), has no
     * writer in the port, so such a member always fights. Upgrade path: its writers (c:178095,
     * c:179331), which no row holds yet.
     * EnterIdleMode(0,1) is `enterIdleMode` with the NavCom read as cleared: its Guard and Area
     * Guard orders cancel the MoveTask that stands for the NavCom, its other choices keep it.
     * ceiling: retail clears the NavCom on every arrival (SetDestination(0), c:619662), so a member
     * whose choice keeps the queue (an airborne unarmed team aircraft, AC-27) has no destination;
     * the port's MoveTask stays live until it ends, within `CloseEnough` of the NavCom. Upgrade path: a destination field on
     * the unit that SetDestination(0) clears, or cancel the MoveTask on a "keep" choice here.
     */
    updateMembers(): void {
        if (this.members.length === 0) {
            return;
        }
        this.focus ??= this.missionTarget;
        if (!this.focus) {
            return;
        }
        const focus = this.focus;
        const focusTile = this.targetTile(focus);
        const focusCell = isTargetObject(focus) ? undefined : focus;
        const general = this.game.rules.general;
        const stray = this.stray();
        const nextArrives = this.nextAction() === NEXT_ACTION_ARRIVES;
        let allArrived = true;
        let checked = false;
        for (const member of [...this.members]) {
            const live = isLiveMember(member);
            if (live && !member.teamInitiated && !this.gatherAtZone(member, stray)) {
                allArrived = false;
            }
            const unloading = isUnloading(member);
            if (unloading) {
                allArrived = false;
            }
            const aircraft = member.type === ObjectType.Aircraft;
            if (!live || (!member.teamInitiated && !aircraft) || unloading) {
                continue;
            }
            const reach = member.zone === ZoneType.Air ? stray * 2 : stray;
            checked = true;
            const distance = distanceTo(member, focus);
            const here = coordsOf(member);
            const arrived = distance <= reach
                && ((member.position.tileElevation ?? 0) >= 0 || nextArrives)
                && (!aircraft || here.z <= 0 || (!!focusCell && sameCell(cellCoords(here), focusCell)) || nextArrives);
            if (arrived) {
                const nav = navCom(member);
                if (nav && distanceTo(member, nav) <= general.closeEnoughLeptons && !member.moveTrait?.isMoving() && !hasTarget(member)) {
                    this.enterIdleMode(member, true);
                }
            }
            else {
                if (this.type.aggressive && hasTarget(member)) {
                    continue;
                }
                const nav = navCom(member);
                const navIsFocus = !!nav && !!focusTile && sameCell(nav, focusTile);
                if (focusTile && (!nav || (!navIsFocus && (member.rules.balloonHover || (aircraft && sameCell(nav, cellCoords(here))))))) {
                    this.sendTo(member, focusTile, false);
                }
                allArrived = false;
            }
            const nav = navCom(member);
            const parked = aircraft && !!nav && sameCell(nav, cellCoords(here));
            const hovering = !!member.rules.balloonHover && distance < reach;
            if (nav && !parked && !hovering) {
                allArrived = false;
            }
        }
        if (checked && allArrived && this.isRunning) {
            this.stepCompleted = true;
        }
    }

    /**
     * CalcCenter 0x6EAEE0 (c:618941-619171; ReSource names it `FindClosestEnemy`, RA1 `Calc_Center`):
     * the zone (+0x34) and the closest member (+0x38) go empty, then the members, head first, that
     * are alive (+0x90), have hit points (+0x6C), are not in limbo (+0x81), are initiated (+0x689)
     * or are aircraft (WhatAmI 2), and are in the playfield (+0x3D5) sum their Location x and y
     * (int32). Under GuardSlower (TeamType +0xA7) a member that 0x4DBFD0 accepts counts twice.
     * A member whose type has no Passengers or is not Naval (+0xCCE) is a closest candidate;
     * the test is `!best || d < best` on the distance to the focus (c:619129), so a candidate at
     * distance 0 never holds the place and the last such candidate wins. With at least one
     * member counted, the centre is the signed quotient x/n, y/n, its cell (Coord::To_Cell) is the
     * zone, the closest member defaults to the list head, and IsCellOccupied of the closest member
     * on that cell, when non-zero, makes the member the zone instead (c:619140-619161).
     * At update time limbo members and members outside the playfield do not count (c:619094-619100).
     * ceiling: the branch for script action 10, Follow friendlies (c:618991-619080), is not ported;
     * since 1.6c the cursor moves, so a team on a line of action 10 takes the plain centre.
     * Upgrade path: row 3.3, with the handler of action 10.
     */
    calcCenter(): void {
        this.zone = undefined;
        this.closestMember = undefined;
        if (this.members.length === 0) {
            return;
        }
        let sumX = 0;
        let sumY = 0;
        let count = 0;
        let closest: TeamMember | undefined;
        let closestDistance = 0;
        for (const member of this.members) {
            const counts = !member.isDestroyed
                && member.inPlayfield !== false
                && (member.healthTrait?.getHitPoints() ?? 0) !== 0
                && !isInLimbo(member)
                && (member.teamInitiated || member.type === ObjectType.Aircraft);
            if (!counts) {
                continue;
            }
            const position = member.position.getMapPosition();
            const x = (position?.x ?? 0) | 0;
            const y = (position?.y ?? 0) | 0;
            const weight = this.type.guardSlower && weighsDouble(member) ? 2 : 1;
            for (let i = 0; i < weight; i++) {
                sumX = (sumX + x) | 0;
                sumY = (sumY + y) | 0;
                count++;
            }
            if ((member.rules.passengers ?? 0) <= 0 || !member.rules.naval) {
                const distance = this.focusDistance(member);
                if (!closestDistance || distance < closestDistance) {
                    closestDistance = distance;
                    closest = member;
                }
            }
        }
        if (count > 0) {
            const tile = this.game.map.tiles.getByMapCoords(Math.trunc(Math.trunc(sumX / count) / 256), Math.trunc(Math.trunc(sumY / count) / 256));
            closest ??= this.members[0];
            // ceiling: a centre off the map has no tile here; retail's MapClass gives a cell for
            // any coordinate. The port counts it occupied, so the zone is the closest member.
            this.zone = tile && !blocksCentre(this.game, closest, tile) ? tile : closest;
        }
        this.closestMember = closest;
    }

    /** The start of 0x6E9140 c:617601-617617 (the same body as 0x6EA080, c:618246-618263). */
    private start(): void {
        this.isRunning = true;
        this.isHasBeen = true;
        this.isUnderStrength = false;
        for (const member of this.members) {
            if (this.isReforming || this.isForcedActive) {
                member.teamInitiated = true;
            }
        }
        this.cursor = -1;
        this.stepCompleted = true;
    }

    /**
     * Recruit 0x6EAA90 (c:618761-618899) for TaskForce entry `entry`: the candidate of least
     * squared distance to the origin, +12800 for another group; a strict `<`, so a tie keeps the
     * first of the pool. The origin is the waypoint cell centre, else the zone's coordinates (a
     * cell's centre, or the position of a member that is the zone, c:618763-618765), else
     * dword_B0E968: a static coordinate that 0x6E8A30 zeroes (asm:1286116-1286121) and nothing
     * else writes, so (0,0). A vehicle candidate must have the team's owner and the entry's type before the join
     * test (c:618805-618806); infantry and aircraft go to the join test directly. A recruited
     * vehicle offers its passengers to the team (c:618823-618832). Returns true on a recruit.
     * The pool is the owner's objects of the entry's kind in id order, which is creation order,
     * as in retail's object vectors; the join test refuses every other house's object.
     * Before AddMember the recruit gets SetTarget(0) through vtable +0x3C8 (c:618820, c:618897,
     * SPEC-TEAM-65); its passengers get AddMember only (c:618828).
     * ceiling: SetTarget(0) is AttackTrait.dropTarget of the current target. An attack that has
     * not yet written `currentTarget` (an attack order whose task has not run) is not dropped.
     * Upgrade path: a SetTarget on AttackTrait that also clears a pending attack.
     */
    recruit(entry: number): boolean {
        const type = this.type;
        const entries = type.taskForce?.entries ?? [];
        if (!entries[entry] || entries[entry].count <= this.counts[entry]) {
            return false;
        }
        let originX = 0;
        let originY = 0;
        const zone = this.zone;
        if (zone) {
            if (isMemberZone(zone)) {
                const position = zone.position.getMapPosition();
                originX = (position?.x ?? 0) | 0;
                originY = (position?.y ?? 0) | 0;
            }
            else {
                originX = (zone.rx << 8) + 128;
                originY = (zone.ry << 8) + 128;
            }
        }
        const waypoint = type.waypoint !== -1 ? this.game.map.getWaypoint(type.waypoint) : undefined;
        if (waypoint) {
            originX = (waypoint.rx << 8) + 128;
            originY = (waypoint.ry << 8) + 128;
        }
        const group = type.teamGroup();
        const kind = entries[entry].type;
        const pool = ([...this.owner.getOwnedObjectsByType(kind)] as TeamMember[]).sort((a, b) => a.id - b.id);
        let index = entry;
        let best: TeamMember | undefined;
        let bestDistance = -1;
        for (const candidate of pool) {
            if (group !== ANY_GROUP && candidate.teamGroup !== group && !type.recruiter) {
                continue;
            }
            let distance = distSq(candidate, originX, originY);
            if (candidate.teamGroup !== group) {
                distance = (distance + OTHER_GROUP_PENALTY) | 0;
            }
            if (kind === ObjectType.Vehicle) {
                const wanted = entries[index];
                if (candidate.owner !== this.owner || !wanted || candidate.type !== wanted.type || candidate.name !== wanted.typeName) {
                    continue;
                }
            }
            if (distance < bestDistance || bestDistance === -1) {
                // The join test writes the entry index back into the argument (c:618807).
                const result = this.validate(candidate, false);
                if (result.entry !== undefined) {
                    index = result.entry;
                }
                if (result.ok) {
                    best = candidate;
                    bestDistance = distance;
                }
            }
        }
        if (!best) {
            return false;
        }
        const attack = best.attackTrait;
        if (attack?.currentTarget) {
            attack.dropTarget(best, attack.currentTarget.obj);
        }
        this.addMember(best);
        if (kind === ObjectType.Vehicle) {
            for (const passenger of [...(best.transportTrait?.units ?? [])] as TeamMember[]) {
                this.addMember(passenger);
            }
        }
        return true;
    }

    /**
     * TeamClass::Update 0x6E9140 (c:617509-618204), in retail order:
     * 1. The suspend gate (c:617576-617593, SPEC-TEAM-25): while +0x83 is on and the suspend timer
     *    has time left, return; once it has none, clear +0x83 and go on.
     * 2. The count when the list changed (c:617595-617596), the stop (c:617597-617600), the start
     *    (c:617601-617617), CalcCenter while the team reforms (+0x7B) or runs (+0x7F) or has no
     *    zone or no closest member (c:617618-617619), the recruit (c:617620-617638), the dissolve
     *    (c:617639-617662).
     * 3. v10 is vtable +0x1D8 of the head member, Techno +0x271 (c:617665-617671, SPEC-TEAM-90).
     * 4. With +0x7F off, UpdateMembers (c:617673-617677, SPEC-TEAM-88). With it on, WHEN the team
     *    reforms (+0x7B), is under strength (+0x7A) or v10 is set, +0x7B = !regroup form and
     *    return (c:617679-617683, SPEC-TEAM-90); else the step (`step`).
     * ceiling: v10 is `warpedOutTrait.isActive()`. The writers of +0x271 were read only at their
     * write sites (the Chronosphere path asm:1050163, the 0x7195xx path asm:1364350, asm:1364659);
     * the port's trait is also set by ChronoLocomotor, which may not match retail. Upgrade path: read
     * the writers in full and give the member the flag they write.
     */
    update(): void {
        if (this.isSuspended) {
            if (timeLeft(this.suspendTimer, this.game.currentTick) !== 0) {
                return;
            }
            this.isSuspended = false;
        }
        if (this.needsCount && !this.countStrength()) {
            return;
        }
        if (this.isRunning && this.isUnderStrength) {
            this.stop();
        }
        if (!this.isRunning && (this.isFullStrength || this.isForcedActive)) {
            this.start();
        }
        if (this.isReforming || this.isRunning || !this.zone || !this.closestMember) {
            this.calcCenter();
        }
        const mayRecruit = (!this.isRunning || (!this.isFullStrength && this.type.reinforce))
            && (!isHumanControlled(this.owner, this.game.isCampaign) || !this.isHasBeen);
        if (mayRecruit) {
            const entries = this.type.taskForce?.entries ?? [];
            for (let entry = 0; entry < entries.length; entry++) {
                if (this.counts[entry] < entries[entry].count) {
                    this.recruit(entry);
                }
            }
        }
        if (this.members.length === 0) {
            const age = (this.game.currentTick - this.creationTick) | 0;
            if (this.isHasBeen || (!this.game.isCampaign && age > this.game.rules.general.dissolveUnfilledTeamDelay)) {
                if (this.targetOffMap) this.game.triggers.raiseTeamLeavesMap("forward");
                this.destroy();
                return;
            }
        }
        const warpedOut = !!this.members[0]?.warpedOutTrait?.isActive();
        if (!this.isRunning) {
            this.updateMembers();
            return;
        }
        if (this.isReforming || this.isUnderStrength || warpedOut) {
            this.isReforming = !this.regroup();
            return;
        }
        this.step();
    }

    /**
     * The step of 0x6E9140 (c:617684-617728, SPEC-TEAM-27, -28, -91, -92). WHEN +0x80 is on:
     * first-call goes on and +0x80 off, the cursor rises by 1 (0x6915B0, its result ignored,
     * asm:1130381), and 0x6915D0 tests for a line with an unsigned compare (asm:1130401-1130405):
     * with no line the team is deleted (vtable +0x20, the destructor), so a cursor that a jump made
     * negative also deletes it. Else AssignMissionTarget(0) runs (0x6E9050, `assignMissionTarget`)
     * and the Focus (+0x40) becomes 0. WHILE +0x80 is off, an empty Focus takes +0x3C
     * (c:617712-617715, SPEC-TEAM-96). Then, IF +0x81 is on, it goes off, first-call goes on,
     * AssignMissionTarget(0) runs and the Focus becomes 0 (c:617716-617723). The line is read through 0x691500, which gives (-1, 0) at the cursor -1
     * (c:545161-545165), and the action id picks its slot in `scriptActions`. An id outside 0..64,
     * or a slot with no handler, runs nothing and never sets +0x80 (the default case,
     * c:618192-618193). A line sets +0x80 when it completes; only the next update reads it, so at
     * most one new line starts per update.
     * SetFocus(0) clears the return cell except on returning transports (c:617690-617705).
     * ceiling: the port tracks house posts separately and clears them for all members.
     */
    private step(): void {
        let firstCall = false;
        const lines = this.type.script?.lines ?? [];
        if (this.stepCompleted) {
            firstCall = true;
            this.stepCompleted = false;
            for (const member of this.members) {
                if (!this.type.transportsReturnOnUnload || (member.rules.passengers ?? 0) <= 0) {
                    member.transportReturnCell = undefined;
                }
                if (member.guardArea?.housePost) member.guardArea = undefined;
            }

            this.cursor = (this.cursor + 1) | 0;
            if (!((this.cursor >>> 0) < lines.length)) {
                this.destroy();
                return;
            }
            this.assignMissionTarget(undefined);
            this.focus = undefined;
        }
        else {
            this.focus ??= this.missionTarget;
        }
        if (this.restartLine) {
            firstCall = true;
            this.restartLine = false;
            this.assignMissionTarget(undefined);
            this.focus = undefined;
        }
        const line = this.cursor === -1 ? undefined : lines[this.cursor];
        const action = line?.action ?? -1;
        // 0x6E99E1 sets AIMode, leaving the sale itself to the next house step.
        if (action === 30 && !this.game.isCampaign && this.owner.isAi && this.game.orderFireSale) {
            this.game.orderFireSale(this.owner);
            this.stepCompleted = true;
        } else if (action >= 0 && action < SCRIPT_ACTION_COUNT) {
            scriptActions[action]?.(this, line!, firstCall);
        }
    }

    /**
     * The destructor 0x6E8DE0 (c:617326-617425): every member is liberated, the TeamType's live
     * instances drop by 1, the tag goes, and the team leaves the vector with the rest shifted, so
     * the order holds.
     * ceiling: the delete of a transient TeamType when +0x74
     * is on (c:617418-617423) has no setter of +0x74 yet.
     */
    destroy(): void {
        if (this.isDestroyed) {
            return;
        }
        this.game.aiTriggers?.teamEnded(this);
        while (this.members.length > 0) {
            this.liberateMember(this.members[0]);
        }
        this.type.liveInstances--;
        if (this.tag) {
            this.game.triggers.releaseTeamTag(this.tag);
        }
        this.tag = undefined;
        const index = this.game.teams.indexOf(this);
        if (index !== -1) {
            this.game.teams.splice(index, 1);
        }
        this.isDestroyed = true;
    }
}

/**
 * The team loop of LogicClass::Update 0x55AFB0 (asm:613941-614012, c:291512-291542): a copy of the
 * vector, then Update (vtable +0x5C = 0x6E9140) of each team in it. A team made during the loop
 * waits for the next frame. A team that another team's update destroyed is skipped; retail would
 * call a freed object, which no path of 1.6b-1 reaches.
 */
export function updateTeams(game: TeamGame): void {
    if (game.teams.length === 0) {
        return;
    }
    for (const team of [...game.teams]) {
        if (!team.isDestroyed && !isQuietAi(team.owner, game)) {
            team.update();
        }
    }
}

/**
 * The part of the pointer expiry TeamClass vtable +0x10 = 0x6EAE60 (c:618908-618938) that the port
 * holds: every team whose zone (+0x34), closest member (+0x38), Focus (+0x40) or mission target
 * (+0x3C) is `obj` drops it (c:618923-618926 for the last two, SPEC-TEAM-96). Game calls it when an
 * object is destroyed; limbo keeps the object alive, so it keeps the fields. A cell is never
 * destroyed.
 */
export function forgetTeamObject(game: TeamGame, obj: unknown): void {
    for (const team of game.teams) {
        if (team.focus === obj) {
            team.focus = undefined;
        }
        if (team.missionTarget === obj) {
            team.missionTarget = undefined;
        }
        if (team.zone === obj) {
            team.zone = undefined;
        }
        if (team.closestMember === obj) {
            team.closestMember = undefined;
        }
    }
}

/**
 * The team term of the game hash (SPEC-TEAM-50): nothing with no team, so the hash of a game
 * with no team is unchanged. Else the team count, then per team in vector order: the TeamType
 * index, the owner's house index, the creation tick, the flag mask, the six counts, the total,
 * the cursor, the tag id (-1 for none), the zone (a tile: rx and ry; a member: -2 and its id;
 * none: -1), the threat sum, the closest member's id (-1 for none), the focus, the mission target
 * +0x3C (1.6d; both as the zone: a cell rx and ry, an object -2 and its id, none -1), the guard
 * timer's start and time left, the suspend timer's start and time left (1.6c), then per member,
 * head first: its id, group, mark B, initiated mark and last send tick.
 */
export function pushTeamsHash(out: number[], game: TeamGame): void {
    if (game.teams.length === 0) {
        return;
    }
    const teamTypes = game.teamData?.teamTypes ?? [];
    const players = game.getAllPlayers();
    out.push(game.teams.length);
    for (const team of game.teams) {
        out.push(teamTypes.indexOf(team.type), players.indexOf(team.owner), team.creationTick, team.flagMask(), ...team.counts, team.total, team.cursor);
        pushHashString(out, team.tag?.id);
        if (!team.zone) {
            out.push(-1);
        }
        else if (isMemberZone(team.zone)) {
            out.push(-2, team.zone.id);
        }
        else {
            out.push(team.zone.rx, team.zone.ry);
        }
        out.push(team.threat, team.closestMember?.id ?? -1);
        pushTarget(out, team.focus);
        pushTarget(out, team.missionTarget);
        out.push(team.guardTimer.start, team.guardTimer.left, team.suspendTimer.start, team.suspendTimer.left);
        for (const member of team.members) {
            out.push(member.id, member.teamGroup, member.recruitableB ? 1 : 0, member.teamInitiated ? 1 : 0, team.sentAt.get(member.id) ?? -1);
        }
    }
}

/** The teams as JSON values, in the order `pushTeamsHash` folds them (`Game.debugGetFields`). */
export function debugTeams(game: TeamGame): unknown[] {
    const players = game.getAllPlayers();
    return game.teams.map((team) => ({
        type: team.type.id,
        house: players.indexOf(team.owner),
        created: team.creationTick,
        flags: team.flagMask(),
        counts: [...team.counts],
        total: team.total,
        cursor: team.cursor,
        tag: team.tag?.id ?? null,
        zone: !team.zone ? null : isMemberZone(team.zone) ? { member: team.zone.id } : [team.zone.rx, team.zone.ry],
        threat: team.threat,
        closest: team.closestMember?.id ?? null,
        focus: debugTarget(team.focus),
        missionTarget: debugTarget(team.missionTarget),
        guardTimer: [team.guardTimer.start, team.guardTimer.left],
        suspendTimer: [team.suspendTimer.start, team.suspendTimer.left],
        members: team.members.map((member) => [member.id, member.teamGroup, member.recruitableB, member.teamInitiated]),
    }));
}
