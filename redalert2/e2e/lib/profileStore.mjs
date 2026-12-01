// The profile store: where a run's Chromium profiles live, how long they may
// sit unused, and how their OPFS copies of gameres-export share one set of bytes.
//
// Measured 2026-12-01: `e2e/.profiles*` held 8.3 GB and `ra2yr-web-wt/tmp/*/profiles`
// 66 GB, in 72 lane stores nobody had touched for a week. A seeded profile is
// 721 MB of OPFS -- byte-identical in every profile -- plus a 150-300 MB HTTP
// cache of the same downloads. Three measures answer it:
//
//   rotation  `pruneStores` deletes stores and profiles nobody used for a while
//             (AC-7, AC-8);
//   one origin per profile  `profileDir` names a profile by the dev-server port,
//             since the OPFS seed is bound to the origin (AC-9);
//   dedupe    `dedupeProfile` turns every big OPFS file into a hard link to one
//             sha1-named blob, and `gcBlobs` drops blobs nobody links to (AC-11, AC-14).
//
// Hard links are safe here only because the game writes OPFS through
// `createWritable`, which Chromium implements as write-a-swap-file-then-rename:
// a write replaces the link, it never writes through it. The live scenario
// `profile-store-dedupe` pins that (AC-12); if it ever goes red, the dedupe is
// wrong, not the scenario.
//
// Every function takes its roots and its clock as options, so the unit test
// runs it on a fake tree; the defaults are the run's own (config.mjs).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { config } from './config.mjs';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MiB = 1024 * 1024;

/** `.profiles` (the default store) or `.profiles-<slug>` (a lane's). */
const E2E_STORE = /^\.profiles(?:-(.+))?$/;
/** A run directory under `<state root>/tmp/`, as e2e-run.py validates its slug. */
const LANE_SLUG = /^[A-Za-z0-9._-]+$/;
/** A blob is named by the sha1 of its content, and nothing else in the store is one. */
const BLOB_NAME = /^[0-9a-f]{40}$/;

/**
 * The directory of profile `name`: `<profilesDir>/<name>-<port>` (AC-9).
 *
 * The OPFS seed belongs to the ORIGIN, and Chromium keeps one OPFS copy per
 * origin inside a profile: measured 2026-12-01, `.profiles/shared` carried two
 * full copies, for 127.0.0.1:4060 and 127.0.0.1:4181. With the port in the name
 * one profile holds one origin, so one profile is one copy.
 *
 * ceiling: the name carries the port, not the host. When `useHost` falls back
 * from 127.0.0.1 to `[::1]` or `localhost`, a second origin seeds into the same
 * profile and it holds two OPFS copies again. Upgrade path: put the host into
 * the name as well.
 */
export function profileDir(name, { profilesDir = config.profilesDir, port = config.port } = {}) {
    return path.join(profilesDir, `${name}-${port}`);
}

const samePath = (a, b) => {
    const norm = (p) => path.resolve(p).replace(/[\\/]+$/, '');
    return process.platform === 'win32'
        ? norm(a).toLowerCase() === norm(b).toLowerCase()
        : norm(a) === norm(b);
};

const mtimeOf = (file) => {
    try {
        return fs.statSync(file).mtimeMs;
    } catch (error) {
        if (error.code === 'ENOENT') return 0; // no such file: it says nothing about use
        throw error;
    }
};

const readdir = (dir) => {
    try {
        return fs.readdirSync(dir, { withFileTypes: true });
    } catch (error) {
        if (error.code === 'ENOENT') return []; // a root that does not exist holds no store
        throw error;
    }
};

/**
 * When a browser last used profile `dir`: the newest mtime among its top-level
 * files and `Default/Preferences`, which Chromium rewrites on every exit. Not
 * the newest file anywhere in it -- caches and leveldb compactions touch files
 * deep inside without anybody having used the profile. An empty directory (a
 * launch that died before Chromium wrote anything) falls back to its own mtime.
 */
export function profileLastUse(dir) {
    let newest = mtimeOf(path.join(dir, 'Default', 'Preferences'));
    for (const entry of readdir(dir)) {
        if (entry.isFile()) newest = Math.max(newest, mtimeOf(path.join(dir, entry.name)));
    }
    return newest || mtimeOf(dir);
}

/**
 * The lock a running Chromium keeps at the top of its user-data dir: `lockfile`
 * on Windows, `SingletonLock` (a symlink, often dangling) on posix. Both names
 * are checked on every platform; lstat, so a dangling symlink still counts.
 */
const PROFILE_LOCKS = ['lockfile', 'SingletonLock'];

/**
 * Whether a browser has profile `dir` open right now: its top-level lock exists.
 * Measured 2026-12-01: idle profiles carry no `lockfile` (`.profiles/shared`,
 * `.profiles-gfow/shared`, `tmp/bot-full-game/profiles/*`).
 *
 * ceiling: a browser that crashed can leave its lock behind, and then the
 * profile is kept (and not deduped) until someone deletes the lock. Upgrade
 * path: probe the lock (Windows: open it exclusively; posix: the pid in the
 * SingletonLock target) instead of trusting its presence.
 */
export function isProfileLive(dir) {
    return PROFILE_LOCKS.some((name) => {
        try {
            fs.lstatSync(path.join(dir, name));
            return true;
        } catch (error) {
            if (error.code === 'ENOENT') return false; // no lock: nobody has it open
            // Cannot tell (EPERM, ENOTDIR...): count it as live, since the cost of
            // that is a profile kept one more run, and the callers log the skip.
            return true;
        }
    });
}

/** A Chromium user-data dir (or an empty one a launch left), never someone's files. */
function isProfileDir(dir) {
    const entries = readdir(dir).map((entry) => entry.name);
    return entries.length === 0 || entries.includes('Local State') || entries.includes('Default');
}

/**
 * The profiles in store `dir` and its last use (the newest over its profiles),
 * plus `foreign`: whatever in it is not a browser profile -- a store holding
 * anything else is not deleted whole.
 */
function readStore(dir) {
    const profiles = [];
    const foreign = [];
    for (const entry of readdir(dir)) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory() && isProfileDir(full)) {
            profiles.push({ path: full, lastUse: profileLastUse(full) });
        } else {
            foreign.push(entry.name);
        }
    }
    const lastUse = profiles.length ? Math.max(...profiles.map((p) => p.lastUse)) : mtimeOf(dir);
    return { profiles, foreign, lastUse };
}

/** Bytes under `dir`, not following links; `linked` = bytes in files with another hard link. */
function measure(dir) {
    let bytes = 0;
    let linked = 0;
    let symlinks = 0;
    const walk = (current) => {
        for (const entry of readdir(current)) {
            const full = path.join(current, entry.name);
            if (entry.isSymbolicLink()) {
                symlinks++;
                continue;
            }
            if (entry.isDirectory()) {
                walk(full);
            } else {
                const stat = fs.lstatSync(full);
                bytes += stat.size;
                if (stat.nlink > 1) linked += stat.size;
            }
        }
    };
    walk(dir);
    return { bytes, linked, symlinks };
}

/**
 * Basenames of every git worktree of this repo, or null when git cannot say --
 * and then no lane store is deleted whole, since its worktree may well exist.
 */
export function gitWorktreeNames(cwd = config.e2eDir, log = console.log) {
    try {
        const out = execFileSync('git', ['worktree', 'list', '--porcelain'],
            { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
        return new Set(out.split(/\r?\n/)
            .filter((line) => line.startsWith('worktree '))
            .map((line) => path.basename(line.slice('worktree '.length).trim())));
    } catch (error) {
        log(`  (prune: git worktree list failed: ${String(error.message).slice(0, 160)}; no store is deleted whole)`);
        return null;
    }
}

/**
 * Every profile store this machine's runs leave: `.profiles` and `.profiles-<slug>`
 * in the main tree's e2e/ and in this tree's, and `<state root>/tmp/<slug>/profiles`
 * from scripts/e2e/e2e-run.py. Each path is built here from a fixed root and a
 * name that matched the store pattern -- which is what makes it deletable.
 */
function listStores({ e2eDirs, stateRoot }) {
    const stores = [];
    const seen = [];
    for (const e2eDir of e2eDirs) {
        if (seen.some((dir) => samePath(dir, e2eDir))) continue;
        seen.push(e2eDir);
        for (const entry of readdir(e2eDir)) {
            const match = E2E_STORE.exec(entry.name);
            if (!match || !entry.isDirectory()) continue;
            stores.push({ path: path.join(e2eDir, entry.name), slug: match[1] ?? null });
        }
    }
    const tmp = path.join(stateRoot, 'tmp');
    for (const entry of readdir(tmp)) {
        if (!LANE_SLUG.test(entry.name) || !entry.isDirectory()) continue;
        const profiles = path.join(tmp, entry.name, 'profiles');
        if (fs.existsSync(profiles) && fs.lstatSync(profiles).isDirectory()) {
            stores.push({ path: profiles, slug: entry.name });
        }
    }
    return stores;
}

const gb = (bytes) => `${(bytes / 1024 ** 3).toFixed(2)} GB`;
const days = (ms) => (ms / DAY).toFixed(1);

/**
 * Rotate the profile stores (AC-7, AC-8). Two rules:
 *
 *   A  a whole store goes when it is not the store in use, no git worktree is
 *      named after its slug, and no browser used it for `storeIdleMs` (24 h).
 *      `.profiles` has no slug and never goes whole; for a lane run directory
 *      only its `profiles` goes -- its recordings stay.
 *   B  inside any store, a profile goes when no browser used it for
 *      `profileIdleMs` (7 days), unless it is one this run will use.
 *
 * Neither rule deletes a profile a browser has open (`isProfileLive`), nor a
 * store holding one; both are logged and kept.
 *
 * `mode`: `on` deletes, `dry` only logs what it would delete, `off` does nothing.
 * `stores` (`[{ path, slug }]`) replaces the stores `listStores` finds under the
 * roots, so a caller can aim one call at one store (the live scenario does).
 * Returns `{ deleted: [{ path, bytes, idleDays, rule }], bytes, failed, live }`;
 * in `dry` mode `deleted` lists what would have gone; `live` lists what the
 * lock guard kept.
 */
export function pruneStores({
    mainE2eDir = config.mainE2eDir,
    currentE2eDir = config.e2eDir,
    stateRoot = config.stateRoot,
    stores,
    storeInUse = config.profilesDir,
    keepProfiles = [profileDir(config.profile)],
    worktrees,
    now = Date.now(),
    mode = config.prune,
    log = console.log,
    storeIdleMs = DAY,
    profileIdleMs = 7 * DAY,
} = {}) {
    const result = { deleted: [], bytes: 0, failed: [], live: [] };
    if (mode === 'off') return result;
    const dry = mode === 'dry';
    const tag = dry ? 'prune (dry)' : 'prune';
    const names = worktrees === undefined ? gitWorktreeNames(config.e2eDir, log) : worktrees;
    // Lower-cased: on Windows worktree `Foo` and store `.profiles-foo` are one name
    // to the person who made them, and a miss here deletes a live worktree's store.
    const lowerNames = names === null ? null : new Set([...names].map((name) => name.toLowerCase()));

    /** Delete `target`, unless it holds a symlink or one of `profiles` is open in a browser. */
    const remove = (target, idleMs, rule, profiles) => {
        const size = measure(target);
        if (size.symlinks) {
            // A link inside could point anywhere; a recursive delete must not meet one.
            log(`  ${tag}: ${target} holds ${size.symlinks} symlink(s); left alone`);
            return;
        }
        const linkedNote = size.linked ? `, ${gb(size.linked)} of it hard-linked` : '';
        // Checked last, right before the delete, so the window in which a browser
        // can open the profile after the check is as short as it gets.
        const live = profiles.filter((profile) => isProfileLive(profile));
        if (live.length) {
            log(`  ${tag}: ${target} is open in a browser (lock in ${live.join(', ')}); left alone`);
            result.live.push(target);
            return;
        }
        if (!dry) {
            try {
                fs.rmSync(target, { recursive: true, force: true });
            } catch (error) {
                // A browser still holding a file in it, most likely: report, keep going.
                log(`  ${tag}: could not delete ${target}: ${String(error.message).slice(0, 160)}`);
                result.failed.push(target);
                return;
            }
        }
        log(`  ${tag}: ${dry ? 'would delete' : 'deleted'} ${target} (${gb(size.bytes)}${linkedNote}, idle ${days(idleMs)} d, ${rule})`);
        result.deleted.push({ path: target, bytes: size.bytes, idleDays: idleMs / DAY, rule });
        result.bytes += size.bytes;
    };

    for (const store of stores ?? listStores({ e2eDirs: [mainE2eDir, currentE2eDir], stateRoot })) {
        const contents = readStore(store.path);
        const inUse = samePath(store.path, storeInUse);
        const storeIdle = now - contents.lastUse;
        const wholeStoreGoes = !inUse
            && store.slug !== null
            && lowerNames !== null
            && !lowerNames.has(store.slug.toLowerCase())
            && storeIdle > storeIdleMs;
        if (wholeStoreGoes) {
            if (contents.foreign.length) {
                log(`  ${tag}: ${store.path} holds ${contents.foreign.slice(0, 3).join(', ')}, `
                    + 'which is not a browser profile; left alone');
            } else {
                remove(store.path, storeIdle, 'store: no worktree, idle', contents.profiles.map((p) => p.path));
                continue;
            }
        }
        for (const profile of contents.profiles) {
            const idle = now - profile.lastUse;
            if (idle <= profileIdleMs) continue;
            if (inUse && keepProfiles.some((keep) => samePath(keep, profile.path))) continue;
            remove(profile.path, idle, 'profile: idle', [profile.path]);
        }
    }
    log(`  ${tag}: total ${result.deleted.length} dir(s), ${gb(result.bytes)}`
        + (dry ? ' would be deleted' : ' deleted')
        + (result.failed.length ? `, ${result.failed.length} failed` : '')
        + (result.live.length ? `, ${result.live.length} kept as open in a browser` : ''));
    return result;
}

/** Every regular file under `dir`, recursively, not following links. */
function filesUnder(dir) {
    const files = [];
    const walk = (current) => {
        for (const entry of readdir(current)) {
            const full = path.join(current, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.isFile()) files.push(full);
        }
    };
    walk(dir);
    return files;
}

/**
 * Blobs (resolved paths) whose content this process has hashed and found equal
 * to their name, so each is read in full once per run rather than per profile.
 */
const verifiedBlobs = new Set();

async function sha1Of(file) {
    const hash = crypto.createHash('sha1');
    for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
    return hash.digest('hex');
}

/**
 * Replace every OPFS file of `minBytes` or more in profile `dir` with a hard link
 * to the blob its sha1 names (AC-11). Run it only on a profile no browser has
 * open. A file that is already a link (nlink > 1) is skipped, so a second pass
 * costs a stat per file.
 *
 * The first profile to bring a content links its own file in as the blob; every
 * later one gets the blob linked in under a temporary name that is renamed over
 * its file, so the file is never missing for a moment.
 *
 * A profile a browser has open (`isProfileLive`) is not touched: logged, and
 * the result says `live: true`.
 *
 * An existing blob is trusted only after its content hashes to its name, once
 * per blob per process (`verifiedBlobs`); a blob that does not is refused, and
 * the file keeps its own bytes.
 *
 * Returns `{ scanned, linked, bytesLinked, alreadyLinked, failed, live }`.
 */
export async function dedupeProfile(dir, { blobsDir = config.blobsDir, minBytes = MiB, log = console.log } = {}) {
    const result = { scanned: 0, linked: 0, bytesLinked: 0, alreadyLinked: 0, failed: 0, live: false };
    if (isProfileLive(dir)) {
        result.live = true;
        log(`  dedupe: ${dir} is open in a browser; not deduped`);
        return result;
    }
    const fileSystem = path.join(dir, 'Default', 'File System');
    const files = [];
    for (const origin of readdir(fileSystem)) {
        if (origin.isDirectory()) files.push(...filesUnder(path.join(fileSystem, origin.name, 't')));
    }
    let blobsReady = false;
    for (const file of files) {
        const stat = fs.lstatSync(file);
        if (stat.size < minBytes) continue;
        result.scanned++;
        if (stat.nlink > 1) {
            result.alreadyLinked++;
            continue;
        }
        const swap = `${file}.dedupe-swap`;
        try {
            if (!blobsReady) {
                fs.mkdirSync(blobsDir, { recursive: true });
                blobsReady = true;
            }
            const sha = await sha1Of(file);
            const blob = path.join(blobsDir, sha);
            let created = false;
            if (!fs.existsSync(blob)) {
                try {
                    fs.linkSync(file, blob);
                    created = true;
                    // Its content is the file's, which was just hashed.
                    verifiedBlobs.add(path.resolve(blob));
                } catch (error) {
                    // Another lane linked the same content first: use its blob.
                    // ceiling: this EEXIST race has no unit test (it needs two
                    // writers between the existsSync and the linkSync); the
                    // verification below still checks the other lane's blob.
                    if (error.code !== 'EEXIST') throw error;
                }
            }
            if (!created) {
                const blobSize = fs.statSync(blob).size;
                if (blobSize !== stat.size) {
                    // Same name, different size: the blob was written through, which
                    // must never happen. Do not spread it.
                    throw new Error(`blob ${blob} is ${blobSize} bytes, the file ${stat.size}`);
                }
                if (!verifiedBlobs.has(path.resolve(blob))) {
                    const blobSha = await sha1Of(blob);
                    if (blobSha !== sha) {
                        // Same size, other bytes: written through in place. Do not spread it.
                        throw new Error(`blob ${blob} hashes to ${blobSha}, not to its name`);
                    }
                    verifiedBlobs.add(path.resolve(blob));
                }
                fs.rmSync(swap, { force: true });
                fs.linkSync(blob, swap);
                fs.renameSync(swap, file);
            }
            result.linked++;
            result.bytesLinked += stat.size;
        } catch (error) {
            result.failed++;
            log(`  dedupe: ${file}: ${String(error.message).slice(0, 200)}`);
            try {
                // A link made under the swap name whose rename then failed.
                fs.rmSync(swap, { force: true });
            } catch (cleanupError) {
                log(`  dedupe: could not delete the swap file ${swap}: ${String(cleanupError.message).slice(0, 160)}`);
            }
            // ceiling: the EXDEV stop has no unit test (it needs a second volume);
            // checked by hand only through the message it logs.
            if (error.code === 'EXDEV') {
                log(`  dedupe: ${blobsDir} is on another volume than ${dir}; hard links cannot cross it`);
                break;
            }
        }
    }
    log(`  dedupe: ${dir}: ${result.linked} file(s) linked (${(result.bytesLinked / MiB).toFixed(1)} MB),`
        + ` ${result.alreadyLinked} already linked` + (result.failed ? `, ${result.failed} failed` : ''));
    return result;
}

/**
 * Delete every blob no profile links to any more (nlink 1), AC-14. Only files
 * named like a blob are touched. `mode` as in pruneStores; in `dry` mode
 * `deleted` counts what would have gone.
 */
export function gcBlobs({ blobsDir = config.blobsDir, mode = config.prune, log = console.log } = {}) {
    const result = { deleted: 0, bytes: 0, failed: 0 };
    if (mode === 'off') return result;
    const dry = mode === 'dry';
    for (const entry of readdir(blobsDir)) {
        if (!entry.isFile() || !BLOB_NAME.test(entry.name)) continue;
        const blob = path.join(blobsDir, entry.name);
        const stat = fs.lstatSync(blob);
        if (stat.nlink !== 1) continue;
        if (!dry) {
            try {
                fs.rmSync(blob);
            } catch (error) {
                result.failed++;
                log(`  gc: could not delete ${blob}: ${String(error.message).slice(0, 160)}`);
                continue;
            }
        }
        result.deleted++;
        result.bytes += stat.size;
    }
    log(`  gc${dry ? ' (dry)' : ''}: ${result.deleted} unlinked blob(s), ${gb(result.bytes)}`
        + (dry ? ' would be deleted' : ' deleted') + (result.failed ? `, ${result.failed} failed` : ''));
    return result;
}
