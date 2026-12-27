import { ObjectType } from '@/engine/type/ObjectType';
import { SUB_CELLS } from './gameobject/infantry/subCells';
import type { Game } from './Game';
import type { Tile } from './map/Tile';
import type { SpeedType } from './type/SpeedType';
import { clamp } from '@/util/math';

const directions = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];
type UnitRules = { type: ObjectType; speedType: SpeedType };
type Placement = { tile: Tile; subCell?: number };

export function startCellAt(game: Game, rules: UnitRules, x: number, y: number): Placement | undefined {
    const map = game.map;
    const tile = map.tiles.getByMapCoords(x, y);
    if (!tile || !map.mapBounds.isWithinBounds(tile))
        return;
    const infantry = rules.type === ObjectType.Infantry;
    const ground = map.getGroundObjectsOnTile(tile);
    const occupied = new Set<number>();
    for (const obj of ground) {
        if (obj.isSmudge() || (obj.isOverlay() && obj.isTiberium()))
            continue;
        if (!infantry || !obj.isInfantry())
            return;
        occupied.add(obj.position.subCell);
    }
    if (map.terrain.getPassableSpeed(tile, rules.speedType, infantry, false, ground) <= 0)
        return;
    if (!infantry)
        return { tile };
    const subCell = SUB_CELLS.find(cell => !occupied.has(cell));
    return subCell === undefined ? undefined : { tile, subCell };
}

// 0x688ED0 draws a sign even when the offset is zero.
export function findStartCell(game: Game, rules: UnitRules, centre: { x: number; y: number }, radius: number): Placement | undefined {
    const first = startCellAt(game, rules, centre.x, centre.y);
    if (first)
        return first;
    const { width, height } = game.map.tiles.getMapSize();
    const jitter = () => {
        const amount = game.generateRandomInt(0, 1);
        return game.generateRandomInt(0, 99) >= 50 ? -amount : amount;
    };
    for (let r = radius; r < 32; r++) {
        const dir = game.generateRandomInt(0, 7);
        for (let pass = 0; pass < 2; pass++) {
            for (let k = 0; k < 8; k++) {
                const [dx, dy] = directions[(dir + k) % 8];
                let x = clamp(centre.x + r * dx, 0, width - 1);
                let y = clamp(centre.y + r * dy, 0, height - 1);
                if (pass) {
                    x = clamp(x + jitter(), 0, width - 1);
                    y = clamp(y + jitter(), 0, height - 1);
                }
                if (x === centre.x && y === centre.y)
                    continue;
                const hit = startCellAt(game, rules, x, y);
                if (hit)
                    return hit;
            }
        }
    }
}
