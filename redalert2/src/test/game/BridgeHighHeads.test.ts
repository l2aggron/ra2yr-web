import { describe, expect, test } from 'bun:test';
import { Engine } from '@/engine/Engine';
import { TerrainType } from '@/engine/type/TerrainType';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { AiDifficulty, type GameOpts } from '@/game/gameopts/GameOpts';
import { NO_TEAM_ID } from '@/game/gameopts/constants';
import { Bridges } from '@/game/map/Bridges';
import { MapBounds } from '@/game/map/MapBounds';
import { TileCollection, type Tile } from '@/game/map/TileCollection';
import { Rules } from '@/game/rules/Rules';
import { HighBridgeHeadType as Head, TileSets } from '@/game/theater/TileSets';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes, type HeadlessEngine } from '@/test/support/headlessGame';

// Two adjacent placements at each end. Transpose the scene for bridges along y.
function scene(alongX: boolean, gap?: 'missing' | 'other' | 'sub' | 'port') {
    const types = alongX ? [Head.TopLeft, Head.BottomRight] : [Head.TopRight, Head.BottomLeft];
    const width = (num: number) => alongX ? (num === 1 ? 3 : 2) : 5;
    const sets = {
        getTile: (index: number) => ({ index }),
        getSetNum: () => 1,
        getGeneralValue: () => 2,
        getHighBridgeHeadType: (num: number) => types[num - 1],
        getOppositeHighBridgeHeadType: (type: Head) => types[1 - types.indexOf(type)],
        getTileWidth: width,
        getTileImage: (num: number, sub: number) => {
            const x = sub % width(num);
            const y = Math.floor(sub / width(num));
            const [step, across] = alongX ? [x, y] : [y, x];
            const road = num && across >= 1 && across <= 3 && step < 2;
            return {
                terrainType: road ? TerrainType.Pavement : TerrainType.Clear, rampType: 0, height: 0,
                radarLeft: { clone: () => ({ multiplyScalar: () => undefined }) },
            };
        },
        isCliffTile: () => false,
        isHighBridgeBoundaryTile: (num: number) => num > 0,
        isHighBridgeMiddleTile: () => false,
    };
    const data = [];
    for (let row = 0; row < 20; row++) {
        for (let col = 0; col < 20; col++) {
            const [rx, ry] = alongX ? [col, row] : [row, col];
            const across = (row - 4) % 5;
            const step = col < 14 ? col - 3 : col - 14;
            const near = col < 14;
            let tileNum = row >= 4 && row < 14 && step >= 0 && step < (near ? 3 : 2) ? (near ? 1 : 2) : 0;
            let subTile = tileNum ? (alongX ? across * width(tileNum) + step : step * 5 + across) : 0;
            if (row === 6 && step === (near ? 2 : 0)) {
                if (gap === 'missing') continue;
                if (gap === 'other') tileNum = 0;
                if (gap === 'sub') subTile++;
            }
            if (gap === 'port' && row === 5 && step === (near ? 1 : 0)) continue;
            // The near lip drops below the deck, so the search for a far head crosses it.
            const z = tileNum === 1 && step === 2 ? 0 : 4;
            data.push({ rx, ry, dx: rx - ry + 20, dy: rx + ry, z, tileNum, subTile });
        }
    }
    const tiles = new TileCollection(data, sets, { cliffBackImpassability: 0 }, () => 0);
    const occupation = { onChange: { subscribe() {} }, getBridgeOverlayOnTile: () => undefined };
    const bridges = new Bridges(sets as unknown as TileSets, tiles, occupation as any, new MapBounds(), {} as any);
    const at = (step: number, row: number) => tiles.getByMapCoords(alongX ? step : row, alongX ? row : step)!;
    const head = (tile: Tile) => bridges['findHighBridgeBoundary'](tile)?.tile;
    return { bridges, at, head, tiles };
}

const coords = (t: Tile) => `${t.rx},${t.ry}`;
const span = ({ start, end }: { start: Tile; end: Tile }) => `${coords(start)}-${coords(end)}`;
function specs(bridges: Bridges) {
    return bridges.findBridgeSpecsForHeadTiles(bridges.findMapHighBridgeHeadTiles());
}

for (const alongX of [true, false]) {
    describe(`parallel high bridges along ${alongX ? 'x' : 'y'}`, () => {
        const { bridges, at, head, tiles } = scene(alongX);
        test('1.4b-2b-2d AC-1 each placement has its own head', () => {
            expect([...bridges.findMapHighBridgeHeadTiles()].map(coords)).toEqual(
                [at(4, 5), at(14, 5), at(4, 10), at(14, 10)].map(coords));
        });
        test('1.4b-2b-2d AC-2 every sub-tile resolves to its placement head', () => {
            for (const tile of tiles.getAllBridgeSetTiles()) {
                const row = (alongX ? tile.ry : tile.rx) < 9 ? 5 : 10;
                expect(head(tile)).toBe(at(tile.tileNum === 1 ? 4 : 14, row));
            }
        });
        test('1.4b-2b-2d AC-3 both heads of each spec lie on its own line', () => {
            expect(specs(bridges).map(span)).toEqual([5, 10].map(row => `${coords(at(4, row))}-${coords(at(14, row))}`));
        });
        for (const gap of ['missing', 'other', 'sub', 'port'] as const) {
            test(`1.4b-2b-2d AC-${gap === 'port' ? 5 : 4} no head for an invalid cell (${gap})`, () => {
                const cut = scene(alongX, gap);
                for (const step of [3, 15]) expect(cut.head(cut.at(step, 4))).toBeUndefined();
            });
        }
    });
}

function skirmishOpts(mapName: string): GameOpts {
    const rules = new Rules(Engine.rules!);
    const countries = rules.getMultiplayerCountries().map((country) => country.name);
    return {
        gameMode: 1, gameSpeed: 6, credits: 10000, unitCount: 0, shortGame: true, superWeapons: false,
        buildOffAlly: false, mcvRepacks: true, cratesAppear: false, destroyableBridges: true,
        multiEngineer: false, noDogEngiKills: false, mapName: mapName, mapTitle: mapName, mapDigest: '',
        mapSizeBytes: 0, maxSlots: 4, mapOfficial: true,
        humanPlayers: [{ name: 'Human', countryId: countries.indexOf('Americans'), colorId: 0, startPos: 0, teamId: NO_TEAM_ID }],
        aiPlayers: [{ difficulty: AiDifficulty.Brutal, countryId: countries.indexOf('Russians'), colorId: 1, startPos: 1, teamId: NO_TEAM_ID }, undefined, undefined],
    };
}

const gameRes = locateGameRes();
if (!gameRes.dir) console.warn('[BridgeHighHeads] gameres-export missing, skipping AC-6..AC-11', gameRes.searched);
let engine: Promise<HeadlessEngine> | undefined;
async function mapGame(mapName: string) {
    const mapFile = loadMapFile(await (engine ??= loadHeadlessEngine(gameRes.dir!)), mapName);
    const campaign = mapName === 'all02umd.map';
    const game = await createHeadlessGame({
        mapFile, gameOpts: campaign ? createCampaignGameOpts(mapName, 6) : skirmishOpts(mapName),
        gameId: 'bridge-heads', timestamp: 1_765_670_400_000, localPlayerName: campaign ? mapFile.basic.player : 'Human',
    });
    game.start();
    return game;
}

const timeout = 300_000;
describe.skipIf(!gameRes.dir)('retail high bridges', () => {
    test('1.4b-2b-2d AC-6 all02umd has seven spans', async () => {
        const game = await mapGame('all02umd.map');
        expect(specs(game.map.bridges).map(span).sort()).toEqual([
            '104,149-120,149', '104,154-120,154', '125,55-135,55', '125,60-135,60',
            '131,149-159,149', '131,154-159,154', '169,149-175,149',
        ]);
    }, timeout);
    for (const map of ['downtown.map', 'manhatta.map', 'rushhr.map']) {
        test(`1.4b-2b-2d AC-7 every high piece on ${map} has a spec`, async () => {
            const game = await mapGame(map);
            const pieces = game.world.getAllObjects().filter((o: any) => o.isOverlay() && o.isBridge() && o.isHighBridge());
            expect(pieces.length).toBeGreaterThan(0);
            expect(pieces.filter((o: any) => !o.bridgeTrait?.bridgeSpec).map((o: any) => coords(o.tile))).toEqual([]);
        }, timeout);
    }
    test('1.4b-2b-2d AC-8 rushhr has no diagonal span', async () => {
        const game = await mapGame('rushhr.map');
        expect(specs(game.map.bridges).filter(({ start, end }) => start.rx !== end.rx && start.ry !== end.ry).map(span)).toEqual([]);
    }, timeout);
    test('1.4b-2b-2d AC-9 xgrinder keeps its spec order', async () => {
        const game = await mapGame('xgrinder.map');
        expect(specs(game.map.bridges).map(span)).toEqual([
            '77,66-77,84', '117,66-117,84', '77,110-77,128', '117,110-117,128',
        ]);
    }, timeout);
    test('1.4b-2b-2d AC-10 the hut at 92,130 repairs only the second bridge', async () => {
        const game = await mapGame('rushhr.map');
        const hut: any = game.world.getAllObjects().find((o: any) => o.cabHutTrait && coords(o.tile) === '92,130');
        const piece = (row: number): any => game.world.getAllObjects().find((o: any) =>
            o.isOverlay() && o.isBridge() && o.tile.rx === 82 && o.tile.ry === row);
        game.update();
        for (const row of [122, 127]) game.destroyObject(piece(row), undefined, true);
        game.update();
        expect(piece(122)).toBeUndefined();
        expect(piece(127)).toBeUndefined();
        expect(hut.cabHutTrait.canRepairBridge()).toBe(true);
        hut.cabHutTrait.repairBridge(game, hut.owner);
        expect(span(piece(127).bridgeTrait.bridgeSpec)).toBe('74,127-90,127');
        expect(piece(122)).toBeUndefined();
    }, timeout);
    test('1.4b-2b-2d AC-11 all02umd head TMP widths', async () => {
        const game = await mapGame('all02umd.map');
        const sets: TileSets = game.map.bridges['tileSets'];
        const set = sets.getGeneralValue('BridgeSet');
        expect(['TopLeft', 'BottomRight', 'TopRight', 'BottomLeft'].map(type =>
            sets.getTileWidth(sets.getTileNumFromSet(set, sets.getGeneralValue(`Bridge${type}1`) - 1)))).toEqual([3, 2, 5, 5]);
    }, timeout);
});
