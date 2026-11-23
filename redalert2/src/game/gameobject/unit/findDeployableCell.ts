import { RadialTileFinder } from '@/game/map/tileFinder/RadialTileFinder';

/**
 * The nearest cell at or around `fromTile` where `buildingName` can be placed,
 * or undefined if the radius holds none. Searching from radius 0 means the
 * answer is `fromTile` itself whenever that cell will do, so the same call
 * answers both "can I deploy right here?" and "where else, then?".
 *
 * This is the one placement search the slave miner uses — the relocation, the
 * harvest order and the deploy-on-arrival retry all ask it. An ore cell is
 * never the answer: the overlay is a ground object and
 * `ConstructionWorker.isTileBuildable` refuses it, which is exactly why a miner
 * sent to a patch has to park beside it. Retail settles the same question with
 * `FindPlacementCells2`, which calls `NearByLocation` 0x56DC20 with no house
 * (gamemd.exe.c:570400-570417), so what the owner has explored plays no part.
 */
export const findDeployableCell = (game: any, owner: any, buildingName: string, fromTile: any, maxRadius: number, ignoreObjects?: any[]): any => {
    const constructionWorker = game.getConstructionWorker(owner);
    return new RadialTileFinder(game.map.tiles, game.map.mapBounds, fromTile, { width: 1, height: 1 }, 0, maxRadius, (tile: any) => constructionWorker.canPlaceAt(buildingName, tile, {
        ignoreObjects,
        ignoreAdjacent: true,
        ignoreShroud: true,
    })).getNextTile();
};
