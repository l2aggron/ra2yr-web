// map-houses 1.2a: the houses of a campaign game come from the map's
// [Houses] and house sections, and the map's [Countries] add HouseTypes after
// the rules ones (SPEC-HSCN-2..6, research kflow/wiki/map-houses-research.md
// Q1, Q4, Q5). A stock Battle map, xeb5.map, loses its own [Houses] and house
// sections and gets a synthetic set shaped like the YR missions: sov06lmd's
// houses, all01umd's `PowerHouse Country`, sov05umd's `Yuri2`/`Yuri2Country`.
import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { MapFile } from '@/data/MapFile';
import { Engine } from '@/engine/Engine';
import { readMapHouse } from '@/game/MapHouses';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { AiDifficulty, type GameOpts } from '@/game/gameopts/GameOpts';
import { NO_TEAM_ID } from '@/game/gameopts/constants';
import { Rules } from '@/game/rules/Rules';
import { SideType } from '@/game/SideType';
import {
    createHeadlessGame,
    loadHeadlessEngine,
    loadMapFile,
    locateGameRes,
    type HeadlessEngine,
} from '@/test/support/headlessGame';
import { CAMPAIGN_BASE_MAP as MAP_NAME, campaignGame as campaignGameOn, campaignMap as campaignMapFrom } from '@/test/support/campaignMap';

const TIMEOUT_MS = 120_000;
const SEED_GAME_ID = 'map-houses';
const SEED_TIMESTAMP = 1_765_670_400_000;

const gameRes = locateGameRes();
if (!gameRes.dir) {
    console.warn(`[MapHouses] gameres-export not found; tests skipped. Searched: ${gameRes.searched.join(', ')}`);
}
let engine: Promise<HeadlessEngine> | undefined;
const getEngine = () => (engine ??= loadHeadlessEngine(gameRes.dir!));

/** xeb5.map with no house of its own (test/support/campaignMap). */
async function campaignMap(basicKeys: string, extra: string): Promise<MapFile> {
    return campaignMapFrom(await getEngine(), basicKeys, extra);
}

/** Map countries of all01umd and sov05umd, plus a rules country listed again. */
const COUNTRIES = [
    '[Countries]', '0=PowerHouse Country', '1=Russians', '2=Yuri2',
    '[PowerHouse Country]', 'ParentCountry=Neutral', 'Name=PowerHouse Country', 'Suffix=CIV', 'Prefix=C',
    'Color=Grey', 'MultiplayPassive=true', 'SmartAI=yes', 'Side=Civilian',
    '[Yuri2]', 'ParentCountry=YuriCountry', 'Name=Yuri2Country', 'Suffix=Soviet', 'Prefix=B', 'Color=Purple',
    'Multiplay=yes', 'Side=ThirdSide', 'SmartAI=yes',
].join('\n');

/**
 * Seven houses. `Special` (side Mutant) comes before `PowerHouse` (a map
 * country on side Civilian), which comes before `Neutral`.
 */
const HOUSES = [
    '[Houses]', '0=Americans', '1=Russians', '2=Rebels', '3=Special', '4=PowerHouse', '5=Neutral', '6=Nameless',
    '[Americans]', 'Country=Americans', 'TechLevel=3', 'Credits=500', 'IQ=7', 'Edge=west', 'PlayerControl=no',
    'Color=Purple', 'Allies=Americans,Alliance,YuriCountry', 'PercentBuilt=0', 'NodeCount=0',
    '[Russians]', 'Country=Russians', 'TechLevel=10', 'Credits=700', 'IQ=0', 'Edge=South', 'PlayerControl=yes',
    'Color=darkred', 'Allies=Russians', 'PercentBuilt=0', 'NodeCount=0',
    '[Rebels]', 'Country=Yuri2Country', 'TechLevel=10', 'Credits=2000', 'IQ=5', 'Edge=Sky', 'Color=NoSuchColour',
    '[Special]', 'Country=Special', 'TechLevel=1', 'Credits=0', 'Edge=AIR', 'Color=Grey', 'Allies=Special',
    '[PowerHouse]', 'Country=powerhouse country', 'Credits=25', 'Edge=North', 'PlayerControl=yes', 'Color=Grey',
    '[Neutral]', 'Country=Neutral', 'TechLevel=1', 'Credits=0', 'Color=Grey', 'Allies=Neutral',
    '[Nameless]', 'Edge=East',
].join('\n');

async function campaignGame(mapFile: MapFile, localPlayerName: string) {
    await getEngine();
    return campaignGameOn(mapFile, localPlayerName, SEED_GAME_ID, SEED_TIMESTAMP);
}

const fullCampaign = async () => campaignGame(await campaignMap('Player=Russians', COUNTRIES + '\n' + HOUSES), 'Russians');

/** The rules [Countries] list before any map adds to it. */
function rulesCountryNames(): string[] {
    const rules = new Rules(Engine.rules!);
    const names: string[] = [];
    for (let i = 0; rules.getCountryName(i) !== undefined; i++) {
        names.push(rules.getCountryName(i)!);
    }
    return names;
}

function countryNames(game: any): string[] {
    const names: string[] = [];
    for (let i = 0; game.rules.getCountryName(i) !== undefined; i++) {
        names.push(game.rules.getCountryName(i));
    }
    return names;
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

describe.skipIf(!gameRes.dir)('map houses (real rules, xeb5.map with synthetic campaign houses)', () => {
    test('map countries append after the rules list', async () => {
        const game = await fullCampaign();
        const rulesList = rulesCountryNames();
        // AC-1: the rules countries keep their indices; the new map countries
        // follow in the map's key order (0x512680, 0x5113F0 c:230902-230944).
        expect(countryNames(game)).toEqual([...rulesList, 'PowerHouse Country', 'Yuri2']);
        const powerHouse = game.rules.getCountry('PowerHouse Country');
        expect(powerHouse.side).toBe(SideType.Civilian);
        expect(powerHouse.parentCountry).toBe('Neutral');
        // A rules country without the key is its own parent (c:231178-231200).
        expect(game.rules.getCountry('Russians').parentCountry).toBe('Russians');
    }, TIMEOUT_MS);

    test('a known map country is not duplicated', async () => {
        const countries = ['[Countries]', '0=russians', '1=NEUTRAL', '2=Yuri2', '3=none', '4=<None>',
            '[Yuri2]', 'Name=Yuri2Country', 'Multiplay=yes', 'Side=ThirdSide'].join('\n');
        const houses = ['[Houses]', '0=Russians', '[Russians]', 'Country=Russians'].join('\n');
        const game = await campaignGame(await campaignMap('Player=Russians', countries + '\n' + houses), 'Russians');
        // AC-2: the find before the allocation compares the ID case-insensitively (0x512680, asm:488204-488207);
        // `none` and `<none>` allocate nothing (asm:488181-488248).
        expect(countryNames(game)).toEqual([...rulesCountryNames(), 'Yuri2']);
    }, TIMEOUT_MS);

    test('one house per [Houses] value, in order', async () => {
        const game = await fullCampaign();
        // AC-3: every house, in key order, named by the value; no other house.
        expect(game.getAllPlayers().map((p: any) => p.name))
            .toEqual(['Americans', 'Russians', 'Rebels', 'Special', 'PowerHouse', 'Neutral', 'Nameless']);
        // The [Basic] Player= house is the one human house (SPEC-HSCN-10).
        expect(game.getAllPlayers().filter((p: any) => !p.isAi).map((p: any) => p.name)).toEqual(['Russians']);
    }, TIMEOUT_MS);

    test('two [Houses] values with one name: only the first is the player house', async () => {
        const houses = ['[Houses]', '0=Russians', '1=Americans', '2=Russians',
            '[Russians]', 'Country=Russians', '[Americans]', 'Country=Americans'].join('\n');
        const game = await campaignGame(await campaignMap('Player=Russians', houses), 'Russians');
        // AC-3: FindByName returns the first house with the name (GameFactory.createCampaignHouses).
        expect(game.getAllPlayers().map((p: any) => p.name)).toEqual(['Russians', 'Americans', 'Russians']);
        expect(game.getAllPlayers().map((p: any) => p.isAi)).toEqual([false, true, true]);
    }, TIMEOUT_MS);

    test('Country= by Name or id; absent gives type 0', async () => {
        const game = await fullCampaign();
        const countryOf = (house: string) => game.getPlayerByName(house).country.name;
        // AC-4: `Yuri2Country` is the Name= of [Yuri2]; `powerhouse country` is an ID in another case.
        expect(countryOf('Rebels')).toBe('Yuri2');
        expect(countryOf('PowerHouse')).toBe('PowerHouse Country');
        expect(countryOf('Russians')).toBe('Russians');
        expect(countryOf('Nameless')).toBe(game.rules.getCountryName(0));
    }, TIMEOUT_MS);

    test('no houses: one per HouseType', async () => {
        const game = await campaignGame(await campaignMap('Player=Russians', ''), 'Russians');
        // AC-5: 0x5009B0 c:216938-216950, one house per HouseType, named by the type.
        expect(game.getAllPlayers().map((p: any) => p.name)).toEqual(rulesCountryNames());
        expect(game.getAllPlayers().map((p: any) => p.country.name)).toEqual(rulesCountryNames());
        expect(game.getAllPlayers().filter((p: any) => !p.isAi).map((p: any) => p.name)).toEqual(['Russians']);
    }, TIMEOUT_MS);

    test('credits x 100 survive Game.init', async () => {
        const game = await fullCampaign();
        const credits = (house: string) => game.getPlayerByName(house).credits;
        // AC-6: house+0x1DC = Credits x 100 (0x500B40 c:217006); campaign gameOpts carry no money.
        expect(credits('Russians')).toBe(70000);
        expect(credits('Americans')).toBe(50000);
        expect(credits('Rebels')).toBe(200000);
        expect(credits('PowerHouse')).toBe(2500);
        expect(credits('Neutral')).toBe(0);
        expect(credits('Nameless')).toBe(0);
    }, TIMEOUT_MS);

    test('house TechLevel limits production', async () => {
        const game = await fullCampaign();
        const techLevel = (house: string) => game.getPlayerByName(house).production.maxTechLevel;
        // AC-7: house+0x1D4 from TechLevel (c:217002-217005).
        expect(techLevel('Russians')).toBe(10);
        expect(techLevel('Americans')).toBe(3);
        expect(techLevel('Neutral')).toBe(1);
        // No key: the mp dialog value stands in for the scenario tech level (ceiling in GameFactory).
        expect(techLevel('Nameless')).toBe(game.rules.mpDialogSettings.techLevel);
    }, TIMEOUT_MS);

    test('IQ above the cap becomes 1', async () => {
        const game = await fullCampaign();
        const iq = (house: string) => game.getPlayerByName(house).iq;
        expect(game.rules.iq.maxIqLevels).toBe(5);
        // AC-8: c:217066-217070, above [IQ] MaxIQLevels gives 1; the cap itself stays.
        expect(iq('Americans')).toBe(1);
        expect(iq('Rebels')).toBe(5);
        expect(iq('Russians')).toBe(0);
        // No key: 0, also for a computer house (no session IQ in a campaign).
        expect(iq('Nameless')).toBe(0);
    }, TIMEOUT_MS);

    test('Edge names', async () => {
        const game = await fullCampaign();
        const edge = (house: string) => game.getPlayerByName(house).edge;
        // AC-9: the table at 0x7E1B60, case-insensitive; unknown or absent gives -1.
        expect(edge('PowerHouse')).toBe(0);
        expect(edge('Nameless')).toBe(1);
        expect(edge('Russians')).toBe(2);
        expect(edge('Americans')).toBe(3);
        expect(edge('Special')).toBe(4);
        expect(edge('Rebels')).toBe(-1);
        expect(edge('Neutral')).toBe(-1);
    }, TIMEOUT_MS);

    test('Color by name', async () => {
        const game = await fullCampaign();
        const color = (house: string) => game.getPlayerByName(house).color;
        // AC-10: the scheme lookup compares case-insensitively (asm:197626-197680).
        expect(color('Russians')).toBe(game.rules.colors.get('DarkRed'));
        expect(color('Americans')).toBe(game.rules.colors.get('Purple'));
        expect(color('Neutral')).toBe(game.rules.colors.get('Grey'));
        // Unknown name: the first scheme (ceiling in MapHouses).
        expect(color('Rebels')).toBe(game.rules.colors.values().next().value);
    }, TIMEOUT_MS);

    test('PlayerControl and Allies stored', async () => {
        const game = await fullCampaign();
        const house = (name: string) => game.getPlayerByName(name);
        // AC-11: house+0x1ED (c:217007-217008) and the raw Allies= names for row 1.2b.
        expect(house('Russians').isInPlayerControl).toBe(true);
        expect(house('PowerHouse').isInPlayerControl).toBe(true);
        expect(house('Americans').isInPlayerControl).toBe(false);
        expect(house('Nameless').isInPlayerControl).toBe(false);
        expect(house('Americans').allyNames).toEqual(['Americans', 'Alliance', 'YuriCountry']);
        expect(house('Nameless').allyNames).toEqual([]);
        // 1.2a forms no alliance.
        expect(game.alliances.getAllies(house('Americans')).length).toBe(0);
    }, TIMEOUT_MS);

    test('no bots and no @@NEUTRAL@@ in a campaign', async () => {
        const game = await fullCampaign();
        // AC-12: computer combatants exist. A campaign house carries no
        // aiDifficulty, and BotFactory.create throws for that (BotManager
        // catches and logs it), so one house gets a valid difficulty: without
        // the campaign guard in BotManager.init a bot is made for it.
        expect(game.getCombatants().filter((p: any) => p.isAi).length).toBeGreaterThan(0);
        expect(game.getCombatants()).toContain(game.getPlayerByName('Americans'));
        expect(game.getAllPlayers().map((p: any) => p.name)).not.toContain('@@NEUTRAL@@');
        game.getPlayerByName('Americans').aiDifficulty = AiDifficulty.Brutal;
        game.start();
        try {
            expect(game.botManager.bots.size).toBe(0);
        } finally {
            game.dispose?.();
        }
    }, TIMEOUT_MS);

    test('civilian lookup by side', async () => {
        const campaign = await fullCampaign();
        // AC-13: the first house whose HouseType side is Civilian (research Q5):
        // `Special` comes first and is neutral, but its side is Mutant.
        expect(campaign.getCivilianPlayer()?.name).toBe('PowerHouse');
        const noCivilian = await campaignGame(await campaignMap('Player=Russians',
            ['[Houses]', '0=Russians', '1=Special', '[Russians]', 'Country=Russians', '[Special]', 'Country=Special'].join('\n')), 'Russians');
        expect(noCivilian.getCivilianPlayer()).toBeUndefined();
        const skirmish = await createHeadlessGame({
            mapFile: loadMapFile(await getEngine(), MAP_NAME),
            gameOpts: skirmishOpts(),
            gameId: SEED_GAME_ID,
            timestamp: SEED_TIMESTAMP,
            localPlayerName: 'Human',
        });
        expect(skirmish.getCivilianPlayer()?.name).toBe('@@NEUTRAL@@');
    }, TIMEOUT_MS);
});

describe('map house Credits (no game resources)', () => {
    const colors = new Map([['Grey', {} as any]]);
    const EASY = 7000;
    const HARD = -300;
    const house = (credits: string, playerControl: boolean, slider: 0 | 1 | 2, easy = EASY, hard = HARD) =>
        readMapHouse(new IniFile(`[House]\nCredits=${credits}\nPlayerControl=${playerControl ? 'yes' : 'no'}\n`).getSection('House'),
            colors, 5, slider, easy, hard).credits;

    test('Credits x 100 wraps at 32 bits; no floor without PlayerControl', () => {
        // AC-6: house+0x1DC = atoi x 100 as a 32-bit int multiply (c:217006); a house without
        // PlayerControl copies it to the balance with no floor (c:217029-217030 else branch).
        expect(house('21474836', false, 1)).toBe(2147483600);
        // 2147483700 wraps to -2147483596, which stays negative.
        expect(house('21474837', false, 1)).toBe(-2147483596);
        // 4294967300 wraps to 4.
        expect(house('42949673', false, 1)).toBe(4);
        expect(house('-5', false, 1)).toBe(-500);
    });

    test('AC-6: a house without PlayerControl takes no delta at any slider', () => {
        for (const slider of [0, 1, 2] as const) {
            expect(house('500', false, slider)).toBe(50000);
        }
    });

    test('AC-2: PlayerControl, slider 0 adds CampaignMoneyDeltaEasy', () => {
        expect(house('500', true, 0)).toBe(50000 + EASY);
    });

    test('AC-3: PlayerControl, slider 2 adds CampaignMoneyDeltaHard', () => {
        expect(house('500', true, 2)).toBe(50000 + HARD);
    });

    test('AC-4: PlayerControl, slider 1 adds no delta and floors at 0', () => {
        expect(house('500', true, 1)).toBe(50000);
        expect(house('-5', true, 1)).toBe(0);
    });

    test('AC-5: a negative delta below 0 gives 0 on the PlayerControl branch', () => {
        expect(house('1', true, 2)).toBe(0);
        expect(house('1', true, 0, -1000)).toBe(0);
        expect(house('0', true, 0, 0)).toBe(0);
    });

    test('AC-5: the delta sum wraps at 32 bits before the floor on the PlayerControl branch', () => {
        // 21474836 x 100 = 2147483600; + 100 = 2147483700 wraps to -2147483596 (32-bit add,
        // c:217009-217027), which the PlayerControl floor turns into 0.
        expect(house('21474836', true, 0, 100)).toBe(0);
    });
});

// Task 1.2c: neutrality follows HouseType `MultiplayPassive=` (HouseTypeClass+0x1A6,
// read at 0x511A7E), never `Multiplay=`, which only gates the lobby and the
// MP house lists (+0x1A5; ModEnc Multiplay: "Will this country appear in the country
// selection list"; ModEnc MultiplayPassive: such countries are the passive ones).
describe.skipIf(!gameRes.dir)('house neutrality follows MultiplayPassive, not Multiplay (task 1.2c)', () => {
    const SOVIET_COUNTRIES = [
        '[Countries]', '0=SovietsCountry', '1=PassiveCountry',
        '[SovietsCountry]', 'Name=SovietsCountry', 'Side=Nod', 'Multiplay=no', 'Color=Red',
        '[PassiveCountry]', 'Name=PassiveCountry', 'Side=Civilian', 'Multiplay=yes', 'MultiplayPassive=yes', 'Color=Grey',
    ].join('\n');
    const SOVIET_HOUSES = [
        '[Houses]', '0=Soviets', '1=Rivals', '2=Bystanders', '3=Neutral',
        '[Soviets]', 'Country=SovietsCountry', 'Color=Red',
        '[Rivals]', 'Country=SovietsCountry', 'Color=Red',
        '[Bystanders]', 'Country=PassiveCountry', 'Color=Grey',
        '[Neutral]', 'Country=Neutral', 'Color=Grey',
    ].join('\n');
    const sovietCampaign = async () =>
        campaignGame(await campaignMap('Player=Soviets', SOVIET_COUNTRIES + '\n' + SOVIET_HOUSES), 'Soviets');

    test('AC-1: a player house whose map country has Multiplay=no is the human house', async () => {
        const game = await sovietCampaign();
        const soviets = game.getPlayerByName('Soviets');
        expect(game.rules.getCountry('SovietsCountry').multiplay).toBe(false);
        expect(soviets.isAi).toBe(false);
        expect(soviets.isNeutral).toBe(false);
        expect(game.getCombatants().filter((p: any) => !p.isAi).map((p: any) => p.name)).toEqual(['Soviets']);
    }, TIMEOUT_MS);

    test('AC-2: a computer house with Multiplay=no is not neutral', async () => {
        const rivals = (await sovietCampaign()).getPlayerByName('Rivals');
        expect(rivals.isAi).toBe(true);
        expect(rivals.isNeutral).toBe(false);
    }, TIMEOUT_MS);

    test('AC-2: a house with MultiplayPassive=yes is neutral, with Multiplay=yes or not', async () => {
        const game = await sovietCampaign();
        expect(game.getPlayerByName('Bystanders').isNeutral).toBe(true);
        expect(game.getPlayerByName('Neutral').isNeutral).toBe(true);
    }, TIMEOUT_MS);

    test('AC-3: the real sov03umd.map loads with one human house', async () => {
        const engine = await getEngine();
        // gameres is present (the describe skips otherwise), so a missing map is a broken setup.
        expect(engine.vfs.fileExists('sov03umd.map')).toBe(true);
        const mapFile = loadMapFile(engine, 'sov03umd.map');
        const playerName = mapFile.basic.player;
        const game = await createHeadlessGame({
            mapFile,
            gameOpts: createCampaignGameOpts('sov03umd.map', 6),
            gameId: SEED_GAME_ID,
            timestamp: SEED_TIMESTAMP,
            localPlayerName: playerName,
        });
        const humans = game.getCombatants().filter((p: any) => !p.isAi);
        expect(humans.map((p: any) => p.name)).toEqual([playerName]);
        expect(humans[0].isNeutral).toBe(false);
    }, TIMEOUT_MS);
});
