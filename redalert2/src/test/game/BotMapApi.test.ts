import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, test } from 'bun:test';
import { MapApi } from '@/game/api/MapApi';
import { GameApi } from '@/game/api/GameApi';
import { SpeedType } from '@/game/type/SpeedType';
import { TiberiumType } from '@/engine/type/TiberiumType';
import { IniFile } from '@/data/IniFile';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { ObjectType } from '@/engine/type/ObjectType';
import { isRefineryBuilding } from '@/game/ai/thirdpartbot/builtIn/bot/logic/common/utils';
import { Harvester } from '@/game/ai/thirdpartbot/builtIn/bot/logic/building/harvester';

// Task bot-full-game (yr-port 5.6a), zone C: the bot's map API and its
// refinery count. AC-17, AC-18, AC-19 of the task doc.

/** A MapApi over a stub game: computePath records its arguments, objects are given. */
function stubApi(objects: any[] = []) {
    const calls: any[][] = [];
    const map: any = {
        terrain: {
            computePath: (...args: any[]) => {
                calls.push(args);
                return [];
            },
        },
        getObjectsOnTile: () => objects,
    };
    const game: any = { map, getWorld: () => ({ getAllObjects: () => objects }) };
    return { api: new MapApi(game), calls };
}

/** An ore overlay of tiberium `type` holding `bails` bails. */
const overlay = (type: number, bails: number) => ({
    tile: { id: `t${type}` },
    isOverlay: () => true,
    isTiberium: () => true,
    isTerrain: () => false,
    traits: { get: () => ({ getTiberiumType: () => type, getBailCount: () => bails }) },
});

describe('MapApi.findPath forms (AC-17)', () => {
    const start = { tile: { id: 'a' }, onBridge: false };
    const end = { tile: { id: 'b' }, onBridge: true };

    test('AC-17: an explicit isFoot first argument is read as isFoot', () => {
        const { api, calls } = stubApi();
        api.findPath(SpeedType.Track, true, start, end, { bestEffort: true });
        expect(calls.length).toBe(1);
        const [speedType, isFoot, startTile, startOnBridge, endTile, endOnBridge, options] = calls[0];
        expect(speedType).toBe(SpeedType.Track);
        expect(isFoot).toBe(true);
        expect(startTile).toBe(start.tile);
        expect(startOnBridge).toBe(false);
        expect(endTile).toBe(end.tile);
        expect(endOnBridge).toBe(true);
        expect(options.bestEffort).toBe(true);
    });

    test('AC-17: the short form still derives isFoot from the speed type', () => {
        const { api, calls } = stubApi();
        api.findPath(SpeedType.Foot, start, end, { bestEffort: false });
        api.findPath(SpeedType.Track, start, end);
        expect(calls[0][1]).toBe(true);
        expect(calls[0][2]).toBe(start.tile);
        expect(calls[0][6].bestEffort).toBe(false);
        expect(calls[1][1]).toBe(false);
        expect(calls[1][4]).toBe(end.tile);
    });
});

describe('MapApi ore count (AC-18)', () => {
    // rulesmd.ini [Tiberiums] 0=Riparius 1=Cruentus 2=Vinifera 3=Aboreus;
    // Riparius Value=25 (ore), Cruentus Value=50 (gems), Vinifera Value=25,
    // Aboreus Value=25: the two extra types carry the ore value.
    test('AC-18: Vinifera and Aboreus bails count as ore, gems stay gems', () => {
        for (const [type, bails] of [[TiberiumType.Ore, 7], [TiberiumType.Vinifera, 5], [TiberiumType.Aboreus, 3]]) {
            const { api } = stubApi([overlay(type, bails)]);
            const data = api.getTileResourceData({});
            expect({ type, ore: data?.ore, gems: data?.gems }).toEqual({ type, ore: bails, gems: 0 });
        }
        const { api } = stubApi([overlay(TiberiumType.Gems, 4)]);
        expect(api.getTileResourceData({})).toMatchObject({ ore: 0, gems: 4 });
    });

    test('AC-18: the whole-map sum includes the extra ore types', () => {
        const { api } = stubApi([overlay(TiberiumType.Ore, 2), overlay(TiberiumType.Vinifera, 4),
            overlay(TiberiumType.Aboreus, 6), overlay(TiberiumType.Gems, 1)]);
        const data = api.getAllTilesResourceData();
        expect(data.reduce((n, d) => n + d.ore, 0)).toBe(12);
        expect(data.reduce((n, d) => n + d.gems, 0)).toBe(1);
    });
});

describe("the bot's refinery count holds a Yuri Slave Miner (AC-19)", () => {
    // The bot counts refineries as `rules.refinery` where it sizes its economy
    // (harvester.ts:27, expansionMission.ts:359, BuiltInBotAdapter.ts:185,
    // bot.ts:275). Retail carries no Refinery= key on either form of the Slave
    // Miner, but both carry Enslaves=SLAV (rulesmd.ini [SMIN] and [YAREFN]),
    // and TechnoRules derives the flag from Enslaves= (TechnoRules.ts:824-830).
    const ini = new IniFile([
        '[YAREFN]', 'Enslaves=SLAV', 'UndeploysInto=SMIN', 'ResourceGatherer=yes', 'ResourceDestination=yes', 'Storage=200',
        '[GAREFN]', 'Refinery=yes',
        '[SMIN]', 'DeploysInto=YAREFN', 'Enslaves=SLAV', 'ResourceGatherer=yes', 'ResourceDestination=yes', 'Storage=20',
    ].join('\n'));
    const rules = (name: string, type: ObjectType) => new TechnoRules(type, ini.getSection(name) as any, 0, {});

    test('AC-19: a deployed Slave Miner is a refinery, like an Allied refinery', () => {
        expect(rules('YAREFN', ObjectType.Building).refinery).toBe(true);
        expect(rules('GAREFN', ObjectType.Building).refinery).toBe(true);
    });

    test('AC-19: the mobile Slave Miner is a refinery too (Enslaves= on SMIN), not only once it deploys', () => {
        const smin = rules('SMIN', ObjectType.Vehicle);
        expect(smin.refinery).toBe(true);
        expect(smin.harvester).toBe(false);
    });

    test("AC-19: the bot's own-unit query is every owned object, so an undeployed SMIN counts as a refinery", () => {
        // getVisibleUnits(name, 'self', filter) filters player.getOwnedObjects()
        // (GameApi.ts:133-137): vehicles included, no building check.
        const owned = [
            { id: 1, rules: rules('SMIN', ObjectType.Vehicle) },
            { id: 2, rules: rules('YAREFN', ObjectType.Building) },
        ];
        const player = { name: 'yuri', getOwnedObjects: () => owned };
        const game: any = { rules: {}, getPlayerByName: (name: string) => (name === 'yuri' ? player : undefined) };
        const api = new GameApi(game, false);
        expect(api.getVisibleUnits('yuri', 'self', (r) => r.refinery)).toEqual([1, 2]);
        // The difficulty cap counts deployed miners by name only
        // (baseBuildingMission.ts:213), so the mobile one is outside it.
        expect(api.getVisibleUnits('yuri', 'self', (r) => r.name === 'YAREFN')).toEqual([2]);
    });
});

describe("the bot's refinery predicate excludes the mobile Slave Miner (SPEC-BOT-13, AC-1, AC-2)", () => {
    const ini = new IniFile([
        '[YAREFN]', 'Enslaves=SLAV', 'ResourceGatherer=yes', 'ResourceDestination=yes', 'Storage=200',
        '[SMIN]', 'DeploysInto=YAREFN', 'Enslaves=SLAV', 'ResourceGatherer=yes', 'ResourceDestination=yes', 'Storage=20',
    ].join('\n'));
    const rules = (name: string, type: ObjectType) => new TechnoRules(type, ini.getSection(name) as any, 0, {});
    const apiOver = (owned: any[]) => {
        const player = { name: 'yuri', getOwnedObjects: () => owned };
        const game: any = { rules: {}, getPlayerByName: () => player };
        return new GameApi(game, false);
    };

    test('AC-1: an undeployed SMIN is not a refinery building', () => {
        expect(isRefineryBuilding(rules('SMIN', ObjectType.Vehicle))).toBe(false);
    });

    test('AC-2: a deployed YAREFN is a refinery building', () => {
        expect(isRefineryBuilding(rules('YAREFN', ObjectType.Building))).toBe(true);
    });

    test('AC-1/AC-2: a Yuri bot with only a mobile SMIN counts 0 refineries, with a YAREFN counts 1', () => {
        const smin = { id: 1, rules: rules('SMIN', ObjectType.Vehicle) };
        const yarefn = { id: 2, rules: rules('YAREFN', ObjectType.Building) };
        expect(apiOver([smin]).getVisibleUnits('yuri', 'self', isRefineryBuilding)).toEqual([]);
        expect(apiOver([smin, yarefn]).getVisibleUnits('yuri', 'self', isRefineryBuilding)).toEqual([2]);
    });

    test('AC-3: the Harvester priority sees no refinery behind a lone mobile SMIN', () => {
        const smin = { id: 1, rules: rules('SMIN', ObjectType.Vehicle) };
        const yarefn = { id: 2, rules: rules('YAREFN', ObjectType.Building) };
        const harvester = new Harvester(10, 1, 0);
        const priority = (owned: any[]) => harvester.getPriority(apiOver(owned), { name: 'yuri' } as any, {} as any, null);
        expect(priority([smin])).toBe(0);
        expect(priority([smin, yarefn])).toBeGreaterThan(0);
    });
});

describe('getPlayerData for a house without a start location (scenario-load AC-8, SPEC-HSCN-13)', () => {
    const apiOver = (players: any[]) => {
        const game: any = {
            rules: {},
            map: { startingLocations: [{ x: 3, y: 4 }, { x: 40, y: 50 }] },
            getPlayerByName: (name: string) => players.find((p) => p.name === name),
        };
        return new GameApi(game, false);
    };
    const house = (name: string, startLocation: number | undefined) =>
        ({ name, startLocation, country: undefined, isObserver: false, isAi: false, isCombatant: () => true, credits: 0 });

    test('a campaign house (startLocation undefined) reads no start location and does not throw', () => {
        const api = apiOver([house('campaign', undefined), house('skirmish', 1)]);
        expect(api.getPlayerData('campaign').startLocation).toBeUndefined();
        expect(api.getPlayerData('skirmish').startLocation).toEqual(expect.objectContaining({ x: 40, y: 50 }));
    });
});
