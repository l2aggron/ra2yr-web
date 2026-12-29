import { ObjectType } from '@/engine/type/ObjectType';
import type { Game } from '../Game';
import type { Player } from '../Player';
import type { TechnoRules } from '../rules/TechnoRules';
import type { Tile } from '../map/Tile';
import { nearByLocation } from '../map/nearByLocation';
import { SpeedType } from '../type/SpeedType';
import { DeployIntoTask } from '../gameobject/task/morph/DeployIntoTask';
import { MoveTask } from '../gameobject/task/move/MoveTask';
import { queueScatter } from '../gameobject/unit/scatterContent';

// 0x738D30 tests the vehicle cell first, then north, south, west and east.
const offsets = [[0, 0]];
for (const sign of [-1, 1]) {
    for (let distance = 1; distance <= 4; distance++) {
        for (const x of [0, 1, -1, 2, -2].slice(0, Math.min(5, 2 * distance - 1))) {
            offsets.push([x, sign * distance]);
        }
    }
}
for (const x of [-1, -2, -3, -4, 1, 2, 3, 4]) offsets.push([x, 0]);

export function deployGuardMcvs(game: Game, house: Player, scatterBlocked = true): void {
    for (const unit of house.getOwnedObjectsByType(ObjectType.Vehicle) as any[]) {
        const yard = unit.rules.deploysInto;
        if (!yard || !game.rules.ai.buildConst.includes(yard) || unit.guardMode || !unit.unitOrderTrait.isIdle()) continue;
        const worker = game.getConstructionWorker(house);
        let destination: Tile | undefined;
        for (const [dx, dy] of offsets) {
            const tile = game.map.tiles.getByMapCoords(unit.tile.rx + dx, unit.tile.ry + dy);
            if (tile && worker.canPlaceAt(yard, tile, { ignoreAdjacent: true, ignoreObjects: [unit], ignoreShroud: true })) {
                destination = tile;
                break;
            }
        }
        if (!destination) {
            if (scatterBlocked) queueScatter(game, unit);
        }
        else unit.unitOrderTrait.addTask(destination === unit.tile
            ? new DeployIntoTask(game) : new MoveTask(game, destination, false));
    }
}

// 0x50C920 sends the whole escort to the same free patch.
export function gatherEscort(game: Game, house: Player, origin: Tile): void {
    const corner = nearByLocation(game, origin, SpeedType.Foot, -1, 4, 4);
    if (!corner) return;
    const target = game.map.tiles.getByMapCoords(corner.rx + 1, corner.ry + 1);
    if (!target) return;
    for (const obj of house.getOwnedObjects() as any[]) {
        if (![ObjectType.Infantry, ObjectType.Vehicle].includes(obj.type)) continue;
        const building = obj.rules.deploysInto;
        if (building && (game.rules.getBuilding(building) as TechnoRules).constructionYard) continue;
        obj.unitOrderTrait.clearOrders();
        obj.unitOrderTrait.cancelAllTasks();
        obj.unitOrderTrait.addTask(new MoveTask(game, target, false));
    }
}
