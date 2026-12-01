// Two seeded profiles share one copy of the OPFS bundle, and a page write
// through a shared file stays private to its profile.
//
// e2e/lib/profileStore.mjs replaces every OPFS file of 1 MiB or more with a hard
// link to a sha1-named blob, so the 721 MB seed is on disk once however many
// profiles hold it. That is only sound if nothing writes THROUGH a link: the game
// writes OPFS with `createWritable`, and the dedupe rests on Chromium committing
// such a write by renaming a swap file over the original, which breaks the link
// instead of changing the shared bytes. Nobody had watched that happen, so this
// scenario does, on the real browser:
//
//   AC-9   a profile holds the OPFS of one origin (`File System/Origins`)
//   AC-10  the HTTP disk cache stays under 10 MB after a full seed
//   AC-11  a second seeded profile adds under 0.15 GB once deduped
//   AC-13  a profile of hard-linked files boots with the seed writing nothing
//   AC-12  a page write into a linked file leaves the blob and the other
//          profile's copy as they were
//   AC-7/8, AC-11 (lock guard)  while a browser holds A open, its lock is on
//          disk, the dedupe leaves A alone and a dry prune aimed at A's store
//          lists neither A nor the store
//
// Atomic and `boot: 'self'`: it opens and closes each browser itself, on scratch
// profiles `dedupe-probe-a` / `dedupe-probe-b` and a scratch blob dir
// `dedupe-probe-blobs` beside the profile store (a sibling, on the same volume,
// inside no store) -- never the real blob store -- and deletes all three at the end. It declares no `profiles`, so the runner does not dedupe them
// into the real store either. No match is started, so the game speed does not
// apply; nothing is recorded, the numbers are the evidence.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pageUrl, config as e2eConfig } from '../lib/config.mjs';
import { closeContext, toMenu } from '../lib/browser.mjs';
import { profileDir, dedupeProfile, pruneStores } from '../lib/profileStore.mjs';

export const description =
    'Two seeded profiles share one OPFS copy through hard links, and a page write breaks the link instead of the blob';

export const boot = 'self';

const PROFILE_A = 'dedupe-probe-a';
const PROFILE_B = 'dedupe-probe-b';
const BLOBS = 'dedupe-probe-blobs';
const MARK = 'DEDUPE-PROBE-AC12';

const settle = (ms) => new Promise((done) => setTimeout(done, ms));
const SETTLE_MS = 2500;
const MB = 1024 * 1024;
const DAY = 24 * 3_600_000;

const mb = (bytes) => (bytes / MB).toFixed(1);

/** Every regular file under `dir`, with a bigint stat (Windows file ids pass 2^53). */
function walk(dir, out = []) {
    let entries;
    try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (error) {
        if (error.code === 'ENOENT') return out; // a profile without this subtree
        throw error;
    }
    for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full, out);
        else if (entry.isFile()) out.push({ path: full, stat: fs.statSync(full, { bigint: true }) });
    }
    return out;
}

const bytesUnder = (dir) => walk(dir).reduce((sum, file) => sum + Number(file.stat.size), 0);

const sha1 = (file) => crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');

/** The origins `Default/File System/Origins` (a leveldb) names, e.g. `http_127.0.0.1_4060`. */
function originsOf(profile) {
    const dir = path.join(profile, 'Default', 'File System', 'Origins');
    const names = new Set();
    for (const file of walk(dir)) {
        if (/^LOG/.test(path.basename(file.path))) continue;
        const text = fs.readFileSync(file.path).toString('latin1');
        for (const match of text.matchAll(/ORIGIN:([\w.-]+)/g)) names.add(match[1]);
    }
    return [...names];
}

/** The OPFS files of a profile, on disk. */
const opfsFiles = (profile) => walk(path.join(profile, 'Default', 'File System'))
    .filter((file) => /[\\/]t[\\/]/.test(file.path));

/**
 * The scratch blob dir: beside the profile store, not in it -- a dir inside the
 * store in use would be one more entry for the prune to judge -- and on the same
 * volume, since hard links cannot cross one.
 */
const scratchBlobsDir = () => path.join(path.dirname(e2eConfig.profilesDir), BLOBS);

/** Delete the scratch profiles and blob dir; every path is a fixed name. */
function cleanUp(log) {
    for (const dir of [profileDir(PROFILE_A), profileDir(PROFILE_B), scratchBlobsDir()]) {
        if (!fs.existsSync(dir)) continue;
        try {
            fs.rmSync(dir, { recursive: true, force: true });
        } catch (error) {
            log(`  (could not delete the scratch dir ${dir}: ${error.message})`);
        }
    }
}

/** The browser lock at the top of profile `dir`, or null (`lockfile` on Windows, `SingletonLock` on posix). */
function lockOf(dir) {
    for (const name of ['lockfile', 'SingletonLock']) {
        try {
            fs.lstatSync(path.join(dir, name));
            return name;
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
        }
    }
    return null;
}

/**
 * The lock guard against the real browser: called while A is open. A dedupe of
 * A, and two dry prunes aimed at A's store alone 30 days from now -- one where
 * rule A would delete the whole store, one where only rule B applies. Without the
 * guard both would list A; `mode: 'dry'` and the explicit `stores` keep every
 * call off anything but A's own store, and off deleting.
 */
async function liveGuard(dirA, blobsDir, log) {
    const lock = lockOf(dirA);
    const dedupe = await dedupeProfile(dirA, { blobsDir, log });
    const dry = {
        now: Date.now() + 30 * DAY,
        mode: 'dry',
        worktrees: new Set(),
        storeInUse: path.join(path.dirname(e2eConfig.profilesDir), 'dedupe-probe-no-store'),
        keepProfiles: [],
        log,
    };
    const store = e2eConfig.profilesDir;
    const ruleA = pruneStores({ ...dry, stores: [{ path: store, slug: 'dedupe-probe-live' }] });
    const ruleB = pruneStores({ ...dry, stores: [{ path: store, slug: null }] });
    const listed = (result) => result.deleted.map((entry) => entry.path)
        .filter((p) => p === store || p === dirA);
    return { lock, dedupe, ruleA, ruleB, listedA: listed(ruleA), listedB: listed(ruleB) };
}

/** Launch `profile`, walk it to the main menu, and report what the seed did. */
async function bootToMenu(launch, log, profile) {
    const { context, page } = await launch({ profile, record: false });
    const seeded = [];
    page.on('console', (message) => {
        const text = message.text();
        if (/\[iosSeed\] Seeded/.test(text)) seeded.push(text);
    });
    let menu = null;
    let menuError = null;
    try {
        menu = await toMenu(page);
    } catch (error) {
        menuError = error;
        log(`  (${profile} did not reach the menu: ${String(error.message).slice(0, 200)})`);
    }
    const seed = await page.evaluate(() => window.__ra2seed ?? null).catch(() => null);
    return { context, page, seeded, seed, menu, menuError };
}

async function closeAndSettle(context, log) {
    await closeContext(context, { log });
    await settle(SETTLE_MS);
}

export async function run({ launch, expect, table, section, log }) {
    cleanUp(log);
    const dirA = profileDir(PROFILE_A);
    const dirB = profileDir(PROFILE_B);
    const blobsDir = scratchBlobsDir();
    try {
        // --- A: a cold seed, the lock guard while it is open, then dedupe --------
        section('profile A - seed to the menu, check the lock guard while open, close, dedupe');
        const a = await bootToMenu(launch, log, PROFILE_A);
        let guard = null;
        try {
            guard = await liveGuard(dirA, blobsDir, log);
        } catch (error) {
            log(`  (the lock-guard check failed: ${String(error?.stack ?? error).slice(0, 300)})`);
        }
        await closeAndSettle(a.context, log);
        const lockAfterClose = lockOf(dirA);
        log(`  A: ${a.seeded[a.seeded.length - 1] ?? '(no seed line)'}`);
        const dedupeA = await dedupeProfile(dirA, { blobsDir, log });

        // --- B: the same seed, measured before and after its dedupe --------------
        section('profile B - seed to the menu, close, measure, dedupe');
        const b = await bootToMenu(launch, log, PROFILE_B);
        await closeAndSettle(b.context, log);
        log(`  B: ${b.seeded[b.seeded.length - 1] ?? '(no seed line)'}`);
        const cacheB = bytesUnder(path.join(dirB, 'Default', 'Cache'));
        const origins = originsOf(dirB);
        const totalB = bytesUnder(dirB);
        const dedupeB = await dedupeProfile(dirB, { blobsDir, log });
        // What B costs on disk now: its files whose inode A and the blobs do not
        // already hold, each inode counted once.
        const known = new Set([...walk(dirA), ...walk(blobsDir)].map((file) => file.stat.ino));
        let uniqueB = 0;
        for (const file of walk(dirB)) {
            if (known.has(file.stat.ino)) continue;
            known.add(file.stat.ino);
            uniqueB += Number(file.stat.size);
        }
        table('  the two profiles', [
            { profile: 'A', linked: dedupeA.linked, linkedMb: +mb(dedupeA.bytesLinked) },
            { profile: 'B', linked: dedupeB.linked, linkedMb: +mb(dedupeB.bytesLinked) },
        ], ['profile', 'linked', 'linkedMb']);
        log(`  B: ${mb(totalB)} MB apparent, ${mb(uniqueB)} MB of it unique after dedupe;`
            + ` Default/Cache ${mb(cacheB)} MB; origins ${origins.join(', ') || '(none)'}`);

        // --- the file AC-12 writes into, located on disk before the write ---------
        const manifest = await (await fetch(pageUrl('gameres/manifest.json'))).json();
        const sizes = new Map();
        for (const file of manifest.files) sizes.set(file.size, (sizes.get(file.size) ?? 0) + 1);
        // One whose size no other file shares, so its disk copy is found by size;
        // a music track rather than a mix the menu may hold open, and not the menu theme.
        const target = manifest.files
            .filter((file) => file.size >= MB && sizes.get(file.size) === 1
                && /^music\//.test(file.path) && !/opt/i.test(file.path))
            .sort((x, y) => x.size - y.size)[0];
        const bySize = (files) => files.filter((file) => Number(file.stat.size) === target.size);
        const [aCopy] = bySize(opfsFiles(dirA));
        const [bBefore] = bySize(opfsFiles(dirB));
        const blobName = [...fs.readdirSync(blobsDir)]
            .find((name) => fs.statSync(path.join(blobsDir, name), { bigint: true }).ino === aCopy?.stat.ino);
        const blob = blobName ? path.join(blobsDir, blobName) : null;
        const blobNlinkBefore = blob ? fs.statSync(blob).nlink : 0;
        const blobShaBefore = blob ? sha1(blob) : null;
        log(`  AC-12 target: ${target.path} (${target.size} bytes); blob ${blobName ?? '(none)'}`
            + ` nlink ${blobNlinkBefore}; B's copy shares it: ${bBefore?.stat.ino === aCopy?.stat.ino}`);

        // --- AC-13: B boots on its linked files; AC-12: a page write into one -----
        section('profile B again - boot on hard-linked files, then write into one');
        const again = await bootToMenu(launch, log, PROFILE_B);
        const seedLine = again.seeded[again.seeded.length - 1] ?? null;
        const written = seedLine ? Number(/(\d+) written/.exec(seedLine)?.[1]) : null;
        log(`  B again: ${seedLine ?? '(no seed line)'}; menu: ${(again.menu ?? '').slice(0, 60)}`);
        let wrote = null;
        try {
            wrote = await again.page.evaluate(async ({ file, mark }) => {
                let dir = await navigator.storage.getDirectory();
                const parts = file.split('/');
                const name = parts.pop();
                for (const part of parts) dir = await dir.getDirectoryHandle(part);
                const handle = await dir.getFileHandle(name);
                const writable = await handle.createWritable({ keepExistingData: true });
                await writable.write({ type: 'write', position: 0, data: new TextEncoder().encode(mark) });
                await writable.close();
                const after = await handle.getFile();
                return {
                    size: after.size,
                    head: new TextDecoder().decode(await after.slice(0, mark.length).arrayBuffer()),
                };
            }, { file: target.path, mark: MARK });
        } catch (error) {
            log(`  (the OPFS write failed: ${String(error.message).slice(0, 200)})`);
        }
        await closeAndSettle(again.context, log);

        const bAfter = bySize(opfsFiles(dirB));
        const bWritten = bAfter.find((file) => fs.readFileSync(file.path).subarray(0, MARK.length).toString() === MARK);
        const blobShaAfter = blob ? sha1(blob) : null;
        const aShaAfter = aCopy ? sha1(aCopy.path) : null;
        const blobNlinkAfter = blob ? fs.statSync(blob).nlink : 0;
        table('  AC-12: before and after the write', [
            { what: 'blob sha1', before: blobShaBefore, after: blobShaAfter },
            { what: "A's copy sha1", before: blobShaBefore, after: aShaAfter },
            { what: 'blob nlink', before: blobNlinkBefore, after: blobNlinkAfter },
            { what: "B's file nlink", before: bBefore ? Number(bBefore.stat.nlink) : null,
                after: bWritten ? Number(bWritten.stat.nlink) : null },
        ], ['what', 'before', 'after']);

        section('expectations');
        expect(!!guard?.lock,
            'AC-7/AC-8/AC-11 guard setup: while the browser holds A open, its top-level lock is on disk',
            `lock ${guard?.lock ?? 'none'} while open; ${lockAfterClose ?? 'none'} after close`);
        expect(!lockAfterClose,
            'AC-7/AC-8/AC-11 guard setup: the lock is gone once the browser closed',
            `lock after close: ${lockAfterClose ?? 'none'}`);
        expect(guard?.dedupe.live === true && guard?.dedupe.linked === 0,
            'AC-11 guard: a dedupe of the open profile A links no file',
            guard ? `live ${guard.dedupe.live}, linked ${guard.dedupe.linked}` : 'no guard check');
        expect(!!guard && guard.listedA.length === 0 && guard.ruleA.live.length === 1,
            'AC-7 guard: a dry prune (30 days on, no worktree) does not list the store holding open A',
            guard ? `listed ${guard.listedA.join(', ') || 'nothing'}; kept as live ${guard.ruleA.live.join(', ') || 'nothing'}` : 'no guard check');
        expect(!!guard && guard.listedB.length === 0 && guard.ruleB.live.includes(dirA),
            'AC-8 guard: a dry prune (30 days on) does not list the open profile A',
            guard ? `listed ${guard.listedB.join(', ') || 'nothing'}; kept as live ${guard.ruleB.live.join(', ') || 'nothing'}` : 'no guard check');
        expect(origins.length === 1 && origins[0] === `http_${e2eConfig.host}_${e2eConfig.port}`,
            'AC-9: the profile holds the OPFS of exactly one origin, the run\'s own',
            `File System/Origins names ${origins.join(', ') || 'nothing'}`);
        expect(cacheB < 10 * MB,
            'AC-10: the HTTP disk cache stays under 10 MB after a full seed',
            `Default/Cache ${mb(cacheB)} MB`);
        expect(dedupeA.linked > 0 && dedupeB.linked === dedupeA.linked,
            'AC-11: every big OPFS file of both profiles was linked to a blob',
            `A ${dedupeA.linked} file(s) / ${mb(dedupeA.bytesLinked)} MB, B ${dedupeB.linked} / ${mb(dedupeB.bytesLinked)} MB`);
        expect(uniqueB < 0.15 * 1024 * MB,
            'AC-11: the second seeded profile adds under 0.15 GB of unique bytes',
            `${mb(uniqueB)} MB unique of ${mb(totalB)} MB apparent`);
        expect(written === 0,
            'AC-13: a profile of hard-linked OPFS files boots with the seed writing no file',
            seedLine ?? 'no "[iosSeed] Seeded" line');
        expect(!again.menuError && again.menu !== null,
            'AC-13: and the shell reaches the main menu',
            again.menuError ? String(again.menuError.message).slice(0, 120) : again.menu?.slice(0, 60));
        expect(!!blob && bBefore?.stat.ino === aCopy?.stat.ino && blobNlinkBefore === 3,
            'AC-12 setup: before the write, B\'s file, A\'s copy and the blob are one inode',
            `blob nlink ${blobNlinkBefore}`);
        expect(wrote?.head === MARK && wrote?.size === target.size,
            'AC-12 setup: the page wrote into the file through createWritable',
            wrote ? `head "${wrote.head}", ${wrote.size} bytes` : 'no write');
        expect(!!blobShaBefore && blobShaAfter === blobShaBefore && blobShaAfter === blobName,
            'AC-12: the blob keeps its bytes',
            `sha1 ${blobShaBefore} -> ${blobShaAfter}`);
        expect(!!aShaAfter && aShaAfter === blobName,
            "AC-12: the other profile's copy keeps its bytes",
            `A's copy sha1 ${aShaAfter}`);
        expect(!!bWritten && Number(bWritten.stat.nlink) === 1 && blobNlinkAfter === 2,
            "AC-12: B's written file is no longer a link; the blob lost exactly B's link",
            `B nlink ${bWritten ? Number(bWritten.stat.nlink) : 'no written file found'}, blob nlink ${blobNlinkAfter}`);
    } finally {
        cleanUp(log);
    }
}
