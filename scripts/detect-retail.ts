/**
 * Find the player's own Red Alert 2 (+ Yuri's Revenge) install.
 *
 * One implementation for every entry point — setup.sh, play.sh, play.cmd, the
 * desktop-shortcut installers and prepare-gameres.ts all ask here, so a store
 * or a distro that needs a new candidate is added once.
 *
 * Run it directly to print the directory, or exit 1 when nothing matches:
 *
 *   bun scripts/detect-retail.ts
 *
 * RA2_RETAIL_DIR always wins: an explicit answer is never overridden by a
 * guess, and a wrong explicit answer is reported rather than silently replaced.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** The file that proves a directory is an RA2 install, in the casings it ships as. */
const MARKERS = ["ra2.mix", "RA2.MIX", "Ra2.mix"];

/** Directory names Steam, EA and the repacks give the game. */
const GAME_DIR = /(red[ _-]?alert[ _-]?(2|ii)\b)|(ultimate[ _-]?collection)/i;

export function isRetailDir(dir: string): boolean {
    return MARKERS.some((m) => existsSync(join(dir, m)));
}

function isDir(path: string): boolean {
    try {
        return statSync(path).isDirectory();
    } catch {
        return false; // unreadable or absent — not a candidate, nothing to report
    }
}

/**
 * Steam installs where the user told it to, so the fixed paths below only find
 * the default library. `libraryfolders.vdf` lists the rest; it is a small
 * key/value text file and the only key needed is "path".
 */
function steamLibraries(steamRoots: string[]): string[] {
    const libraries: string[] = [];
    for (const root of steamRoots) {
        libraries.push(root);
        const vdf = join(root, "steamapps", "libraryfolders.vdf");
        if (!existsSync(vdf)) continue;
        try {
            for (const m of readFileSync(vdf, "utf8").matchAll(/"path"\s+"([^"]+)"/g)) {
                libraries.push(m[1].replace(/\\\\/g, "\\"));
            }
        } catch (e) {
            console.warn(`[detect-retail] cannot read ${vdf}: ${(e as Error).message}`);
        }
    }
    return libraries;
}

/** Directories that CONTAIN game folders, most likely first. */
function searchRoots(): string[] {
    const home = homedir();
    const env = process.env;

    if (process.platform === "win32") {
        const pf = env["ProgramFiles"] ?? "C:\\Program Files";
        const pf86 = env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)";
        const steam = steamLibraries([
            join(pf86, "Steam"),
            join(pf, "Steam"),
            "C:\\Steam",
            "D:\\Steam",
        ]);
        return [
            ...steam.map((s) => join(s, "steamapps", "common")),
            join(pf86, "EA Games"),
            join(pf, "EA Games"),
            join(pf86, "Origin Games"),
            join(pf, "Origin Games"),
            join(pf86, "CnCNet"),
            // The installers that ask where to go, and the repacks that invent
            // their own vendor folder, land somewhere under these.
            pf86,
            pf,
            "C:\\Games",
            "D:\\Games",
        ];
    }

    if (process.platform === "darwin") {
        const steam = steamLibraries([join(home, "Library", "Application Support", "Steam")]);
        return [
            ...steam.map((s) => join(s, "steamapps", "common")),
            "/Applications",
            join(home, "Applications"),
            join(home, "Games"),
        ];
    }

    // Linux and the rest: native Steam, the Flatpak sandbox, and Wine prefixes,
    // which is where a Windows-only install of RA2 actually lives.
    const steam = steamLibraries([
        join(home, ".steam", "steam"),
        join(home, ".local", "share", "Steam"),
        join(home, ".var", "app", "com.valvesoftware.Steam", ".local", "share", "Steam"),
    ]);
    const wine = [
        join(home, ".wine", "drive_c", "Program Files (x86)"),
        join(home, ".wine", "drive_c", "Program Files"),
        join(home, ".wine", "drive_c", "Games"),
    ];
    return [
        ...steam.map((s) => join(s, "steamapps", "common")),
        ...wine,
        ...wine.map((w) => join(w, "Steam", "steamapps", "common")),
        ...wine.map((w) => join(w, "EA Games")),
        join(home, "Games"),
    ];
}

function listDirs(dir: string): string[] {
    try {
        return readdirSync(dir).filter((name) => isDir(join(dir, name)));
    } catch (e) {
        console.warn(`[detect-retail] cannot list ${dir}: ${(e as Error).message}`);
        return [];
    }
}

/**
 * Two levels below each root, because both shapes that occur are two deep: the
 * Ultimate Collection nests the game inside itself ("…/Ultimate
 * Collection/Command and Conquer Red Alert II"), and an installer or a repack
 * puts it inside a vendor folder whose name says nothing ("…/<vendor>/Red Alert
 * 2"). Two is where it stops — this is a lookup, not a filesystem crawl.
 */
function* candidates(): Generator<string> {
    for (const root of searchRoots()) {
        if (!isDir(root)) continue;
        for (const name of listDirs(root)) {
            const dir = join(root, name);
            const matches = GAME_DIR.test(name);
            if (matches) yield dir;
            for (const sub of listDirs(dir)) {
                if (matches || GAME_DIR.test(sub)) yield join(dir, sub);
            }
        }
    }
}

/** The install to use, or null. Never throws. */
export function detectRetailDir(): string | null {
    const explicit = process.env.RA2_RETAIL_DIR;
    if (explicit) return explicit;
    for (const dir of candidates()) {
        if (isRetailDir(dir)) return dir;
    }
    return null;
}

if (import.meta.main) {
    const dir = detectRetailDir();
    if (!dir) {
        console.error(
            "No Red Alert 2 install found.\n\n" +
                "Point RA2_RETAIL_DIR at the folder that holds ra2.mix, e.g.\n" +
                '  RA2_RETAIL_DIR="/path/to/steamapps/common/Command & Conquer Red Alert 2"\n\n' +
                "Searched:\n  " +
                searchRoots().join("\n  "),
        );
        process.exit(1);
    }
    if (!isRetailDir(dir)) {
        console.error(`RA2_RETAIL_DIR is set to "${dir}", but there is no ra2.mix in it.`);
        process.exit(1);
    }
    console.log(dir);
}
