// Fakes of the narrow interfaces of Team.ts (yr-port 1.6b-1 team-object, 1.6b-2a team-zone,
// 1.6b-2b team-member-orders, 1.6b-2c team-regroup, 1.6b-2b-2 team-member-missions, 1.6b-2b-3
// team-idle-mission, 1.6c script-stepper, 1.6d script-orders-sov06). Shared by TeamObject.test.ts,
// TeamZone.test.ts, TeamMemberOrders.test.ts, TeamRegroup.test.ts, TeamMemberMissions.test.ts,
// TeamIdleMission.test.ts, TeamScript.test.ts and TeamScriptOrders.test.ts.
import { AttackTask } from '@/game/gameobject/task/AttackTask';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { DockableTrait } from '@/game/gameobject/trait/DockableTrait';
import { createTeam, type Team, type TeamGame, type TeamHouse, type TeamMember } from '@/game/team/Team';
import { ScriptType, TaskForce, TeamType, type TaskForceEntry } from '@/game/team/TeamTypes';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { AiRules } from '@/game/rules/AiRules';
import { readMissionControls } from '@/game/rules/MissionControlRules';
import { Mission } from '@/game/type/Mission';
import { SpeedType } from '@/game/type/SpeedType';

export interface FakeHouse extends TeamHouse {
    name: string;
    objects: FakeObject[];
    getOwnedObjects(): FakeObject[];
}

/** The TechnoType fields a team reads (TechnoRules satisfies them). */
export interface FakeRules {
    armor: number;
    ammo?: number;
    passengers: number;
    threatPosed: number;
    techLevel: number;
    deploysInto: string;
    speedType?: SpeedType;
    speedByte: number;
    naval: boolean;
    airportBound?: boolean;
    /** TechnoType+0x5FC `LeadershipRating` (default 5). */
    leadershipRating: number;
    /** BuildingType+0x16A9 `UnitRepair`. */
    unitRepair?: boolean;
    /** TechnoType+0xD6A `BalloonHover`. */
    balloonHover?: boolean;
    /** UnitType+0xE0E `Harvester`. */
    harvester?: boolean;
    /** InfantryType+0xEC3 `Engineer`. */
    engineer?: boolean;
    /** AircraftType+0x3E8 `Dock`: the building types the aircraft docks at. */
    dock?: string[];
}

/** A task in a fake order queue: a real Task (MoveTask), or a `fakeTask`. */
export interface FakeTask {
    status: TaskStatus;
    cancel(): void;
    getMission(): Mission;
}

/** A task of `status` that reports `mission` (Task.getMission gives Guard by default) and ignores cancel. */
export function fakeTask(status: TaskStatus, mission: Mission = Mission.Guard): FakeTask {
    return { status, cancel() {}, getMission: () => mission };
}

/** A running AttackTask of the guard scan (AttackTrait's `passive` option): it reports Attack. */
export function passiveAttack(): FakeTask & { options: { passive: boolean } } {
    return { ...fakeTask(TaskStatus.Running, Mission.Attack), options: { passive: true } };
}

/**
 * The `Recruitable`, `Zombie` and `Paralyzed` lines of the stock mission sections, verbatim from
 * kflow/sources/gamemd-decompile/cache/rulesmd.ini:30446-30581 (the other keys left out;
 * `Zombie=yes` is line 30448, `Paralyzed=yes` line 30463). A section with no `Recruitable` key
 * keeps the constructor's yes; no other section sets `Zombie` or `Paralyzed`.
 */
export const STOCK_RECRUITABLE_INI = `
[Sleep]
Zombie=yes
Recruitable=no
[Harmless]
NoThreat=yes
Recruitable=no
[Sticky]
Paralyzed=yes
Recruitable=no
[Attack]
[Move]
[Patrol]
[QMove]
[Retreat]
Recruitable=no
[Guard]
[Enter]
Recruitable=no
[Eaten]
Recruitable=no
[Capture]
Recruitable=no
[Harvest]
Recruitable=no
[Area Guard]
Recruitable=yes
[Return]
[Stop]
[Ambush]
[Hunt]
Recruitable=no
[Unload]
Recruitable=no
[Sabotage]
Recruitable=no
[Construction]
Recruitable=no
[Selling]
NoThreat=yes
Recruitable=no
[Repair]
[Rescue]
[Missile]
[Open]
`;

/**
 * The calls a member's order trait received, in order ('clear' = clearOrders, 'cancel' =
 * cancelAllTasks), and its task queue. cancelAllTasks treats the queue as UnitOrderTrait does: a
 * task that has not started leaves, a running one is cancelled and stays.
 */
export interface FakeOrders {
    calls: string[];
    tasks: FakeTask[];
    clearOrders(): void;
    cancelAllTasks(): void;
    getTasks(): FakeTask[];
    addTask(task: FakeTask): void;
    removeTask(task: FakeTask): void;
}

/** A member's attack trait: the current target and every dropTarget call, with the team the member held then. */
export interface FakeAttack {
    chosenWeapon(): unknown;
    canAttackThroughDisguise(): boolean;
    vhpThreatScore(): number;
    illegal: boolean;
    isFireIllegal(): boolean;
    selectWeaponVersus(): unknown;
    createAttackTask(game: TeamGame, obj: unknown, tile: unknown, weapon: unknown, options: { force: boolean }): AttackTask;
    currentTarget: { obj?: unknown; tile?: { rx: number; ry: number } } | undefined;
    dropped: { target: unknown; team: unknown }[];
    dropTarget(obj: TeamMember, target: unknown): void;
}

export interface FakeObject extends TeamMember {
    isTechno(): boolean;
    isBuilding(): boolean;
    owner: FakeHouse | undefined;
    rules: FakeRules;
    hitPoints: number;
    x: number;
    y: number;
    /** The world height (ObjectPosition.worldPosition.y). */
    z: number;
    /** The height above the tile in levels (ObjectPosition.tileElevation). */
    height: number;
    /** MoveTrait.isMoving. */
    moving: boolean;
    zone: ZoneType;
    isCrashing: boolean;
    ammo: number | undefined;
    primaryWeapon: unknown;
    /** The radio links of the port (SPEC-TEAM-59): `dock` and `reservedDock`. */
    dockable: DockableTrait;
    traits: { find(type: unknown): unknown };
    unitOrderTrait: FakeOrders;
    attackTrait: FakeAttack;
    /** Techno.guardMode: the port's Area Guard; undefined until something writes it. */
    guardMode?: boolean;
    /** Techno.defaultToGuardArea (TechnoType+0xD39 OR the veteran GuardArea ability). */
    defaultToGuardArea: boolean;
    /** The cell the object stands on: its LandType (CellClass+0xEC). */
    tile?: { landType: number };
}

let nextId = 1;

/** A house; `iq` is HouseClass+0x24C (Player.iq), 0 by default. */
export function house(name: string, f: { isAi?: boolean; isNeutral?: boolean; countryId?: number; startLocation?: number; isInPlayerControl?: boolean; iq?: number } = {}): FakeHouse {
    const h: FakeHouse = {
        name,
        iq: f.iq ?? 0,
        isAi: f.isAi ?? true,
        isInPlayerControl: f.isInPlayerControl ?? false,
        isNeutral: f.isNeutral ?? false,
        country: f.countryId === undefined ? undefined : { id: f.countryId },
        startLocation: f.startLocation,
        objects: [],
        getOwnedObjects() { return h.objects; },
        getOwnedObjectsByType(type: ObjectType, includeLimbo = false) {
            return h.objects.filter((o) => o.type === type && (includeLimbo || !o.limboData));
        },
    };
    return h;
}

const DEFAULT_SPEED_TYPE: Partial<Record<ObjectType, SpeedType>> = {
    [ObjectType.Infantry]: SpeedType.Foot,
    [ObjectType.Vehicle]: SpeedType.Track,
    [ObjectType.Aircraft]: SpeedType.Winged,
};

export function unit(
    owner: FakeHouse,
    type: ObjectType,
    name: string,
    f: { x?: number; y?: number; z?: number; passengers?: number; group?: number; rules?: Partial<FakeRules> } = {},
): FakeObject {
    const obj: FakeObject = {
        id: nextId++,
        name,
        type,
        owner,
        isDestroyed: false,
        isSpawned: true,
        limboData: undefined,
        hitPoints: 100,
        healthTrait: { getHitPoints: () => obj.hitPoints },
        rules: {
            passengers: f.passengers ?? 0,
            armor: 0,
            threatPosed: 0,
            techLevel: 1,
            deploysInto: '',
            speedType: DEFAULT_SPEED_TYPE[type],
            // Speed=6 and above give a byte above 13 (TechnoRules.iniSpeedToByte).
            speedByte: 100,
            naval: false,
            leadershipRating: 5,
            ...f.rules,
        },
        tag: undefined,
        isTechno: () => true,
        isBuilding: () => type === ObjectType.Building,
        team: undefined,
        teamGroup: f.group ?? -1,
        recruitableA: true,
        recruitableB: true,
        teamInitiated: false,
        x: f.x ?? 0,
        y: f.y ?? 0,
        z: f.z ?? 0,
        height: 0,
        moving: false,
        zone: ZoneType.Ground,
        position: {
            getMapPosition: () => ({ x: obj.x, y: obj.y }),
            get worldPosition() { return { y: obj.z }; },
            get tileElevation() { return obj.height; },
        },
        moveTrait: { isMoving: () => obj.moving },
        isCrashing: false,
        ammo: undefined,
        primaryWeapon: undefined,
        defaultToGuardArea: false,
        dockable: new DockableTrait(),
        traits: { find: (traitType: unknown) => (traitType === DockableTrait ? obj.dockable : undefined) },
        unitOrderTrait: {
            calls: [],
            tasks: [],
            clearOrders() { this.calls.push('clear'); },
            cancelAllTasks() {
                this.calls.push('cancel');
                this.tasks = this.tasks.filter((task) => task.status !== TaskStatus.NotStarted);
                this.tasks.forEach((task) => task.cancel());
            },
            getTasks() { return [...this.tasks]; },
            addTask(task: FakeTask) { this.tasks.push(task); },
            removeTask(task: FakeTask) {
                if (task.status !== TaskStatus.NotStarted) throw new Error("Task already started");
                const index = this.tasks.indexOf(task);
                if (index >= 0) this.tasks.splice(index, 1);
            },
        },
        attackTrait: {
            chosenWeapon() { return obj.primaryWeapon; },
            canAttackThroughDisguise() { return true; },
            vhpThreatScore() { return 1; },
            illegal: false,
            isFireIllegal() { return this.illegal; },
            selectWeaponVersus() { return obj.primaryWeapon; },
            createAttackTask(game, target, tile, weapon, options) {
                return new AttackTask(game, game.createTarget(target, tile), weapon, options);
            },
            currentTarget: undefined,
            dropped: [],
            dropTarget(member: TeamMember, target: unknown) {
                this.dropped.push({ target, team: member.team });
                if (this.currentTarget?.obj === target) {
                    this.currentTarget = undefined;
                }
            },
        },
    };
    owner.objects.push(obj);
    return obj;
}

export const inf = (owner: FakeHouse, f: { x?: number; y?: number; group?: number; rules?: Partial<FakeRules> } = {}) => unit(owner, ObjectType.Infantry, 'E1', f);
export const tank = (owner: FakeHouse, f: { x?: number; y?: number; passengers?: number; rules?: Partial<FakeRules> } = {}) => unit(owner, ObjectType.Vehicle, 'MTNK', f);
export const jet = (owner: FakeHouse, f: { x?: number; y?: number; rules?: Partial<FakeRules> } = {}) => unit(owner, ObjectType.Aircraft, 'ORCA', f);

/** The lepton coordinate of the centre of cell `n` (Cell2Coord: n * 256 + 128). */
export const centre = (n: number) => n * 256 + 128;

/**
 * A 1x1 building of `owner` on cell (rx, ry): its coordinate is the cell centre, as
 * BuildingClass::GetCoords 0x447AC0 gives for a foundation of 1x1. `z` is its world height.
 */
export function building(owner: FakeHouse, rx: number, ry: number, f: { z?: number; unitRepair?: boolean; weapon?: unknown } = {}): FakeObject {
    const obj = unit(owner, ObjectType.Building, 'NAPOWR', { x: centre(rx), y: centre(ry), z: f.z, rules: { unitRepair: f.unitRepair ?? false } });
    obj.primaryWeapon = f.weapon;
    return obj;
}

export const TAGS = [{ id: '01000001' }, { id: '01000002' }];

/** A map tile of the fake: one object per cell, so identity compares hold. */
export interface FakeTile {
    landType?: number;
    rx: number;
    ry: number;
    /** The tile height in levels (Tile.z). */
    z: number;
}

/** Something else on a tile: a tree, a building of another house. */
export interface FakeOccupant {
    rx: number;
    ry: number;
    isTechno(): boolean;
    isTerrain(): boolean;
}

export interface FakeGame extends TeamGame {
    tagChanges: Array<[TeamMember, unknown, unknown]>;
    releasedTags: Array<{ id: string }>;
    teams: Team[];
    players: FakeHouse[];
    /** Tiles of speed 0 for every speed type, as "rx,ry". */
    impassable: Set<string>;
    /** Tiles outside the usable area (`map.isWithinBounds` false), as "rx,ry". */
    offMap: Set<string>;
    /** Ground objects on tiles beside the houses' objects. */
    occupants: FakeOccupant[];
    tileAt(rx: number, ry: number): FakeTile;
}

/** The cell of a lepton coordinate, as Coord::To_Cell (`/ 256`). */
const cellOf = (lepton: number) => Math.trunc(lepton / 256);

export function fakeGame(players: FakeHouse[], f: { isCampaign?: boolean; teamTypes?: TeamType[]; waypoints?: Record<number, { rx: number; ry: number }> } = {}): FakeGame {
    const waypoints = f.waypoints ?? {};
    const countries = ['Americans', 'Russians', 'YuriCountry'];
    const tiles = new Map<string, FakeTile>();
    const tileAt = (rx: number, ry: number) => {
        const key = `${rx},${ry}`;
        let tile = tiles.get(key);
        if (!tile) {
            tile = { rx, ry, z: 0, landType: 0 };
            tiles.set(key, tile);
        }
        return tile;
    };
    const missionControls = readMissionControls(new IniFile(STOCK_RECRUITABLE_INI));
    const game: FakeGame = {
        teams: [],
        isValidTarget: (obj: any) => obj.isSpawned && !obj.isCrashing,
        alliances: { haveSharedIntel: () => false },
        isAlliedWithObject: (a, b) => a.owner === b.owner,
        createTarget: (obj, tile) => ({ obj, tile, getBridge: () => undefined }),
        players,
        impassable: new Set(),
        offMap: new Set(),
        occupants: [],
        tileAt,
        isCampaign: f.isCampaign ?? false,
        currentTick: 0,
        teamData: { teamTypes: f.teamTypes ?? [] },
        rules: {
            // Stock rulesmd.ini [General]: Stray=2.0, RelaxedStray=3.0, CloseEnough=2.25 (ReadCoord leptons).
            getLandRules: () => ({ getSpeedModifier: () => 1 }),
            getBuildingNameByIndex: (id) => id === 13 ? 'NAPOWR' : undefined,
            ai: new AiRules(),
            general: { threatPerOccupant: 10, dissolveUnfilledTeamDelay: 5000, stray: 512, relaxedStray: 768, closeEnoughLeptons: 576 },
            // Stock rulesmd.ini:3161 [IQ] GuardArea=2.
            iq: { guardArea: 2 },
            findCountryByName: (text: string) => countries.find((c) => c.toLowerCase() === text.toLowerCase()),
            getCountryNames: () => countries,
            missionControl: (mission: Mission) => missionControls[mission],
        },
        tagChanges: [],
        releasedTags: [],
        flagToWin() {},
        flagToLose() {},
        triggers: {
            toggleGlobalVariable() {},
            toggleLocalVariable() {},
            raiseTeamLeavesMap() {},
            createTeamTag: id => TAGS.find(tag => tag.id === id),
            tagChanged: (object, from, to) => game.tagChanges.push([object, from, to]),
            releaseTeamTag: tag => game.releasedTags.push(tag),
            isTagLive: tag => TAGS.includes(tag),
        },
        map: {
            getTheaterType: () => 0,
            getWaypoint: (n: number) => (waypoints[n] ? { number: n, ...waypoints[n] } : undefined),
            getTileAtWaypoint: (n: number) => waypoints[n],
            tiles: { getByMapCoords: tileAt },
            isWithinBounds: (tile: { rx: number; ry: number }) => !game.offMap.has(`${tile.rx},${tile.ry}`),
            terrain: {
                getPassableSpeed: (tile: FakeTile) => (game.impassable.has(`${tile.rx},${tile.ry}`) ? 0 : 1),
            },
            tileOccupation: {
                getBridgeOnTile: () => undefined,
                // The houses' spawned ground objects on the tile (an aircraft counts as airborne), then
                // the extra occupants.
                getGroundObjectsOnTile: (tile: FakeTile) => [
                    ...players.flatMap((p) => p.objects)
                        .filter((o) => o.isSpawned && !o.limboData && !o.isDestroyed && o.type !== ObjectType.Aircraft
                            && cellOf(o.x) === tile.rx && cellOf(o.y) === tile.ry)
                        .map((o) => Object.assign(o, { isTechno: () => true, isTerrain: () => false, isOverlay: () => false })),
                    ...game.occupants.filter((o) => o.rx === tile.rx && o.ry === tile.ry),
                ],
            },
        },
        getAllPlayers: () => players,
    };
    return game;
}

export function entry(count: number, type: TaskForceEntry['type'], typeName: string): TaskForceEntry {
    return { count, type, typeName };
}

/**
 * A TeamType of TaskForce `entries`. Its default script is one line `2,0`: action 2 has no handler
 * (the default case of 0x6E9140, c:618192-618193), so a started team runs that line and never
 * completes it. A test that wants another script passes `script`; an empty script deletes the team at
 * its first step (SPEC-TEAM-27).
 */
export function teamType(entries: TaskForceEntry[], f: Partial<TeamType> = {}): TeamType {
    const type = new TeamType('TEST-TEAM');
    const force = new TaskForce('TEST-TF');
    force.entries = entries;
    type.taskForce = force;
    type.script = new ScriptType('TEST-SCRIPT');
    type.script.lines = [{ action: 2, argument: 0 }];
    Object.assign(type, f);
    return type;
}

export const E1 = (count: number) => entry(count, ObjectType.Infantry, 'E1');
export const MTNK = (count: number) => entry(count, ObjectType.Vehicle, 'MTNK');
export const ORCA = (count: number) => entry(count, ObjectType.Aircraft, 'ORCA');

/** A team of `type` for `owner` in a fresh skirmish fake. */
export function setup(type: TeamType, owner = house('ai')) {
    const game = fakeGame([owner], { teamTypes: [type] });
    const team = createTeam(game, type, owner)!;
    return { game, team, owner };
}

/** Flag offsets of TeamClass, bit = offset - 0x74 (Team.flagMask). */
export const BIT = (offset: number) => 1 << (offset - 0x74);
