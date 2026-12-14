import { atoi, iniReadBool, iniReadInt, type IniSection } from "@/data/IniSection";
import { ObjectType } from "@/engine/type/ObjectType";

/**
 * The three type objects of the retail team system as the scenario reader leaves them: TeamType,
 * ScriptType and TaskForce. Each holds what its ini reader read; nothing here runs a team.
 * Spec: kflow/specs/teams-scripts.md SPEC-TEAM-2..9, -40..-43. Addresses are gamemd.exe 1.001,
 * `c:N` lines of kflow/sources/gamemd-decompile/RA2YR_ReSource/decompile-results/gamemd.exe.c.
 */

/** The retail id field holds 24 characters (AbstractTypeClass ctor 0x410800, strncpy 0x18, c:16333). */
const ID_LENGTH = 24;

/** `String::To_Waypoint` 0x763690 (c:712769-712777): letters to a waypoint index, -1 for none. */
export function waypointIndex(text: string): number {
    const isAlpha = (c: string | undefined) => c !== undefined && /^[A-Za-z]$/.test(c);
    if (!isAlpha(text[0])) {
        return -1;
    }
    const first = text[0].toUpperCase().charCodeAt(0) - 65;
    if (!isAlpha(text[1])) {
        return first;
    }
    // toupper(second) + 26 * first - 39 = 26 * (first + 1) + (second - 'A')
    return text[1].toUpperCase().charCodeAt(0) + 26 * first - 39;
}

/** `_strcmpi` lowers ASCII letters only. */
export function asciiLower(text: string): string {
    return text.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32));
}

/** The two ids every find-or-allocate turns into a null object (`<none>`, `none`, c:624128). */
export function isNoneId(text: string): boolean {
    const lower = asciiLower(text);
    return lower === "<none>" || lower === "none";
}

/** The part of AbstractTypeClass every type here shares: the id, `Name` and the IsGlobal flag. */
abstract class TeamSystemType {
    readonly id: string;
    /** `Name=`; the ctor sets it to the id (ctor 0x410800 c:16331-16362). */
    name: string;
    /** The IsGlobal argument of the last list read that named this object (c:624162). */
    isGlobal = false;

    constructor(id: string) {
        this.id = id.slice(0, ID_LENGTH);
        this.name = this.id;
    }

    /**
     * AbstractTypeClass::LoadFromINI 0x410A60 (c:16462-16464): no section of this id means
     * failure, and no field changes. Else `Name` is read with the current name as default.
     */
    protected readBase(section: IniSection | undefined): section is IniSection {
        if (!section) {
            return false;
        }
        const name = section.getString("Name");
        if (name !== "") {
            this.name = name;
        }
        return true;
    }
}

/** The tables a TaskForce entry's type is looked up in (Rules.infantryRules and the other two). */
export interface TaskForceTypeTables {
    readonly infantryRules: ReadonlyMap<string, unknown>;
    readonly vehicleRules: ReadonlyMap<string, unknown>;
    readonly aircraftRules: ReadonlyMap<string, unknown>;
}

export interface TaskForceEntry {
    count: number;
    type: ObjectType.Infantry | ObjectType.Vehicle | ObjectType.Aircraft;
    typeName: string;
}

/** `%d` of the MSVC `sscanf`: whitespace, a sign, decimal digits; null when no digit matches. */
function scanInt(text: string): { value: number; rest: string } | null {
    const match = /^[ \t\n\v\f\r]*[+-]?\d+/.exec(text);
    if (!match) {
        return null;
    }
    // atoi wraps at 32 bits the way the scan's accumulator does.
    return { value: atoi(match[0]), rest: text.slice(match[0].length) };
}

/** TaskForceClass, allocated at 0xD4 bytes (c:616659). */
export class TaskForce extends TeamSystemType {
    /** `Group=`, -1 from the ctor 0x6E7E80 (c:616484). */
    group = -1;
    entries: TaskForceEntry[] = [];

    /**
     * TaskForce ini reader 0x6E8420 (c:616736-616768): the entry count goes to 0 only once the
     * section is found; keys `0`..`5` are tried, each value parsed as `%d,%s` (0x4C4EF0
     * c:164850-164878). The type is looked up as infantry, then vehicle, then aircraft; an entry
     * whose type resolves to nothing does not advance the count, so the next entry takes its slot.
     * `Group` is a ReadInt with the current value as default.
     * ceiling: the type tables are matched by exact name, retail's FindIndex is `_strcmpi`; and a
     * type listed in the rules but without a section is in no port table. Stock maps match both
     * ways. Upgrade path: a case-insensitive index over the rules type lists.
     */
    read(section: IniSection | undefined, tables: TaskForceTypeTables): boolean {
        if (!this.readBase(section)) {
            return false;
        }
        this.entries = [];
        for (let key = 0; key < 6; key++) {
            const value = section.getString(String(key));
            if (value === "") {
                continue;
            }
            // ceiling: a value with no leading number, or no `,name`, leaves stack garbage in
            // retail (sscanf assigns nothing); the port reads count 0 and no type. No stock value
            // has that shape.
            const count = scanInt(value);
            const typeName = count && count.rest[0] === "," ? (/^[ \t\n\v\f\r]*(\S+)/.exec(count.rest.slice(1))?.[1] ?? "") : "";
            const type = tables.infantryRules.has(typeName) ? ObjectType.Infantry
                : tables.vehicleRules.has(typeName) ? ObjectType.Vehicle
                : tables.aircraftRules.has(typeName) ? ObjectType.Aircraft
                : undefined;
            if (type !== undefined) {
                this.entries.push({ count: count?.value ?? 0, type, typeName });
            }
        }
        this.group = iniReadInt(section, "Group", this.group);
        return true;
    }
}

export interface ScriptLine {
    action: number;
    argument: number;
}

/** ScriptTypeClass, allocated at 0x234 bytes (c:545466). */
export class ScriptType extends TeamSystemType {
    lines: ScriptLine[] = [];

    /**
     * ScriptType ini reader 0x6918A0 (c:545380-545409): the line count goes to 0 only once the
     * section is found; keys `0`..`49` are tried and each present value is appended as `%d,%d`
     * (0x723CA0 c:662220-662228), so a missing key leaves no gap.
     */
    read(section: IniSection | undefined): boolean {
        if (!this.readBase(section)) {
            return false;
        }
        this.lines = [];
        for (let key = 0; key < 50; key++) {
            const value = section.getString(String(key));
            if (value === "") {
                continue;
            }
            // ceiling: without a second number (`3`) or a first one, retail keeps whatever the
            // stack held; the port reads 0. Upgrade path: none short of emulating the stack.
            const action = scanInt(value);
            const argument = action && action.rest[0] === "," ? scanInt(action.rest.slice(1)) : null;
            this.lines.push({ action: action?.value ?? 0, argument: argument?.value ?? 0 });
        }
        return true;
    }
}

/** What a TeamType read needs from the arrays: find-or-allocate and their first elements. */
export interface TeamTypeLinks {
    readonly scriptTypes: readonly ScriptType[];
    readonly taskForces: readonly TaskForce[];
    findOrAllocateScriptType(id: string): ScriptType | null;
    findOrAllocateTaskForce(id: string): TaskForce | null;
}

/** TeamTypeClass, allocated at 0xF8 bytes (c:624183). Defaults: ctor 0x6F06E0 (SPEC-TEAM-3). */
export class TeamType extends TeamSystemType {
    /**
     * `House=` and `Tag=` as written. Retail resolves both while reading (c:623833-623847,
     * 0x6E6310); the port resolves them when a team is created (1.6b), because the campaign
     * houses and the tags do not exist yet when the lists are read. null = never set.
     */
    houseName: string | null = null;
    tagName: string | null = null;
    group = -1;
    veteranLevel = 1;
    mindControlDecision = 0;
    loadable = false;
    full = false;
    annoyance = false;
    guardSlower = false;
    recruiter = false;
    autocreate = false;
    prebuild = false;
    reinforce = false;
    whiner = false;
    aggressive = false;
    looseRecruit = false;
    suicide = false;
    droppod = false;
    useTransportOrigin = false;
    onTransOnly = false;
    priority = 7;
    max = -1;
    techLevel = 0;
    /** Waypoint indices (`waypointIndex`), not cells; -1 = none. */
    waypoint = -1;
    transportWaypoint = -1;
    script: ScriptType | null = null;
    taskForce: TaskForce | null = null;
    avoidThreats = false;
    ionImmune = false;
    transportsReturnOnUnload = false;
    areTeamMembersRecruitable = true;
    isBaseDefense = false;
    onlyTargetHouseEnemy = false;
    /**
     * +0xDC: the live teams of this type. The team constructor adds 1 (0x6E8A90 c:617260), the
     * destructor takes 1 (0x6E8DE0 c:617354); CreateTeam caps it by `Max` in a campaign (SPEC-TEAM-11).
     */
    liveInstances = 0;

    /** TeamTypeClass::GetGroup 0x6F1870 (c:624059-624073): `Group`, or the TaskForce's when it is -1. */
    teamGroup(): number {
        if (this.group === -1 && this.taskForce) {
            return this.taskForce.group;
        }
        return this.group;
    }

    /**
     * TeamType ini reader 0x6F1090 (c:623831-623981). Every key has the current value as its
     * default, read in the retail order. `Script` and `TaskForce` find or allocate their object
     * (CreateScriptType asm:1131092-1131119, 0x6E85F0 c:616821-616843), so a team names a script before
     * any `[ScriptTypes]` read and the array order follows first reference. Then the fallbacks
     * (c:623968-623981): no task force takes the first TaskForce of the array as it is now, and an
     * empty array fails the read before the script fallback runs; no script takes the first
     * ScriptType, and an empty array fails the read. A failed read keeps the object listed.
     */
    read(section: IniSection | undefined, links: TeamTypeLinks): boolean {
        if (!this.readBase(section)) {
            return false;
        }
        const s = section;
        const text = (key: string) => s.getString(key);
        if (text("House") !== "") this.houseName = text("House");
        this.veteranLevel = iniReadInt(s, "VeteranLevel", this.veteranLevel);
        this.mindControlDecision = iniReadInt(s, "MindControlDecision", this.mindControlDecision);
        this.loadable = iniReadBool(s, "Loadable", this.loadable);
        this.full = iniReadBool(s, "Full", this.full);
        this.annoyance = iniReadBool(s, "Annoyance", this.annoyance);
        this.guardSlower = iniReadBool(s, "GuardSlower", this.guardSlower);
        this.autocreate = iniReadBool(s, "Autocreate", this.autocreate);
        this.prebuild = iniReadBool(s, "Prebuild", this.prebuild);
        this.reinforce = iniReadBool(s, "Reinforce", this.reinforce);
        this.droppod = iniReadBool(s, "Droppod", this.droppod);
        this.useTransportOrigin = iniReadBool(s, "UseTransportOrigin", this.useTransportOrigin);
        this.recruiter = iniReadBool(s, "Recruiter", this.recruiter);
        this.whiner = iniReadBool(s, "Whiner", this.whiner);
        this.suicide = iniReadBool(s, "Suicide", this.suicide);
        this.looseRecruit = iniReadBool(s, "LooseRecruit", this.looseRecruit);
        this.aggressive = iniReadBool(s, "Aggressive", this.aggressive);
        this.onTransOnly = iniReadBool(s, "OnTransOnly", this.onTransOnly);
        this.priority = iniReadInt(s, "Priority", this.priority);
        this.max = iniReadInt(s, "Max", this.max);
        this.techLevel = iniReadInt(s, "TechLevel", this.techLevel);
        if (text("Tag") !== "") this.tagName = text("Tag");
        this.group = iniReadInt(s, "Group", this.group);
        this.avoidThreats = iniReadBool(s, "AvoidThreats", this.avoidThreats);
        this.ionImmune = iniReadBool(s, "IonImmune", this.ionImmune);
        this.isBaseDefense = iniReadBool(s, "IsBaseDefense", this.isBaseDefense);
        this.onlyTargetHouseEnemy = iniReadBool(s, "OnlyTargetHouseEnemy", this.onlyTargetHouseEnemy);
        this.transportsReturnOnUnload = iniReadBool(s, "TransportsReturnOnUnload", this.transportsReturnOnUnload);
        this.areTeamMembersRecruitable = iniReadBool(s, "AreTeamMembersRecruitable", this.areTeamMembersRecruitable);
        // GetString with Waypoint::To_String(current) as default (c:623930-623935): an absent key
        // decodes the current value back to itself.
        if (text("Waypoint") !== "") this.waypoint = waypointIndex(text("Waypoint"));
        if (text("TransportWaypoint") !== "") this.transportWaypoint = waypointIndex(text("TransportWaypoint"));
        if (text("Script") !== "") this.script = links.findOrAllocateScriptType(text("Script"));
        if (text("TaskForce") !== "") this.taskForce = links.findOrAllocateTaskForce(text("TaskForce"));
        if (!this.taskForce) {
            if (links.taskForces.length === 0) {
                return false;
            }
            this.taskForce = links.taskForces[0];
        }
        if (this.script) {
            return true;
        }
        if (links.scriptTypes.length > 0) {
            this.script = links.scriptTypes[0];
            return true;
        }
        return false;
    }
}
