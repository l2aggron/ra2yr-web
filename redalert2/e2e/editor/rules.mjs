// The retail ini pair, read for the two things the editor shows next to a cast
// member: the display name (`rulesmd.ini` `Name=`) and the footprint the map
// has to make room for (`artmd.ini` `Foundation=WxH`).
//
// The files are the decompile cache in the MAIN checkout, not something this
// repo ships, so every call site has to survive their absence: a missing
// directory yields `available: false` and the lookups fall back to the rules
// name and a 1x1 foundation. Nothing here throws.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const editorDir = path.dirname(fileURLToPath(import.meta.url));

/**
 * The default rules directory: `kflow/sources/gamemd-decompile/cache` under the
 * MAIN checkout.
 *
 * Resolved the way `lib/config.mjs` resolves `outDir` -- `git rev-parse
 * --git-common-dir` points at the main checkout's `.git` from inside a linked
 * worktree too, and the cache is a gitignored 2.7 MB drop that only ever exists
 * there. A worktree that resolved it relative to itself would find nothing and
 * silently lose every display name.
 */
export function defaultRulesDir() {
    if (process.env.E2E_RULES_DIR) return process.env.E2E_RULES_DIR;
    let commonDir;
    try {
        commonDir = execFileSync(
            'git',
            ['rev-parse', '--path-format=absolute', '--git-common-dir'],
            { cwd: editorDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
        ).trim();
    } catch (error) {
        // No git, or not a checkout. Say so rather than pretending the rules
        // are simply absent -- the two cases want different fixes.
        console.warn(`[e2e/editor/rules] git could not locate the main worktree (${error.message})`);
        return null;
    }
    if (!commonDir) return null;
    return path.join(path.dirname(commonDir), 'kflow', 'sources', 'gamemd-decompile', 'cache');
}

/**
 * Minimal ini reader: `[section]` heads, `key=value` bodies, `;` comments.
 * Retail inis carry duplicate keys and commented-out overrides (`;Image=V3`),
 * so the first live value of a key wins and a `;` anywhere starts a comment.
 * Section names are stored upper-cased, which is how the lookups compare them.
 */
function parseIni(text) {
    const sections = new Map();
    let current = null;
    for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.replace(/;.*$/, '').trim();
        if (!line) continue;
        const head = /^\[([^\]]+)\]$/.exec(line);
        if (head) {
            const name = head[1].trim().toUpperCase();
            current = sections.get(name);
            if (!current) {
                current = new Map();
                sections.set(name, current);
            }
            continue;
        }
        if (!current) continue;
        const split = line.indexOf('=');
        if (split < 0) continue;
        const key = line.slice(0, split).trim().toUpperCase();
        if (current.has(key)) continue;
        current.set(key, line.slice(split + 1).trim());
    }
    return sections;
}

const cache = new Map();

const readIni = (file) => {
    try {
        return parseIni(fs.readFileSync(file, 'utf8'));
    } catch (error) {
        console.warn(`[e2e/editor/rules] could not read ${file}: ${error.message}`);
        return null;
    }
};

/**
 * `{ available, dir, name(rulesName), foundation(rulesName) }`.
 *
 * Parsed maps are cached per directory: `extractAll` asks for a name and a
 * foundation per cast member across ~40 scenarios, and rulesmd.ini is 800 KB.
 */
export function loadRules({ dir = defaultRulesDir() } = {}) {
    const key = dir ?? '';
    if (cache.has(key)) return cache.get(key);

    let rules = null;
    let art = null;
    if (dir && fs.existsSync(dir)) {
        rules = readIni(path.join(dir, 'rulesmd.ini'));
        art = readIni(path.join(dir, 'artmd.ini'));
    }
    const available = !!(rules && art);

    const section = (map, name) => (map && name ? map.get(String(name).toUpperCase()) ?? null : null);

    const loaded = {
        available,
        dir: dir ?? null,
        /** The display name retail shows, or the rules name when there is none. */
        name(rulesName) {
            return section(rules, rulesName)?.get('NAME') ?? String(rulesName);
        },
        /**
         * The art foundation, `1x1` when the art has none (every unit) or the
         * rules are absent. `Image=` redirects a type to another art section --
         * NAWALL and friends -- so it is followed before the direct lookup.
         */
        foundation(rulesName) {
            const image = section(rules, rulesName)?.get('IMAGE');
            const entry = section(art, image) ?? section(art, rulesName);
            const raw = entry?.get('FOUNDATION');
            const parsed = raw ? /^(\d+)\s*x\s*(\d+)$/i.exec(raw.trim()) : null;
            if (!parsed) return { w: 1, h: 1 };
            return { w: Number(parsed[1]), h: Number(parsed[2]) };
        },
    };
    cache.set(key, loaded);
    return loaded;
}
