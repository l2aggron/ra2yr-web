import type { Game } from '@/game/Game';
import type { Tile } from '@/game/map/Tile';
import { NotifyBuildStatus } from './interface/NotifyBuildStatus';
import { Building, BuildStatus } from '@/game/gameobject/Building';
import { ObjectType } from '@/engine/type/ObjectType';
import { RadialBackFirstTileFinder } from '@/game/map/tileFinder/RadialBackFirstTileFinder';
export class FreeUnitTrait {
    [NotifyBuildStatus.onStatusChange](oldStatus: BuildStatus, building: Building, context: Game) {
        if (building.buildStatus === BuildStatus.Ready &&
            oldStatus === BuildStatus.BuildUp &&
            !building.owner.isNeutral) {
            this.spawnFreeUnit(building, context);
        }
    }
    spawnFreeUnit(building: Building, context: Game) {
        // 0x445F80 has no test of the house: the passive Soviet2 house of SOV01 gets its harvester from action 125.
        // ceiling: the port's radial search until retail's gates and Pathfinding_Find are read (c:61016-61164).
        let unitRules;
        if (context.rules.hasObject(building.rules.freeUnit, ObjectType.Vehicle)) {
            unitRules = context.rules.getObject(building.rules.freeUnit, ObjectType.Vehicle);
        }
        else {
            if (!context.rules.hasObject(building.rules.freeUnit, ObjectType.Infantry)) {
                console.warn(`Free unit "${building.rules.freeUnit}" is not a vehicle or infantry type.`);
                return;
            }
            unitRules = context.rules.getObject(building.rules.freeUnit, ObjectType.Infantry);
        }
        const unit = context.createUnitForPlayer(unitRules, building.owner);
        let fallbackTile: Tile | undefined;
        const spawnTile = new RadialBackFirstTileFinder(context.map.tiles, context.map.mapBounds, building.tile, building.getFoundation(), 1, 1, (tile) => {
            const isValidTile = context.map.terrain.getPassableSpeed(tile, unit.rules.speedType, unit.isInfantry(), false) > 0 &&
                Math.abs(tile.z - building.tile.z) < 2 &&
                !context.map.terrain.findObstacles({ tile, onBridge: undefined }, unit).length;
            if (!fallbackTile && isValidTile) {
                fallbackTile = tile;
            }
            return isValidTile && !context.map.getObjectsOnTile(tile).find(obj => obj.isOverlay());
        }).getNextTile() ?? fallbackTile;
        if (!spawnTile) {
            building.owner.removeOwnedObject(unit);
            unit.dispose();
            building.owner.credits += unit.purchaseValue;
            console.warn(`[FreeUnitTrait] failed to find spawn tile for "${unit.name}" from "${building.name}"#${building.id}; refunded ${unit.purchaseValue}`);
            return;
        }
        console.log(`[FreeUnitTrait] spawning "${unit.name}" for "${building.name}"#${building.id} at (${spawnTile.rx}, ${spawnTile.ry}, ${spawnTile.z})`);
        context.spawnObject(unit, spawnTile);
    }
}
