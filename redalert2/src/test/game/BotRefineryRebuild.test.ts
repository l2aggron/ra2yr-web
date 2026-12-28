import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { ObjectType } from '@/engine/type/ObjectType';
import { QueueStatus, QueueType } from '@/game/player/production/ProductionQueue';
import { QueueController } from '@/game/ai/thirdpartbot/builtIn/bot/logic/building/queueController';
import { BuiltInBot } from '@/game/ai/thirdpartbot/builtIn/bot/bot';
import { Countries } from '@/game/ai/thirdpartbot/builtIn/bot/logic/common/utils';

// Task bot-refinery-rebuild (yr-port 5.6d), SPEC-BOT-18..21. A bot that lost
// its only refinery at 0 credits never rebuilt it: the emergency sell counted a
// live ore collector as income, its sell ladder held only luxury buildings that
// an early base does not own, and the unit queues drew the same credits per
// tick as the queued refinery (ProductionTrait.tickQueue).
//
// Costs, power, factories and flags are the retail ones (rulesmd.ini).
const ini = new IniFile([
    '[GACNST]', 'Cost=3000', 'Power=0', 'Factory=BuildingType', 'ConstructionYard=yes',
    '[NACNST]', 'Cost=3000', 'Power=0', 'Factory=BuildingType', 'ConstructionYard=yes',
    '[YACNST]', 'Cost=3000', 'Power=0', 'Factory=BuildingType', 'ConstructionYard=yes',
    '[GAPOWR]', 'Cost=800', 'Power=200', 'BuildCat=Power',
    '[NAPOWR]', 'Cost=600', 'Power=150', 'BuildCat=Power',
    '[YAPOWR]', 'Cost=600', 'Power=150', 'BuildCat=Power',
    '[GAREFN]', 'Cost=2000', 'Power=-50', 'Refinery=yes', 'BuildCat=Resource',
    '[NAREFN]', 'Cost=2000', 'Power=-50', 'Refinery=yes', 'BuildCat=Resource',
    '[YAREFN]', 'Cost=1500', 'Power=0', 'BuildCat=Resource', 'Unsellable=yes', 'Enslaves=SLAV',
    '[GAPILE]', 'Cost=500', 'Power=-10', 'Factory=InfantryType', 'BuildCat=Tech',
    '[NAHAND]', 'Cost=500', 'Power=-10', 'Factory=InfantryType', 'BuildCat=Tech',
    '[GAWEAP]', 'Cost=2000', 'Power=-25', 'Factory=UnitType', 'BuildCat=Tech',
    '[NAWEAP]', 'Cost=2000', 'Power=-25', 'Factory=UnitType', 'BuildCat=Tech',
    '[AMRADR]', 'Cost=1000', 'Power=-50', 'Factory=AircraftType', 'BuildCat=Tech',
    '[NARADR]', 'Cost=1000', 'Power=-50', 'BuildCat=Tech',
    '[GATECH]', 'Cost=2000', 'Power=-100', 'BuildCat=Tech',
    '[GAPILL]', 'Cost=500', 'Power=0', 'BuildCat=Combat', 'IsBaseDefense=yes',
    '[NALASR]', 'Cost=500', 'Power=0', 'BuildCat=Combat', 'IsBaseDefense=yes',
    '[CMIN]', 'Cost=1400', 'Harvester=yes', 'Owner=British,French,Germans,Americans,Alliance', 'Prerequisite=GAWEAP,PROC',
    '[HARV]', 'Cost=1400', 'Harvester=yes', 'Owner=Russians,Confederation,Africans,Arabs', 'Prerequisite=NAWEAP,PROC',
    '[SMIN]', 'Cost=1500', 'Unsellable=yes', 'Enslaves=SLAV', 'Owner=YuriCountry',
    '[E1]', 'Cost=200', 'Owner=British,French,Germans,Americans,Alliance',
    '[E2]', 'Cost=100', 'Owner=Russians,Confederation,Africans,Arabs',
    '[INIT]', 'Cost=200', 'Owner=YuriCountry',
    '[MTNK]', 'Cost=700', 'Owner=British,French,Germans,Americans,Alliance',
].join('\n'));

const TYPES: Record<string, ObjectType> = {
    CMIN: ObjectType.Vehicle, HARV: ObjectType.Vehicle, SMIN: ObjectType.Vehicle, MTNK: ObjectType.Vehicle,
    E1: ObjectType.Infantry, E2: ObjectType.Infantry, INIT: ObjectType.Infantry,
};
const RULES = new Map<string, TechnoRules>();
const rules = (name: string): TechnoRules => {
    if (!RULES.has(name)) {
        RULES.set(name, new TechnoRules(TYPES[name] ?? ObjectType.Building, ini.getSection(name) as any, 0, {}));
    }
    return RULES.get(name)!;
};
const typed = (type: ObjectType) => ({
    get: (name: string) => (ini.getSection(name) && (TYPES[name] ?? ObjectType.Building) === type ? rules(name) : undefined),
});
const rulesApi = () => ({
    ai: { creditReserve: 100 },
    aircraftRules: typed(ObjectType.Aircraft),
    buildingRules: typed(ObjectType.Building),
    infantryRules: typed(ObjectType.Infantry),
    vehicleRules: typed(ObjectType.Vehicle),
});

// ---------------------------------------------------------------------------
// The emergency sell (SPEC-BOT-18, SPEC-BOT-19), through BuiltInBot itself.
// ---------------------------------------------------------------------------

/** A bot over a stub game. `pass(tick)` runs one emergency-sell pass and returns the names it sold. */
function sellingBot(owned: string[], credits = 0) {
    const objects = owned.map((name, i) => ({ id: i + 1, name }));
    const sold: string[] = [];
    const game: any = {
        tick: 0,
        getCurrentTick: () => game.tick,
        getPlayerData: () => ({ name: 'bot', credits }),
        getVisibleUnits: (_name: string, _kind: string, filter: (r: any) => boolean = () => true) =>
            objects.filter((o) => filter(rules(o.name))).map((o) => o.id),
        getGameObjectData: (id: number) => {
            const o = objects.find((x) => x.id === id);
            return o && { id, name: o.name, rules: rules(o.name), tile: { rx: 10, ry: 10 } };
        },
        rulesApi: rulesApi(),
    };
    const bot = new BuiltInBot('bot', Countries.USA, [], false);
    bot.setGameApi(game);
    bot.setActionsApi({
        sellBuilding: (id: number) => {
            const index = objects.findIndex((o) => o.id === id);
            sold.push(objects[index].name);
            // The sale takes the building away before the next pass.
            objects.splice(index, 1);
        },
    });
    return {
        pass(tick: number): string[] {
            game.tick = tick;
            const before = sold.length;
            (bot as any).maybeEmergencySell({ game, player: { name: 'bot' } });
            return sold.slice(before);
        },
        /** Ids of the buildings still owned, by name. */
        ids: (name: string) => objects.filter((o) => o.name === name).map((o) => o.id),
    };
}

/** The Allied base of the live runs at tick ~5000, with its refinery lost. */
const ALLIED_EARLY = ['GACNST', 'GAPOWR', 'GAPILE', 'GAWEAP', 'AMRADR'];

describe('SPEC-BOT-18: income is a refinery or a mobile Slave Miner, not an ore collector', () => {
    test('AC-1: a broke bot with two ore collectors and no refinery counts itself without income and sells', () => {
        const bot = sellingBot([...ALLIED_EARLY, 'GATECH', 'CMIN', 'CMIN']);
        expect(bot.pass(1000)).toEqual(['GATECH']);
    });

    test('AC-1 (Soviet): two war miners and no refinery, the same', () => {
        const bot = sellingBot(['NACNST', 'NAPOWR', 'NAHAND', 'NAWEAP', 'NARADR', 'HARV', 'HARV']);
        expect(bot.pass(1000)).toEqual(['NARADR']);
    });

    test('AC-1 control: a refinery is income, so nothing is sold', () => {
        expect(sellingBot([...ALLIED_EARLY, 'GAREFN', 'GATECH', 'CMIN']).pass(1000)).toEqual([]);
    });

    test('AC-1 control: a mobile Slave Miner is income (SPEC-BOT-13), so nothing is sold', () => {
        expect(sellingBot([...ALLIED_EARLY, 'GATECH', 'SMIN']).pass(1000)).toEqual([]);
    });
});

describe('SPEC-BOT-19: a broke bot without income sells one building per pass to rebuild its refinery', () => {
    test('AC-2: one building per pass, passes at least 450 ticks apart, and only below 100 credits', () => {
        const bot = sellingBot([...ALLIED_EARLY, 'GATECH', 'GAPILL', 'CMIN']);
        expect(bot.pass(1000)).toEqual(['GATECH']);
        expect(bot.pass(1449)).toEqual([]);
        expect(bot.pass(1450)).toEqual(['GAPILL']);
        expect(sellingBot([...ALLIED_EARLY, 'GATECH', 'CMIN'], 100).pass(1000)).toEqual([]);
        expect(sellingBot([...ALLIED_EARLY, 'GATECH', 'CMIN'], 99).pass(1000)).toEqual(['GATECH']);
    });

    test('AC-3 step a: the luxury ladder goes first, ahead of a defence and a factory copy', () => {
        const bot = sellingBot([...ALLIED_EARLY, 'GAPILE', 'GAPILL', 'GATECH', 'CMIN']);
        expect(bot.pass(1000)).toEqual(['GATECH']);
    });

    test('AC-3 step b: with no ladder building, a base defence, ahead of a factory copy', () => {
        const bot = sellingBot([...ALLIED_EARLY, 'GAPILE', 'GAPILL', 'CMIN']);
        expect(bot.pass(1000)).toEqual(['GAPILL']);
        const soviet = sellingBot(['NACNST', 'NAPOWR', 'NAHAND', 'NAWEAP', 'NALASR', 'HARV']);
        expect(soviet.pass(1000)).toEqual(['NALASR']);
    });

    test('AC-3 step c: with no defence, the second copy of a factory type; the first copy stays', () => {
        const bot = sellingBot([...ALLIED_EARLY, 'GAPILE', 'CMIN']);
        const [first] = bot.ids('GAPILE');
        expect(bot.pass(1000)).toEqual(['GAPILE']);
        expect(bot.ids('GAPILE')).toEqual([first]);
    });

    test('AC-3 step d: with nothing else, the most expensive other building (the early Allied base sells its war factory)', () => {
        // GAWEAP 2000 over AMRADR 1000 and GAPILE 500. AMRADR is out of the
        // ladder on purpose (the Allied aircraft factory), but not out of step d.
        const bot = sellingBot([...ALLIED_EARLY, 'CMIN']);
        expect(bot.pass(1000)).toEqual(['GAWEAP']);
        expect(bot.pass(1450)).toEqual(['AMRADR']);
        expect(bot.pass(1900)).toEqual(['GAPILE']);
    });

    test('AC-4: never the construction yard, a power plant or a refinery', async () => {
        // Two yards and two plants: neither a copy nor the most expensive goes.
        const bot = sellingBot(['GACNST', 'GACNST', 'GAPOWR', 'GAPOWR', 'CMIN']);
        expect(bot.pass(1000)).toEqual([]);
        // A refinery is income, so a broke bot never owns one; the selection
        // itself must still pass it over.
        const { pickEmergencySale } = await import('@/game/ai/thirdpartbot/builtIn/bot/logic/building/emergencySale');
        const owned = ['GACNST', 'GAPOWR', 'GAREFN', 'NAREFN'].map((name, i) => ({ id: i + 1, rules: rules(name) }));
        expect(pickEmergencySale(owned)).toBeUndefined();
        owned.push({ id: 9, rules: rules('GAPILE') });
        expect(pickEmergencySale(owned)?.rules.name).toBe('GAPILE');
    });

    test('AC-5: without a construction yard nothing is sold (the fire sale covers that base)', () => {
        expect(sellingBot(['GAPOWR', 'GAPILE', 'GAWEAP', 'GATECH', 'CMIN']).pass(1000)).toEqual([]);
        expect(sellingBot(['GAPOWR', 'GAPILE', 'GAWEAP', 'GATECH']).pass(1000)).toEqual([]);
    });
});

// ---------------------------------------------------------------------------
// The refinery hold in the queue controller (SPEC-BOT-20, SPEC-BOT-21).
// ---------------------------------------------------------------------------

type Scene = {
    country: string;
    credits: number;
    owned: string[];
    options: Partial<Record<QueueType, string[]>>;
    /** Mission requests: name -> priority. */
    requests?: Record<string, number>;
    /** Hostiles near the construction yard (the DefenceMission signal). Left out, the context has no match awareness. */
    hostilesNearBase?: boolean;
    inQueue?: Partial<Record<QueueType, string[]>>;
};

const HOSTILE_ID = 99;

/** One QueueController update over a stub game: what it queued, in order, and its debug text. */
function run(scene: Scene): { queued: string[]; debug: string } {
    const owned = scene.owned.map((name, i) => ({ id: i + 1, rules: rules(name) }));
    const queued: string[] = [];
    const playerData = {
        name: 'bot', credits: scene.credits, country: { name: scene.country },
        power: { total: 1000, drain: 0, isLowPower: false },
    };
    const game: any = {
        getCurrentTick: () => 9000,
        getPlayerData: () => playerData,
        getVisibleUnits: (_name: string, _kind: string, filter: (r: any) => boolean = () => true) =>
            owned.filter((o) => filter(o.rules)).map((o) => o.id),
        getUnitData: (id: number) => (id === HOSTILE_ID ? { id, owner: 'enemy', rules: { harvester: false }, primaryWeapon: { name: '120mm' }, tile: { rx: 11, ry: 10 } } : undefined),
        getGameObjectData: (id: number) => {
            const o = owned.find((x) => x.id === id);
            return { id, name: o?.rules.name, tile: { rx: 10, ry: 10 } };
        },
        getUnitsInArea: () => [],
        getPurchaseValue: (_name: string, r: TechnoRules) => r.cost,
        getEnemyUnitsGlobal: () => [],
        generateRandomInt: (min: number) => min,
        rulesApi: rulesApi(),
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
    return { queued, debug: controller.getGlobalDebugText(game, production) };
}
const update = (scene: Scene): string[] => run(scene).queued;
const refineryReserve = (scene: Scene): number | undefined => {
    const match = /Refinery hold: \w+, reserve (\d+)/.exec(run(scene).debug);
    return match ? Number(match[1]) : undefined;
};

const SIDES = [
    {
        side: 'Allied', country: 'Americans', yard: 'GACNST', power: 'GAPOWR', refinery: 'GAREFN', barracks: 'GAPILE',
        factory: 'GAWEAP', collector: 'CMIN', infantry: 'E1', defence: 'GAPILL',
    },
    {
        side: 'Soviet', country: 'Russians', yard: 'NACNST', power: 'NAPOWR', refinery: 'NAREFN', barracks: 'NAHAND',
        factory: 'NAWEAP', collector: 'HARV', infantry: 'E2', defence: 'NALASR',
    },
];

describe('SPEC-BOT-20, SPEC-BOT-21: with a yard and no refinery, the refinery comes before the army and the lesser structures', () => {
    for (const s of SIDES) {
        // Two collectors, so the collector hold of SPEC-BOT-14 is out of play:
        // what holds here is the refinery hold alone.
        const base = (credits: number, extra: Partial<Scene> = {}): Scene => ({
            country: s.country,
            credits,
            owned: [s.yard, s.power, s.barracks, s.factory, s.collector, s.collector],
            options: { [QueueType.Infantry]: [s.infantry], [QueueType.Structures]: [s.refinery, s.power] },
            ...extra,
        });
        const price = () => rules(s.infantry).cost;
        const refineryCost = () => rules(s.refinery).cost;

        test(`AC-6 (${s.side}): a mission's infantry starts only if the purchase leaves the refinery's price in the bank`, () => {
            const want = { [s.infantry]: 50 };
            expect(refineryReserve(base(5000, { requests: want }))).toBe(refineryCost());
            expect(update(base(refineryCost() + price() - 1, { requests: want }))).toEqual([]);
            expect(update(base(refineryCost() + price(), { requests: want }))).toEqual([`Infantry:${s.infantry}`]);
        });

        test(`AC-6 (${s.side}): background production keeps the same reserve`, () => {
            expect(update(base(refineryCost() + price() - 1))).toEqual([]);
            expect(update(base(refineryCost() + price()))).toEqual([`Infantry:${s.infantry}`]);
        });

        test(`AC-6 (${s.side}): the reserve stays the refinery's full price while the refinery is in the Structures queue`, () => {
            const building = (credits: number): Scene => base(credits, {
                inQueue: { [QueueType.Structures]: [s.refinery] },
                requests: { [s.infantry]: 50 },
            });
            expect(refineryReserve(building(5000))).toBe(refineryCost());
            expect(update(building(refineryCost() + price() - 1))).toEqual([]);
            expect(update(building(refineryCost() + price()))).toEqual([`Infantry:${s.infantry}`]);
        });

        test(`AC-7 (${s.side}): a structure below the refinery's priority does not start, whatever the credits; the refinery and a structure at or above it do`, () => {
            // The refinery's priority with none owned is 50 (SPEC-BOT-3a).
            expect(update(base(10000, { options: { [QueueType.Structures]: [s.refinery, s.power] }, requests: { [s.power]: 10 } })))
                .toEqual([]);
            expect(update(base(10000, { options: { [QueueType.Structures]: [s.refinery, s.power] }, requests: { [s.power]: 49 } })))
                .toEqual([]);
            expect(update(base(10000, { options: { [QueueType.Structures]: [s.refinery, s.power] }, requests: { [s.power]: 100 } })))
                .toEqual([`Structures:${s.power}`]);
            expect(update(base(0, { options: { [QueueType.Structures]: [s.refinery] }, requests: { [s.refinery]: 50 } })))
                .toEqual([`Structures:${s.refinery}`]);
        });

        test(`AC-8 (${s.side}): a defence on the Armory queue starts as without the hold`, () => {
            expect(update(base(600, {
                options: { [QueueType.Structures]: [s.refinery], [QueueType.Armory]: [s.defence] },
                requests: { [s.defence]: 4 },
            }))).toEqual([`Armory:${s.defence}`]);
        });

        test(`AC-9 (${s.side}): while hostiles stand at the base the unit-queue term is dropped; the structure term stays`, () => {
            const besieged = (hostilesNearBase: boolean, extra: Partial<Scene> = {}): Scene =>
                base(price(), { requests: { [s.infantry]: 50 }, hostilesNearBase, ...extra });
            expect(update(besieged(true))).toEqual([`Infantry:${s.infantry}`]);
            expect(update(besieged(false))).toEqual([]);
            expect(update(besieged(true, {
                credits: 10000,
                options: { [QueueType.Structures]: [s.refinery, s.power] },
                requests: { [s.power]: 10 },
            }))).toEqual([]);
        });

        test(`SPEC-BOT-20 (${s.side}): with one collector the refinery hold stands in place of the collector hold`, () => {
            const one = base(5000, { owned: [s.yard, s.power, s.barracks, s.factory, s.collector], requests: { [s.infantry]: 50 } });
            const { debug } = run(one);
            expect(debug).toContain(`Refinery hold: ${s.refinery}, reserve ${refineryCost()}`);
            expect(debug).not.toContain('Collector hold');
            expect(update({ ...one, credits: refineryCost() + price() - 1 })).toEqual([]);
        });

        test(`control (${s.side}): with a refinery there is no refinery hold`, () => {
            const owned = base(price(), { requests: { [s.infantry]: 50 } });
            owned.owned.push(s.refinery);
            expect(refineryReserve(owned)).toBeUndefined();
            expect(update(owned)).toEqual([`Infantry:${s.infantry}`]);
        });

        test(`control (${s.side}): without a construction yard there is no refinery hold`, () => {
            const yardless = base(price(), { requests: { [s.infantry]: 50 } });
            yardless.owned = yardless.owned.filter((name) => name !== s.yard);
            expect(update(yardless)).toEqual([`Infantry:${s.infantry}`]);
        });

        test(`control (${s.side}): with no refinery to queue (no power plant yet) there is no refinery hold`, () => {
            expect(update(base(price(), { options: { [QueueType.Infantry]: [s.infantry] }, requests: { [s.infantry]: 50 } })))
                .toEqual([`Infantry:${s.infantry}`]);
        });
    }

    test('control: a Yuri bot is outside the hold (its refinery is the Slave Miner)', () => {
        expect(update({
            country: 'YuriCountry',
            credits: 200,
            owned: ['YACNST', 'YAPOWR'],
            options: { [QueueType.Infantry]: ['INIT'], [QueueType.Structures]: ['YAREFN'] },
            requests: { INIT: 50 },
        })).toEqual(['Infantry:INIT']);
    });
});
