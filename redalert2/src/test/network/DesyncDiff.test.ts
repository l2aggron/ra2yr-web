import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { GameHashParts } from '@/game/HashParts';
import { foldGameParts } from '@/game/HashParts';
import { diffDesyncReports } from '@/network/desync/DesyncDiff';
import {
    buildDesyncReport,
    desyncReportFileName,
    parseDesyncReport,
    TurnRing,
    type DesyncReport,
    type TurnRecord,
} from '@/network/desync/DesyncReport';

// Task desync-report (yr-port 8.2b): the report one peer saves and the diff of two reports
// (kflow/specs/netplay-lockstep.md, SPEC-NET-DESYNC-1..).

function makeParts(hitPoints = 1000): GameHashParts {
    return {
        lastRandom: 0.25,
        nextObjectId: 7,
        objects: [
            { id: 1, type: 'Building', name: 'GACNST', owner: 'alice', position: [10, 20, 0], traits: [{ name: 'HealthTrait', hash: hitPoints }, { name: 'RadarTrait', hash: 0 }] },
            { id: 2, type: 'Vehicle', name: 'MTNK', owner: 'bob', position: [30, 40, 0], traits: [{ name: 'HealthTrait', hash: 300 }] },
        ],
        players: [{ name: 'alice', credits: 100, enemyIndex: -1, anger: [0], traits: [] }],
        alliances: 5,
        traits: [{ name: 'SomeGameTrait', hash: 3 }],
    };
}

function makeState(hitPoints = 1000) {
    return {
        objects: [
            { id: 1, traits: { HealthTrait: { hitPoints } } },
            { id: 2, traits: { HealthTrait: { hitPoints: 300 } } },
        ],
        players: [{ name: 'alice', credits: 100, traits: {} }],
        traits: {},
    };
}

function makeTurn(tick: number, hex = '00'): TurnRecord {
    return { tick, batches: [{ peer: 'alice', data: hex }], drops: [] };
}

function makeReport(overrides: Partial<Parameters<typeof buildDesyncReport>[0]> = {}): DesyncReport {
    const parts = makeParts();
    return buildDesyncReport({
        gameId: 'game-1', buildId: '1.0+abc', localPlayer: 'alice', remotePeerId: 'pb',
        tick: 90, stopTick: 110, localHash: foldGameParts(parts), remoteHash: 1,
        checkpointParts: parts, state: makeState(), turns: [makeTurn(100), makeTurn(105)],
        ...overrides,
    });
}

describe('diffDesyncReports', () => {
    test('equal reports differ nowhere', () => {
        expect(diffDesyncReports(makeReport(), makeReport())).toEqual({ kind: 'none' });
    });

    test('AC-3/4/5 shape: a trait hash differing names the object, trait and field with both values', () => {
        const b = makeReport({ checkpointParts: makeParts(999), state: makeState(999) });
        expect(diffDesyncReports(makeReport(), b)).toEqual({
            kind: 'state', member: 'objects',
            object: { id: 1, type: 'Building', name: 'GACNST', owner: 'alice' },
            player: null, trait: 'HealthTrait', field: 'hitPoints', a: 1000, b: 999,
        });
    });

    test('AC-7: a differing trait without debugGetState names the object and trait with field null', () => {
        const stateWithout = { ...makeState(), objects: [{ id: 1, traits: {} }, { id: 2, traits: {} }] };
        const a = makeReport({ state: stateWithout });
        const b = makeReport({ checkpointParts: makeParts(999), state: stateWithout });
        const diff = diffDesyncReports(a, b);
        expect(diff).toMatchObject({ kind: 'state', member: 'objects', trait: 'HealthTrait', field: null });
        expect((diff as any).object.id).toBe(1);
    });

    test('the member order of the hash decides which difference comes first', () => {
        const partsB = makeParts(999);
        partsB.lastRandom = 0.5;
        const diff = diffDesyncReports(makeReport(), makeReport({ checkpointParts: partsB }));
        expect(diff).toMatchObject({ kind: 'state', member: 'lastRandom', a: 0.25, b: 0.5 });
    });

    test('AC-8: a differing turn is reported by tick before any state difference', () => {
        const b = makeReport({ checkpointParts: makeParts(999), turns: [makeTurn(100), makeTurn(105, 'ff')] });
        const diff = diffDesyncReports(makeReport(), b);
        expect(diff.kind).toBe('turn');
        expect((diff as any).tick).toBe(105);
    });

    test('rings that aged out differently still compare the ticks both hold', () => {
        const a = makeReport({ turns: [makeTurn(95), makeTurn(100), makeTurn(105)] });
        const b = makeReport({ turns: [makeTurn(100), makeTurn(105)] });
        expect(diffDesyncReports(a, b)).toEqual({ kind: 'none' });
    });

    test('AC-9: different game, build, desync tick or stop tick is incomparable, with the reason', () => {
        const cases: Array<[Partial<Parameters<typeof buildDesyncReport>[0]>, string]> = [
            [{ gameId: 'game-2' }, 'gameId'],
            [{ buildId: '1.0+def' }, 'buildId'],
            [{ tick: 60 }, 'tick'],
            [{ stopTick: 111 }, 'stopTick'],
        ];
        for (const [override, word] of cases) {
            const diff = diffDesyncReports(makeReport(), makeReport(override));
            expect(diff.kind).toBe('incomparable');
            expect((diff as any).reason).toContain(word);
        }
    });

    test('a report without hash parts is incomparable', () => {
        expect(diffDesyncReports(makeReport({ checkpointParts: null }), makeReport()).kind).toBe('incomparable');
    });
});

describe('TurnRing', () => {
    test('AC-14: holds at most 256 turns, dropping the oldest', () => {
        const ring = new TurnRing();
        for (let tick = 0; tick < 300; tick++) ring.push(makeTurn(tick));
        const turns = ring.toArray();
        expect(turns.length).toBe(256);
        expect(turns[0].tick).toBe(44);
        expect(turns[255].tick).toBe(299);
    });

    test('AC-15: holds at most 1 MiB of action bytes, dropping the oldest', () => {
        const ring = new TurnRing();
        const chunk = 'ab'.repeat(100_000); // 100000 bytes
        for (let tick = 0; tick < 20; tick++) ring.push(makeTurn(tick, chunk));
        const turns = ring.toArray();
        expect(ring.byteSize).toBeLessThanOrEqual(1024 * 1024);
        expect(turns.length).toBe(10);
        expect(turns[turns.length - 1].tick).toBe(19);
    });
});

describe('desyncReportFileName', () => {
    test('AC-17: only [A-Za-z0-9_.-], whatever the game id and player name hold', () => {
        const name = desyncReportFileName(makeReport({ gameId: '../../etc/pass wd\u0000é/\\:*', localPlayer: '..\\Игрок<>' }));
        expect(name).toMatch(/^[A-Za-z0-9_.-]+$/);
        expect(name.startsWith('.')).toBe(false);
        expect(name).toContain('90');
        expect(name.endsWith('.json')).toBe(true);
    });
});

describe('parseDesyncReport', () => {
    test('a built report survives JSON unchanged', () => {
        const report = makeReport();
        expect(parseDesyncReport(JSON.parse(JSON.stringify(report)))).toEqual(report);
        expect(parseDesyncReport(JSON.stringify(report))).toEqual(report);
    });

    test('rejects a wrong shape, naming the field', () => {
        const report: any = JSON.parse(JSON.stringify(makeReport()));
        report.tick = 'x';
        expect(() => parseDesyncReport(report)).toThrow('tick');
        expect(() => parseDesyncReport('not json')).toThrow();
        expect(() => parseDesyncReport(null)).toThrow();
    });

    test('rejects __proto__, constructor and prototype keys anywhere, with no pollution', () => {
        for (const key of ['__proto__', 'constructor', 'prototype']) {
            const text = JSON.stringify(makeReport()).replace('"traits":{"HealthTrait":{"hitPoints":1000}}', `"traits":{"HealthTrait":{"${key}":{"polluted":true},"hitPoints":1000}}`);
            expect(text).toContain(key);
            expect(() => parseDesyncReport(text)).toThrow(key);
        }
        expect(({} as any).polluted).toBeUndefined();
    });

    test('rejects an oversized object list', () => {
        const report: any = JSON.parse(JSON.stringify(makeReport()));
        report.turns = Array.from({ length: 5000 }, (_, i) => makeTurn(i));
        expect(() => parseDesyncReport(report)).toThrow('turns');
    });
});

describe('scripts/desync-diff.ts', () => {
    const repoRoot = path.resolve(import.meta.dir, '../../../..');
    function run(args: string[]) {
        return Bun.spawnSync(['bun', 'scripts/desync-diff.ts', ...args], { cwd: repoRoot, stdout: 'pipe', stderr: 'pipe' });
    }

    test('AC-18/19: prints the object, trait and field of a one-field difference and exits 0', () => {
        const dir = mkdtempSync(path.join(tmpdir(), 'desync-diff-test-'));
        try {
            const a = path.join(dir, 'a.json');
            const b = path.join(dir, 'b.json');
            writeFileSync(a, JSON.stringify(makeReport()));
            writeFileSync(b, JSON.stringify(makeReport({ checkpointParts: makeParts(999), state: makeState(999) })));
            const result = run([a, b]);
            const out = result.stdout.toString();
            expect(out).toContain('GACNST');
            expect(out).toContain('HealthTrait');
            expect(out).toContain('hitPoints');
            expect(out).toContain('1000');
            expect(out).toContain('999');
            expect(result.exitCode).toBe(0);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    }, 30_000);

    test('AC-20: an invalid report file exits 2 with a message naming the file', () => {
        const dir = mkdtempSync(path.join(tmpdir(), 'desync-diff-test-'));
        try {
            const a = path.join(dir, 'good.json');
            const bad = path.join(dir, 'bad-report.json');
            writeFileSync(a, JSON.stringify(makeReport()));
            writeFileSync(bad, '{"version":1}');
            const result = run([a, bad]);
            expect(result.exitCode).toBe(2);
            expect(result.stderr.toString()).toContain('bad-report.json');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    }, 30_000);
});
