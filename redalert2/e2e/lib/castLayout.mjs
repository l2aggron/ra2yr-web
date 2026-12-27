import { ObjectType } from '../../src/engine/type/ObjectType.ts';

export function findAnchor(game, player, startCellAt, { name, start, radius, buildings, units, local }) {
    const worker = game.constructionWorkers.get(player);
    const cells = units.map(([id, type, x, y]) => [game.rules.getObject(id, type), x, y]);
    const offsets = [];
    for (let x = -radius; x <= radius; x++) {
        for (let y = -radius; y <= radius; y++) offsets.push({ x, y, distance: x * x + y * y });
    }
    offsets.sort((a, b) => a.distance - b.distance);
    for (const { x, y } of offsets) {
        const rx = start.rx + x, ry = start.ry + y;
        if (!cells.every(([rules, i, j]) => rules.type === ObjectType.Aircraft
            ? game.map.tiles.getByMapCoords(rx + i, ry + j)
            : startCellAt(game, rules, rx + i, ry + j))) continue;
        if (buildings.every(([id, i, j]) => {
            const tile = game.map.tiles.getByMapCoords(rx + i, ry + j);
            if (!tile) return false;
            if (local) {
                const { width, height } = game.art.getObject(id, ObjectType.Building).foundation;
                for (let u = 0; u < width; u++) {
                    for (let v = 0; v < height; v++) {
                        const cell = game.map.tiles.getByMapCoords(tile.rx + u, tile.ry + v);
                        if (!cell || cell.dx < local.x || cell.dx >= local.x + local.width
                            || cell.dy - cell.z < local.y || cell.dy - cell.z >= local.y + local.height) return false;
                    }
                }
            }
            return worker.canPlaceAt(id, tile, {
                normalizedTile: true, ignoreAdjacent: true, ignoreShroud: true,
            });
        })) return { rx, ry };
    }
    throw new Error(`No clear ${name} layout within ${radius} tiles of ${start.rx},${start.ry}`);
}

export function layoutAnchor(page, { cast, ...layout }) {
    const units = Object.values(cast).flatMap(entry => Array.isArray(entry[0]) ? entry : [entry]);
    return page.evaluate(async spec => {
        const { findAnchor } = await import('/e2e/lib/castLayout.mjs');
        const { startCellAt } = await import('/src/game/startPlacement.ts');
        const { game, localPlayer } = window.__ra2debug;
        return findAnchor(game, localPlayer, startCellAt, spec);
    }, { ...layout, units });
}
