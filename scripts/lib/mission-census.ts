/**
 * Parser behind scripts/mission-census.ts: reads one retail campaign map (an
 * INI text) and counts what the mission asks the engine for - houses, trigger
 * events and actions by id, script actions by id, teams, referenced media and
 * object types, [Basic] keys.
 *
 * Field layouts, from ModEnc (kflow/sources/modenc-map-*-wikitext.md) and from
 * the engine's own reader (redalert2/src/data/map/trigger/TriggerReader.ts):
 *   [Events]  ID=NUM,{type,P1,P2}...        P1 == 2 adds a third field (YR)
 *   [Actions] ID=NUM,{type,P1..P7}...       eight fields per action
 *   [ScriptTypes] lists script sections; a script section holds N=action,arg
 *   [TeamTypes], [TaskForces] list sections; a task force holds N=count,Type
 */
import { IniFile } from "../../redalert2/src/data/IniFile";
import { iniReadBool, type IniSection } from "../../redalert2/src/data/IniSection";

/** Counts keyed by the numeric id, as a string key so the JSON stays plain. */
export type IdCounts = Record<string, number>;

/** A reference to a movie, speech line, sound or theme: by name, or by list index (movies, themes). */
export interface MediaRef {
    /** Where the reference sits: `Basic.Intro`, `action 10`, ... */
    from: string;
    /** The name written in the map, or the resolved name of a list index. */
    name?: string;
    /** The list index an action carries, when the reference is by index. */
    index?: number;
}

/**
 * Campaign-only facts (queue row 3.5a): what the map sets that a skirmish never does.
 * Layouts measured on all01umd.map: a base node is `000=YAPPPT,46,69` under the house section,
 * a placed structure is `<id>=<owner>,<type>,...`, a team type is a section listed in [TeamTypes].
 */
export interface MissionMechanics {
    /** Placed structures: type -> owner house -> count. */
    structureOwners: Record<string, Record<string, number>>;
    /** Base nodes of the houses listed in [Houses]: type -> house -> count. */
    baseNodes: Record<string, Record<string, number>>;
    /** Team type sections whose Droppod is true by the port's ReadBool. */
    droppodTeams: string[];
    /** Section name -> key -> value, for the rules types the map redefines. */
    overrides: Record<string, Record<string, string>>;
    /** `[Basic] CivEvac` as written, null when absent. */
    civEvac: string | null;
    /**
     * Action 125 (Create Building At): building name -> house of the trigger that owns the action -> uses.
     * Layout measured on all01umd, sov01umd, sov07tmd: `125,10,<rules building name>,0,0,0,0,<waypoint>`;
     * ModEnc: the building is created at waypoint P7 and granted to the trigger's HOUSE.
     */
    createdBuildings: Record<string, Record<string, number>>;
}

export interface MissionCensus {
    map: string;
    source: string;
    houses: { count: number; names: string[]; countries: number };
    triggers: number;
    events: { total: number; byId: IdCounts };
    actions: { total: number; byId: IdCounts };
    scripts: { count: number; actionsTotal: number; byId: IdCounts };
    teams: { count: number; taskForces: number };
    media: { movies: MediaRef[]; speech: MediaRef[]; sounds: MediaRef[]; themes: MediaRef[] };
    types: {
        infantry: Record<string, number>;
        units: Record<string, number>;
        aircraft: Record<string, number>;
        structures: Record<string, number>;
        /** Task-force members: types a team asks for. */
        taskForce: Record<string, number>;
    };
    basicKeys: string[];
    mechanics: MissionMechanics;
    /** Entries the parser could not read; empty on a clean map. */
    problems: string[];
}

/**
 * Action ids whose second parameter names a media item (ModEnc, Actions (maps)/RA2YR). Movies and
 * themes carry a list index; speech and sound effects carry the name itself (measured on the retail maps).
 */
export const MEDIA_ACTIONS: Record<number, "movies" | "speech" | "sounds" | "themes"> = {
    10: "movies", // Play Movie
    100: "movies", // Play Ingame Movie
    117: "movies", // Play Ingame Movie (pause game)
    19: "sounds", // Play sound effect
    98: "sounds", // Play Sound Effect (random waypoint)
    99: "sounds", // Play Sound Effect At
    20: "themes", // Play music theme
    21: "speech", // Play speech
};

/** Script action ids whose parameter names a media item by index (ModEnc, ScriptTypes/ScriptActions). */
export const SCRIPT_MEDIA_ACTIONS: Record<number, "movies" | "speech" | "sounds"> = {
    24: "speech", // Play Speech
    25: "sounds", // Play Sound
    26: "movies", // Play Movie
};

/** [Basic] keys that name a movie. `<none>` means absent. */
const BASIC_MOVIE_KEYS = ["Intro", "Brief", "Win", "Lose", "Action", "PostScore", "PreMapSelect"];

/** Resolves a list index to a name; built from a retail ini by the script. Speech and sounds carry names, so they need none. */
export type MediaResolver = Partial<Record<"movies" | "themes", (index: number) => string | undefined>>;

export interface ParseOptions {
    map: string;
    source: string;
    resolve?: MediaResolver;
    /** Rules type names; a map section of such a name is an override and is recorded. */
    typeNames?: Set<string>;
}

function bump(counts: Record<string, number>, key: string, by = 1): void {
    counts[key] = (counts[key] ?? 0) + by;
}

/** Names listed in a section such as [ScriptTypes] (`0=<section name>`). */
function listedSections(ini: IniFile, listName: string): string[] {
    const list = ini.getSection(listName);
    if (!list) return [];
    return [...list.entries.values()].filter((v): v is string => typeof v === "string" && v !== "");
}

function countPlaced(section: IniSection | undefined, into: Record<string, number>): void {
    if (!section) return;
    for (const raw of section.entries.values()) {
        if (typeof raw !== "string") continue;
        const type = raw.split(",")[1]?.trim();
        if (type) bump(into, type);
    }
}

export function parseMission(text: string, options: ParseOptions): MissionCensus {
    const ini = new IniFile(text);
    const problems: string[] = [];
    const census: MissionCensus = {
        map: options.map,
        source: options.source,
        houses: { count: 0, names: [], countries: 0 },
        triggers: 0,
        events: { total: 0, byId: {} },
        actions: { total: 0, byId: {} },
        scripts: { count: 0, actionsTotal: 0, byId: {} },
        teams: { count: 0, taskForces: 0 },
        media: { movies: [], speech: [], sounds: [], themes: [] },
        types: { infantry: {}, units: {}, aircraft: {}, structures: {}, taskForce: {} },
        basicKeys: [],
        mechanics: { structureOwners: {}, baseNodes: {}, droppodTeams: [], overrides: {}, civEvac: null, createdBuildings: {} },
        problems,
    };

    const houses = ini.getSection("Houses");
    if (houses) {
        census.houses.names = [...houses.entries.values()].filter((v): v is string => typeof v === "string");
        census.houses.count = census.houses.names.length;
    }
    census.houses.countries = ini.getSection("Countries")?.entries.size ?? 0;
    census.triggers = ini.getSection("Triggers")?.entries.size ?? 0;

    const basic = ini.getSection("Basic");
    if (basic) {
        census.basicKeys = [...basic.entries.keys()];
        for (const key of BASIC_MOVIE_KEYS) {
            const value = basic.getString(key, "").trim();
            if (value && value.toLowerCase() !== "<none>") census.media.movies.push({ from: `Basic.${key}`, name: value });
        }
    }

    for (const [id, raw] of ini.getSection("Events")?.entries ?? []) {
        if (typeof raw !== "string") continue;
        const f = raw.split(",").map(s => s.trim());
        const n = Number(f.shift());
        for (let i = 0; i < n; i++) {
            if (f.length < 3) {
                problems.push(`Events ${id}: ${n} events declared, ${i} readable`);
                break;
            }
            const type = Number(f.shift());
            const p1 = Number(f.shift());
            f.splice(0, p1 === 2 ? 2 : 1);
            bump(census.events.byId, String(type));
            census.events.total++;
        }
        if (!Number.isInteger(n) || f.length) {
            problems.push(`Events ${id}: count "${raw.split(",")[0]}", ${f.length} fields left over`);
        }
    }

    for (const [id, raw] of ini.getSection("Actions")?.entries ?? []) {
        if (typeof raw !== "string") continue;
        const f = raw.split(",").map(s => s.trim());
        const n = Number(f.shift());
        for (let i = 0; i < n; i++) {
            if (f.length < 8) {
                problems.push(`Actions ${id}: ${n} actions declared, ${i} readable`);
                break;
            }
            const type = Number(f.shift());
            const params = f.splice(0, 7);
            bump(census.actions.byId, String(type));
            census.actions.total++;
            if (type === CREATE_BUILDING_AT) {
                const house = ini.getSection("Triggers")?.getString(id, "").split(",")[0].trim();
                if (house) bump((census.mechanics.createdBuildings[params[1]] ??= {}), house);
                else problems.push(`Actions ${id}: action 125 has no trigger line, so no house`);
            }
            const kind = MEDIA_ACTIONS[type];
            if (kind) {
                const p2 = params[1];
                if (/^\d+$/.test(p2)) {
                    const index = Number(p2);
                    const resolve = kind === "movies" || kind === "themes" ? options.resolve?.[kind] : undefined;
                    census.media[kind].push({ from: `action ${type}`, index, name: resolve?.(index) });
                } else census.media[kind].push({ from: `action ${type}`, name: p2 });
            }
        }
        if (!Number.isInteger(n) || f.length) {
            problems.push(`Actions ${id}: count "${raw.split(",")[0]}", ${f.length} fields left over`);
        }
    }

    const scripts = listedSections(ini, "ScriptTypes");
    census.scripts.count = scripts.length;
    for (const name of scripts) {
        const section = ini.getSection(name);
        if (!section) {
            problems.push(`ScriptTypes lists ${name}, which has no section`);
            continue;
        }
        for (const [key, raw] of section.entries) {
            if (!/^\d+$/.test(key) || typeof raw !== "string") continue;
            const action = Number(raw.split(",")[0]);
            if (Number.isNaN(action)) {
                problems.push(`script ${name} step ${key}: "${raw}"`);
                continue;
            }
            bump(census.scripts.byId, String(action));
            census.scripts.actionsTotal++;
            const kind = SCRIPT_MEDIA_ACTIONS[action];
            if (kind) {
                const param = (raw.split(",")[1] ?? "").trim();
                const index = Number(param);
                const resolve = kind === "movies" ? options.resolve?.movies : undefined;
                census.media[kind].push({ from: `script action ${action}`, index, name: resolve?.(index) });
            }
        }
    }

    census.teams.count = listedSections(ini, "TeamTypes").length;
    const taskForces = listedSections(ini, "TaskForces");
    census.teams.taskForces = taskForces.length;
    for (const name of taskForces) {
        const section = ini.getSection(name);
        if (!section) continue;
        for (const [key, raw] of section.entries) {
            if (!/^\d+$/.test(key) || typeof raw !== "string") continue;
            const [count, type] = raw.split(",");
            if (type) bump(census.types.taskForce, type.trim(), Number(count) || 1);
        }
    }

    countPlaced(ini.getSection("Infantry"), census.types.infantry);
    countPlaced(ini.getSection("Units"), census.types.units);
    countPlaced(ini.getSection("Aircraft"), census.types.aircraft);
    countPlaced(ini.getSection("Structures"), census.types.structures);
    readMechanics(ini, options, census.mechanics);
    return census;
}

/** Action id of Create Building At (YR). */
const CREATE_BUILDING_AT = 125;

const MAP_TYPE_LISTS = ["BuildingTypes", "InfantryTypes", "VehicleTypes", "AircraftTypes"];

function readMechanics(ini: IniFile, options: ParseOptions, out: MissionMechanics): void {
    out.civEvac = ini.getSection("Basic")?.getString("CivEvac", "") || null;

    for (const raw of ini.getSection("Structures")?.entries.values() ?? []) {
        if (typeof raw !== "string") continue;
        const [owner, type] = raw.split(",").map(s => s.trim());
        if (owner && type) bump((out.structureOwners[type] ??= {}), owner);
    }

    for (const house of listedSections(ini, "Houses")) {
        const section = ini.getSection(house);
        // A listed house without a section is legal (it has no base nodes), so it is no problem.
        if (!section) continue;
        for (const [key, raw] of section.entries) {
            if (!/^\d+$/.test(key) || typeof raw !== "string") continue;
            const type = raw.split(",")[0].trim();
            if (type) bump((out.baseNodes[type] ??= {}), house);
        }
    }

    for (const name of listedSections(ini, "TeamTypes")) {
        if (iniReadBool(ini.getSection(name), "Droppod", false)) out.droppodTeams.push(name);
    }

    const names = new Set(options.typeNames ?? []);
    for (const list of MAP_TYPE_LISTS) for (const name of listedSections(ini, list)) names.add(name);
    for (const name of names) {
        const section = ini.getSection(name);
        if (!section) continue;
        out.overrides[name] = Object.fromEntries([...section.entries].map(([k, v]) => [k, Array.isArray(v) ? v.join(",") : String(v)]));
    }
}

/**
 * Reads ModEnc's wikitext lists into id -> name.
 *   events:  `{{Tt|N}}` in a rowspan cell, the name `{{Tt|Name}}` on the next line
 *   actions: `{{Anchor|N||}}<br>{{Tt|N}}`, the name `{{Tt|Name}}` on the next line
 *   scriptActions: `{{Tt|{{Anchor|N|}}}}` cell, the name is the first `'''Name'''` after it
 */
export function parseModEncNames(kind: "events" | "actions" | "scriptActions", wikitext: string): Map<number, string> {
    const names = new Map<number, string>();
    const lines = wikitext.split(/\r?\n/);
    let pending: number | undefined;
    for (const line of lines) {
        if (kind === "scriptActions") {
            const anchor = line.match(/^\|.*\{\{Tt\|\{\{Anchor\|(\d+)\|/);
            if (anchor) pending = Number(anchor[1]);
            const bold = pending !== undefined ? line.match(/^\|\s*'''(.+?)'''/) : null;
            if (bold && pending !== undefined && !names.has(pending)) {
                names.set(pending, bold[1].replace(/\s+/g, " ").trim());
                pending = undefined;
            }
            continue;
        }
        const idCell = kind === "events" ? line.match(/^\|\s*rowspan="2".*\{\{Tt\|(\d+)\}\}/) : line.match(/^\|\s*rowspan=2\s*\|\s*\{\{Anchor\|(\d+)\|\|\}\}/);
        if (idCell) {
            pending = Number(idCell[1]);
            continue;
        }
        if (pending !== undefined) {
            // ModEnc leaves a few names unclosed (`{{Tt|Ratio of team aircraft`), so the closing braces are optional.
            const name = line.match(/^\|[^|]*\|?\s*(?:\{\{yro\}\})?\{\{Tt\|([^}]+)/);
            if (name && !names.has(pending)) {
                names.set(pending, name[1].trim());
                pending = undefined;
            }
        }
    }
    return names;
}
