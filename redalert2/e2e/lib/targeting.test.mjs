import { expect, test } from 'bun:test';
import { installProbe } from './targeting.mjs';

test('a corridor avoids slopes and prefers the centre of the playable area', async () => {
    const base = { tile: { rx: 25, ry: 25 }, rules: { speedType: 1 } };
    const me = { getOwnedObjects: () => [base] };
    const map = {
        tiles: { getByMapCoords: (rx, ry) => ({
            rx, ry, dx: rx - ry + 50, dy: rx + ry,
            z: ry === 25 && rx === 25 ? 2 : 1, rampType: ry === 24 ? 1 : 0,
        }) },
        mapBounds: { getLocalSize: () => ({ x: 0, y: 0, width: 100, height: 100 }) },
        tileOccupation: { getObjectsOnTile: () => [] },
        terrain: { getPassableSpeed: () => 1 },
    };
    const game = { map, playerList: { players: [me, { name: 'enemy' }] }, alliances: { areAllied: () => false } };
    const previous = globalThis.window;
    try {
        globalThis.window = { __ra2debug: { game, localPlayer: me } };
        const result = await installProbe({ evaluate: (fn, arg) => fn(arg) }, 10);
        expect(result).toEqual({ rx: 20, ry: 26, height: 1, enemy: 'enemy' });
    } finally {
        if (previous === undefined) delete globalThis.window;
        else globalThis.window = previous;
    }
});
