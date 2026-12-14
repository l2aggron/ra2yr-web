import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { GameHashParts } from '@/game/HashParts';
import { foldGameParts } from '@/game/HashParts';
import { describeDesyncDiff, diffDesyncReports } from '@/network/desync/DesyncDiff';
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
        game: 21,
        triggers: 22,
        objects: [
            { id: 1, type: 'Building', name: 'GACNST', owner: 'alice', position: [10, 20, 0], fields: 11, traits: [{ name: 'HealthTrait', hash: hitPoints }, { name: 'RadarTrait', hash: 0 }] },
            { id: 2, type: 'Vehicle', name: 'MTNK', owner: 'bob', position: [30, 40, 0], fields: 12, traits: [{ name: 'HealthTrait', hash: 300 }] },
        ],
        limbo: [
            { id: 3, type: 'Infantry', name: 'E1', owner: 'alice', position: [10, 20, 0], fields: 15, traits: [{ name: 'HealthTrait', hash: 50 }] },
        ],
        players: [{ name: 'alice', credits: 100, enemyIndex: -1, anger: [0], fields: 13, production: 14, traits: [] }],
        alliances: 5,
        traits: [{ name: 'SomeGameTrait', hash: 3 }],
    };
}

function makeState(hitPoints = 1000) {
    return {
        game: { countdownTimer: { ticks: 0, running: false }, afterTick: [{ kind: 'projectile-aim', subject: 2 }] },
        triggers: {
            instances: [{
                id: '01000000', disabled: false, finished: false, attached: [0], eventHouse: 0, timer: { start: 0, duration: 0 }, mask: 0,
                conditions: [{ condition: 'ElapsedTimeCondition', elapsedTicks: 4 }],
            }],
            globalVariables: [{ id: '3', value: true }],
            localVariables: [],
            pendingEvents: [3],
        },
        objects: [
            { id: 1, owner: 'alice', fields: { buildStatus: 1 }, traits: { HealthTrait: { hitPoints } } },
            { id: 2, owner: 'bob', fields: { speed: 30 }, traits: { HealthTrait: { hitPoints: 300 } } },
        ],
        limbo: [{ id: 3, owner: 'alice', fields: { stance: 0 }, traits: { HealthTrait: { hitPoints: 50 } } }],
        players: [{
            name: 'alice', credits: 100, fields: { score: 5 },
            production: { buildSpeedModifier: 1, queues: [{ type: 2, status: 1, maxSize: 5, currentSize: 1, items: [{ name: 'E1', progress: 0.5 }] }] },
            traits: {},
        }],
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

    test('8.2c-3 AC-12 shape: an owner differing names the object and the field owner', () => {
        const partsB = makeParts();
        partsB.objects[1].owner = 'carol';
        const diff = diffDesyncReports(makeReport(), makeReport({ checkpointParts: partsB }));
        expect(diff).toEqual({
            kind: 'state', member: 'objects',
            object: { id: 2, type: 'Vehicle', name: 'MTNK', owner: 'bob' },
            player: null, trait: null, field: 'owner', a: 'bob', b: 'carol',
        });
    });

    test('8.2c-3 AC-13: one production item progress differing names the player and the production path', () => {
        const partsB = makeParts();
        partsB.players[0].production = 15;
        const stateB = makeState();
        stateB.players[0].production.queues[0].items[0].progress = 0.75;
        const diff = diffDesyncReports(makeReport(), makeReport({ checkpointParts: partsB, state: stateB }));
        expect(diff).toEqual({
            kind: 'state', member: 'players', object: null, player: 'alice', trait: null,
            field: 'production.queues[0].items[0].progress', a: 0.5, b: 0.75,
        });
    });

    test('8.2c-3: one player field differing names the player and fields.<key>', () => {
        const partsB = makeParts();
        partsB.players[0].fields = 16;
        const stateB = makeState();
        stateB.players[0].fields.score = 6;
        const diff = diffDesyncReports(makeReport(), makeReport({ checkpointParts: partsB, state: stateB }));
        expect(diff).toMatchObject({ kind: 'state', member: 'players', player: 'alice', field: 'fields.score', a: 5, b: 6 });
    });

    test('8.2c-3 AC-14: one projectile field differing names the object and fields.<key>', () => {
        const partsB = makeParts();
        partsB.objects[1] = { ...partsB.objects[1], type: 'Projectile', name: 'Cannon', owner: null, fields: 17 };
        const partsA = makeParts();
        partsA.objects[1] = { ...partsA.objects[1], type: 'Projectile', name: 'Cannon', owner: null };
        const stateB = makeState();
        stateB.objects[1].fields = { speed: 31 };
        const diff = diffDesyncReports(makeReport({ checkpointParts: partsA }), makeReport({ checkpointParts: partsB, state: stateB }));
        expect(diff).toEqual({
            kind: 'state', member: 'objects',
            object: { id: 2, type: 'Projectile', name: 'Cannon', owner: null },
            player: null, trait: null, field: 'fields.speed', a: 30, b: 31,
        });
    });

    test('8.2c-3: a fields hash differing without a state names the field fields', () => {
        const partsB = makeParts();
        partsB.objects[0].fields = 18;
        const diff = diffDesyncReports(makeReport({ state: null }), makeReport({ checkpointParts: partsB, state: null }));
        expect(diff).toMatchObject({ kind: 'state', member: 'objects', field: 'fields' });
        expect((diff as any).object.id).toBe(1);
    });

    test('8.2c-4 AC-11: one condition elapsedTicks differing names the member triggers and a path ending in elapsedTicks', () => {
        const partsB = makeParts();
        partsB.triggers = 23;
        const stateB = makeState();
        stateB.triggers.instances[0].conditions[0].elapsedTicks = 5;
        const diff = diffDesyncReports(makeReport(), makeReport({ checkpointParts: partsB, state: stateB }));
        expect(diff).toEqual({
            kind: 'state', member: 'triggers', object: null, player: null, trait: null,
            field: 'triggers.instances[0].conditions[0].elapsedTicks', a: 4, b: 5,
        });
    });

    test('8.2c-4 AC-12: one limbo object\'s hit points differing names the member limbo, the object, HealthTrait and hitPoints', () => {
        const partsB = makeParts();
        partsB.limbo[0].traits[0].hash = 49;
        const stateB = makeState();
        stateB.limbo[0].traits.HealthTrait.hitPoints = 49;
        const diff = diffDesyncReports(makeReport(), makeReport({ checkpointParts: partsB, state: stateB }));
        expect(diff).toEqual({
            kind: 'state', member: 'limbo',
            object: { id: 3, type: 'Infantry', name: 'E1', owner: 'alice' },
            player: null, trait: 'HealthTrait', field: 'hitPoints', a: 50, b: 49,
        });
    });

    test('8.2c-4: one game field differing names the member game and the field path, before an object difference', () => {
        const partsB = makeParts(999);
        partsB.game = 24;
        const stateB = makeState(999);
        stateB.game.countdownTimer.ticks = 75;
        const diff = diffDesyncReports(makeReport(), makeReport({ checkpointParts: partsB, state: stateB }));
        expect(diff).toEqual({
            kind: 'state', member: 'game', object: null, player: null, trait: null,
            field: 'game.countdownTimer.ticks', a: 0, b: 75,
        });
    });

    test('8.2c-4: the triggers member comes before the objects, and without a state it names the member alone', () => {
        const partsB = makeParts(999);
        partsB.triggers = 25;
        const diff = diffDesyncReports(makeReport({ state: null }), makeReport({ checkpointParts: partsB, state: null }));
        expect(diff).toMatchObject({ kind: 'state', member: 'triggers', field: 'triggers' });
    });

    test('8.2c-4: a limbo count differing names the member limbo and the field count', () => {
        const partsB = makeParts();
        partsB.limbo = [];
        const diff = diffDesyncReports(makeReport(), makeReport({ checkpointParts: partsB }));
        expect(diff).toMatchObject({ kind: 'state', member: 'limbo', field: 'count', a: 1, b: 0 });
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

    test('review 2: rejects a control character in a string value of the state tree', () => {
    for (const bad of ['\u009b2J', '\u001b[31m']) {
        const report = makeReport() as any;
        report.state.objects[0].traits.HealthTrait.hitPoints = bad;
        expect(() => parseDesyncReport(JSON.parse(JSON.stringify(report)))).toThrow(/control character/);
    }
});

test('review 3: a report the game writes always parses: long strings, control characters, big turns', () => {
    const report = makeReport({
        state: { game: {}, triggers: {}, objects: [{ id: 1, owner: null, fields: {}, traits: { NoteTrait: { text: 'line1\nline2\u009b', long: 'x'.repeat(10_000) } } }], limbo: [], players: [], traits: { 'k\u0001': 1 } } as any,
        turns: [{ tick: 5, batches: [{ peer: 'alice', data: 'ab'.repeat(5000) }], drops: [] }],
    });
    const parsed = parseDesyncReport(JSON.stringify(report));
    expect((parsed.state as any).objects[0].traits.NoteTrait.text).toBe('line1\\u000aline2\\u009b');
    expect((parsed.state as any).objects[0].traits.NoteTrait.long.length).toBe(10_000);
    expect(parsed.turns[0].batches[0].data.length).toBe(10_000);
    expect(Object.keys((parsed.state as any).traits)).toEqual(['k\\u0001']);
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

// Review 1 fix pass: untrusted report strings, keys and names.

describe('review 1: untrusted input', () => {
    const withText = (text: string, from: string, to: string) => {
        expect(text).toContain(from);
        return text.replace(from, to);
    };

    test('a string with a control character is rejected, ESC and C1 included', () => {
        for (const bad of ['\u001b[2J', '\u009b31m', 'a\u0000b', '\u007f']) {
            const report: any = JSON.parse(JSON.stringify(makeReport()));
            report.localPlayer = bad;
            expect(() => parseDesyncReport(report)).toThrow('localPlayer');
        }
    });

    test('a key with a control character is rejected and the message holds no raw control character', () => {
        const text = withText(JSON.stringify(makeReport()), '"hitPoints"', '"hit\\u001b[2JPoints"');
        let message = '';
        try {
            parseDesyncReport(text);
        } catch (error) {
            message = (error as Error).message;
        }
        expect(message).not.toBe('');
        expect(message).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/);
    });

    test('a forbidden key is quoted in the message', () => {
        const text = withText(JSON.stringify(makeReport()), '"hitPoints"', '"__proto__"');
        expect(() => parseDesyncReport(text)).toThrow('"__proto__"');
    });

    test('a tree deeper than the validator reads is rejected, not skipped', () => {
        let deep: any = { leaf: 1 };
        for (let i = 0; i < 40; i++) deep = { n: deep };
        const report: any = JSON.parse(JSON.stringify(makeReport()));
        report.state.traits = { deep };
        expect(() => parseDesyncReport(report)).toThrow(/deep/);
    });

    test('a trait named like an Object.prototype member does not read the prototype', () => {
        const partsA = makeParts();
        const partsB = makeParts();
        partsA.objects[0].traits = [{ name: 'toString', hash: 1 }];
        partsB.objects[0].traits = [{ name: 'toString', hash: 2 }];
        const stateA = makeState();
        stateA.objects[0].traits = { toString: { x: 1 } } as any;
        const stateB = makeState();
        stateB.objects[0].traits = {} as any;
        const diff = diffDesyncReports(makeReport({ checkpointParts: partsA, state: stateA }), makeReport({ checkpointParts: partsB, state: stateB }));
        expect(diff).toMatchObject({ kind: 'state', trait: 'toString', field: '(value)' });
        expect((diff as any).b).toBeUndefined();
    });

    test('a report file name needs a safe integer tick', () => {
        for (const tick of [Number.NaN, 1e21, 1.5, Infinity]) {
            expect(() => desyncReportFileName(makeReport({ tick }))).toThrow('tick');
        }
        expect(desyncReportFileName(makeReport({ tick: 90 }))).toContain('-t90-');
    });
});

describe('review 1: tagged numbers', () => {
    test('NaN, Infinity and -0 of the hash parts survive JSON as tags and come back as numbers', () => {
        const parts = makeParts();
        parts.lastRandom = Number.NaN;
        parts.objects[0].position = [-0, Infinity, -Infinity];
        const report = makeReport({ checkpointParts: parts });
        const text = JSON.stringify(report);
        expect(text).not.toContain('null');
        const back = parseDesyncReport(text).checkpointParts!;
        expect(back.lastRandom).toBeNaN();
        expect(Object.is(back.objects[0].position[0], -0)).toBe(true);
        expect(back.objects[0].position[1]).toBe(Infinity);
        expect(back.objects[0].position[2]).toBe(-Infinity);
    });

    test('a -0 against a +0 position is a difference the diff shows', () => {
        const partsA = makeParts();
        const partsB = makeParts();
        partsA.objects[0].position = [-0, 20, 0];
        partsB.objects[0].position = [0, 20, 0];
        const diff = diffDesyncReports(makeReport({ checkpointParts: partsA }), makeReport({ checkpointParts: partsB }));
        expect(diff).toMatchObject({ kind: 'state', member: 'objects', field: 'position' });
    });

    test('a NaN against a number in lastRandom is a difference; NaN against NaN is none', () => {
        const partsA = makeParts();
        const partsB = makeParts();
        partsA.lastRandom = Number.NaN;
        partsB.lastRandom = Number.NaN;
        expect(diffDesyncReports(makeReport({ checkpointParts: partsA }), makeReport({ checkpointParts: partsB }))).toEqual({ kind: 'none' });
        partsB.lastRandom = 0.5;
        expect(diffDesyncReports(makeReport({ checkpointParts: partsA }), makeReport({ checkpointParts: partsB }))).toMatchObject({ kind: 'state', member: 'lastRandom' });
    });
});

describe('review 1: describeDesyncDiff', () => {
    test('a trait difference without a field prints no undefined values', () => {
        const partsB = makeParts();
        partsB.traits = [{ name: 'SomeGameTrait', hash: 4 }];
        const text = describeDesyncDiff(diffDesyncReports(makeReport(), makeReport({ checkpointParts: partsB })));
        expect(text).toContain('trait SomeGameTrait');
        expect(text).not.toContain('undefined');
    });
});

describe('review 1: scripts/desync-diff.ts size limit', () => {
    test('a file above 64 MiB exits 2 with a message naming the file, before it is read', () => {
        const dir = mkdtempSync(path.join(tmpdir(), 'desync-diff-test-'));
        try {
            const good = path.join(dir, 'good.json');
            const big = path.join(dir, 'huge-report.json');
            writeFileSync(good, JSON.stringify(makeReport()));
            writeFileSync(big, '');
            truncateSync(big, 64 * 1024 * 1024 + 1);
            const repoRoot = path.resolve(import.meta.dir, '../../../..');
            const result = Bun.spawnSync(['bun', 'scripts/desync-diff.ts', good, big], { cwd: repoRoot, stdout: 'pipe', stderr: 'pipe' });
            expect(result.exitCode).toBe(2);
            expect(result.stderr.toString()).toContain('huge-report.json');
            expect(result.stderr.toString()).toContain('64 MiB');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    }, 30_000);
    test('review 2: a file that is not JSON prints no raw control character', () => {
        const dir = mkdtempSync(path.join(tmpdir(), 'desync-diff-test-'));
        try {
            const a = path.join(dir, 'a.json');
            writeFileSync(a, '{"x": \u001b[2J\u009b31m}');
            const repoRoot = path.resolve(import.meta.dir, '../../../..');
            const result = Bun.spawnSync(['bun', 'scripts/desync-diff.ts', a, a], { cwd: repoRoot, stdout: 'pipe', stderr: 'pipe' });
            const err = result.stderr.toString();
            expect(result.exitCode).toBe(2);
            expect(err).toContain('not JSON');
            expect(err).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    }, 30_000);
});
