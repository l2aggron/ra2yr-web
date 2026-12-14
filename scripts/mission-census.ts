/**
 * Mission census (yr-port queue item 0.6): reads every campaign map of Yuri's
 * Revenge and of base Red Alert 2 straight out of the retail archives and
 * counts what each mission asks of the engine - see scripts/lib/mission-census.ts
 * for the counts. The result is one JSON file per run, under a gitignored path.
 *
 *   bun scripts/mission-census.ts [retail-dir] [--sources <dir>] [--out <dir>]
 *
 * retail-dir  defaults to RA2_RETAIL_DIR, then scripts/detect-retail.ts.
 * --sources   the folder with the saved ModEnc wikitext (kflow/sources of the
 *             main tree; a worktree made before the pages were saved lacks them).
 * --out       defaults to .cache/mission-census (gitignored).
 *
 * The MIX format stores file-name hashes only, so the map names below were
 * found by hashing candidate names against each archive (2026-11-25); a name
 * that is not in the archive is reported, never skipped silently.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MixFile } from "../redalert2/src/data/MixFile";
import { IniFile } from "../redalert2/src/data/IniFile";
import { iniReadBool } from "../redalert2/src/data/IniSection";
import { VirtualFile } from "../redalert2/src/data/vfs/VirtualFile";
import { TriggerEventType } from "../redalert2/src/data/map/trigger/TriggerEventType";
import { TriggerActionType } from "../redalert2/src/data/map/trigger/TriggerActionType";
import { locomotorTypesByClsId } from "../redalert2/src/game/type/LocomotorType";
import { detectRetailDir } from "./detect-retail";
import { parseMission, parseModEncNames, type MediaResolver, type MissionCensus, type MissionMechanics } from "./lib/mission-census";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function arg(name: string): string | undefined {
    const i = process.argv.indexOf(name);
    return i >= 0 ? process.argv[i + 1] : undefined;
}
const positional = process.argv.slice(2).filter((a, i, all) => !a.startsWith("--") && !all[i - 1]?.startsWith("--"));
const RETAIL = positional[0] ?? detectRetailDir();
const SOURCES = arg("--sources") ?? join(ROOT, "kflow", "sources");
const OUT = arg("--out") ?? join(ROOT, ".cache", "mission-census");
if (!RETAIL) throw new Error("No retail install found: pass it as the first argument or set RA2_RETAIL_DIR");

// MixFile prints a line per header entry; a census has no use for them.
const consoleLog = console.log;
function quiet<T>(fn: () => T): T {
    console.log = () => {};
    try {
        return fn();
    } finally {
        console.log = consoleLog;
    }
}
const openMix = (path: string) => quiet(() => new MixFile(VirtualFile.fromBytes(new Uint8Array(readFileSync(path)), path).stream as any));
const nested = (mix: MixFile, name: string) => quiet(() => new MixFile(mix.openFile(name).stream as any));

interface Campaign {
    name: "yr" | "ra2";
    /** Archives in load order: the first one that holds the name wins. */
    archives: string[];
    maps: string[];
    localMix: [archive: string, inner: string];
    iniSuffix: "md" | "";
}

const pad = (n: number) => String(n).padStart(2, "0");
const CAMPAIGNS: Campaign[] = [
    {
        name: "yr",
        archives: ["expandmd01.mix", "mapsmd03.mix"],
        maps: [
            "all01umd", "all02umd", "all03umd", "all04dmd", "all05umd", "all06umd", "all07smd",
            "sov01umd", "sov02smd", "sov03umd", "sov04dmd", "sov05umd", "sov06lmd", "sov07tmd",
        ].map(n => `${n}.map`),
        localMix: ["ra2md.mix", "localmd.mix"],
        iniSuffix: "md",
    },
    {
        name: "ra2",
        archives: ["maps01.mix", "maps02.mix"],
        maps: [
            ...["01t", "02s", "03u", "04u", "05s", "06u", "07t", "08u", "09t", "10s", "11t", "12s"].map(s => `all${s}`),
            ...["01t", "02t", "03u", "04s", "05u", "06t", "07s", "08u", "09t", "09u", "10t", "11s", "12s"].map(s => `sov${s}`),
            // tutorial and E3-demo maps that battle.ini also lists
            "trn01t", "trn02t", "e31", "e32",
        ].map(n => `${n}.map`),
        localMix: ["ra2.mix", "local.mix"],
        iniSuffix: "",
    },
];

/** The list at `[section]` of an ini as index -> name, the key being the index. */
function listResolver(ini: IniFile | undefined, section: string): ((index: number) => string | undefined) | undefined {
    const s = ini?.getSection(section);
    if (!s) return undefined;
    return index => {
        const v = s.get(String(index));
        return typeof v === "string" ? v : undefined;
    };
}

/** `case Enum.Member:` line numbers of a factory, keyed by the enum member. */
function caseLines(file: string, enumName: string): Map<string, number> {
    const lines = readFileSync(join(ROOT, file), "utf8").split(/\r?\n/);
    const found = new Map<string, number>();
    lines.forEach((line, i) => {
        const m = line.match(new RegExp(`case ${enumName}\\.(\\w+):`));
        if (m) found.set(m[1], i + 1);
    });
    return found;
}

function handlers(enumObj: Record<string, string | number>, enumName: string, file: string): Record<string, string> {
    const lines = caseLines(file, enumName);
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(enumObj)) {
        if (typeof value !== "number") continue; // reverse mapping of a numeric enum
        const line = lines.get(key);
        if (line) out[String(value)] = `${file}:${line}`;
    }
    return out;
}

function modEncNames() {
    const read = (f: string) => {
        const p = join(SOURCES, f);
        if (!existsSync(p)) throw new Error(`ModEnc source missing: ${p} (pass --sources)`);
        return readFileSync(p, "utf8");
    };
    const toObj = (m: Map<number, string>) => Object.fromEntries([...m].sort((a, b) => a[0] - b[0]).map(([k, v]) => [String(k), v]));
    return {
        events: toObj(parseModEncNames("events", read("modenc-map-events-ra2yr-wikitext.md"))),
        actions: toObj(
            new Map(
                ["000-049", "050-100", "101-145"].flatMap(r => [...parseModEncNames("actions", read(`modenc-map-actions-ra2yr-${r}-wikitext.md`))]),
            ),
        ),
        scriptActions: toObj(parseModEncNames("scriptActions", read("modenc-script-actions-wikitext.md"))),
    };
}

interface MissionEntry extends MissionCensus {
    campaign: string;
    /** True when battle(md).ini names this map as the scenario of a battle (the campaign list). */
    inBattleIni: boolean;
    /** Other archives that hold a map of the same name, and whether their bytes match. */
    alsoIn: { archive: string; identical: boolean; mechanics?: MissionMechanics }[];
    /** Override sections the map has that rules(md).ini lacks, and keys it sets that rules never does (`Section.Key`). */
    unsetKeys: string[];
    newTypes: string[];
}

/** What rules(md).ini says of an object type a mission places or asks for. */
interface TypeFact {
    kind: "infantry" | "unit" | "aircraft" | "structure" | "unlisted";
    techLevel: number | null;
    prerequisite: string | null;
    /** `Gate=` (BuildingType +0x16B7), read like retail ReadBool. */
    gate: boolean;
    hasSpotlight: boolean;
    /** `Locomotor=` CLSID as written, null when the type sets none. */
    locomotor: string | null;
}
const typeFacts: Record<string, Record<string, TypeFact>> = {};
const RULE_LISTS = { InfantryTypes: "infantry", VehicleTypes: "unit", AircraftTypes: "aircraft", BuildingTypes: "structure" } as const;

const missions: MissionEntry[] = [];
const absent: { campaign: string; map: string }[] = [];
const battles: Record<string, unknown> = {};

for (const campaign of CAMPAIGNS) {
    const archives = campaign.archives.map(a => ({ name: a, mix: openMix(join(RETAIL, a)) }));
    const local = nested(openMix(join(RETAIL, campaign.localMix[0])), campaign.localMix[1]);
    const ini = (name: string) => (quiet(() => local.containsFile(name)) ? new IniFile(local.openFile(name)) : undefined);
    const resolve: MediaResolver = {
        movies: listResolver(ini(`art${campaign.iniSuffix}.ini`), "Movies"),
        // ceiling: art/theme lists are read from the local mix only, while rules(md).ini is looked up
        // archive-first; if expandmd01.mix carries its own artmd.ini, movie indexes resolve against the older list.
        themes: listResolver(ini(`theme${campaign.iniSuffix}.ini`), "Themes"),
    };
    // The expansion archive carries its own rulesmd.ini that overrides the one in localmd.mix.
    const rulesName = `rules${campaign.iniSuffix}.ini`;
    const rulesArchive = archives.find(a => quiet(() => a.mix.containsFile(rulesName)));
    const rules = rulesArchive ? new IniFile(rulesArchive.mix.openFile(rulesName)) : ini(rulesName);
    const facts: Record<string, TypeFact> = {};
    for (const [list, kind] of Object.entries(RULE_LISTS)) {
        for (const name of rules?.getSection(list)?.entries.values() ?? []) {
            const section = rules?.getSection(String(name));
            facts[String(name)] = {
                kind,
                techLevel: section?.has("TechLevel") ? section.getNumber("TechLevel") : null,
                prerequisite: section?.has("Prerequisite") ? section.getString("Prerequisite") : null,
                gate: iniReadBool(section, "Gate", false),
                hasSpotlight: iniReadBool(section, "HasSpotlight", false),
                locomotor: section?.has("Locomotor") ? section.getString("Locomotor") : null,
            };
        }
    }
    typeFacts[campaign.name] = facts;
    const typeNames = new Set(Object.keys(facts));
    // Keys of the rules sections, to tell which override keys rules(md).ini never sets.
    const ruleKeys = (name: string) => rules?.getSection(name)?.entries.keys();
    const diffOverrides = (mechanics: MissionMechanics) => {
        const unsetKeys: string[] = [];
        const newTypes: string[] = [];
        for (const [section, keys] of Object.entries(mechanics.overrides)) {
            const known = ruleKeys(section);
            if (!known) {
                newTypes.push(section);
                continue;
            }
            const set = new Set(known);
            for (const key of Object.keys(keys)) if (!set.has(key)) unsetKeys.push(`${section}.${key}`);
        }
        return { unsetKeys, newTypes };
    };
    // ceiling: a battle(md).ini scenario missing from campaign.maps is not reported in `absent`;
    // all 14 + 28 stock scenarios are listed (review 2026-11-25). Report the reverse difference if the list grows.
    const battle = ini(`battle${campaign.iniSuffix}.ini`);
    const scenarios = new Set<string>();
    for (const id of battle?.getSection("Battles")?.entries.values() ?? []) {
        const scenario = battle?.getSection(String(id))?.getString("Scenario");
        if (scenario) scenarios.add(scenario.toLowerCase());
    }
    battles[campaign.name] = battle
        ? Object.fromEntries(
              [...(battle.getSection("Battles")?.entries.values() ?? [])].map(id => {
                  const s = battle.getSection(String(id));
                  return [String(id), { scenario: s?.getString("Scenario"), debugOnly: s?.getString("DebugOnly") === "yes" }];
              }),
          )
        : null;

    for (const map of campaign.maps) {
        const holders = archives.filter(a => a.mix.containsFile(map));
        if (holders.length === 0) {
            absent.push({ campaign: campaign.name, map });
            continue;
        }
        const texts = holders.map(h => h.mix.openFile(map).readAsString());
        const census = parseMission(texts[0], { map, source: holders[0].name, resolve, typeNames });
        missions.push({
            ...census,
            ...diffOverrides(census.mechanics),
            campaign: campaign.name,
            inBattleIni: scenarios.has(map),
            alsoIn: holders.slice(1).map((h, i) => {
                const identical = texts[i + 1] === texts[0];
                // A copy with other text can carry other mechanics; the game loads the first archive's copy.
                const mechanics = identical ? undefined : parseMission(texts[i + 1], { map, source: h.name, resolve, typeNames }).mechanics;
                return { archive: h.name, identical, mechanics };
            }),
        });
    }
}

const names = modEncNames();
const engine = {
    events: handlers(TriggerEventType as any, "TriggerEventType", "redalert2/src/game/trigger/TriggerConditionFactory.ts"),
    actions: handlers(TriggerActionType as any, "TriggerActionType", "redalert2/src/game/trigger/TriggerExecutorFactory.ts"),
    // No script interpreter exists in redalert2/src (campaign-readiness section 3).
    scriptActions: {} as Record<string, string>,
};

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
mkdirSync(OUT, { recursive: true });
const outFile = join(OUT, `census-${stamp}.json`);
writeFileSync(outFile, JSON.stringify({ generated: new Date().toISOString(), absent, battles, names, engine, typeFacts, missions }, null, 2));

const per = (c: string) => missions.filter(m => m.campaign === c).length;
console.log(`yr: ${per("yr")} maps, ra2: ${per("ra2")} maps, absent: ${absent.length}`);
for (const m of missions) console.log(`  ${m.campaign} ${m.map.padEnd(14)} ${m.source.padEnd(14)} events ${m.events.total} actions ${m.actions.total} script steps ${m.scripts.actionsTotal} teams ${m.teams.count}${m.problems.length ? ` problems ${m.problems.length}` : ""}`);
console.log(`wrote ${outFile}`);

// Mechanics summary (3.5a): what each YR map sets that a skirmish never does.
const yrFacts = typeFacts.yr ?? {};
const total = (r: Record<string, Record<string, number>>, pick: (type: string) => boolean) =>
    Object.entries(r)
        .filter(([t]) => pick(t))
        .map(([t, by]) => `${t}[${Object.entries(by).map(([h, n]) => `${h}:${n}`).join(",")}]`)
        .join(" ");
// A CLSID the port's locomotorTypesByClsId lacks is a DropPod, Tunnel or Mech locomotor (or a typo).
const clsKnown = (v: string) => [...locomotorTypesByClsId.keys()].some(k => k.toUpperCase() === v.trim().toUpperCase());
/** Every object type a mission places or asks for, from any list. */
function placedTypes(m: MissionCensus): Set<string> {
    return new Set([
        ...Object.keys(m.mechanics.structureOwners),
        ...Object.keys(m.mechanics.baseNodes),
        ...Object.keys(m.mechanics.overrides),
        ...Object.keys(m.mechanics.createdBuildings),
        ...Object.keys(m.types.infantry),
        ...Object.keys(m.types.units),
        ...Object.keys(m.types.aircraft),
        ...Object.keys(m.types.structures),
        ...Object.keys(m.types.taskForce),
    ]);
}
function summary(label: string, m: MissionCensus | MissionMechanics, typeSet: Set<string>) {
    const mech = "mechanics" in m ? m.mechanics : m;
    // A map value wins over rules(md).ini, read like the port reader; an empty or unreadable map value keeps
    // the rules value, as retail ReadBool falls back to the current value.
    const mapBool = (t: string, key: string, rules: boolean | undefined): boolean => {
        const o = mech.overrides[t];
        return o?.[key] !== undefined ? iniReadBool({ get: () => o[key] } as any, key, rules === true) : rules === true;
    };
    const isGate = (t: string) => mapBool(t, "Gate", yrFacts[t]?.gate);
    const gateTotals = (r: Record<string, Record<string, number>>) => total(r, isGate) || "-";
    const spot = [...typeSet].filter(t => mapBool(t, "HasSpotlight", yrFacts[t]?.hasSpotlight));
    // Locomotor of a type: the map value when it has one, else the rules value.
    const loco = [...typeSet]
        .map(t => [t, mech.overrides[t]?.Locomotor ?? yrFacts[t]?.locomotor] as const)
        .filter((e): e is readonly [string, string] => !!e[1] && !clsKnown(e[1]))
        .map(([t, v]) => `${t}=${v} (NOT IN PORT${mech.overrides[t]?.Locomotor !== undefined ? ", map" : ", rules"})`);
    console.log(`  ${label}`);
    console.log(`    gate placed: ${gateTotals(mech.structureOwners)}`);
    console.log(`    gate base nodes: ${gateTotals(mech.baseNodes)}`);
    console.log(`    gate created (action 125): ${gateTotals(mech.createdBuildings)}`);
    console.log(`    gate overrides: ${Object.entries(mech.overrides).filter(([, k]) => k.Gate !== undefined).map(([t, k]) => `${t}.Gate=${k.Gate}`).join(" ") || "-"}`);
    console.log(`    droppod teams: ${mech.droppodTeams.length ? mech.droppodTeams.join(" ") : "-"}`);
    console.log(`    HasSpotlight: ${spot.join(" ") || "-"}  Locomotor not in port: ${loco.join(" ") || "-"}  CivEvac: ${mech.civEvac ?? "-"}`);
}
console.log("mechanics (yr):");
for (const m of missions.filter(x => x.campaign === "yr")) {
    summary(`${m.map} (${m.source})`, m, placedTypes(m));
    console.log(`    new types: ${m.newTypes.length ? m.newTypes.join(" ") : "-"}`);
    const keys = new Map<string, number>();
    for (const k of m.unsetKeys) keys.set(k.split(".").pop()!, (keys.get(k.split(".").pop()!) ?? 0) + 1);
    console.log(`    keys rules never sets: ${m.unsetKeys.length}${keys.size ? ` (${[...keys].map(([k, n]) => `${k}x${n}`).join(" ")})` : ""}`);
    for (const c of m.alsoIn.filter(a => a.mechanics)) {
        // ceiling: a differing copy is checked over its mechanics types only, not its placed units, infantry,
        // aircraft and task forces; the one such copy (all02umd) differs in ids and names only. Upgrade path: run
        // placedTypes over a full parseMission result of the copy.
        const copyTypes = new Set([...Object.keys(c.mechanics!.structureOwners), ...Object.keys(c.mechanics!.baseNodes), ...Object.keys(c.mechanics!.overrides), ...Object.keys(c.mechanics!.createdBuildings)]);
        summary(`${m.map} copy in ${c.archive} (text differs)`, c.mechanics!, copyTypes);
    }
}
