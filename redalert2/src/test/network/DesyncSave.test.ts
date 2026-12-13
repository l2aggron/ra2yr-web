import { describe, expect, spyOn, test } from 'bun:test';
import { foldGameParts } from '@/game/HashParts';
import { saveDesyncReport } from '@/network/desync/DesyncSave';
import { buildDesyncReport, desyncReportFileName } from '@/network/desync/DesyncReport';

// Task desync-report, AC-21..24: what the game screen does when onDesync fires.

const parts = { lastRandom: 0, nextObjectId: 1, objects: [], players: [], alliances: 0, traits: [] };
const report = buildDesyncReport({
    gameId: 'g', buildId: 'b', localPlayer: 'alice', remotePeerId: 'pb', tick: 90, stopTick: 110,
    localHash: foldGameParts(parts), remoteHash: 1, checkpointParts: parts, state: null, turns: [],
});
const desync = { tick: 90, peerId: 'pb', localHash: 1, remoteHash: 2, report };

describe('saveDesyncReport', () => {
    test('AC-21/22: writes the report file and returns the message with its path', async () => {
        const writes: Array<{ name: string; text: string }> = [];
        const message = await saveDesyncReport(desync, async (name, text) => { writes.push({ name, text }); });
        const file = desyncReportFileName(report);
        expect(writes.length).toBe(1);
        expect(writes[0].name).toBe(file);
        expect(JSON.parse(writes[0].text).tick).toBe(90);
        expect(message).toBe(`Desync at tick 90. Report: desync/${file}`);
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
