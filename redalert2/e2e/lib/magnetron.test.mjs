
import { test, expect } from 'bun:test';
import { beamGroups, sampleBeams } from './magnetron.mjs';

test('beam observations include every tick in a burst and restore update', async () => {
    const game = { currentTick: 0, update() { return ++this.currentTick; } };
    const original = game.update;
    const sample = sampleBeams(() => ({ t: game.currentTick, waves: [{ phase: 64 - game.currentTick }] }),
        game, 3, 0, 100);
    for (let tick = 1; tick <= 3; tick++) expect(game.update()).toBe(tick);
    expect((await sample).map(row => row.phase)).toEqual([64, 63, 62, 61]);
    expect(game.update).toBe(original);
});

const beam = (tick, groups, renderedGroups) => ({ tick, count: 1, groups, renderedGroups });

test('several ticks may precede the first render of a band', () => {
    expect(beamGroups([beam(1, 0), beam(2, 0, 1), beam(3, 1)])).toEqual({ firstGroupTick: 2 });
});
test('a band must get a group', () => {
    expect(beamGroups([beam(1, 0), beam(2, 0)]).bad).toBeDefined();
});
test('a late group cannot cover a missed render', () => {
    expect(beamGroups([beam(1, 0, 0), beam(2, 1)]).bad.tick).toBe(1);
});
test('two groups for one band fail even before render', () => {
    expect(beamGroups([beam(1, 2), beam(2, 1)]).bad.tick).toBe(1);
});
test('a group cannot disappear after the first render', () => {
    expect(beamGroups([beam(1, 0, 1), beam(2, 0)]).bad.tick).toBe(2);
});

test('render hook checks the last tick of a burst and restores the scene callback', async () => {
    const game = { currentTick: 0, update() { this.currentTick++; } };
    let groups = 0;
    const original = () => { groups = 1; };
    const scene = { onAfterRender: original };
    const sample = sampleBeams(() => ({ t: game.currentTick, waves: [{}], groups }), game, 3, 0, 100, scene);
    game.update();
    game.update();
    scene.onAfterRender();
    game.update();
    const rows = await sample;
    expect(rows.map(row => row.renderedGroups)).toEqual([undefined, undefined, 1, undefined]);
    expect(beamGroups(rows)).toEqual({ firstGroupTick: 2 });
    expect(scene.onAfterRender).toBe(original);
});
