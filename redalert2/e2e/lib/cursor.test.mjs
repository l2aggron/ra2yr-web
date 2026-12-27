import { describe, expect, test } from 'bun:test';
import { offPhase } from './cursor.mjs';

/** A loop of 10 frames from 319, sampled every 16 ms, with the samples inside `stall` lost. */
const sampled = ({ interval = 64, stall = [0, 0], phase = 30 } = {}) => {
    const rows = [];
    for (let ms = 0; ms <= 2000; ms += 16) {
        if (ms > stall[0] && ms < stall[1]) continue;
        rows.push({ t: ms / 1000, frame: 319 + Math.floor((ms + phase) / interval) % 10 });
    }
    return rows;
};

describe('offPhase', () => {
    test('a steady loop has no sample out of place, whatever its phase', () => {
        for (const phase of [0, 1, 30, 63]) expect(offPhase(sampled({ phase }), 319, 10, 64)).toEqual([]);
    });
    test('a stall loses samples, not the phase', () => {
        expect(offPhase(sampled({ stall: [500, 1300] }), 319, 10, 64)).toEqual([]);
    });
    test('the sample taken before the late update is accepted', () => {
        const rows = sampled({ stall: [500, 900] });
        const late = rows.findIndex((row) => row.t > 0.5);
        rows[late].frame = rows[late - 1].frame;
        expect(offPhase(rows, 319, 10, 64)).toEqual([]);
    });
    test('another speed, a restart and a skipped frame are out of place', () => {
        expect(offPhase(sampled({ interval: 70 }), 319, 10, 64).length).toBeGreaterThan(0);
        const restarted = sampled().map((row) => row.t > 1 ? { ...row, frame: 319 + Math.floor((row.t * 1000 - 1000) / 64) % 10 } : row);
        expect(offPhase(restarted, 319, 10, 64).length).toBeGreaterThan(0);
        const nine = sampled().map((row, i) => ({ ...row, frame: 319 + Math.floor((i * 16 + 30) / 64) % 9 }));
        expect(offPhase(nine, 319, 10, 64).length).toBeGreaterThan(0);
    });
});
