import { Vector2 } from "@/game/math/Vector2";
import type { Player } from "@/game/Player";
import { FactoryType } from "@/game/rules/TechnoRules";

type Size = { width: number; height: number };

export function houseEdge(player: Pick<Player, "edge" | "baseEdge">): number {
    return Number.isInteger(player.edge) && player.edge >= 0 && player.edge <= 3 ? player.edge : player.baseEdge ?? 0;
}

// HouseClass 0x50DB00 and MapClass 0x5654A0. Both rectangles use INI units.
export function yardEdge(size: Size, local: Size & { x: number; y: number }, yard: { rx: number; ry: number }): number {
    const { width: w, height: h } = local;
    const points = [[w >> 1, 1], [w, h], [w >> 1, 2 * h], [0, h]];
    let best = Infinity, edge = 0;
    for (const [side, [x, y]] of points.entries()) {
        const X = x + local.x, Y = y + local.y;
        const rx = ((Y + 1) >> 1) + X;
        const ry = size.width + (Y >> 1) - X;
        const distance = Math.trunc(Math.sqrt((yard.rx - rx) ** 2 + (yard.ry - ry) ** 2));
        if (distance < best) {
            best = distance;
            edge = side;
        }
    }
    return edge;
}

export function updateBaseEdge(building: any, map: any): void {
    if (building.rules.factory !== FactoryType.BuildingType) return;
    const owner = building.owner;
    let yard = owner.production?.getPrimaryFactory(FactoryType.BuildingType);
    if (!yard) {
        for (const candidate of owner.buildings) {
            if (candidate.rules.factory === FactoryType.BuildingType) yard = candidate;
        }
    }
    const cell = yard?.getFoundationCenterSpot(map.tiles)?.tile;
    if (!cell) return;
    const bounds = map.mapBounds;
    const full = bounds.getFullSize();
    owner.baseEdge = yardEdge({ width: full.width / 2, height: full.height / 2 }, bounds.getRawLocalSize(), cell);
}

export function edgeCells(side: number, game: any): Vector2[] {
    const local = game.map.mapBounds.getLocalSize();
    // The map's own dx/dy numbering, read off one tile: dx - (rx - ry) and
    // dy - (rx + ry) are the same constants for every tile of the map.
    const origin = game.map.tiles.getByMapCoords(0, 0) ?? game.map.tiles.getPlaceholderTile(0, 0);
    const dxBase = origin.dx - origin.rx + origin.ry;
    const dyBase = origin.dy - origin.rx - origin.ry;
    const cellAt = (dx: number, dy: number) => {
        const sum = dy - dyBase;
        const difference = dx - dxBase;
        return (sum + difference) % 2 === 0
            ? new Vector2((sum + difference) / 2, (sum - difference) / 2)
            : undefined;
    };
    const cells: Vector2[] = [];
    const horizontal = side === 0 || side === 2;
    const from = horizontal ? local.x : local.y;
    const to = horizontal ? local.x + local.width : local.y + local.height;
    // The two screen rows (columns) just outside the side, nearest first.
    const outside = side === 0 ? [local.y - 1, local.y - 2]
        : side === 2 ? [local.y + local.height, local.y + local.height + 1]
        : side === 3 ? [local.x - 1, local.x - 2]
        : [local.x + local.width, local.x + local.width + 1];
    for (let along = from; along < to; along++) {
        for (const across of outside) {
            const cell = horizontal ? cellAt(along, across) : cellAt(across, along);
            if (cell) {
                cells.push(cell);
                break;
            }
        }
    }
    return cells;
}

export function drawEntryTile(game: any, owner: Player) {
    const cells = edgeCells(houseEdge(owner), game);
    if (!cells.length) return;
    const cell = cells[game.generateRandomInt(0, cells.length - 1)];
    return game.map.tiles.getByMapCoords(cell.x, cell.y) ?? game.map.tiles.getPlaceholderTile(cell.x, cell.y);
}
