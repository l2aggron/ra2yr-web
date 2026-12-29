/**
 * Builds the game-resource tree the app ships from your own retail Red Alert 2
 * files — the offline equivalent of the engine's in-browser importer.
 *
 *   RA2_RETAIL_DIR=/path/to/steam-retail bun scripts/prepare-gameres.ts
 *
 * Produces:
 *   gameres-export/            ra2.mix, language.mix, multi.mix, maps*.mix, music/*.mp3,
 *                              ra2ts_l.webm (menu video), movies/{md,ra2}/*.webm, glsl.png (splash)
 *   redalert2/public/general.csf   English in-game strings (from language.mix)
 *
 * ffmpeg on PATH converts music and videos. Without it the import warns
 * and continues. Use --movies-only to add missing clips without
 * changing the seed manifest or other assets.
 * The output is never committed — this script exists so a fresh
 * clone plus a legally-owned copy of the game can produce a working build.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { join } from "node:path";
import { MixFile } from "../redalert2/src/data/MixFile";
import { ShpFile } from "../redalert2/src/data/ShpFile";
import { Palette } from "../redalert2/src/data/Palette";
import { IniFile } from "../redalert2/src/data/IniFile";
import { VirtualFile } from "../redalert2/src/data/vfs/VirtualFile";
import { ImageUtils } from "../redalert2/src/engine/gfx/ImageUtils";
import { mixDatabase } from "../redalert2/src/engine/mixDatabase";
import { campaignMaps } from "../redalert2/src/game/campaign/MissionProgression";
import { readCampaigns } from "../redalert2/src/game/campaign/CampaignList";
import { importMovieArchives, neededMovies, readMovieList, seedEntry } from "../redalert2/src/game/campaign/Movies";
import { detectRetailDir } from "./detect-retail";

const RETAIL = detectRetailDir() ?? "";
if (!RETAIL) {
    console.error(
        "No Red Alert 2 install found, and RA2_RETAIL_DIR is not set.\n\n" +
            "Point it at your own install (the folder containing ra2.mix), e.g.:\n" +
            '  RA2_RETAIL_DIR="/path/to/steamapps/common/Command & Conquer Red Alert 2" bun scripts/prepare-gameres.ts\n\n' +
            "Or use the launcher, which does the whole first run: ./scripts/play.sh (scripts\\play.cmd on Windows)",
    );
    process.exit(1);
}
console.log(`== Retail install: ${RETAIL}`);
const ROOT = join(import.meta.dir, "..");
const OUT = process.env.RA2_GAMERES_DIR || join(ROOT, "gameres-export");
const TMP = join(OUT, ".tmp");

function retailFile(name: string): string {
    for (const candidate of [name, name.toUpperCase(), name.toLowerCase()]) {
        const path = join(RETAIL, candidate);
        if (existsSync(path)) return path;
    }
    throw new Error(`"${name}" not found in ${RETAIL} — point RA2_RETAIL_DIR at your RA2 install`);
}

function openMix(path: string): MixFile {
    const bytes = new Uint8Array(readFileSync(path));
    return new MixFile(VirtualFile.fromBytes(bytes, path).stream as any);
}

function extractTo(mix: MixFile, entry: string, outPath: string): void {
    const file = mix.openFile(entry);
    const stream = file.stream as any;
    writeFileSync(outPath, new Uint8Array(stream.buffer, stream.byteOffset, stream.byteLength));
}

// --- Minimal PNG encoder (RGBA8, zlib, filter 0) --------------------------
function crc32(data: Uint8Array): number {
    let crc = ~0;
    for (let i = 0; i < data.length; i++) {
        crc ^= data[i];
        for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
    return ~crc >>> 0;
}
function pngChunk(type: string, payload: Uint8Array): Uint8Array {
    const chunk = new Uint8Array(12 + payload.length);
    const view = new DataView(chunk.buffer);
    view.setUint32(0, payload.length);
    for (let i = 0; i < 4; i++) chunk[4 + i] = type.charCodeAt(i);
    chunk.set(payload, 8);
    view.setUint32(8 + payload.length, crc32(chunk.subarray(4, 8 + payload.length)));
    return chunk;
}
function encodePng(width: number, height: number, rgba: Uint8Array): Uint8Array {
    const ihdr = new Uint8Array(13);
    const view = new DataView(ihdr.buffer);
    view.setUint32(0, width);
    view.setUint32(4, height);
    ihdr.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA
    const raw = new Uint8Array(height * (1 + width * 4));
    for (let y = 0; y < height; y++) {
        raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (1 + width * 4) + 1);
    }
    const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const parts = [signature, pngChunk("IHDR", ihdr), pngChunk("IDAT", new Uint8Array(deflateSync(raw))), pngChunk("IEND", new Uint8Array(0))];
    const total = parts.reduce((sum, p) => sum + p.length, 0);
    const png = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) { png.set(part, offset); offset += part.length; }
    return png;
}
// --------------------------------------------------------------------------

const HAS_FFMPEG = (() => {
    try {
        execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
        return true;
    } catch (e) {
        console.warn(`== No ffmpeg on PATH (${(e as Error).message}) — skipping music and videos.`);
        console.warn("   The game plays without them. Install ffmpeg and re-run this script to add them.");
        return false;
    }
})();

function missionMovies(): string[] {
    const local = new MixFile(openMix(retailFile("ra2md.mix")).openFile("localmd.mix").stream);
    const patch = readdirSync(RETAIL).find(name => name.toLowerCase() === "expandmd01.mix");
    const expansion = patch && openMix(join(RETAIL, patch));
    const maps = openMix(retailFile("mapsmd03.mix"));
    const ini = (name: string, fallback: MixFile) =>
        new IniFile((expansion && expansion.containsFile(name) ? expansion : fallback).openFile(name));
    const campaigns = readCampaigns(ini("battlemd.ini", local));
    return neededMovies(readMovieList(ini("artmd.ini", local)),
        campaigns.map(entry => ini(entry.scenario.toLowerCase(), maps)));
}

function classicMissionMovies(): string[] {
    const local = new MixFile(openMix(retailFile("ra2.mix")).openFile("local.mix").stream);
    const ini = (name: string) => new IniFile(local.openFile(name));
    const campaigns = readCampaigns(ini("battle.ini"));
    const selection = ini("mapsel.ini");
    const archives = ["maps01.mix", "maps02.mix"].map(name => openMix(retailFile(name)));
    const read = (name: string) => {
        const source = archives.find(mix => mix.containsFile(name));
        if (!source) throw Error("Missing mission " + name);
        return new IniFile(source.openFile(name));
    };
    const maps = [["ALL1", "GDI"], ["SOV1", "Nod"]].flatMap(([id, side]) => {
        const entry = campaigns.find(c => c.id.toUpperCase() === id);
        if (!entry) throw Error("Missing campaign " + id);
        return campaignMaps(selection, side, entry.scenario, read);
    });
    return neededMovies(readMovieList(ini("art.ini")), maps);
}

function convertMovies(archive: string, names: string[], folder: "ra2" | "md"): void {
    const dir = join(OUT, "movies", folder);
    const pending = names.filter(name => !existsSync(join(dir, name + ".webm")));
    console.log("== Movies to convert from " + archive + ": " + pending.length);
    if (!pending.length) return;
    mkdirSync(dir, { recursive: true });
    const mix = openMix(retailFile(archive));
    for (const name of pending) {
        if (folder === "ra2" && !mix.containsFile(name + ".bik")) continue;
        const input = join(dir, name + ".bik");
        const temp = join(dir, name + ".tmp.webm");
        try {
            extractTo(mix, name + ".bik", input);
            // A clip without sound is refused on purpose: a repack can replace ea_wwlogo.bik with its own
            // silent splash. ceiling: that the genuine logo has sound is assumed, no genuine copy was at hand.
            execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", input, "-map", "0:v:0", "-map", "0:a:0",
                "-c:v", "libvpx", "-b:v", "1M", "-cpu-used", "4", "-c:a", "libvorbis", temp]);
            renameSync(temp, join(dir, name + ".webm"));
        } catch (error) {
            console.warn("Skipping movie " + name, error);
        } finally {
            rmSync(input, { force: true });
            rmSync(temp, { force: true });
        }
    }
}

const classicFilms = new Set<string>();
importMovieArchives(HAS_FFMPEG, missionMovies, (archive, names, folder) => {
    if (folder === "ra2") names.forEach(name => classicFilms.add(name));
    convertMovies(archive, names, folder);
}, undefined, classicMissionMovies);
// Each classic film is in one of several archives, so only the end result shows a gap.
const absent = [...classicFilms].filter(name => !existsSync(join(OUT, "movies", "ra2", name + ".webm")));
if (absent.length) console.warn("Missing classic movies: " + absent.join(", "));
if (process.argv.includes("--movies-only")) process.exit(0);

mkdirSync(OUT, { recursive: true });
mkdirSync(join(OUT, "music"), { recursive: true });
mkdirSync(TMP, { recursive: true });

console.log("== Copying core mixes");
for (const name of ["ra2.mix", "language.mix", "multi.mix"]) {
    copyFileSync(retailFile(name), join(OUT, name));
    console.log(`   ${name}`);
}

console.log("== Extracting English strings -> redalert2/public/general.csf");
const langMix = openMix(retailFile("language.mix"));
extractTo(langMix, "ra2.csf", join(ROOT, "redalert2", "public", "general.csf"));

// Yuri's Revenge keeps its own title loop and splash art in langmd.mix — the
// video under the same name as the RA2 one, the splash under glslmd.shp/
// glsmd.pal. This is a Yuri's Revenge port, so the expansion's art wins where
// it exists; an RA2-only install still gets the RA2 originals below.
const langmdMix = (() => {
    try {
        return openMix(retailFile("langmd.mix"));
    } catch (e) {
        console.warn(`   (no langmd.mix: ${(e as Error).message}) — menu art falls back to Red Alert 2`);
        return undefined;
    }
})();

console.log("== Converting music (theme.mix -> music/*.mp3)");
if (HAS_FFMPEG) {
    const themeMix = openMix(retailFile("theme.mix"));
    const trackNames = mixDatabase.get("theme.mix") ?? [];
    for (const wavName of trackNames) {
        if (!themeMix.containsFile(wavName)) {
            console.warn(`   (skip) ${wavName} not in theme.mix`);
            continue;
        }
        const wavPath = join(TMP, wavName);
        extractTo(themeMix, wavName, wavPath);
        const mp3Name = wavName.replace(/\.wav$/i, ".mp3");
        execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", wavPath, "-vn", "-ar", "22050", "-q:a", "5", join(OUT, "music", mp3Name)]);
        console.log(`   ${mp3Name}`);
    }
} else {
    console.warn("   (skip) no ffmpeg");
}

console.log("== Converting menu video (ra2ts_l.bik -> ra2ts_l.webm)");
const videoMix = langmdMix?.containsFile("ra2ts_l.bik") ? langmdMix : langMix;
const videoMixName = videoMix === langmdMix ? "langmd.mix" : "language.mix";
if (!HAS_FFMPEG) {
    console.warn("   (skip) no ffmpeg");
} else if (videoMix.containsFile("ra2ts_l.bik")) {
    const bikPath = join(TMP, "ra2ts_l.bik");
    extractTo(videoMix, "ra2ts_l.bik", bikPath);
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", bikPath, "-c:v", "libvpx", "-b:v", "1M", "-an", join(OUT, "ra2ts_l.webm")]);
    console.log(`   ra2ts_l.webm (from ${videoMixName})`);
} else {
    console.warn("   (skip) ra2ts_l.bik not found in language.mix");
}

console.log("== Extracting splash image (-> glsl.png)");
// ra2.mix is 280 MB, so it is only opened when the YR splash is absent.
const splashSource = langmdMix?.containsFile("glslmd.shp") && langmdMix.containsFile("glsmd.pal")
    ? { mix: langmdMix, shpName: "glslmd.shp", palName: "glsmd.pal", from: "langmd.mix" }
    : (() => {
          const localMix = new MixFile(openMix(retailFile("ra2.mix")).openFile("local.mix").stream);
          return { mix: localMix, shpName: "glsl.shp", palName: "gls.pal", from: "ra2.mix > local.mix" };
      })();
const shp = new ShpFile(splashSource.mix.openFile(splashSource.shpName));
const pal = new Palette(splashSource.mix.openFile(splashSource.palName));
const bitmap = ImageUtils.convertShpToBitmap(shp, pal);
const rgba = new Uint8Array(bitmap.width * bitmap.height * 4);
for (let i = 0; i < bitmap.data.length; i++) {
    const paletteIndex = bitmap.data[i];
    const color = pal.colors[paletteIndex];
    rgba[i * 4] = color?.r ?? 0;
    rgba[i * 4 + 1] = color?.g ?? 0;
    rgba[i * 4 + 2] = color?.b ?? 0;
    rgba[i * 4 + 3] = paletteIndex === 0 ? 0 : 255;
}
writeFileSync(join(OUT, "glsl.png"), encodePng(bitmap.width, bitmap.height, rgba));
console.log(`   glsl.png (${bitmap.width}x${bitmap.height}, ${splashSource.shpName} from ${splashSource.from})`);

// --- Yuri's Revenge (md) content ------------------------------------------
console.log("== Copying YR mixes");
for (const name of ["ra2md.mix", "langmd.mix", "multimd.mix", "expandmd01.mix"]) {
    try {
        copyFileSync(retailFile(name), join(OUT, name));
        console.log(`   ${name}`);
    } catch {
        console.warn(`   (skip) ${name} not found — YR content unavailable`);
    }
}

// The campaign scenarios: after the core mixes the VFS mounts every
// mapsmdNN.mix from the resource root, or every mapsNN.mix when there is no
// mapsmdNN.mix (VirtualFileSystem.loadScenarioMixFiles), as retail's secondary
// mix init does: gamemd.exe.c c:255377-255409 (MAPSMD*), c:255411-255440
// (MAPS*, only when no MAPSMD), c:255444-255477 (the CD branch). Both sets are
// copied so an RA2 resource root works too.
console.log("== Copying scenario archives (maps*.mix, mapsmd*.mix)");
for (const entry of readdirSync(RETAIL)) {
    if (/^maps(md)?\d\d\.mix$/i.test(entry)) {
        copyFileSync(join(RETAIL, entry), join(OUT, entry.toLowerCase()));
        console.log(`   ${entry.toLowerCase()}`);
    }
}

console.log("== Copying bonus map packs (*.mmx, *.yro)");
for (const entry of readdirSync(RETAIL)) {
    if (/\.(mmx|yro)$/i.test(entry)) {
        copyFileSync(join(RETAIL, entry), join(OUT, entry.toLowerCase()));
        console.log(`   ${entry.toLowerCase()}`);
    }
}

console.log("== Extracting YR strings -> redalert2/public/generalmd.csf");
try {
    if (!langmdMix) throw new Error("langmd.mix not found");
    extractTo(langmdMix, "ra2md.csf", join(ROOT, "redalert2", "public", "generalmd.csf"));
} catch {
    console.warn("   (skip) langmd.mix/ra2md.csf not found");
}

console.log("== Converting YR music (thememd.mix -> music/*.mp3)");
try {
    if (!HAS_FFMPEG) throw new Error("no ffmpeg on PATH");
    // Track list comes from thememd.ini (inside ra2md.mix -> localmd.mix):
    // MIX archives store hashed names, so the ini is the only name source.
    const ra2mdMix = openMix(retailFile("ra2md.mix"));
    const localmd = new MixFile(ra2mdMix.openFile("localmd.mix").stream);
    const themeIni = new IniFile(localmd.openFile("thememd.ini"));
    const yrTracks = new Set<string>();
    for (const section of themeIni.getOrderedSections()) {
        const sound = section.getString("Sound");
        if (sound) yrTracks.add(sound.toLowerCase() + ".wav");
    }
    const thememdMix = openMix(retailFile("thememd.mix"));
    for (const wavName of yrTracks) {
        if (!thememdMix.containsFile(wavName)) continue;
        const mp3Name = wavName.replace(/\.wav$/i, ".mp3");
        if (existsSync(join(OUT, "music", mp3Name))) continue;
        const wavPath = join(TMP, wavName);
        extractTo(thememdMix, wavName, wavPath);
        execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", wavPath, "-vn", "-ar", "22050", "-q:a", "5", join(OUT, "music", mp3Name)]);
        console.log(`   ${mp3Name}`);
    }
} catch (e) {
    console.warn("   (skip) YR music conversion failed:", (e as Error).message);
}
// --------------------------------------------------------------------------

console.log("== Copying multiplayer taunts (Taunts/*.wav)");
try {
    const tauntsSrc = retailFile("Taunts");
    mkdirSync(join(OUT, "Taunts"), { recursive: true });
    let tauntCount = 0;
    for (const entry of readdirSync(tauntsSrc)) {
        if (/\.wav$/i.test(entry)) {
            copyFileSync(join(tauntsSrc, entry), join(OUT, "Taunts", entry.toLowerCase()));
            tauntCount++;
        }
    }
    console.log(`   ${tauntCount} taunt files`);
} catch {
    console.warn("   (skip) Taunts folder not found");
}

rmSync(TMP, { recursive: true, force: true });

console.log("== Writing manifest.json");
const manifestFiles: { path: string; size: number }[] = [];
const walk = (dir: string, prefix: string) => {
    for (const name of readdirSync(dir).sort()) {
        if (!seedEntry(name)) continue;
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full, `${prefix}${name}/`);
        else manifestFiles.push({ path: `${prefix}${name}`, size: statSync(full).size });
    }
};
walk(OUT, "");
writeFileSync(join(OUT, "manifest.json"), JSON.stringify({ files: manifestFiles }, null, 1));

console.log("== Done. Now run scripts/build-ios.sh to bundle everything.");
