import type { Game } from '@/game/Game';
import type { Player } from '@/game/Player';
import { Infantry } from '@/game/gameobject/Infantry';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { TriggerExecutor } from '../TriggerExecutor';
import type { TriggerHouses } from '../triggerHouse';
import { armyCells } from '../armyCells';

export class MoveArmyExecutor extends TriggerExecutor {
    execute(game: Game, _targets: unknown[], { house }: TriggerHouses<Player>): void {
        const map = game.map;
        const start = map.getTileAtWaypoint(this.action.params[6]);
        if (!house || !start || (!start.rx && !start.ry)) return;
        // A unit can leave and rejoin the world. Its creation id stays fixed.
        const units = mapUnits(game, house);
        let index = 0;
        for (const unit of units) {
            if (!unit.isSpawned || unit.isDestroyed || unit.limboData || unit.owner !== house) continue;
            while (index < armyCells.length) {
                const [dx, dy] = armyCells[index];
                const tile = map.tiles.getByMapCoords(start.rx + dx, start.ry + dy);
                const bridge = tile && map.tileOccupation.getBridgeOnTile(tile);
                const cell = tile && map.mapBounds.isWithinBounds(tile)
                    ? freeCell(game, unit, tile, !!bridge) : undefined;
                if (cell === undefined) {
                    index++;
                    continue;
                }
                // +0x508 fails after the cell search. The next unit retries this cell.
                if (unit.zone === ZoneType.Air || unit.invulnerableTrait?.isActive() ||
                    unit.warpedOutTrait?.isActive()) break;
                if (unit.isInfantry()) unit.position.subCell = cell;
                // ceiling: resolve retail's temporary locomotor through the port's
                // instantaneous teleport, including the order and path reset.
                unit.moveTrait.teleportUnitToTile(tile, bridge, true, false, game);
                index++;
                break;
            }
            if (index === armyCells.length) return;
        }
    }
}

function mapUnits(game: Game, house: Player): any[] {
    return game.world.getAllObjects()
        .filter((obj: any) => obj.owner === house && (obj.isVehicle() || obj.isInfantry()))
        .sort((a: any, b: any) => b.id - a.id);
}

// ceiling: approximate +0x1AC with the movement terrain, reservations and
// occupancy tests, including their gate and bridge rules.
function freeCell(game: Game, unit: any, tile: any, onBridge: boolean): number | undefined {
    const map = game.map;
    const foot = unit.isInfantry();
    if (!map.terrain.getPassableSpeed(tile, unit.rules.speedType, foot, onBridge)) return;
    const obstacles = map.terrain.findObstacles({ tile, onBridge }, unit);
    if (!foot) return obstacles.length ? undefined : 0;
    if (obstacles.some(({ obj }: any) => !obj.isInfantry() && !obj.isTerrain())) return;
    const occupied = new Set<number>();
    for (const obj of map.getGroundObjectsOnTile(tile)) {
        if (obj !== unit && obj.isInfantry() && !!obj.onBridge === onBridge) {
            occupied.add(obj.position.desiredSubCell);
        } else if (obj.isTerrain()) {
            for (const sub of obj.rules.getOccupiedSubCells(map.getTheaterType())) occupied.add(sub);
        }
    }
    if (Infantry.SUB_CELLS.every(sub => occupied.has(sub))) return;
    // ObjectPlacement::CalcPosition at the cell centre draws a rotation
    // of 1,2,3,4 and skips 1 (asm:219699-219746, table asm:1769539-42).
    const rotation = game.generateRandomInt(0, 3);
    for (let i = 0; i < 4; i++) {
        const sub = (rotation + i) % 4 + 1;
        if (sub !== 1 && !occupied.has(sub)) return sub;
    }
}
