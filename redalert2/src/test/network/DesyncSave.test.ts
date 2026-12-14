import { describe, expect, spyOn, test } from 'bun:test';
import { Engine } from '@/engine/Engine';
import { writeDesyncReport } from '@/network/desync/DesyncStorage';
import { foldGameParts } from '@/game/HashParts';
import { saveDesyncReport } from '@/network/desync/DesyncSave';
import { buildDesyncReport, DESYNC_REPORT_VERSION, desyncReportFileName, parseDesyncReport } from '@/network/desync/DesyncReport';

// Task desync-report, AC-21..24: what the game screen does when onDesync fires.

const parts = { lastRandom: 0, nextObjectId: 1, game: 0, triggers: 0, objects: [], limbo: [], players: [], alliances: 0, traits: [] };
const report = buildDesyncReport({
    gameId: 'g', buildId: 'b', localPlayer: 'alice', remotePeerId: 'pb', tick: 90, stopTick: 110,
    localHash: foldGameParts(parts), remoteHash: 1, checkpointParts: parts, state: null, turns: [],
});
const desync = { tick: 90, peerId: 'pb', localHash: 1, remoteHash: 2, report };

describe('saveDesyncReport', () => {
    test('AC-21/22: writes the report file and returns the message with its path', async () => {
        const writes: Array<{ name: string; text: string }> = [];
        const message = await saveDesyncReport(desync, async (name, text) => { writes.push({ name, text }); return `mods/ra2/desync/${name}`; });
        const file = desyncReportFileName(report);
        expect(writes.length).toBe(1);
        expect(writes[0].name).toBe(file);
        expect(JSON.parse(writes[0].text).tick).toBe(90);
        expect(message).toBe(`Desync at tick 90. Report: mods/ra2/desync/${file}`);
    });

    test('review 2: a report whose file name cannot be made still resolves with the message', async () => {
        const error = spyOn(console, 'error').mockImplementation(() => {});
        try {
            const odd = { ...desync, report: { ...report, tick: 1.5 } };
            const message = await saveDesyncReport(odd, async (name) => name);
            expect(message).toBe('Desync at tick 90. Report not saved');
        } finally {
            error.mockRestore();
        }
    });

    test('AC-23/24: a failing write is logged with context and the message says the report was not saved', async () => {
        const error = spyOn(console, 'error').mockImplementation(() => {});
        try {
            const message = await saveDesyncReport(desync, async () => { throw new Error('disk full'); });
            expect(message).toBe('Desync at tick 90. Report not saved');
            expect(error).toHaveBeenCalledTimes(1);
            expect(String(error.mock.calls[0][0])).toMatch(/^\[desync\]/);
            expect(error.mock.calls[0][1]).toBeInstanceOf(Error);
        } finally {
            error.mockRestore();
        }
    });

    test('a desync without a report ends with the plain message', async () => {
        const message = await saveDesyncReport({ ...desync, report: undefined }, async () => { throw new Error('must not write'); });
        expect(message).toBe('Desync at tick 90');
    });
});

describe('review 1: the write times out', () => {
    test('a writer that never settles ends in Report not saved and logs [GameScreen.desync]', async () => {
        const error = spyOn(console, 'error').mockImplementation(() => {});
        try {
            const started = performance.now();
            const message = await saveDesyncReport(desync, () => new Promise<string>(() => {}), 30);
            expect(message).toBe('Desync at tick 90. Report not saved');
            expect(performance.now() - started).toBeLessThan(2000);
            expect(error).toHaveBeenCalledTimes(1);
            expect(String(error.mock.calls[0][0])).toMatch(/^\[GameScreen\.desync\]/);
        } finally {
            error.mockRestore();
        }
    });

    test('a write that fails after the timeout is logged and does not reject unhandled', async () => {
        const error = spyOn(console, 'error').mockImplementation(() => {});
        try {
            let fail!: (reason: Error) => void;
            const message = await saveDesyncReport(desync, () => new Promise<string>((_, reject) => { fail = reject; }), 10);
            expect(message).toBe('Desync at tick 90. Report not saved');
            fail(new Error('late'));
            await new Promise((resolve) => setTimeout(resolve, 5));
            expect(error.mock.calls.length).toBe(2);
        } finally {
            error.mockRestore();
        }
    });
});

describe('review 1: DesyncStorage', () => {
    function fakeDir(failWrite: boolean) {
        const calls: string[] = [];
        const writable = {
            write: async () => { calls.push('write'); if (failWrite) throw new Error('quota'); },
            close: async () => { calls.push('close'); },
            abort: async () => { calls.push('abort'); },
        };
        const handle = { createWritable: async () => writable };
        const dir = { getFileHandle: async () => handle };
        return { calls, dir };
    }

    test('a failed write aborts the stream, never closes it, and rethrows the original error', async () => {
        const { calls, dir } = fakeDir(true);
        const spy = spyOn(Engine, 'getDesyncDir').mockResolvedValue({ handle: dir, path: 'mods/ra2/desync' } as any);
        try {
            await expect(writeDesyncReport('r.json', 'x')).rejects.toThrow('quota');
            expect(calls).toEqual(['write', 'abort']);
        } finally {
            spy.mockRestore();
        }
    });

    test('a good write closes the stream and returns the relative path with the mod prefix', async () => {
        const { calls, dir } = fakeDir(false);
        const spy = spyOn(Engine, 'getDesyncDir').mockResolvedValue({ handle: dir, path: 'mods/ra2/desync' } as any);
        try {
            expect(await writeDesyncReport('r.json', 'x')).toBe('mods/ra2/desync/r.json');
            expect(calls).toEqual(['write', 'close']);
        } finally {
            spy.mockRestore();
        }
    });

    test('an abort error is logged with context and the write error still comes out', async () => {
        const error = spyOn(console, 'error').mockImplementation(() => {});
        const { dir } = fakeDir(true);
        (dir as any).getFileHandle = async () => ({ createWritable: async () => ({ write: async () => { throw new Error('quota'); }, abort: async () => { throw new Error('abort failed'); } }) });
        const spy = spyOn(Engine, 'getDesyncDir').mockResolvedValue({ handle: dir, path: 'desync' } as any);
        try {
            await expect(writeDesyncReport('r.json', 'x')).rejects.toThrow('quota');
            expect(String(error.mock.calls[0][0])).toMatch(/^\[desync\]/);
        } finally {
            spy.mockRestore();
            error.mockRestore();
        }
    });
});

describe('8.2c-3 AC-19: the report format of row 8.2c-3', () => {
    const fullParts = {
        lastRandom: 0.5, nextObjectId: 3, game: 0, triggers: 0,
        objects: [{ id: 1, type: 'Projectile', name: 'Cannon', owner: null, position: [1, 2, 3], fields: 77, traits: [] }],
        limbo: [],
        players: [{ name: 'alice', credits: 10.25, enemyIndex: -1, anger: [], fields: 88, production: 99, traits: [] }],
        alliances: 0, traits: [],
    };
    const fullState = {
        game: {}, triggers: {},
        objects: [{ id: 1, owner: null, fields: { speed: 30, fuse: null }, traits: {} }],
        limbo: [],
        players: [{ name: 'alice', credits: 10.25, fields: { score: 5 }, production: { queues: [{ items: [{ progress: 0.5 }] }] }, traits: {} }],
        traits: {},
    };
    const full = buildDesyncReport({
        gameId: 'g', buildId: 'b', localPlayer: 'alice', remotePeerId: 'pb', tick: 90, stopTick: 110,
        localHash: foldGameParts(fullParts as any), remoteHash: 1, checkpointParts: fullParts as any, state: fullState, turns: [],
    });

    test('a report with the owner, fields and production members round-trips through JSON', () => {
        expect(parseDesyncReport(JSON.parse(JSON.stringify(full)))).toEqual(full);
    });

    test('a version-1 report is rejected by the version check', () => {
        expect(() => parseDesyncReport({ ...JSON.parse(JSON.stringify(full)), version: 1 })).toThrow('version');
    });

    test('a report whose object parts lack fields is rejected', () => {
        const raw = JSON.parse(JSON.stringify(full));
        delete raw.checkpointParts.objects[0].fields;
        expect(() => parseDesyncReport(raw)).toThrow('fields');
    });
});

describe('8.2c-4 AC-13: the report format of row 8.2c-4', () => {
    const gameParts = {
        lastRandom: 0.5, nextObjectId: 3, game: 101, triggers: 102,
        objects: [],
        limbo: [{ id: 4, type: 'Infantry', name: 'E1', owner: 'alice', position: [1, 2, 3], fields: 77, traits: [{ name: 'HealthTrait', hash: 125 }] }],
        players: [], alliances: 0, traits: [],
    };
    const gameState = {
        game: { countdownTimer: { ticks: 75, running: false }, afterTick: [{ kind: 'projectile-aim', subject: 9 }] },
        triggers: {
            instances: [{ id: '01000000', disabled: false, finished: false, attached: [0, 1], eventHouse: null, timer: { start: 0, duration: 0 }, mask: 0, conditions: [{ condition: 'RandomDelayCondition', elapsedTicks: 3, timerTicks: -1 }] }],
            globalVariables: [{ id: '3', value: true }], localVariables: [], pendingEvents: [64],
        },
        objects: [],
        limbo: [{ id: 4, owner: 'alice', fields: { stance: 0 }, traits: { HealthTrait: { hitPoints: 125 } } }],
        players: [], traits: {},
    };
    const v3 = buildDesyncReport({
        gameId: 'g', buildId: 'b', localPlayer: 'alice', remotePeerId: 'pb', tick: 90, stopTick: 110,
        localHash: foldGameParts(gameParts as any), remoteHash: 1, checkpointParts: gameParts as any, state: gameState, turns: [],
    });

    test('a version-3 report with the game, triggers and limbo members round-trips through JSON', () => {
        expect(DESYNC_REPORT_VERSION).toBe(3);
        expect(v3.version).toBe(3);
        const parsed = parseDesyncReport(JSON.parse(JSON.stringify(v3)));
        expect(parsed).toEqual(v3);
        expect(parsed.checkpointParts!.limbo[0].traits[0]).toEqual({ name: 'HealthTrait', hash: 125 });
        expect((parsed.state as any).triggers.instances[0].conditions[0].timerTicks).toBe(-1);
    });

    test('a version-2 report is rejected by the version check', () => {
        expect(() => parseDesyncReport({ ...JSON.parse(JSON.stringify(v3)), version: 2 })).toThrow('version');
    });

    test('a report whose parts lack the game, triggers or limbo member is rejected, naming it', () => {
        for (const member of ['game', 'triggers', 'limbo']) {
            const raw = JSON.parse(JSON.stringify(v3));
            delete raw.checkpointParts[member];
            expect(() => parseDesyncReport(raw)).toThrow(member);
        }
        const raw = JSON.parse(JSON.stringify(v3));
        delete raw.state.limbo;
        expect(() => parseDesyncReport(raw)).toThrow('limbo');
    });
});
