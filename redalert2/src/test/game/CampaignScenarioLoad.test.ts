// scenario-load: a game starts from a single-player campaign map
// (SPEC-HSCN-10..13). A stock Battle map, xeb5.map, is turned into a campaign
// scenario by adding `[Basic] Player=`, `[Houses]` and house sections, and
// the game is built by the same GameFactory.create call the game screen uses.
import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, test } from 'bun:test';
import { MapFile } from '@/data/MapFile';
import { MapSupport } from '@/engine/MapSupport';
import { Engine } from '@/engine/Engine';
import { ObjectType } from '@/engine/type/ObjectType';
import { ActionQueue } from '@/game/action/ActionQueue';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { AiDifficulty, type GameOpts } from '@/game/gameopts/GameOpts';
import { NO_TEAM_ID } from '@/game/gameopts/constants';
import { Rules } from '@/game/rules/Rules';
import { SoloPlayTurnManager } from '@/network/gamestate/SoloPlayTurnManager';
import {
    createHeadlessGame,
    loadHeadlessEngine,
    loadMapFile,
    locateGameRes,
    type HeadlessEngine,
} from '@/test/support/headlessGame';

const MAP_NAME = 'xeb5.map';
const TIMEOUT_MS = 120_000;
const SEED_GAME_ID = 'scenario-load';
const SEED_TIMESTAMP = 1_765_670_400_000;

const gameRes = locateGameRes();
if (!gameRes.dir) {
    console.warn(`[CampaignScenarioLoad] gameres-export not found; tests skipped. Searched: ${gameRes.searched.join(', ')}`);
}
let engine: Promise<HeadlessEngine> | undefined;
const getEngine = () => (engine ??= loadHeadlessEngine(gameRes.dir!));

/** xeb5.map as a campaign scenario: `basicKeys` go into [Basic], `extra` is appended. */
async function campaignMap(basicKeys: string, extra: string): Promise<MapFile> {
    const { vfs } = await getEngine();
    const text = vfs.openFile(MAP_NAME).readAsString();
    return new MapFile(text.replace(/^\[Basic\]\r?\n/m, `[Basic]\n${basicKeys}\n`) + '\n' + extra + '\n');
}

const HOUSES = [
    '[Houses]', '0=Americans', '1=Russians',
    '[Americans]', 'Country=Americans', 'Color=Gold',
    '[Russians]', 'Country=Russians', 'Color=DarkRed',
].join('\n');

async function campaignGame(mapFile: MapFile, localPlayerName: string) {
    await getEngine();
    return createHeadlessGame({
        mapFile,
        gameOpts: createCampaignGameOpts(MAP_NAME, 6),
        gameId: SEED_GAME_ID,
        timestamp: SEED_TIMESTAMP,
        localPlayerName,
    });
}

function skirmishOpts(): GameOpts {
    const rules = new Rules(Engine.rules!);
    const countries = rules.getMultiplayerCountries().map((country) => country.name);
    return {
        gameMode: 1, gameSpeed: 6, credits: 10000, unitCount: 0, shortGame: true, superWeapons: false,
        buildOffAlly: false, mcvRepacks: true, cratesAppear: false, destroyableBridges: true,
        multiEngineer: false, noDogEngiKills: false, mapName: MAP_NAME, mapTitle: MAP_NAME, mapDigest: '',
        mapSizeBytes: 0, maxSlots: 4, mapOfficial: true,
        humanPlayers: [{ name: 'Human', countryId: countries.indexOf('Americans'), colorId: 0, startPos: 0, teamId: NO_TEAM_ID }],
        aiPlayers: [{ difficulty: AiDifficulty.Brutal, countryId: countries.indexOf('Russians'), colorId: 1, startPos: 1, teamId: NO_TEAM_ID }, undefined, undefined],
    };
}

const translator = { get: (key: string) => key } as any;

describe.skipIf(!gameRes.dir)('campaign scenario load (real rules, xeb5.map as a campaign)', () => {
    test('AC-2, AC-3: one human combatant, the house [Basic] Player= names, with its Country= and Color=', async () => {
        const game = await campaignGame(await campaignMap('Player=Russians', HOUSES), 'Russians');
        // xeb5.map's own houses stay beside the fixture's (task 1.2a): the
        // other houses are computer houses, so the one human is checked.
        const humans = game.getCombatants().filter((p: any) => !p.isAi);
        expect(humans.map((p: any) => p.name)).toEqual(['Russians']);
        const player = humans[0];
        expect(player.isAi).toBe(false);
        expect(player.country.name).toBe('Russians');
        expect(player.startLocation).toBeUndefined();
        expect(player.color).toBe(game.rules.colors.get('DarkRed'));
        expect(game.isCampaign).toBe(true);
        // A campaign has no `@@NEUTRAL@@` house (task 1.2a, MapHouses.test.ts).
        expect(game.getAllPlayers().map((p: any) => p.name)).not.toContain('@@NEUTRAL@@');
    }, TIMEOUT_MS);

    test('AC-2: no house with the Player= name takes house 0', async () => {
        const game = await campaignGame(await campaignMap('Player=Nobody', HOUSES), 'Americans');
        expect(game.getCombatants().filter((p: any) => !p.isAi).map((p: any) => p.name)).toEqual(['Americans']);
    }, TIMEOUT_MS);

    test('AC-3: a Country= that names no HouseType takes HouseType 0', async () => {
        const houses = ['[Houses]', '0=Rebels', '[Rebels]', 'Country=NoSuchCountry'].join('\n');
        const game = await campaignGame(await campaignMap('Player=Rebels', houses), 'Rebels');
        expect(game.getPlayerByName('Rebels').country.name).toBe(game.rules.getCountryName(0));
    }, TIMEOUT_MS);

    test('AC-4: no MCV, no starting unit and no lobby alliance', async () => {
        const game = await campaignGame(await campaignMap('Player=Russians', HOUSES), 'Russians');
        const player = game.getPlayerByName('Russians');
        expect(player.getOwnedObjects(true).map((o: any) => o.name)).toEqual([]);
        expect(game.alliances.getAllies(player).length).toBe(0);
    }, TIMEOUT_MS);

    test('AC-6: 300 ticks with no buildings and no units flag no defeat and no result', async () => {
        const game = await campaignGame(await campaignMap('Player=Russians', HOUSES), 'Russians');
        const player = game.getPlayerByName('Russians');
        const input = new ActionQueue();
        const turnManager = new SoloPlayTurnManager(game, player, input);
        turnManager.init();
        game.start();
        try {
            for (let n = 0; n < 300; n++) turnManager.doGameTurn(0);
        } finally {
            turnManager.dispose?.();
        }
        expect(game.currentTick).toBe(300);
        expect(player.defeated).toBe(false);
        expect(game.resultFlagTick).toBeUndefined();
        expect(game.localResult).toBeUndefined();
    }, TIMEOUT_MS);

    test('the opening view of a campaign house is the [Basic] HomeCell waypoint', async () => {
        const mapFile = await campaignMap('Player=Russians\nHomeCell=2', HOUSES);
        const game = await campaignGame(mapFile, 'Russians');
        const waypoint = mapFile.waypoints.find((w) => w.number === 2)!;
        expect(game.map.getStartViewLocation(game.getPlayerByName('Russians'))).toEqual({ x: waypoint.rx, y: waypoint.ry });
    }, TIMEOUT_MS);

    test('AC-5: the start-waypoint minimum holds in a skirmish only', async () => {
        const mapFile = loadMapFile(await getEngine(), MAP_NAME);
        mapFile.startingLocations = mapFile.startingLocations.slice(0, 1);
        // MapSupport reads Engine.getRules(), which prints the whole rules ini.
        const log = console.log;
        console.log = () => {};
        let campaign: string | undefined;
        let skirmish: string | undefined;
        try {
            campaign = MapSupport.check(mapFile, translator, true);
            skirmish = MapSupport.check(mapFile, translator);
        } finally {
            console.log = log;
        }
        expect(campaign).toBeUndefined();
        expect(skirmish).toBe('TXT_SCENARIO_TOO_SMALL');
    }, TIMEOUT_MS);

    test('AC-7: a skirmish still places each player\'s MCV at its start location', async () => {
        const engineLoaded = await getEngine();
        const game = await createHeadlessGame({
            mapFile: loadMapFile(engineLoaded, MAP_NAME),
            gameOpts: skirmishOpts(),
            gameId: SEED_GAME_ID,
            timestamp: SEED_TIMESTAMP,
            localPlayerName: 'Human',
        });
        expect(game.isCampaign).toBe(false);
        const player = game.getPlayerByName('Human');
        const mcvs = player.getOwnedObjects(true).filter((o: any) =>
            o.type === ObjectType.Vehicle && game.rules.general.baseUnit.includes(o.name));
        expect(mcvs.length).toBe(1);
    }, TIMEOUT_MS);
});
