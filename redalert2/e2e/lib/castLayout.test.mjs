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
