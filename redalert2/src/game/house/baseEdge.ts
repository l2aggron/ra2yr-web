import { isVehicleBuilding } from '../houseTracking';
import type { Game } from '../Game';
import type { Tile } from '../map/Tile';
import type { Building } from '../gameobject/Building';

// Plain snapshot data. Set iteration preserves Cells_24 insertion order.
export interface BaseEdge {
    marks: Set<Tile>;
    cells: Set<Tile>;
}

function region(game: Game, b: Building, margin: number, visit: (tile: Tile) => void, extra = 0) {
    const { width, height } = b.art.foundation;
    for (let x = -margin; x < width + margin + extra; x++) {
        for (let y = -margin; y < height + margin + extra; y++) {
            const tile = game.map.tiles.getByMapCoords(b.tile.rx + x, b.tile.ry + y);
            if (tile) visit(tile);
        }
    }
}

export function spaced(b: Building) {
    return !(b.rules.undeploysInto && b.rules.resourceGatherer) && !isVehicleBuilding(b);
}

function refresh(game: Game, edge: BaseEdge, b: Building, removing: boolean) {
    region(game, b, game.rules.ai.aiBaseSpacing + 1, tile => {
        let count = 0;
        if (edge.marks.has(tile)) {
            for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) {
                if ((x || y) && edge.marks.has(game.map.tiles.getByMapCoords(tile.rx + x, tile.ry + y)!)) count++;
            }
        }
        if (count === 8) edge.cells.delete(tile);
        else if (count) edge.cells.add(tile);
        else if (removing) {
            edge.cells.delete(tile);
            edge.marks.delete(tile);
        }
    }, removing ? 1 : 0);
}

// 0x455F10. The re-mark call skips the edge update.
export function addFoundation(game: Game, edge: BaseEdge, b: Building) {
    region(game, b, game.rules.ai.aiBaseSpacing, t => edge.marks.add(t));
    refresh(game, edge, b, false);
}

// 0x4561F0 clears a bit, then visits overlapping foundations in x-major order.
export function removeFoundation(game: Game, edge: BaseEdge, b: Building) {
    const s = game.rules.ai.aiBaseSpacing;
    region(game, b, s, t => edge.marks.delete(t));
    region(game, b, 2 * s, tile => {
        const other = game.map.getGroundObjectsOnTile(tile).find(o => o.isBuilding());
        if (!other || other === b || !spaced(other)) return;
        const target = other.owner === b.owner ? edge : game.houseProduction?.edges.get(other.owner);
        if (target) region(game, other, s, t => target.marks.add(t));
    }, s);
    refresh(game, edge, b, true);
}
