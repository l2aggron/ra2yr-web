import { expect, test } from 'bun:test';
import { findAnchor } from './castLayout.mjs';

test('nearest anchor clears every building and unit together or names the failed layout', () => {
    const player = {};
    const game = {
        constructionWorkers: new Map([[player, {
            canPlaceAt: (name, tile) => name === 'block' ? tile.rx >= 12 : tile.ry === 14,
        }]]),
        map: { tiles: { getByMapCoords: (rx, ry) => ({ rx, ry }) } },
        rules: { getObject: name => ({ name }) },
    };
    const clear = (_, rules, x, y) => rules.name === 'tank' && x >= 10 && y === 10;
    const layout = { name: 'test garrison', start: { rx: 10, ry: 10 }, radius: 3,
        buildings: [['block', 1, 0], ['bunker', 0, 4]], units: [['tank', 7, -2, 0]] };
    expect(findAnchor(game, player, clear, layout)).toEqual({ rx: 12, ry: 10 });
    expect(() => findAnchor(game, player, clear, { ...layout, radius: 1 })).toThrow('test garrison');
});

test('a camera-limited layout shifts both targets until their foundations fit the local map', () => {
    const player = {};
    const game = {
        constructionWorkers: new Map([[player, { canPlaceAt: () => true }]]),
        map: { tiles: { getByMapCoords: (rx, ry) => ({ rx, ry, dx: rx + ry, dy: ry - rx + 20, z: 0 }) } },
        art: { getObject: () => ({ foundation: { width: 2, height: 2 } }) },
    };
    const layout = { name: 'lanes', start: { rx: 10, ry: 10 }, radius: 3,
        buildings: [['A', 0, 0], ['B', 0, 6]], units: [],
        local: { x: 0, y: 0, width: 28, height: 40 } };
    expect(findAnchor(game, player, null, layout)).toEqual({ rx: 9, ry: 10 });
});
