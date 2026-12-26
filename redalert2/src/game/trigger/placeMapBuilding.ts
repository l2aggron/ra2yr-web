import { ObjectType } from '@/engine/type/ObjectType';
import type { Game } from '../Game';
import type { Player } from '../Player';
import { RadialTileFinder } from '../map/tileFinder/RadialTileFinder';

// Both actions use the north-west foundation cell. Check before allocation so
// failure leaves neither an owner entry nor a live object (0x458A80).
export function placeMapBuilding(game: Game, owner: Player, name: string, tile: any): void {
    if (!game.validateMapObjectRulesAndArt(name, ObjectType.Building)) return;
    const { width, height } = game.art.getObject(name, ObjectType.Building).foundation;
    const units: any[] = [], overlays: any[] = [], reservations: any[] = [];
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const cell = game.map.tiles.getByMapCoords(tile.rx + x, tile.ry + y);
            if (!cell) return;
            // A path reservation can put a mover on more than one cell list.
            const occupants = game.map.getGroundObjectsOnTile(cell)
                .sort((a: any, b: any) => a.id - b.id);
            for (const obj of occupants) {
                if (obj.isUnit()) {
                    if (obj.tile.rx === cell.rx && obj.tile.ry === cell.ry) units.push(obj);
                    else reservations.push(obj);
                }
                if (obj.isOverlay() && !obj.isBridge() && !overlays.includes(obj)) overlays.push(obj);
            }
        }
    }
    // ceiling: preflight with the port's construction rules. A failed attempt
    // leaves overlays intact. Retail clears the overlay before Unlimbo.
    if (!game.getConstructionWorker(owner).canPlaceAt(name, tile, {
        normalizedTile: true, ignoreAdjacent: true, ignoreShroud: true,
        ignoreObjects: [...units, ...overlays, ...reservations],
    })) return;
    const building = game.createObject(ObjectType.Building, name);
    for (const overlay of overlays) game.destroyObject(overlay, undefined, true);
    for (const unit of units) game.limboObject(unit, {});
    // ceiling: the map spawn path supplies the finished state and notifications
    // for both actions. Only 125 calls retail +0x4DC(0) after placement.
    building.placeFinished();
    game.changeObjectOwner(building, owner);
    game.spawnObject(building, tile);
    for (const unit of units.reverse()) {
        // ceiling: the port's radial search substitutes for Pathfinding_Find.
        const map = game.map;
        const finder = new RadialTileFinder(map.tiles, map.mapBounds, unit.tile,
            { width: 1, height: 1 }, 1, 15, cell =>
                map.terrain.getPassableSpeed(cell, unit.rules.speedType, unit.isInfantry(), false) > 0 &&
                !map.terrain.findObstacles({ tile: cell, onBridge: false }, unit).length);
        const destination = finder.getNextTile();
        if (destination) game.unlimboObject(unit, destination);
        else game.destroyObject(unit, undefined, true);
    }
}
