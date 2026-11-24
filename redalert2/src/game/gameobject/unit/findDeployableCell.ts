import { RadialTileFinder } from '@/game/map/tileFinder/RadialTileFinder';
import { SpeedType } from '@/game/type/SpeedType';

/**
 * The cells a miner can drive to: those in the movement zone of the cell it
 * stands on. Retail computes that zone once, from the miner's own cell, with
 * `MapClass::GetTileIndex(cell, MZone Normal, ground)` and hands it to
 * `NearByLocation` with SpeedType 1 (Track) — both hard-coded in
 * `FindPlacementCells2` 0x6B0300 (gamemd.exe.c:570399-570416), whatever the
 * miner's own SpeedType is. Here the zone is the Terrain island map for the
 * same speed type.
 *
 * A building is a blocker, so a deployed miner's own cells sit on no island.
 * Its zone is then the islands of the cells around its foundation: those are
 * the cells the undeployed miner joins once the building is gone. The miner's
 * own cells always count as reachable — it is standing on them.
 */
const minerZone = (game: any, miner: any): ((tile: any) => boolean) => {
    const tiles = game.map.tiles;
    const islandMap = game.map.terrain.getIslandIdMap(SpeedType.Track, false);
    const { width, height } = miner.getFoundation();
    const { rx, ry } = miner.tile;
    const ownTiles = new Set<any>();
    const ringTiles: any[] = [];
    for (let x = rx - 1; x <= rx + width; x++) {
        for (let y = ry - 1; y <= ry + height; y++) {
            const tile = tiles.getByMapCoords(x, y);
            if (!tile) {
                continue;
            }
            if (x >= rx && x < rx + width && y >= ry && y < ry + height) {
                ownTiles.add(tile);
            }
            else {
                ringTiles.push(tile);
            }
        }
    }
    const islandsOf = (cells: Iterable<any>, onBridge: boolean): Set<number> => {
        const ids = new Set<number>();
        for (const tile of cells) {
            const id = islandMap.get(tile, onBridge);
            if (id !== undefined) {
                ids.add(id);
            }
        }
        return ids;
    };
    let zone = islandsOf(ownTiles, !!miner.onBridge);
    if (!zone.size) {
        zone = islandsOf(ringTiles, false);
    }
    return (tile: any) => {
        const id = islandMap.get(tile, false);
        return ownTiles.has(tile) || (id !== undefined && zone.has(id));
    };
};

/**
 * The nearest cell at or around `fromTile` where `buildingName` can be placed
 * and which `miner` can drive to, or undefined if the radius holds none.
 * Searching from radius 0 means the answer is `fromTile` itself whenever that
 * cell will do, so the same call answers both "can I deploy right here?" and
 * "where else, then?".
 *
 * This is the one placement search the slave miner uses — the relocation, the
 * harvest order and the deploy-on-arrival retry all ask it. An ore cell is
 * never the answer: the overlay is a ground object and
 * `ConstructionWorker.isTileBuildable` refuses it, which is exactly why a miner
 * sent to a patch has to park beside it. Retail settles the same question with
 * `FindPlacementCells2`, which calls `NearByLocation` 0x56DC20 with no house
 * (gamemd.exe.c:570400-570417), so what the owner has explored plays no part,
 * and with the miner's zone, so ore across water or a cliff yields no cell.
 */
export const findDeployableCell = (game: any, miner: any, buildingName: string, fromTile: any, maxRadius: number): any => {
    const constructionWorker = game.getConstructionWorker(miner.owner);
    const reachable = minerZone(game, miner);
    return new RadialTileFinder(game.map.tiles, game.map.mapBounds, fromTile, { width: 1, height: 1 }, 0, maxRadius, (tile: any) => reachable(tile) && constructionWorker.canPlaceAt(buildingName, tile, {
        ignoreObjects: [miner],
        ignoreAdjacent: true,
        ignoreShroud: true,
    })).getNextTile();
};
