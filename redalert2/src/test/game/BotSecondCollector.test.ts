import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { ObjectType } from '@/engine/type/ObjectType';
import { QueueStatus, QueueType } from '@/game/player/production/ProductionQueue';
import { QueueController } from '@/game/ai/thirdpartbot/builtIn/bot/logic/building/queueController';

// Task bot-second-miner (yr-port 5.6b), SPEC-BOT-14..16. The bot's queue choice
// while it has too few ore collectors. In the live runs of bot-full-game the
// Allied and Soviet bots kept one collector for 4400 ticks after the war
// factory stood: every active queue draws about the same credits per tick
// (ProductionTrait.tickQueue), so each infantry item took a share of the
// collector's money.
//
// Costs and keys are the retail ones (rulesmd.ini): HARV/CMIN Cost=1400 with
// Prerequisite=<war factory>,PROC; NAWEAP/GAWEAP Cost=2000; E2 100, E1 200.
const ini = new IniFile([
    '[HARV]', 'Cost=1400', 'Harvester=yes', 'Owner=Russians,Confederation,Africans,Arabs', 'Prerequisite=NAWEAP,PROC',
    '[CMIN]', 'Cost=1400', 'Harvester=yes', 'Owner=British,French,Germans,Americans,Alliance', 'Prerequisite=GAWEAP,PROC',
    '[SLAV]', 'Cost=0', 'Slaved=yes', 'Owner=YuriCountry',
    '[NACNST]', 'Cost=3000', 'ConstructionYard=yes',
    '[NAREFN]', 'Cost=2000', 'Refinery=yes',
    '[GAREFN]', 'Cost=2000', 'Refinery=yes',
    '[NAWEAP]', 'Cost=2000', 'Factory=UnitType',
    '[GAWEAP]', 'Cost=2000', 'Factory=UnitType',
    '[NAHAND]', 'Cost=500', 'Factory=InfantryType',
    '[NARADR]', 'Cost=1000',
    '[NAPOWR]', 'Cost=600',
    '[NALASR]', 'Cost=500',
    '[E2]', 'Cost=100', 'Owner=Russians',
    '[E1]', 'Cost=200', 'Owner=Americans',
    '[INIT]', 'Cost=200', 'Owner=YuriCountry',
    '[HTNK]', 'Cost=900', 'Owner=Russians',
].join('\n'));

const TYPES: Record<string, ObjectType> = {
    HARV: ObjectType.Vehicle, CMIN: ObjectType.Vehicle, HTNK: ObjectType.Vehicle,
    E2: ObjectType.Infantry, E1: ObjectType.Infantry, INIT: ObjectType.Infantry, SLAV: ObjectType.Infantry,
};
const RULES = new Map<string, TechnoRules>();
const rules = (name: string): TechnoRules => {
    if (!RULES.has(name)) {
        RULES.set(name, new TechnoRules(TYPES[name] ?? ObjectType.Building, ini.getSection(name) as any, 0, {}));
    }
    return RULES.get(name)!;
};

type Scene = {
    country: string;
    credits: number;
    /** Names of the objects the bot owns. */
    owned: string[];
    /** Names the bot can queue now, by queue. */
    options: Partial<Record<QueueType, string[]>>;
    /** Mission requests: name -> priority. */
    requests?: Record<string, number>;
    /**
     * Hostiles near the construction yard, as the match awareness reports them
     * (the DefenceMission signal). Left out, the context has no match awareness.
     */
    hostilesNearBase?: boolean;
    /** Names already in the bot's production queues (queued or being built), by queue. */
    inQueue?: Partial<Record<QueueType, string[]>>;
};

const HOSTILE_ID = 99;

/**
 * Runs one QueueController update over a stub game. Returns what it queued, in
 * order, and the collector reserve that the bot's debug text reports.
 */
function run(scene: Scene): { queued: string[]; reserve: number | undefined } {
    const owned = scene.owned.map((name, i) => ({ id: i + 1, rules: rules(name) }));
    const queued: string[] = [];
    const playerData = {
        name: 'bot', credits: scene.credits, country: { name: scene.country },
        power: { total: 100, drain: 0, isLowPower: false },
    };
    const game: any = {
        getCurrentTick: () => 5000,
        getPlayerData: () => playerData,
        getVisibleUnits: (_name: string, _kind: string, filter: (r: any) => boolean = () => true) =>
            owned.filter((o) => filter(o.rules)).map((o) => o.id),
        getUnitData: (id: number) => (id === HOSTILE_ID ? { id, owner: 'enemy' } : undefined),
        getGameObjectData: () => ({ tile: { rx: 10, ry: 10 } }),
        getPurchaseValue: (_name: string, r: TechnoRules) => r.cost,
        getEnemyUnitsGlobal: () => [],
        generateRandomInt: (min: number) => min,
        rulesApi: {
            ai: { creditReserve: 100 },
            vehicleRules: { get: (name: string) => (TYPES[name] === ObjectType.Vehicle ? rules(name) : undefined) },
            buildingRules: { get: (name: string) => (ini.getSection(name) && !TYPES[name] ? rules(name) : undefined) },
        },
    };
    const actions: any = {
        queueForProduction: (queue: QueueType, name: string) => queued.push(`${QueueType[queue]}:${name}`),
        unqueueFromProduction: () => undefined,
        pauseProduction: () => undefined,
        resumeProduction: () => undefined,
        toggleRepairWrench: () => undefined,
        placeBuilding: () => undefined,
    };
    const production: any = {
        getAvailableObjects: (queue: QueueType) => (scene.options[queue] ?? []).map(rules),
        getQueueData: (queue: QueueType) => {
            const items = (scene.inQueue?.[queue] ?? []).map((name) => ({ rules: rules(name), quantity: 1 }));
            const status = items.length > 0 ? QueueStatus.Active : QueueStatus.Idle;
            return { status, type: queue, size: items.length, maxSize: 1, items };
        },
    };
    const requests = new Map(Object.entries(scene.requests ?? {}).map(
        ([name, priority]) => [name, { priority, specificLocation: null }] as [string, any]));
    const matchAwareness = scene.hostilesNearBase === undefined ? undefined : {
        getHostilesNearPoint2d: () => (scene.hostilesNearBase ? [{ x: 11, y: 10, unitId: HOSTILE_ID }] : []),
    };
    const controller = new QueueController();
    controller.onAiUpdate(
        { game, player: { name: 'bot', actions, production }, matchAwareness } as any, null, requests, () => undefined);
    const reserve = /Collector hold: \w+, reserve (\d+)/.exec(controller.getGlobalDebugText(game, production))?.[1];
    return { queued, reserve: reserve === undefined ? undefined : Number(reserve) };
}

/** What one update queued, in order. */
const update = (scene: Scene): string[] => run(scene).queued;

/** One refinery, one collector, a barracks and a war factory: the state the live runs sat in. */
const SIDES = [
    { side: 'Soviet', country: 'Russians', collector: 'HARV', refinery: 'NAREFN', factory: 'NAWEAP', infantry: 'E2' },
    { side: 'Allied', country: 'Americans', collector: 'CMIN', refinery: 'GAREFN', factory: 'GAWEAP', infantry: 'E1' },
];

describe('SPEC-BOT-14..16: the second ore collector comes before the army', () => {
    for (const s of SIDES) {
        const base = (credits: number, extra: Partial<Scene> = {}): Scene => ({
            country: s.country,
            credits,
            owned: ['NACNST', s.refinery, s.factory, 'NAHAND', s.collector],
            options: { [QueueType.Infantry]: [s.infantry], [QueueType.Vehicles]: [s.collector] },
            ...extra,
        });

        test(`AC-1 (${s.side}): with one refinery, one collector and draining credits, a mission's infantry request does not start; the collector does`, () => {
            expect(update(base(900, { requests: { [s.infantry]: 50 } }))).toEqual([`Vehicles:${s.collector}`]);
        });

        test(`AC-1 (${s.side}): background production starts no infantry either`, () => {
            // 900 is above the default unit reserve (600), which was the only gate.
            expect(update(base(900))).toEqual([`Vehicles:${s.collector}`]);
        });

        test(`AC-2 (${s.side}): one credit under the collector's cost starts no infantry, the cost plus the item starts it`, () => {
            const cost = rules(s.infantry).cost;
            expect(update(base(1399, { requests: { [s.infantry]: 50 } }))).toEqual([`Vehicles:${s.collector}`]);
            expect(update(base(1400 + cost - 1, { requests: { [s.infantry]: 50 } }))).toEqual([`Vehicles:${s.collector}`]);
            expect(update(base(1400 + cost, { requests: { [s.infantry]: 50 } })))
                .toEqual([`Infantry:${s.infantry}`, `Vehicles:${s.collector}`]);
        });

        // Without a war factory the factory term enters the reserve only while
        // the bot is buying that factory: it is the top Structures decision or
        // it is in the Structures queue. Live, a bot that kept the term with no
        // factory on the way froze 3400 credits for 3700 ticks.
        const noFactory = (credits: number, extra: Partial<Scene> = {}): Scene => base(credits, {
            owned: ['NACNST', s.refinery, 'NAHAND', s.collector],
            options: { [QueueType.Infantry]: [s.infantry] },
            requests: { [s.infantry]: 50 },
            ...extra,
        });
        const factoryDecided = (credits: number, extra: Partial<Scene> = {}): Scene => noFactory(credits, {
            options: { [QueueType.Infantry]: [s.infantry], [QueueType.Structures]: [s.factory] },
            requests: { [s.infantry]: 50, [s.factory]: 15 },
            ...extra,
        });

        test(`AC-2 (${s.side}): without a war factory that nothing builds or decides, the reserve is the collector's cost only`, () => {
            const cost = rules(s.infantry).cost;
            expect(run(noFactory(1400 + cost)).reserve).toBe(1400);
            expect(update(noFactory(1400 + cost - 1))).toEqual([]);
            expect(update(noFactory(1400 + cost))).toEqual([`Infantry:${s.infantry}`]);
        });

        test(`AC-2 (${s.side}): while the war factory is the top Structures decision, the reserve also holds its cost`, () => {
            const cost = rules(s.infantry).cost;
            expect(run(factoryDecided(3400 + cost)).reserve).toBe(3400);
            expect(update(factoryDecided(3400 + cost - 1))).toEqual([`Structures:${s.factory}`]);
            expect(update(factoryDecided(3400 + cost))).toEqual([`Structures:${s.factory}`, `Infantry:${s.infantry}`]);
        });

        test(`AC-2 (${s.side}): while the war factory is in the Structures queue, the reserve also holds its cost`, () => {
            const building = (credits: number): Scene => noFactory(credits, {
                inQueue: { [QueueType.Structures]: [s.factory] },
            });
            const cost = rules(s.infantry).cost;
            expect(run(building(3400 + cost)).reserve).toBe(3400);
            expect(update(building(3400 + cost - 1))).toEqual([]);
            expect(update(building(3400 + cost))).toEqual([`Infantry:${s.infantry}`]);
        });

        test(`AC-2 (${s.side}): while the collector is in its queue, its cost leaves the reserve`, () => {
            const collecting = (credits: number): Scene => base(credits, {
                inQueue: { [QueueType.Vehicles]: [s.collector] },
                requests: { [s.infantry]: 50 },
            });
            const cost = rules(s.infantry).cost;
            expect(run(collecting(cost)).reserve).toBe(0);
            // The credits buy the infantry and nothing else: the 1400 of the
            // collector that is being built no longer stands in the way.
            expect(update(collecting(cost))).toEqual([`Infantry:${s.infantry}`]);
        });

        test(`AC-2 (${s.side}): under attack, without a war factory, the reserve is the collector's cost only`, () => {
            const besieged = (credits: number, hostilesNearBase: boolean): Scene =>
                factoryDecided(credits, { hostilesNearBase });
            const cost = rules(s.infantry).cost;
            // Background production is the only source of new defenders, so the
            // war factory's 2000 must not keep them from starting.
            expect(update(besieged(1400 + cost - 1, true))).toEqual([`Structures:${s.factory}`]);
            expect(update(besieged(1400 + cost, true))).toEqual([`Structures:${s.factory}`, `Infantry:${s.infantry}`]);
            expect(update(besieged(3400 + cost - 1, true))).toEqual([`Structures:${s.factory}`, `Infantry:${s.infantry}`]);
            // The same bot with nobody at its base still holds the factory's cost.
            expect(update(besieged(1400 + cost, false))).toEqual([`Structures:${s.factory}`]);
            expect(update(besieged(3400 + cost - 1, false))).toEqual([`Structures:${s.factory}`]);
        });

        test(`control (${s.side}): with two collectors the same credits buy infantry`, () => {
            const two = base(900, { requests: { [s.infantry]: 50 } });
            two.owned.push(s.collector);
            // The mission's request and the collector the bot still wants (harvester.ts keeps a
            // positive priority up to four per refinery) both start; nothing is held.
            expect(update(two)).toEqual([`Infantry:${s.infantry}`, `Vehicles:${s.collector}`]);
        });
    }

    const soviet = (credits: number, extra: Partial<Scene> = {}): Scene => ({
        country: 'Russians',
        credits,
        owned: ['NACNST', 'NAREFN', 'NAWEAP', 'NAHAND', 'HARV'],
        options: { [QueueType.Infantry]: ['E2'], [QueueType.Vehicles]: ['HARV', 'HTNK'] },
        ...extra,
    });

    test("AC-1: a mission's tank does not go ahead of the collector on the collector's own queue, whatever the credits", () => {
        const vehicles = update(soviet(10000, { requests: { HTNK: 80 } })).filter((q) => q.startsWith('Vehicles:'));
        expect(vehicles).toEqual(['Vehicles:HARV']);
    });

    test('a tech structure waits for the collector, a power emergency and a defence do not', () => {
        const withStructures = (requests: Record<string, number>): Scene => soviet(900, {
            options: {
                [QueueType.Vehicles]: ['HARV'],
                [QueueType.Structures]: ['NARADR', 'NAPOWR'],
                [QueueType.Armory]: ['NALASR'],
            },
            requests,
        });
        expect(update(withStructures({ NARADR: 10 }))).toEqual(['Vehicles:HARV']);
        // PowerPlant.getPriority returns 100 on low power; the collector's own priority here is 45.
        expect(update(withStructures({ NAPOWR: 100 }))).toEqual(['Structures:NAPOWR', 'Vehicles:HARV']);
        expect(update(withStructures({ NALASR: 4 }))).toEqual(['Armory:NALASR', 'Vehicles:HARV']);
    });

    test('before the war factory stands no structure is held: each one is on the path to the collector', () => {
        expect(update(soviet(900, {
            owned: ['NACNST', 'NAREFN', 'NAHAND', 'HARV'],
            options: { [QueueType.Structures]: ['NAWEAP'] },
            requests: { NAWEAP: 15 },
        }))).toEqual(['Structures:NAWEAP']);
    });

    test('control: a bot with no construction yard and no war factory cannot reach a collector, so nothing is held', () => {
        expect(update(soviet(900, {
            owned: ['NAREFN', 'NAHAND', 'HARV'],
            options: { [QueueType.Infantry]: ['E2'] },
            requests: { E2: 50 },
        }))).toEqual(['Infantry:E2']);
    });

    test('control: a Yuri bot buys no collector from a factory, so its infantry is not held', () => {
        expect(update({
            country: 'YuriCountry',
            credits: 900,
            owned: ['NACNST', 'NAHAND'],
            options: { [QueueType.Infantry]: ['INIT'] },
            requests: { INIT: 50 },
        })).toEqual(['Infantry:INIT']);
    });
});
