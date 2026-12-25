import type { IniSection } from "@/data/IniSection";
import {
    asciiLower,
    isNoneId,
    ScriptType,
    TaskForce,
    TeamType,
    type TaskForceTypeTables,
    type TeamTypeLinks,
} from "@/game/team/TeamTypes";

/** An ini file as the readers see it: sections by exact name (retail looks a section up by a CRC of its bytes, c:247030). */
export interface TeamIni {
    getSection?(name: string): IniSection | undefined;
}

type ListName = "TeamTypes" | "ScriptTypes" | "TaskForces";

/** One retail type array plus the `_strcmpi` find of its find-or-allocate. */
class TypeArray<T extends { id: string }> {
    readonly items: T[] = [];
    private readonly byLowerId = new Map<string, T>();

    constructor(private readonly allocate: (id: string) => T) {}

    find(id: string): T | undefined {
        return this.byLowerId.get(asciiLower(id));
    }

    /** null for `<none>`/`none`; else the first object whose id matches case-insensitively, or a new one at the end. */
    findOrAllocate(id: string): T | null {
        if (isNoneId(id)) {
            return null;
        }
        const found = this.find(id);
        if (found) {
            return found;
        }
        const created = this.allocate(id);
        this.items.push(created);
        // The stored id is cut to 24 characters, so a longer text never finds it again (as in retail).
        if (!this.byLowerId.has(asciiLower(created.id))) {
            this.byLowerId.set(asciiLower(created.id), created);
        }
        return created;
    }
}

/**
 * The scenario's TeamTypes, ScriptTypes and TaskForces, each array in the order its objects were
 * created. That order is retail's index space: script actions 17 and 18 name a ScriptType and a
 * TeamType by index into these arrays (SPEC-TEAM-36, -37, -39).
 */
export class TeamData implements TeamTypeLinks {
    private readonly teamTypeArray = new TypeArray((id) => new TeamType(id));
    private readonly scriptTypeArray = new TypeArray((id) => new ScriptType(id));
    private readonly taskForceArray = new TypeArray((id) => new TaskForce(id));

    constructor(private readonly typeTables: TaskForceTypeTables) {}

    get teamTypes(): readonly TeamType[] {
        return this.teamTypeArray.items;
    }
    get scriptTypes(): readonly ScriptType[] {
        return this.scriptTypeArray.items;
    }
    get taskForces(): readonly TaskForce[] {
        return this.taskForceArray.items;
    }

    findTeamType(id: string): TeamType | undefined {
        return this.teamTypeArray.find(id);
    }

    findOrAllocateTeamType(id: string): TeamType | null {
        return this.teamTypeArray.findOrAllocate(id);
    }
    findOrAllocateScriptType(id: string): ScriptType | null {
        return this.scriptTypeArray.findOrAllocate(id);
    }
    findOrAllocateTaskForce(id: string): TaskForce | null {
        return this.taskForceArray.findOrAllocate(id);
    }

    /**
     * One list read: TeamTypes 0x6F19B0 (c:624160-624195), ScriptTypes 0x691970
     * (c:545429-545519), TaskForces 0x6E8220 (c:616624-616672). Each value of the list section, in
     * file order, is an id: find or allocate the object, run its ini reader on this same file
     * (its section is the one named by the stored id), then store `isGlobal`. The ScriptTypes and
     * TaskForces readers skip an empty value (GetString > 0, c:545445, c:616640); the TeamTypes
     * reader does not, so an empty value there allocates an object with an empty id.
     * ceiling: `<none>` as a list value is a null object that retail then dereferences
     * (c:624172, c:624190-624193); the port skips the entry with a warning. No stock file lists it.
     * ceiling: retail reads a list value into a 32-byte (TeamTypes) or 24-byte buffer; the port
     * takes the whole value. Ids past 23 characters do not occur in stock data.
     */
    readList(ini: TeamIni, listName: ListName, isGlobal: boolean): void {
        const list = ini.getSection?.(listName);
        if (!list) {
            return;
        }
        for (const value of list.entries.values()) {
            if (typeof value !== "string") {
                continue; // `key[]=` is the port parser's array syntax, not a retail list entry
            }
            if (value === "" && listName !== "TeamTypes") {
                continue;
            }
            if (isNoneId(value)) {
                console.warn(`[TeamData] [${listName}] lists "${value}"; retail dereferences a null object here, the entry is skipped`);
                continue;
            }
            const section = (id: string) => ini.getSection?.(id);
            if (listName === "TeamTypes") {
                const team = this.findOrAllocateTeamType(value)!;
                team.read(section(team.id), this);
                team.isGlobal = isGlobal;
            }
            else if (listName === "ScriptTypes") {
                const script = this.findOrAllocateScriptType(value)!;
                script.read(section(script.id));
                script.isGlobal = isGlobal;
            }
            else {
                const force = this.findOrAllocateTaskForce(value)!;
                force.read(section(force.id), this.typeTables);
                force.isGlobal = isGlobal;
            }
        }
    }

    /**
     * The six list reads of the scenario loader 0x686B20 (c:537384-537389), in its order: TeamTypes
     * from the AI ini (IsGlobal 1) and from the map (IsGlobal 0), then ScriptTypes the same two
     * ways, then TaskForces. An AI ini or a map without `getSection` reads as an ini with no
     * sections. The tags, triggers and waypoints that retail reads later are not touched here.
     */
    static read(aiIni: TeamIni | undefined, mapIni: TeamIni | undefined, typeTables: TaskForceTypeTables): TeamData {
        const data = new TeamData(typeTables);
        const ai = aiIni ?? {};
        const map = mapIni ?? {};
        for (const listName of ["TeamTypes", "ScriptTypes", "TaskForces"] as const) {
            data.readList(ai, listName, true);
            data.readList(map, listName, false);
        }
        return data;
    }
}
