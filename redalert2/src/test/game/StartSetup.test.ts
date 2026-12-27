import '@/game/gameobject/trait/HarvesterTrait';
import { ObjectType } from '@/engine/type/ObjectType';
import { expect, test } from 'bun:test';
import { GameOptRandomGen } from '@/game/gameopts/GameOptRandomGen';
import { RANDOM_START_POS, OBS_COUNTRY_ID } from '@/game/gameopts/constants';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';

const randomHouse = () => ({ countryId: 0, startPos: RANDOM_START_POS });
const starts = [[0, 0], [4, 4], [7, 0], [1, 7], [6, 6], [0, 5], [2, 2]].map(([x, y]) => ({ x, y }));

test('SPEC-HSCN-154 AC-1 first free choice uses one uniform draw', () => {
    const draws: number[][] = [];
    const gen = new GameOptRandomGen({
        generateRandomInt(min: number, max: number) {
            draws.push([min, max]);
            return Math.min(3, max);
        },
    } as any);
    const house = randomHouse();
    const observer = { countryId: OBS_COUNTRY_ID, startPos: 3 };
    const result = gen.generateStartLocations({ humanPlayers: [observer, house], aiPlayers: [] }, starts);
    expect([...result.entries()]).toEqual([[house, 3]]);
    expect(draws).toEqual([[0, 6]]);
});

test('SPEC-HSCN-154 AC-2 chosen AI start counts before humans, truncated sums break ties by index', () => {
    const gen = GameOptRandomGen.factory(42, 1);
    for (const count of [4, 6]) {
        const houses = Array.from({ length: count - 1 }, randomHouse);
        const players = { humanPlayers: houses.slice(0, 2), aiPlayers: [...houses.slice(2), { countryId: 0, startPos: 0 }] };
        const result = gen.generateStartLocations(players, starts);
        expect(houses.map(h => result.get(h))).toEqual([4, 2, 3, 5, 1].slice(0, count - 1));
        expect(() => gen.generateStartLocations(players, starts.slice(0, count - 1))).toThrow(RangeError);
    }
});

const gameRes = locateGameRes();
async function battle(gameId = 'start-setup') {
    const { Engine } = await import('@/engine/Engine');
    const { Rules } = await import('@/game/rules/Rules');
    const { NO_TEAM_ID } = await import('@/game/gameopts/constants');
    const engine = await loadHeadlessEngine(gameRes.dir!);
    const mapFile = loadMapFile(engine, 'xeb5.map');
    const countries = new Rules(Engine.rules!).getMultiplayerCountries().map((country: any) => country.name);
    const game = await createHeadlessGame({
        mapFile,
        gameOpts: {
            gameMode: 1, gameSpeed: 6, credits: 10000, unitCount: 10, shortGame: true, superWeapons: false,
            buildOffAlly: false, mcvRepacks: true, cratesAppear: false, destroyableBridges: true,
            multiEngineer: false, noDogEngiKills: false, mapName: 'xeb5.map', mapTitle: 'xeb5.map', mapDigest: '',
            mapSizeBytes: 0, maxSlots: 4, mapOfficial: true,
            humanPlayers: [{ name: 'Human', countryId: countries.indexOf('Americans'), colorId: 0, startPos: 0, teamId: NO_TEAM_ID },
                { name: 'Ally', countryId: countries.indexOf('Russians'), colorId: 1, startPos: 1, teamId: NO_TEAM_ID }],
            aiPlayers: [undefined, undefined],
        } as any,
        gameId, timestamp: 1_765_670_400_000, localPlayerName: 'Human',
    });
    game.start();
    return game;
}

test('SPEC-HSCN-156 AC-3 radius four starts east and proceeds clockwise', async () => {
    const { findStartCell } = await import('@/game/startPlacement');
    const seen: number[][] = [];
    const centre = { x: 10, y: 10 };
    const draws: number[][] = [];
    const field = {
        generateRandomInt(min: number, max: number) {
            draws.push([min, max]);
            return draws.length === 1 ? 2 : min;
        },
        map: {
            tiles: { getMapSize: () => ({ width: 21, height: 21 }), getByMapCoords: (x: number, y: number) => ({ x, y }) },
            mapBounds: { isWithinBounds: () => true },
            getGroundObjectsOnTile: () => [],
            terrain: { getPassableSpeed({ x, y }: typeof centre, speed: number) {
                seen.push([x, y]);
                return Number(speed === 7 && seen.length === 10);
            } },
        },
    };
    const unit = { speedType: 7, type: ObjectType.Vehicle };
    expect(findStartCell(field as any, unit, centre, 4)?.tile).toEqual({ x: 14, y: 10 });
    expect(seen).toEqual([[10, 10], [14, 10], [14, 14], [10, 14], [6, 14], [6, 10], [6, 6], [10, 6], [14, 6], [14, 10]]);
    expect(draws).toEqual([[0, 7], [0, 1], [0, 99], [0, 1], [0, 99]]);
});

test.skipIf(!gameRes.dir)('SPEC-HSCN-156 AC-3 the game starts the ring at a random direction', async () => {
    const offsets = new Set<string>();
    for (let i = 0; i < 6; i++) {
        const game = await battle(`start-setup-${i}`);
        try {
            const player = game.getCombatants()[0];
            const start = game.map.startingLocations[player.startLocation];
            const first = player.getOwnedObjects().find((u: any) => u.name === 'MTNK')!.tile;
            const offset = [first.rx - start.x, first.ry - start.y];
            expect(Math.max(...offset.map(Math.abs))).toBeWithin(3, 6);
            offsets.add(offset.join());
        } finally { game.dispose(); }
    }
    expect(offsets.size).toBeGreaterThan(1);
});

test.skipIf(!gameRes.dir)('SPEC-HSCN-156 AC-4 infantry share only free sub-cells', async () => {
    const game = await battle();
    try {
        const { findStartCell } = await import('@/game/startPlacement');
        const owner = game.getCombatants()[0];
        const soldier = owner.getOwnedObjects().find((u: any) => u.isInfantry())!;
        const tank = owner.getOwnedObjects().find((u: any) => u.name === 'MTNK')!;
        const tile = tank.tile;
        game.unspawnObject(tank);
        const centre = { x: tile.rx, y: tile.ry };
        const occupied = () => game.map.getGroundObjectsOnTile(tile).filter((o: any) => o.isInfantry()).map((o: any) => o.position.subCell);
        for (let i = 0; i < 3; i++) {
            const next = game.createUnitForPlayer(soldier.rules, owner);
            const hit = findStartCell(game, soldier.rules, centre, 4)!;
            expect(hit.tile).toBe(tile);
            next.position.subCell = hit.subCell;
            expect(occupied()).not.toContain(next.position.subCell);
            game.spawnObject(next, tile);
        }
        expect(findStartCell(game, soldier.rules, centre, 4)!.tile).not.toBe(tile);
    } finally { game.dispose(); }
});

test.skipIf(!gameRes.dir)('SPEC-HSCN-156 AC-5 starting roster stays intact', async () => {
    const game = await battle();
    try {
        expect(game.getCombatants().map((p: any) => p.getOwnedObjects().map((u: any) => u.name).sort())).toEqual([
            ['AMCV', ...Array(7).fill('E1'), ...Array(5).fill('MTNK')],
            [...Array(12).fill('E2'), ...Array(4).fill('HTNK'), 'SMCV'],
        ]);
    } finally { game.dispose(); }
});

test.skipIf(!gameRes.dir)('SPEC-HSCN-156 AC-6 same seed repeats every placement', async () => {
    async function positions() {
        const game = await battle();
        try {
            return game.getCombatants().map((p: any) => p.getOwnedObjects().map((u: any) =>
                [u.name, u.tile.rx, u.tile.ry, u.position.subCell]));
        } finally { game.dispose(); }
    }
    expect(await positions()).toEqual(await positions());
});
