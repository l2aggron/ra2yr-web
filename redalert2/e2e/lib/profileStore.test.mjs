// Profile rotation and OPFS dedupe (profileStore.mjs) on fake trees: each test
// builds the layout a real run leaves behind -- lane stores, Chromium profiles
// with backdated top-level files, OPFS files under `Default/File System/*/t/` --
// in a temp dir whose name says it is test data, and removes it afterwards.
import { test, expect, beforeEach, afterEach } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { profileDir, pruneStores, dedupeProfile, gcBlobs } from './profileStore.mjs';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);
const MiB = 1024 * 1024;

let root;
const quiet = () => {};

beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'dedupe-probe-profileStore-'));
});
afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
});

/** Set a path's mtime to `NOW - ageMs`. */
function age(file, ageMs) {
    const at = new Date(NOW - ageMs);
    fs.utimesSync(file, at, at);
}

/** A Chromium-shaped profile whose last use was `ageMs` before NOW. */
function makeProfile(store, name, ageMs, { prefsAgeMs = ageMs } = {}) {
    const dir = path.join(store, name);
    fs.mkdirSync(path.join(dir, 'Default'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'Local State'), '{}');
    fs.writeFileSync(path.join(dir, 'Default', 'Preferences'), '{}');
    fs.writeFileSync(path.join(dir, 'Default', 'History'), 'x');
    age(path.join(dir, 'Local State'), ageMs);
    age(path.join(dir, 'Default', 'Preferences'), prefsAgeMs);
    // A file deeper down that is NEWER than the last use: it must not count
    // (Chromium touches its caches without that meaning anyone used the profile).
    age(path.join(dir, 'Default', 'History'), 0);
    return dir;
}

function layout() {
    const mainE2e = path.join(root, 'main', 'redalert2', 'e2e');
    const stateRoot = path.join(root, 'wt');
    fs.mkdirSync(mainE2e, { recursive: true });
    fs.mkdirSync(path.join(stateRoot, 'tmp'), { recursive: true });
    return { mainE2e, stateRoot };
}

const prune = (opts) => pruneStores({ now: NOW, log: quiet, mode: 'on', worktrees: new Set(), ...opts });

test('AC-9: a profile directory carries the dev-server port', () => {
    expect(profileDir('shared', { profilesDir: 'X', port: 4060 })).toBe(path.join('X', 'shared-4060'));
    expect(profileDir('shared', { profilesDir: 'X', port: 4181 })).toBe(path.join('X', 'shared-4181'));
    expect(profileDir('shared', { profilesDir: 'X', port: 4060 }))
        .not.toBe(profileDir('shared', { profilesDir: 'X', port: 4181 }));
});

test('AC-7: a stale lane store with no worktree goes; worktree, fresh and in-use stores stay', () => {
    const { mainE2e, stateRoot } = layout();
    const stale = path.join(mainE2e, '.profiles-gone');
    const withWorktree = path.join(mainE2e, '.profiles-wt');
    const fresh = path.join(mainE2e, '.profiles-fresh');
    const inUse = path.join(mainE2e, '.profiles-inuse');
    makeProfile(stale, 'shared-4060', 3 * DAY);
    makeProfile(withWorktree, 'shared-4060', 3 * DAY);
    makeProfile(fresh, 'shared-4060', 3 * DAY);
    makeProfile(fresh, 'other-4060', 1 * HOUR);
    makeProfile(inUse, 'shared-4060', 3 * DAY);
    // A lane store from e2e-run.py: only `profiles` goes, the recordings stay.
    const laneProfiles = path.join(stateRoot, 'tmp', 'old-lane', 'profiles');
    makeProfile(laneProfiles, 'shared-4250', 3 * DAY);
    fs.mkdirSync(path.join(stateRoot, 'tmp', 'old-lane', 'out'));
    fs.writeFileSync(path.join(stateRoot, 'tmp', 'old-lane', 'out', 'clip.webm'), 'v');

    const result = prune({
        mainE2eDir: mainE2e, currentE2eDir: mainE2e, stateRoot,
        storeInUse: inUse, keepProfiles: [], worktrees: new Set(['wt']),
    });

    expect(fs.existsSync(stale)).toBe(false);
    expect(fs.existsSync(laneProfiles)).toBe(false);
    expect(fs.existsSync(path.join(stateRoot, 'tmp', 'old-lane', 'out', 'clip.webm'))).toBe(true);
    expect(fs.existsSync(withWorktree)).toBe(true);
    expect(fs.existsSync(fresh)).toBe(true);
    expect(fs.existsSync(inUse)).toBe(true);
    expect(result.deleted.map((entry) => entry.path).sort()).toEqual([laneProfiles, stale].sort());
});

test('AC-7: the `.profiles` store is never deleted whole, however idle', () => {
    const { mainE2e, stateRoot } = layout();
    const store = path.join(mainE2e, '.profiles');
    makeProfile(store, 'shared-4060', 30 * DAY);
    prune({ mainE2eDir: mainE2e, currentE2eDir: mainE2e, stateRoot, storeInUse: path.join(root, 'elsewhere'), keepProfiles: [] });
    expect(fs.existsSync(store)).toBe(true);
    // Rule B still applies inside it.
    expect(fs.existsSync(path.join(store, 'shared-4060'))).toBe(false);
});

test('AC-7: no worktree list (git failed) deletes no whole store', () => {
    const { mainE2e, stateRoot } = layout();
    const stale = path.join(mainE2e, '.profiles-gone');
    makeProfile(stale, 'shared-4060', 3 * DAY);
    prune({ mainE2eDir: mainE2e, currentE2eDir: mainE2e, stateRoot, storeInUse: root, keepProfiles: [], worktrees: null });
    expect(fs.existsSync(stale)).toBe(true);
});

test('AC-7: a store holding something that is not a browser profile is left alone', () => {
    const { mainE2e, stateRoot } = layout();
    const odd = path.join(mainE2e, '.profiles-odd');
    makeProfile(odd, 'shared-4060', 3 * DAY);
    fs.writeFileSync(path.join(odd, 'notes.txt'), 'mine');
    age(path.join(odd, 'notes.txt'), 3 * DAY);
    prune({ mainE2eDir: mainE2e, currentE2eDir: mainE2e, stateRoot, storeInUse: root, keepProfiles: [] });
    expect(fs.existsSync(path.join(odd, 'notes.txt'))).toBe(true);
});

test('AC-8: a profile idle for 7 days goes, in any store, except the one this run uses', () => {
    const { mainE2e, stateRoot } = layout();
    const inUse = path.join(mainE2e, '.profiles');
    const kept = makeProfile(inUse, 'shared-4060', 8 * DAY);
    const stale = makeProfile(inUse, 'shared-4181', 8 * DAY);
    const recent = makeProfile(inUse, 'probe-4060', 6 * DAY);
    // Local State old, but Chromium rewrote Default/Preferences on exit yesterday.
    const prefsFresh = makeProfile(inUse, 'zoom-4060', 8 * DAY, { prefsAgeMs: 1 * DAY });
    // A store kept whole by its worktree still loses its idle profiles.
    const laneStore = path.join(mainE2e, '.profiles-wt');
    const laneStale = makeProfile(laneStore, 'shared-4060', 8 * DAY);
    const laneFresh = makeProfile(laneStore, 'shared-4061', 1 * HOUR);

    prune({
        mainE2eDir: mainE2e, currentE2eDir: mainE2e, stateRoot,
        storeInUse: inUse, keepProfiles: [kept], worktrees: new Set(['wt']),
    });

    expect(fs.existsSync(kept)).toBe(true);
    expect(fs.existsSync(stale)).toBe(false);
    expect(fs.existsSync(recent)).toBe(true);
    expect(fs.existsSync(prefsFresh)).toBe(true);
    expect(fs.existsSync(laneStale)).toBe(false);
    expect(fs.existsSync(laneFresh)).toBe(true);
});

test('AC-7: the worktree match ignores case (worktree `Foo` keeps `.profiles-foo`)', () => {
    const { mainE2e, stateRoot } = layout();
    const store = path.join(mainE2e, '.profiles-foo');
    makeProfile(store, 'shared-4060', 3 * DAY);
    const result = prune({
        mainE2eDir: mainE2e, currentE2eDir: mainE2e, stateRoot,
        storeInUse: root, keepProfiles: [], worktrees: new Set(['Foo']),
    });
    expect(fs.existsSync(store)).toBe(true);
    expect(result.deleted).toEqual([]);
});

/** Put a browser lock at the top of `profile`, as old as the profile itself. */
function lock(profile, ageMs) {
    const file = path.join(profile, 'lockfile');
    fs.writeFileSync(file, '');
    age(file, ageMs);
}

test('AC-8: a stale profile a browser holds open (top-level lockfile) is kept by rule B', () => {
    const { mainE2e, stateRoot } = layout();
    const store = path.join(mainE2e, '.profiles');
    const open = makeProfile(store, 'shared-4181', 8 * DAY);
    lock(open, 8 * DAY);
    const closed = makeProfile(store, 'probe-4181', 8 * DAY);
    const result = prune({ mainE2eDir: mainE2e, currentE2eDir: mainE2e, stateRoot, storeInUse: store, keepProfiles: [] });
    expect(fs.existsSync(open)).toBe(true);
    expect(fs.existsSync(closed)).toBe(false);
    expect(result.deleted.map((entry) => entry.path)).toEqual([closed]);
    expect(result.live).toEqual([open]);
});

test('AC-7: a stale lane store with one profile open in a browser is kept by rule A', () => {
    const { mainE2e, stateRoot } = layout();
    const store = path.join(mainE2e, '.profiles-gone');
    const open = makeProfile(store, 'shared-4060', 3 * DAY);
    lock(open, 3 * DAY);
    const closed = makeProfile(store, 'other-4060', 3 * DAY);
    const result = prune({ mainE2eDir: mainE2e, currentE2eDir: mainE2e, stateRoot, storeInUse: root, keepProfiles: [] });
    expect(fs.existsSync(open)).toBe(true);
    expect(fs.existsSync(closed)).toBe(true);
    expect(result.deleted).toEqual([]);
    expect(result.live).toEqual([store]);
});

/**
 * A store outside every root -- one stale profile holding `Default/keep.txt` --
 * that a junction will point at. Nothing a prune does may reach the file.
 */
function outsideStore() {
    const store = path.join(root, 'outside-store');
    const profile = makeProfile(store, 'shared-4060', 30 * DAY);
    const keep = path.join(profile, 'Default', 'keep.txt');
    fs.writeFileSync(keep, 'not yours');
    return { store, profile, keep };
}

const under = (deleted, dir) => deleted.some((entry) => entry.path === dir || entry.path.startsWith(dir + path.sep));

test('AC-8: a junction inside a stale profile keeps the profile and its target', () => {
    const { mainE2e, stateRoot } = layout();
    const { profile: target, keep } = outsideStore();
    const store = path.join(mainE2e, '.profiles');
    const profile = makeProfile(store, 'shared-4181', 8 * DAY);
    fs.symlinkSync(target, path.join(profile, 'Default', 'link'), 'junction');
    const result = prune({ mainE2eDir: mainE2e, currentE2eDir: mainE2e, stateRoot, storeInUse: store, keepProfiles: [] });
    expect(fs.existsSync(keep)).toBe(true);
    expect(under(result.deleted, profile)).toBe(false);
});

test('AC-7: a `.profiles-x` junction in the e2e dir is not a store', () => {
    const { mainE2e, stateRoot } = layout();
    const { store: target, keep } = outsideStore();
    const link = path.join(mainE2e, '.profiles-x');
    fs.symlinkSync(target, link, 'junction');
    const result = prune({ mainE2eDir: mainE2e, currentE2eDir: mainE2e, stateRoot, storeInUse: root, keepProfiles: [] });
    expect(fs.existsSync(keep)).toBe(true);
    expect(under(result.deleted, link)).toBe(false);
});

test('AC-7: a junction at `tmp/<slug>/profiles` is not a lane store', () => {
    const { mainE2e, stateRoot } = layout();
    const { store: target, keep } = outsideStore();
    const link = path.join(stateRoot, 'tmp', 'old-lane', 'profiles');
    fs.mkdirSync(path.dirname(link), { recursive: true });
    fs.symlinkSync(target, link, 'junction');
    const result = prune({ mainE2eDir: mainE2e, currentE2eDir: mainE2e, stateRoot, storeInUse: root, keepProfiles: [] });
    expect(fs.existsSync(keep)).toBe(true);
    expect(under(result.deleted, link)).toBe(false);
});

test('E2E_PRUNE=dry reports what it would delete and deletes nothing', () => {
    const { mainE2e, stateRoot } = layout();
    const stale = path.join(mainE2e, '.profiles-gone');
    makeProfile(stale, 'shared-4060', 3 * DAY);
    const inUse = path.join(mainE2e, '.profiles');
    const old = makeProfile(inUse, 'shared-4181', 8 * DAY);
    const lines = [];
    const result = prune({
        mainE2eDir: mainE2e, currentE2eDir: mainE2e, stateRoot,
        storeInUse: inUse, keepProfiles: [], mode: 'dry', log: (line) => lines.push(line),
    });
    expect(fs.existsSync(stale)).toBe(true);
    expect(fs.existsSync(old)).toBe(true);
    expect(result.deleted.map((entry) => entry.path).sort()).toEqual([old, stale].sort());
    expect(lines.some((line) => /would delete/.test(line) && line.includes(stale))).toBe(true);
    expect(lines.some((line) => /total/.test(line))).toBe(true);
});

test('E2E_PRUNE=off neither deletes nor lists', () => {
    const { mainE2e, stateRoot } = layout();
    const stale = path.join(mainE2e, '.profiles-gone');
    makeProfile(stale, 'shared-4060', 3 * DAY);
    const result = prune({ mainE2eDir: mainE2e, currentE2eDir: mainE2e, stateRoot, storeInUse: root, keepProfiles: [], mode: 'off' });
    expect(fs.existsSync(stale)).toBe(true);
    expect(result.deleted).toEqual([]);
});

/** A profile with one OPFS file `big` (>= 1 MiB) and one small one. */
function opfsProfile(store, name, big) {
    const dir = path.join(store, name);
    const t = path.join(dir, 'Default', 'File System', '000', 't', '00');
    fs.mkdirSync(t, { recursive: true });
    fs.writeFileSync(path.join(t, '00000001'), big);
    fs.writeFileSync(path.join(t, '00000002'), 'small file');
    return { dir, bigFile: path.join(t, '00000001'), smallFile: path.join(t, '00000002') };
}

test('AC-11: identical OPFS files in two profiles become hard links to one sha1-named blob', async () => {
    const store = path.join(root, '.profiles');
    const blobsDir = path.join(root, '.opfs-blobs');
    const big = crypto.randomBytes(2 * MiB);
    const sha = crypto.createHash('sha1').update(big).digest('hex');
    const a = opfsProfile(store, 'a-4060', big);
    const b = opfsProfile(store, 'b-4060', big);

    const first = await dedupeProfile(a.dir, { blobsDir, log: quiet });
    const second = await dedupeProfile(b.dir, { blobsDir, log: quiet });
    expect(first.linked).toBe(1);
    expect(second.linked).toBe(1);
    expect(second.bytesLinked).toBe(2 * MiB);

    const blob = path.join(blobsDir, sha);
    expect(fs.statSync(blob).nlink).toBe(3);
    expect(fs.statSync(a.bigFile).nlink).toBe(3);
    expect(fs.statSync(b.bigFile).nlink).toBe(3);
    // bigint: Windows file ids pass 2^53, where two Numbers can compare equal by rounding.
    const ino = (p) => fs.statSync(p, { bigint: true }).ino;
    expect(ino(a.bigFile)).toBe(ino(blob));
    expect(ino(b.bigFile)).toBe(ino(blob));
    expect(fs.readFileSync(b.bigFile).equals(big)).toBe(true);
    // Under 1 MiB: not worth a blob, left as it was.
    expect(fs.statSync(a.smallFile).nlink).toBe(1);
    expect(fs.readdirSync(blobsDir)).toEqual([sha]);
    // No swap file left behind next to the OPFS file.
    expect(fs.readdirSync(path.dirname(b.bigFile)).sort()).toEqual(['00000001', '00000002']);

    // A second pass finds everything already linked.
    const again = await dedupeProfile(b.dir, { blobsDir, log: quiet });
    expect(again.linked).toBe(0);
    expect(again.alreadyLinked).toBe(1);
    expect(fs.statSync(blob).nlink).toBe(3);
});

test('AC-11: a profile a browser holds open (top-level lockfile) is not deduped', async () => {
    const blobsDir = path.join(root, '.opfs-blobs');
    const a = opfsProfile(path.join(root, '.profiles'), 'a-4060', crypto.randomBytes(2 * MiB));
    fs.writeFileSync(path.join(a.dir, 'lockfile'), '');
    const result = await dedupeProfile(a.dir, { blobsDir, log: quiet });
    expect(result.live).toBe(true);
    expect(result.linked).toBe(0);
    expect(fs.statSync(a.bigFile).nlink).toBe(1);
    expect(fs.existsSync(blobsDir)).toBe(false);
});

/** A blob named by `big`'s sha1 holding `bytes` instead, and a profile with `big`. */
async function badBlob(bytes, big) {
    const blobsDir = path.join(root, '.opfs-blobs');
    fs.mkdirSync(blobsDir);
    const blob = path.join(blobsDir, crypto.createHash('sha1').update(big).digest('hex'));
    fs.writeFileSync(blob, bytes);
    const a = opfsProfile(path.join(root, '.profiles'), 'a-4060', big);
    const result = await dedupeProfile(a.dir, { blobsDir, log: quiet });
    return { blob, a, result };
}

/** The refusal: nothing linked, the file keeps its own bytes, no swap left beside it. */
function expectRefused({ blob, a, result }, big) {
    expect(result.failed).toBe(1);
    expect(result.linked).toBe(0);
    expect(fs.readFileSync(a.bigFile).equals(big)).toBe(true);
    expect(fs.statSync(a.bigFile).nlink).toBe(1);
    expect(fs.statSync(blob).nlink).toBe(1);
    expect(fs.readdirSync(path.dirname(a.bigFile)).sort()).toEqual(['00000001', '00000002']);
}

test('AC-11: a blob whose bytes no longer hash to its name (same size) is not spread', async () => {
    const big = crypto.randomBytes(2 * MiB);
    const corrupt = Buffer.from(big);
    corrupt[0] ^= 0xff;
    expectRefused(await badBlob(corrupt, big), big);
});

test('AC-11: a blob of another size than the file under the same name is not spread', async () => {
    const big = crypto.randomBytes(2 * MiB);
    expectRefused(await badBlob(crypto.randomBytes(2 * MiB + 1), big), big);
});

test('AC-11: a profile with no OPFS is a no-op', async () => {
    const dir = makeProfile(path.join(root, '.profiles'), 'bare-4060', 0);
    const result = await dedupeProfile(dir, { blobsDir: path.join(root, '.opfs-blobs'), log: quiet });
    expect(result.linked).toBe(0);
});

test('AC-14: a blob no profile links to is deleted; linked blobs and foreign files stay', () => {
    const blobsDir = path.join(root, '.opfs-blobs');
    fs.mkdirSync(blobsDir);
    const orphan = path.join(blobsDir, 'a'.repeat(40));
    const linked = path.join(blobsDir, 'b'.repeat(40));
    const foreign = path.join(blobsDir, 'README');
    fs.writeFileSync(orphan, 'x');
    fs.writeFileSync(linked, 'y');
    fs.writeFileSync(foreign, 'z');
    fs.linkSync(linked, path.join(root, 'profile-copy'));

    const result = gcBlobs({ blobsDir, mode: 'on', log: quiet });
    expect(fs.existsSync(orphan)).toBe(false);
    expect(fs.existsSync(linked)).toBe(true);
    expect(fs.existsSync(foreign)).toBe(true);
    expect(result.deleted).toBe(1);
});

test('AC-14: dry and off modes keep every blob', () => {
    const blobsDir = path.join(root, '.opfs-blobs');
    fs.mkdirSync(blobsDir);
    const orphan = path.join(blobsDir, 'c'.repeat(40));
    fs.writeFileSync(orphan, 'x');
    expect(gcBlobs({ blobsDir, mode: 'dry', log: quiet }).deleted).toBe(1);
    expect(gcBlobs({ blobsDir, mode: 'off', log: quiet }).deleted).toBe(0);
    expect(fs.existsSync(orphan)).toBe(true);
});

test('AC-14: a missing blob store is not an error', () => {
    expect(gcBlobs({ blobsDir: path.join(root, 'none', '.opfs-blobs'), mode: 'on', log: quiet }).deleted).toBe(0);
});
