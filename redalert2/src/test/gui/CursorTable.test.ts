import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { PointerType } from '@/engine/type/PointerType';

// Task yr-superweapon-cursors, SPEC-CUR-2/3/5: the PointerType enum is not a
// list of names, it is retail's cursor block table. This test reads that table
// out of the retail binary and pins the enum to it, so a renumbering or a
// missing block boundary fails here instead of animating one cursor into the
// next one's art.
//
// The table is `MouseCursor MouseClass_Cursors[86]` at VA 0x82D028
// (`struct MouseCursor` = {Frame, Count, Interval, MiniFrame, MiniCount, HotX,
// HotY}, 28 bytes; the reader is MouseClass::SetCursor 0x5BDC80). ImageBase is
// 0x400000 and .data's RVA equals its file offset, so the record array starts
// at file offset 0x42D028. Index is MouseCursorType; the Action -> cursor
// mapping is the table in kflow/specs/cursors.md.
const TABLE_OFFSET = 0x42D028;
const RECORD_BYTES = 28;
const RECORD_COUNT = 86;

/**
 * The retail exe lives under the MAIN checkout's kflow/sources (a cache the
 * worktrees do not carry), so it is resolved through git's common dir the way
 * e2e/lib/config.mjs resolves the shared recording directory.
 */
function retailExePath(): string | null {
    const relative = 'kflow/sources/gamemd-decompile/cache/gamemd.exe';
    try {
        const commonDir = execFileSync('git',
            ['rev-parse', '--path-format=absolute', '--git-common-dir'],
            { cwd: import.meta.dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
        const candidate = path.join(path.dirname(commonDir), relative);
        if (existsSync(candidate)) return candidate;
    } catch (error) {
        // No git, or not a checkout: fall through to the repo-relative guess and
        // let the skip below say the exe was not found, rather than failing on
        // an environment question.
        console.warn(`[CursorTable] git could not locate the main worktree: ${(error as Error).message}`);
    }
    const guess = path.resolve(import.meta.dir, '../../../..', relative);
    return existsSync(guess) ? guess : null;
}

const exePath = retailExePath();

interface CursorRecord {
    frame: number;
    count: number;
    interval: number;
    miniFrame: number;
    miniCount: number;
    hotX: number;
    hotY: number;
}

function readTable(file: string): CursorRecord[] {
    const bytes = readFileSync(file);
    const rows: CursorRecord[] = [];
    for (let index = 0; index < RECORD_COUNT; index++) {
        const at = TABLE_OFFSET + index * RECORD_BYTES;
        const field = (n: number) => bytes.readInt32LE(at + n * 4);
        rows.push({
            frame: field(0), count: field(1), interval: field(2),
            miniFrame: field(3), miniCount: field(4), hotX: field(5), hotY: field(6),
        });
    }
    return rows;
}

/** Frames in YR's mouse.sha, which Pointer.setPointerType falls back to for the
 *  last block (`?? this.sprite.getFrameCount()`). */
const SHEET_FRAMES = 517;

/** Pointer.setPointerType's own rule: a block ends one before the next member. */
function blockLength(type: PointerType): number {
    const next = Object.keys(PointerType).map(Number)
        .filter((value) => !Number.isNaN(value) && value > type)
        .sort((a, b) => a - b)[0] ?? SHEET_FRAMES;
    return next - type;
}

/** MouseCursorType index -> the PointerType member that block belongs to. */
const SUPERWEAPON_ROWS: [string, number, PointerType][] = [
    ['LightningStorm', 0x32, PointerType.Storm],
    ['Nuke', 0x35, PointerType.Nuke],
    ['IronCurtain', 0x39, PointerType.Iron],
    ['Chronosphere', 0x3A, PointerType.Chrono],
    ['ParaDrop', 0x2F, PointerType.Para],
    ['ForceShield', 0x4F, PointerType.ForceShield],
    ['NoForceShield', 0x50, PointerType.NoForceShield],
    ['GeneticMutator', 0x51, PointerType.GeneticMutator],
    ['AirStrike', 0x52, PointerType.AirStrike],
    ['PsychicDominator', 0x53, PointerType.PsychicDominator],
    ['PsychicReveal', 0x54, PointerType.PsychicReveal],
    ['SpyPlane', 0x55, PointerType.SpyPlane],
];

/** MouseCursorType index -> the PointerType member naming its MiniFrame. */
const MINI_ROWS: [string, number, PointerType][] = [
    ['SpyPlane', 0x55, PointerType.SpyPlaneMini],
    ['Nuke', 0x35, PointerType.NukeMini],
    ['LightningStorm', 0x32, PointerType.StormMini],
    ['PsychicReveal', 0x54, PointerType.PsychicRevealMini],
    ['PsychicDominator', 0x53, PointerType.PsychicDominatorMini],
];

// Read at module scope, not inside the describe: `describe.skipIf` skips the
// TESTS, it still runs the callback that declares them (measured -- pointing
// the path at a missing file gave "TypeError: path must be a string", 0 tests,
// 1 error, instead of a skip), so the read has to be the one thing the skip
// condition already guards.
const rows: CursorRecord[] = exePath ? readTable(exePath) : [];

describe.skipIf(!exePath)('retail MouseCursor table vs PointerType', () => {

    test('the table is 86 well-formed records at 0x42D028', () => {
        expect(rows).toHaveLength(RECORD_COUNT);
        expect(rows[0]).toEqual({ frame: 0, count: 1, interval: 0, miniFrame: 1, miniCount: 1, hotX: 0, hotY: 0 });
        // Every frame index is inside YR's 517-frame mouse.sha, and the mini
        // flag is either a frame in it or the -1 "no mini" sentinel.
        for (const row of rows) {
            expect(row.frame).toBeGreaterThanOrEqual(0);
            expect(row.frame + row.count).toBeLessThanOrEqual(SHEET_FRAMES);
            expect(row.miniFrame === -1 || (row.miniFrame >= 0 && row.miniFrame < SHEET_FRAMES)).toBe(true);
        }
    });

    test.each(SUPERWEAPON_ROWS)('%s (index %d): Frame is the PointerType member', (name, index, type) => {
        expect(rows[index].frame).toBe(type);
    });

    test.each(SUPERWEAPON_ROWS)('%s (index %d): Count is the block length the enum implies', (name, index, type) => {
        expect(rows[index].count).toBe(blockLength(type));
    });

    test.each(MINI_ROWS)('%s (index %d): MiniFrame is the *Mini enum member', (name, index, type) => {
        expect(rows[index].miniFrame).toBe(type);
    });

    test('the five minimap frames 512..516 are one frame each', () => {
        // 512..516 are MiniFrames only -- no row of the table starts there --
        // so their "count" is the enum block each occupies, one frame apiece.
        for (const [, , type] of MINI_ROWS) {
            expect(blockLength(type)).toBe(1);
        }
        expect(MINI_ROWS.map(([, , type]) => type as number).sort((a, b) => a - b))
            .toEqual([512, 513, 514, 515, 516]);
        expect(rows.filter((row) => row.frame >= 512)).toHaveLength(0);
    });

    test('the seven YR blocks, plus Storm and Nuke, animate at Interval 4', () => {
        const animated = ['LightningStorm', 'Nuke', 'ForceShield', 'NoForceShield',
            'GeneticMutator', 'AirStrike', 'PsychicDominator', 'PsychicReveal', 'SpyPlane'];
        for (const [name, index] of SUPERWEAPON_ROWS.filter(([n]) => animated.includes(n))) {
            expect({ name, interval: rows[index].interval }).toEqual({ name, interval: 4 });
            expect(rows[index].count).toBeGreaterThan(1);
        }
    });

    // Correction to kflow/specs/cursors.md, which claims Interval is 4 for
    // EVERY animated cursor: 19 of the 86 rows have Count > 1 and Interval 0,
    // among them IronCurtain, Chronosphere and ParaDrop. Interval is only ever
    // 0 or 4, and a row with Interval 4 always has Count > 1.
    test('Interval is only ever 0 or 4, and 19 multi-frame rows carry 0', () => {
        expect(new Set(rows.map((row) => row.interval))).toEqual(new Set([0, 4]));
        expect(rows.filter((row) => row.interval === 4).every((row) => row.count > 1)).toBe(true);
        expect(rows.filter((row) => row.count > 1 && row.interval === 0)).toHaveLength(19);
        for (const name of ['IronCurtain', 'Chronosphere', 'ParaDrop']) {
            const found = SUPERWEAPON_ROWS.find(([n]) => n === name)!;
            expect({ name, interval: rows[found[1]].interval }).toEqual({ name, interval: 0 });
        }
    });

    test('every superweapon cursor is hotspotted at the frame centre (12345)', () => {
        for (const [name, index] of SUPERWEAPON_ROWS) {
            expect({ name, hot: [rows[index].hotX, rows[index].hotY] })
                .toEqual({ name, hot: [12345, 12345] });
        }
    });
});
