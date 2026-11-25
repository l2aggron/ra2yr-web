/**
 * Bridge-deck direction census (yr-port 5.5at, task yr-lifting-deck-direction).
 *
 * `hasLiftingDeckNearby` (bridgeRenderOrder.ts) returns on the FIRST admitted
 * deck of the 3x3 around a unit, so a deck drawn behind the unit lifts it into
 * bucket 2 even when another deck in the same neighbourhood - at or below the
 * unit's draw height - is drawn in front of it (SPEC-PASS-31 rejected that one
 * on direction). This script counts, on every map the game lists, the ground
 * cells where both kinds of deck sit in the neighbourhood: a "direction hit".
 *
 *   bun scripts/bridge-deck-census.ts [gameres-dir] [--out <dir>]
 *
 * gameres-dir  defaults to the main tree's gameres-export (worktrees have none).
 * --out        defaults to .cache/bridge-deck-census (gitignored).
 *
 * Map list: the archives are opened in the order VirtualFileSystem loads them
 * for Yuri's Revenge (loadImplicitMixFiles, then loadExtraMixFiles), and the
 * list is built as Engine.loadMapList builds it: missionsmd.pkt, then
 * `<archive stem>.pkt` for every archive, [MultiMaps] of each, deduped by file
 * name. A listed map that no archive holds is reported, never skipped silently.
 *
 * Deck cells are re-derived here, not taken from a running Game: the overlay
 * shift of Game.createInitialMapOverlays (an X bridge moves to ry-1, a Y bridge
 * to rx-1) and the foundation of Overlay.getFoundation (X: 1x3, Y: 3x1) give
 * the cells TileOccupation marks, and the deck plane is cell z + 4
 * (bridgeLevel.deckElevationOnTile, via the engine's own function on a double).
 * Booting Game headless needs rules, art and theater tile sets; the shift and
 * foundation are four lines, so they are copied instead.
 *
 * Each hit cell also gets the land type of its own tile image (TileSets over the
 * theater's TMP files, as TileCollection reads it) and the Track speed rulesmd.ini
 * gives that land type. This is the base land only: TileCollection's
 * land-behind-cliff pass and TileOccupation's overlay land (walls, bridge
 * placeholders) are not applied.
 *
 * Every cell's "an admitted deck exists" answer is cross-checked against the
 * real hasLiftingDeckNearby on a DeckNeighbourhood double; any mismatch exits 1.
 * That check proves only that the census copies the admission rule. The deck
 * cell reconstruction itself is cross-checked on grinder only: the 204-cell
 * calibration and the direction act's live rescan (bridge-end-cells.mjs).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { MixFile } from "../redalert2/src/data/MixFile";
import { IniFile } from "../redalert2/src/data/IniFile";
import { MapFile } from "../redalert2/src/data/MapFile";
import { VirtualFile } from "../redalert2/src/data/vfs/VirtualFile";
import { TmpFile } from "../redalert2/src/data/TmpFile";
import { Engine } from "../redalert2/src/engine/Engine";
import { EngineType } from "../redalert2/src/engine/EngineType";
import { TheaterType } from "../redalert2/src/engine/TheaterType";
import { TileSets } from "../redalert2/src/game/theater/TileSets";
import { LandType, getLandType } from "../redalert2/src/game/type/LandType";
import { BridgeOverlayTypes } from "../redalert2/src/game/map/BridgeOverlayTypes";
import { deckElevationOnTile } from "../redalert2/src/game/map/bridgeLevel";
import {
    DECK_NEIGHBOURHOOD_RADIUS,
    hasLiftingDeckNearby,
    type DeckNeighbourhood,
} from "../redalert2/src/engine/renderable/entity/unit/bridgeRenderOrder";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// The main tree's gameres-export, found from any worktree: the common git dir
// is the main tree's .git, and its parent is the main tree's root.
const DEFAULT_GAMERES = join(
    dirname(execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: ROOT, encoding: "utf8" }).trim()),
    "gameres-export",
);

function arg(name: string): string | undefined {
    const i = process.argv.indexOf(name);
    return i >= 0 ? process.argv[i + 1] : undefined;
}
const positional = process.argv.slice(2).filter((a, i, all) => !a.startsWith("--") && !all[i - 1]?.startsWith("--"));
const GAMERES = positional[0] ?? DEFAULT_GAMERES;
const OUT = arg("--out") ?? join(ROOT, ".cache", "bridge-deck-census");
if (!existsSync(GAMERES)) throw new Error(`gameres directory not found: ${GAMERES}`);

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

/** A VirtualFileSystem stand-in: archives in priority order, first holder wins. */
class Vfs {
    readonly archives: { name: string; mix: MixFile }[] = [];
    readonly missingArchives: string[] = [];
    private onDisk = new Map(readdirSync(GAMERES).map(f => [f.toLowerCase(), join(GAMERES, f)]));

    has(name: string): boolean {
        return this.archives.some(a => a.name === name);
    }
    fileExists(name: string): boolean {
        return this.archives.some(a => quiet(() => a.mix.containsFile(name)));
    }
    openFile(name: string): { file: VirtualFile; archive: string } | undefined {
        for (const a of this.archives) {
            if (quiet(() => a.mix.containsFile(name))) return { file: a.mix.openFile(name), archive: a.name };
        }
        return undefined;
    }
    /** VirtualFileSystem.addMixFile: the real file system first, then an archive already loaded. */
    addMix(name: string): void {
        if (this.has(name)) return;
        const path = this.onDisk.get(name);
        let mix: MixFile | undefined;
        if (path) {
            mix = quiet(() => new MixFile(VirtualFile.fromBytes(new Uint8Array(readFileSync(path)), name).stream as any));
        } else {
            const inner = this.openFile(name);
            if (inner) mix = quiet(() => new MixFile(inner.file.stream as any));
        }
        if (mix) this.archives.push({ name, mix });
        else this.missingArchives.push(name);
    }
}

const vfs = new Vfs();
// VirtualFileSystem.loadImplicitMixFiles, YR branch (audio.bag is not a mix and holds no map).
for (const name of [
    "langmd.mix", "language.mix", "ra2md.mix", "ra2.mix", "cachemd.mix", "cache.mix", "loadmd.mix", "load.mix",
    "localmd.mix", "local.mix", "ntrlmd.mix", "neutral.mix", "audiomd.mix", "audio.mix", "conquer.mix",
    "conqmd.mix", "genermd.mix", "generic.mix", "isogenmd.mix", "isogen.mix", "cameomd.mix", "cameo.mix",
    "cameocd.mix", "multimd.mix", "multi.mix",
]) vfs.addMix(name);
// VirtualFileSystem.loadExtraMixFiles, YR branch: expand/ecache/elocal 99..00 (md first), then .mmx, then .yro.
const diskNames = readdirSync(GAMERES).map(f => f.toLowerCase());
for (const prefix of ["ecache", "expand", "elocal"]) {
    for (let i = 99; i >= 0; i--) {
        const n = String(i).padStart(2, "0");
        for (const name of [`${prefix}md${n}.mix`, `${prefix}${n}.mix`]) {
            if (diskNames.includes(name)) vfs.addMix(name);
        }
    }
}
for (const ext of [".mmx", ".yro"]) {
    for (const name of diskNames.filter(f => f.endsWith(ext)).sort()) vfs.addMix(name);
}

// Engine.loadMapList: missionsmd.pkt, then <archive stem>.pkt for every archive; MapManifest.fromIni names the file.
const mapFiles = new Map<string, string>(); // lower-case file name -> the pkt that listed it
const pktsRead: string[] = [];
const pktProblems: string[] = [];
function addFromPkt(pktName: string): void {
    const opened = vfs.openFile(pktName);
    if (!opened) return;
    const ini = new IniFile(opened.file);
    const multi = ini.getSection("MultiMaps");
    if (!multi) {
        pktProblems.push(`${pktName}: no [MultiMaps] section`);
        return;
    }
    pktsRead.push(`${pktName} (${opened.archive})`);
    for (const raw of multi.entries.values()) {
        const key = Array.isArray(raw) ? raw[0] : raw;
        const section = ini.getSection(key);
        if (!section) {
            pktProblems.push(`${pktName}: [MultiMaps] names missing section [${key}]`);
            continue;
        }
        const fileName = (section.getString("File") || section.name.toLowerCase() + ".map").toLowerCase();
        if (!mapFiles.has(fileName)) mapFiles.set(fileName, pktName);
    }
}
if (vfs.fileExists("missionsmd.pkt")) addFromPkt("missionsmd.pkt");
else pktProblems.push(`missionsmd.pkt not found in the VFS`);
for (const { name } of vfs.archives) {
    const pkt = name.replace(/\.[^.]+$/, "") + ".pkt";
    if (vfs.fileExists(pkt)) addFromPkt(pkt);
}

interface CellTile {
    rx: number;
    ry: number;
    z: number;
}
interface DeckRef {
    dx: number;
    dy: number;
    deck: number;
    /** deck - drawHeight: the direction bound SPEC-PASS-31 compares dx + dy with. */
    bound: number;
}
interface Hit {
    map: string;
    rx: number;
    ry: number;
    z: number;
    /** Whether the hit cell carries a deck itself (a unit there is under the span). */
    underDeck: boolean;
    admitting: DeckRef[];
    rejecting: DeckRef[];
    /** Base land type of the cell's tile image, and the Track speed rulesmd.ini gives it. */
    land: string;
    trackSpeed: string;
}
interface MapRow {
    map: string;
    archive: string;
    listedBy: string;
    highBridgeOverlays: number;
    deckCells: number;
    hits: number;
    mismatches: number;
}

// Theater tile sets, loaded once per theater for the land type of the hit cells.
const yrTheaters = Engine.theaterSettings.get(EngineType.YurisRevenge) ?? [];
const tileSetsByTheater = new Map<TheaterType, TileSets>();
function tileSetsFor(theater: TheaterType): TileSets {
    let sets = tileSetsByTheater.get(theater);
    if (!sets) {
        const settings = yrTheaters.find(t => t.type === theater);
        if (!settings) throw new Error(`no YR theater settings for ${TheaterType[theater]}`);
        for (const mix of settings.mixes) vfs.addMix(mix);
        const ini = vfs.openFile(settings.theaterIni);
        if (!ini) throw new Error(`${settings.theaterIni} not found in the VFS`);
        sets = new TileSets(new IniFile(ini.file));
        sets.loadTileData({ get: (name: string) => { const f = vfs.openFile(name); return f ? new TmpFile(f.file) : null; } }, settings.extension);
        tileSetsByTheater.set(theater, sets);
    }
    return sets;
}
const rulesFile = vfs.openFile("rulesmd.ini");
if (!rulesFile) throw new Error("rulesmd.ini not found in the VFS");
const rulesIni = new IniFile(rulesFile.file);
const trackSpeed = (land: LandType) => rulesIni.getSection(LandType[land])?.getString("Track") || "?";

const rows: MapRow[] = [];
const hits: Hit[] = [];
const missingMaps: { map: string; listedBy: string }[] = [];
const failedMaps: { map: string; error: string }[] = [];
let totalMismatches = 0;
const mismatchSamples: { map: string; rx: number; ry: number; census: boolean; engine: boolean }[] = [];

for (const [mapName, listedBy] of [...mapFiles].sort((a, b) => a[0].localeCompare(b[0]))) {
    const opened = vfs.openFile(mapName);
    if (!opened) {
        missingMaps.push({ map: mapName, listedBy });
        continue;
    }
    let map: MapFile;
    try {
        map = quiet(() => new MapFile(opened.file));
    } catch (e) {
        console.error(`[bridge-deck-census] ${mapName}: map parse failed`, e);
        failedMaps.push({ map: mapName, error: String(e) });
        continue;
    }
    const tiles = new Map<string, CellTile>();
    const key = (rx: number, ry: number) => `${rx},${ry}`;
    for (const t of map.tiles) if (t) tiles.set(key(t.rx, t.ry), t);

    // Game.createInitialMapOverlays: a high bridge overlay is shifted, then occupies its foundation.
    const deckCells = new Set<string>();
    let highBridgeOverlays = 0;
    for (const o of map.overlays) {
        // ceiling: Game.createInitialMapOverlays drops an overlay whose rules or
        // art are missing (validateMapObjectRulesAndArt, Game.ts:253); this
        // census does not apply that filter, so such an overlay would be counted.
        // Upgrade: load rulesmd.ini + artmd.ini and apply the same check.
        if (!BridgeOverlayTypes.isHighBridge(o.id)) continue;
        highBridgeOverlays++;
        const isX = BridgeOverlayTypes.isXBridge(o.id);
        const rx = o.rx + (isX ? 0 : -1);
        const ry = o.ry + (isX ? -1 : 0);
        if (!tiles.has(key(rx, ry))) continue; // Game.ts disposes an overlay whose shifted tile is missing
        const width = isX ? 1 : 3; // Overlay.getFoundation
        const height = isX ? 3 : 1;
        for (let x = rx; x < rx + width; x++) {
            for (let y = ry; y < ry + height; y++) {
                if (tiles.has(key(x, y))) deckCells.add(key(x, y)); // TileCollection.getInRectangle skips holes
            }
        }
    }

    const neighbourhood: DeckNeighbourhood = {
        tiles: { getByMapCoords: (rx, ry) => tiles.get(key(rx, ry)) },
        tileOccupation: {
            getBridgeOnTile: tile => (deckCells.has(key(tile.rx, tile.ry)) ? { tileElevation: 4 } : undefined),
        },
    };

    let mapHits = 0;
    let mapMismatches = 0;
    if (deckCells.size) {
        for (const tile of tiles.values()) {
            const h = tile.z; // a ground unit off the deck: drawHeight = z + tileElevation 0
            const admitting: DeckRef[] = [];
            const rejecting: DeckRef[] = [];
            for (let dx = -DECK_NEIGHBOURHOOD_RADIUS; dx <= DECK_NEIGHBOURHOOD_RADIUS; dx++) {
                for (let dy = -DECK_NEIGHBOURHOOD_RADIUS; dy <= DECK_NEIGHBOURHOOD_RADIUS; dy++) {
                    const n = tiles.get(key(tile.rx + dx, tile.ry + dy));
                    if (!n) continue;
                    const deck = deckElevationOnTile(neighbourhood.tileOccupation, n);
                    if (deck === undefined || deck > h) continue; // SPEC-PASS-30: a deck above the unit never lifts
                    const ref = { dx, dy, deck, bound: deck - h };
                    (dx + dy <= deck - h ? admitting : rejecting).push(ref); // SPEC-PASS-31
                }
            }
            const census = admitting.length > 0;
            const engine = hasLiftingDeckNearby(neighbourhood, tile, h);
            if (census !== engine) {
                mapMismatches++;
                if (mismatchSamples.length < 20) mismatchSamples.push({ map: mapName, rx: tile.rx, ry: tile.ry, census, engine });
            }
            if (admitting.length && rejecting.length) {
                mapHits++;
                const t = tile as CellTile & { tileNum: number; subTile: number };
                const image = tileSetsFor(map.theaterType).getTileImage(t.tileNum, t.subTile, () => 0) as { terrainType: any };
                const land = getLandType(image.terrainType);
                hits.push({
                    map: mapName,
                    rx: tile.rx,
                    ry: tile.ry,
                    z: tile.z,
                    underDeck: deckCells.has(key(tile.rx, tile.ry)),
                    admitting,
                    rejecting,
                    land: LandType[land],
                    trackSpeed: trackSpeed(land),
                });
            }
        }
    }
    totalMismatches += mapMismatches;
    rows.push({
        map: mapName,
        archive: opened.archive,
        listedBy,
        highBridgeOverlays,
        deckCells: deckCells.size,
        hits: mapHits,
        mismatches: mapMismatches,
    });
}

const totalHits = hits.length;
const fmt = (r: DeckRef) => `(${r.dx},${r.dy}) deck ${r.deck} bound ${r.bound}`;
console.log(`archives: ${vfs.archives.length} loaded; absent: ${vfs.missingArchives.join(", ") || "none"}`);
console.log(`pkt read: ${pktsRead.join(", ")}`);
for (const p of pktProblems) console.log(`pkt problem: ${p}`);
console.log("");
console.log(`${"map".padEnd(16)} ${"archive".padEnd(16)} ${"overlays".padStart(8)} ${"deck".padStart(5)} ${"hits".padStart(5)}`);
for (const r of rows) {
    console.log(`${r.map.padEnd(16)} ${r.archive.padEnd(16)} ${String(r.highBridgeOverlays).padStart(8)} ${String(r.deckCells).padStart(5)} ${String(r.hits).padStart(5)}`);
}
console.log("");
console.log(`direction hits (map rx,ry z: admitting | rejecting), offsets (dx,dy) from the hit cell:`);
for (const h of hits) {
    console.log(`  ${h.map} ${h.rx},${h.ry} z ${h.z}${h.underDeck ? " under-deck" : ""} [${h.land} Track=${h.trackSpeed}]: ${h.admitting.map(fmt).join("; ")} | ${h.rejecting.map(fmt).join("; ")}`);
}
if (!hits.length) console.log("  none");
for (const m of missingMaps) console.log(`MISSING map ${m.map} (listed by ${m.listedBy}): no archive holds it`);
for (const f of failedMaps) console.log(`FAILED map ${f.map}: ${f.error}`);
for (const s of mismatchSamples) console.log(`MISMATCH ${s.map} ${s.rx},${s.ry}: census ${s.census}, hasLiftingDeckNearby ${s.engine}`);
console.log("");
console.log(`maps listed ${mapFiles.size}, read ${rows.length}, missing ${missingMaps.length}, failed ${failedMaps.length}`);
console.log(`maps with high-bridge decks ${rows.filter(r => r.deckCells).length}, deck cells ${rows.reduce((s, r) => s + r.deckCells, 0)}`);
console.log(`total direction hits: ${totalHits}`);
const byLand = new Map<string, number>();
for (const h of hits) byLand.set(`${h.land} Track=${h.trackSpeed}`, (byLand.get(`${h.land} Track=${h.trackSpeed}`) ?? 0) + 1);
console.log(`hit cells by base land: ${[...byLand].map(([k, n]) => `${k}: ${n}`).join(", ") || "none"}`);
console.log(`${totalMismatches} mismatches (against hasLiftingDeckNearby: proves the census copies the admission rule;`
    + " the deck cell reconstruction is cross-checked on grinder only)");

mkdirSync(OUT, { recursive: true });
const outFile = join(OUT, "census.json");
writeFileSync(
    outFile,
    JSON.stringify(
        {
            generatedAt: new Date().toISOString(),
            gameres: GAMERES,
            radius: DECK_NEIGHBOURHOOD_RADIUS,
            archives: vfs.archives.map(a => a.name),
            missingArchives: vfs.missingArchives,
            pktsRead,
            pktProblems,
            rows,
            hits,
            missingMaps,
            failedMaps,
            mismatches: totalMismatches,
            mismatchSamples,
            totalHits,
        },
        null,
        2,
    ),
);
console.log(`json: ${outFile}`);
process.exit(totalMismatches > 0 || failedMaps.length > 0 ? 1 : 0);
