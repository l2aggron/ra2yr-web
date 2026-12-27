
import { test, expect } from 'bun:test';
import { sampleBeams } from './magnetron.mjs';

test('beam observations include every tick in a burst and restore update', async () => {
    const game = { currentTick: 0, update() { return ++this.currentTick; } };
    const original = game.update;
    const sample = sampleBeams(() => ({ t: game.currentTick, waves: [{ phase: 64 - game.currentTick }] }),
        game, 3, 0, 100);
    for (let tick = 1; tick <= 3; tick++) expect(game.update()).toBe(tick);
    expect((await sample).map(row => row.phase)).toEqual([64, 63, 62, 61]);
    expect(game.update).toBe(original);
});
