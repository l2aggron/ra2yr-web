import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { ObjectType } from '@/engine/type/ObjectType';
import { QueueStatus, QueueType } from '@/game/player/production/ProductionQueue';
import { BUILDING_NAME_TO_RULES } from '@/game/ai/thirdpartbot/builtIn/bot/logic/building/buildingRules';
import { QueueController } from '@/game/ai/thirdpartbot/builtIn/bot/logic/building/queueController';
import { MissionController } from '@/game/ai/thirdpartbot/builtIn/bot/logic/mission/missionController';
import { BaseBuildingMission } from '@/game/ai/thirdpartbot/builtIn/bot/logic/mission/missions/baseBuildingMission';
import { BOT_PERSONALITIES, BRUTAL_BOT_PROFILE, resolveBotConfig } from '@/game/ai/thirdpartbot/builtIn/botProfiles';
import { BOT_DOCTRINES, OPENING_BOOKS } from '@/game/ai/thirdpartbot/builtIn/bot/strategy/doctrines';

// Task bot-second-miner (yr-port 5.6b, fourth round, with 5.6g), SPEC-BOT-3a..3c
// and SPEC-BOT-17: the order of the bot's opening structures.
//
// Measured in a headless match of the real game (Americans against Russians,
// riverram, Brutal): each bot built every opening structure twice, because the
// queue controller started a second copy from the request that was left over
// from the first; the barracks stood before the refinery; and the American
// bot's radar outranked its war factory. The first refinery stood at tick
// 2822-3030, about 950 ticks late, and the American bot built no war factory.
//
// Costs, power and prerequisites are the retail ones (rulesmd.ini). Adjacent= is
// wide enough for the stub map below to offer a cell outside the 2-cell gap
// that the bot keeps around a building.
const ini = new IniFile([
    '[GACNST]', 'Cost=3000', 'Adjacent=6', 'ConstructionYard=yes', 'Power=0',
    '[GAPOWR]', 'Cost=800', 'Adjacent=6', 'Power=200', 'Prerequisite=GACNST',
    '[GAREFN]', 'Cost=2000', 'Adjacent=6', 'Power=-50', 'Refinery=yes', 'Prerequisite=POWER,GACNST',
    '[GAPILE]', 'Cost=500', 'Adjacent=6', 'Power=-10', 'Factory=InfantryType', 'Prerequisite=POWER,GACNST',
    '[GAWEAP]', 'Cost=2000', 'Adjacent=6', 'Power=-25', 'Factory=UnitType', 'Prerequisite=PROC,GAPILE,GACNST',
    '[AMRADR]', 'Cost=1000', 'Adjacent=6', 'Power=-50', 'Prerequisite=GAREFN,GACNST',
    '[CMIN]', 'Cost=1400', 'Harvester=yes', 'Owner=Americans', 'Prerequisite=GAWEAP,PROC',
    '[NACNST]', 'Cost=3000', 'Adjacent=6', 'ConstructionYard=yes', 'Power=0',
    '[NAPOWR]', 'Cost=600', 'Adjacent=6', 'Power=150', 'Prerequisite=NACNST',
    '[NAREFN]', 'Cost=2000', 'Adjacent=6', 'Power=-50', 'Refinery=yes', 'Prerequisite=POWER,NACNST',
    '[NAHAND]', 'Cost=500', 'Adjacent=6', 'Power=-10', 'Factory=InfantryType', 'Prerequisite=POWER,NACNST',
    '[NAWEAP]', 'Cost=2000', 'Adjacent=6', 'Power=-25', 'Factory=UnitType', 'Prerequisite=PROC,NAHAND,NACNST',
    '[NARADR]', 'Cost=1000', 'Adjacent=6', 'Power=-50', 'Prerequisite=NAREFN,NACNST',
    '[HARV]', 'Cost=1400', 'Harvester=yes', 'Owner=Russians', 'Prerequisite=NAWEAP,PROC',
    '[YACNST]', 'Cost=3000', 'Adjacent=6', 'ConstructionYard=yes', 'Power=0',
    '[YAPOWR]', 'Cost=600', 'Adjacent=6', 'Power=150', 'Prerequisite=YACNST',
    '[YAREFN]', 'Cost=1500', 'Adjacent=6', 'Power=0', 'Refinery=yes', 'Prerequisite=POWER,YACNST',
    '[YABRCK]', 'Cost=500', 'Adjacent=6', 'Power=-10', 'Factory=InfantryType', 'Prerequisite=POWER,YACNST',
    '[YAWEAP]', 'Cost=2000', 'Adjacent=6', 'Power=-25', 'Factory=UnitType', 'Prerequisite=PROC,YABRCK,YACNST',
    '[NAPSIS]', 'Cost=1000', 'Adjacent=6', 'Power=-50', 'Prerequisite=YACNST,PROC',
].join('\n'));

// [General] PrerequisitePower / PrerequisiteProc of rulesmd.ini.
const GROUPS: Record<string, string[]> = {
    POWER: ['GAPOWR', 'NAPOWR', 'YAPOWR'],
    PROC: ['GAREFN', 'NAREFN', 'YAREFN'],
};
const VEHICLES = new Set(['CMIN', 'HARV']);
const RULES = new Map<string, TechnoRules>();
const rules = (name: string): TechnoRules => {
    if (!RULES.has(name)) {
        const type = VEHICLES.has(name) ? ObjectType.Vehicle : ObjectType.Building;
        RULES.set(name, new TechnoRules(type, ini.getSection(name) as any, 0, {}));
    }
    return RULES.get(name)!;
};

type Side = {
    country: string; yard: string; power: string; refinery: string; barracks: string; factory: string;
    radar: string;
    /** The collector this side buys from its war factory and gets with a refinery. A Yuri bot has none. */
    collector?: string;
};
const AMERICANS: Side = {
    country: 'Americans', yard: 'GACNST', power: 'GAPOWR', refinery: 'GAREFN', barracks: 'GAPILE',
    factory: 'GAWEAP', radar: 'AMRADR', collector: 'CMIN',
};
const RUSSIANS: Side = {
    country: 'Russians', yard: 'NACNST', power: 'NAPOWR', refinery: 'NAREFN', barracks: 'NAHAND',
    factory: 'NAWEAP', radar: 'NARADR', collector: 'HARV',
};
const structuresOf = (s: Side) => [s.power, s.refinery, s.barracks, s.factory, s.radar];

const personality = (id: string) => BOT_PERSONALITIES.find((p) => p.id === id)!;
const doctrine = (id: string) => BOT_DOCTRINES.find((d) => d.id === id)!;
const opening = (id: string) => OPENING_BOOKS.find((o) => o.id === id)!;

/** The bot's rolled configuration, as bot.ts builds it at the start of a match. */
function config(personalityId: string, doctrineId: string, openingId: string) {
    const cfg = resolveBotConfig(BRUTAL_BOT_PROFILE, personality(personalityId));
    const book = opening(openingId);
    cfg.matchDoctrine = {
        doctrine: doctrine(doctrineId),
        opening: book,
        mergedUnitWeights: {},
        openingMultipliers: book.buildingMultipliers,
        openingUntilTick: book.durationTicks,
        maskedTriggerRoll: 0,
    };
    return cfg;
}

/** Bot updates that a structure or a collector stays in production. */
const BUILD_UPDATES = 4;

/**
 * A base under one bot. `step` is one bot update in the order of bot.ts: the
 * engine applies the bot's earlier orders and advances production, the mission
 * layer runs on every third update, the queue controller on every update.
 */
class Base {
    credits: number;
    readonly events: string[] = [];
    private owned: { id: number; name: string }[] = [];
    private nextId = 1;
    private queues = new Map<QueueType, { name: string; left: number; status: QueueStatus }>();
    private orders: (() => void)[] = [];
    private updates: number;
    private readonly missions = new MissionController(() => undefined);
    private readonly controller = new QueueController();
    readonly game: any;
    readonly context: any;

    constructor(private side: Side, owned: string[], credits: number, cfg = config('balanced', 'armor', 'standard'), phase = 0) {
        this.credits = credits;
        this.updates = phase;
        owned.forEach((name) => this.add(name));
        this.controller.setConfig(cfg);
        this.missions.addMission(new BaseBuildingMission(QueueType.Structures, () => undefined, cfg));
        const country = { name: side.country };
        const ownedRules = (filter: (r: any) => boolean) => this.owned.filter((o) => filter(rules(o.name)));
        this.game = {
            getCurrentTick: () => this.updates * 3,
            getPlayerData: () => ({
                name: 'bot', credits: this.credits, country, startLocation: { x: 50, y: 50 },
                power: {
                    total: this.owned.reduce((sum, o) => sum + Math.max(0, rules(o.name).power), 0),
                    drain: this.owned.reduce((sum, o) => sum + Math.max(0, -rules(o.name).power), 0),
                },
            }),
            getVisibleUnits: (_n: string, _k: string, filter: (r: any) => boolean = () => true) =>
                ownedRules(filter).map((o) => o.id),
            getGameObjectData: (id: number) => {
                const o = this.owned.find((x) => x.id === id);
                return o && { id, name: o.name, tile: { rx: 50, ry: 50 }, rules: rules(o.name) };
            },
            getUnitData: (id: number) => {
                const o = this.owned.find((x) => x.id === id);
                return o && {
                    id, name: o.name, rules: rules(o.name), tile: { rx: 50, ry: 50 },
                    foundation: { width: 2, height: 2 }, hitPoints: 100, maxHitPoints: 100,
                };
            },
            getUnitsInArea: () => this.owned.map((o) => o.id),
            getBuildingPlacementData: () => ({ foundation: { width: 2, height: 2 } }),
            canPlaceBuilding: () => true,
            getPurchaseValue: (_n: string, r: TechnoRules) => r.cost,
            getEnemyUnitsGlobal: () => [],
            generateRandomInt: (min: number) => min,
            mapApi: {
                getAllTilesResourceData: () => [],
                getTilesInRect: (rect: { x: number; y: number }) =>
                    [{ rx: rect.x, ry: rect.y, id: `${rect.x},${rect.y}` }],
            },
            rulesApi: {
                ai: { creditReserve: 100 },
                vehicleRules: { get: (name: string) => (VEHICLES.has(name) ? rules(name) : undefined) },
                buildingRules: {
                    get: (name: string) => (ini.getSection(name) && !VEHICLES.has(name) ? rules(name) : undefined),
                },
                aircraftRules: { get: () => undefined },
                infantryRules: { get: () => undefined },
            },
        };
        const queueOf = (name: string) => (VEHICLES.has(name) ? QueueType.Vehicles : QueueType.Structures);
        const actions: any = {
            queueForProduction: (queue: QueueType, name: string) => this.orders.push(() => {
                if (!this.queues.has(queue)) {
                    this.queues.set(queue, { name, left: BUILD_UPDATES, status: QueueStatus.Active });
                    this.events.push(`start ${name}`);
                }
            }),
            unqueueFromProduction: (queue: QueueType, name: string) => this.orders.push(() => {
                if (this.queues.get(queue)?.name === name) {
                    this.queues.delete(queue);
                    this.events.push(`cancel ${name}`);
                }
            }),
            placeBuilding: (name: string) => this.orders.push(() => {
                const queue = this.queues.get(QueueType.Structures);
                if (queue?.name === name && queue.status === QueueStatus.Ready) {
                    this.queues.delete(QueueType.Structures);
                    this.add(name);
                    this.events.push(name);
                }
            }),
            pauseProduction: () => undefined,
            resumeProduction: () => undefined,
            toggleRepairWrench: () => undefined,
            setUnitDebugText: () => undefined,
        };
        const production: any = {
            getAvailableObjects: (queue: QueueType) => this.available().filter((name) => queueOf(name) === queue).map(rules),
            getQueueData: (queue: QueueType) => {
                const q = this.queues.get(queue);
                const items = q ? [{ rules: rules(q.name), quantity: 1 }] : [];
                return { status: q?.status ?? QueueStatus.Idle, type: queue, size: items.length, maxSize: 1, items };
            },
        };
        this.context = {
            game: this.game,
            player: { name: 'bot', actions, production },
            matchAwareness: { getThreatCache: () => null, getHostilesNearPoint2d: () => [] },
        };
    }

    private add(name: string) {
        this.owned.push({ id: this.nextId++, name });
        // A refinery arrives with its collector (FreeUnit=).
        if (name === this.side.refinery && this.side.collector) {
            this.owned.push({ id: this.nextId++, name: this.side.collector });
        }
    }

    private has = (name: string) => this.owned.some((o) => o.name === name);

    /** What the tech tree offers now: every prerequisite, or one member of its group, is owned. */
    private available(): string[] {
        const names = [...structuresOf(this.side), ...(this.side.collector ? [this.side.collector] : [])];
        return names.filter((name) =>
            rules(name).prerequisite.every((p: string) => (GROUPS[p] ?? [p]).some(this.has)));
    }

    step() {
        this.orders.splice(0).forEach((order) => order());
        for (const [queue, q] of this.queues) {
            if (q.status === QueueStatus.Active && --q.left === 0) {
                if (queue === QueueType.Structures) {
                    q.status = QueueStatus.Ready;
                } else {
                    this.queues.delete(queue);
                    this.add(q.name);
                    this.events.push(q.name);
                }
            }
        }
        this.updates++;
        if (this.updates % 3 === 0) {
            this.missions.onAiUpdate(this.context);
        }
        this.controller.onAiUpdate(this.context, null, this.missions.getRequestedUnitTypes(), () => undefined);
    }

    /**
     * The structures placed so far and the first collector that left the war
     * factory, in order. The bot goes on to buy more collectors (up to four per
     * refinery, harvester.ts); those are left out.
     */
    built(): string[] {
        return this.events.filter((e, i, all) => !e.includes(' ') && (e !== this.side.collector || all.indexOf(e) === i));
    }

    /** The structure the mission layer asks for now, on an idle queue. */
    decision(): string | undefined {
        this.missions.onAiUpdate(this.context);
        const requests = [...this.missions.getRequestedUnitTypes()].filter(([, r]) => r.specificLocation);
        return requests.sort((a, b) => b[1].priority - a[1].priority)[0]?.[0];
    }
}

describe('SPEC-BOT-3a (AC-5): the first refinery follows the first power plant', () => {
    for (const s of [AMERICANS, RUSSIANS]) {
        // The hardest case for the refinery: 10000 credits double the barracks
        // (cash-rich) and the barracks-first opening multiplies it by 1.8.
        for (const book of ['standard', 'barracks-first', 'eco-first']) {
            test(`${s.country}, opening ${book}: with a yard and a power plant the bot asks for the refinery, not the barracks`, () => {
                const base = new Base(s, [s.yard, s.power], 9200, config('rusher', 'infantry', book));
                expect(base.decision()).toBe(s.refinery);
            });
        }

        test(`${s.country}: with its first refinery the bot asks for the barracks next`, () => {
            const base = new Base(s, [s.yard, s.power, s.refinery], 7200);
            expect(base.decision()).toBe(s.barracks);
        });
    }
});

describe('SPEC-BOT-3b (AC-6, 5.6g): the war factory comes before the radar', () => {
    for (const s of [AMERICANS, RUSSIANS]) {
        // turtle x tech is the highest tech multiplier a bot can roll (2 x 2);
        // the live American bot was turtle x air (2 x 1.2).
        for (const [p, d] of [['turtle', 'tech'], ['turtle', 'air'], ['balanced', 'armor']]) {
            test(`${s.country} ${p}/${d}: with a refinery and no war factory the bot asks for the war factory, not ${s.radar}`, () => {
                const base = new Base(s, [s.yard, s.power, s.refinery, s.barracks], 4800, config(p, d, 'barracks-first'));
                expect(base.decision()).toBe(s.factory);
            });
        }

        test(`${s.country}: the radar has no priority before the war factory and has one after it and the second collector`, () => {
            const radar = BUILDING_NAME_TO_RULES.get(s.radar)!;
            const priority = (owned: string[]) => {
                const base = new Base(s, owned, 4800);
                return radar.getPriority(base.game, base.game.getPlayerData(), rules(s.radar), null);
            };
            expect(priority([s.yard, s.power, s.refinery, s.barracks])).toBe(0);
            expect(priority([s.yard, s.power, s.refinery, s.barracks, s.factory, s.collector!])).toBe(10);
        });
    }
});

describe('SPEC-BOT-3c: after the war factory the second collector comes before the radar and a second refinery or war factory', () => {
    for (const s of [AMERICANS, RUSSIANS]) {
        const priorityOf = (name: string, owned: string[]) => {
            const base = new Base(s, owned, 3500);
            return BUILDING_NAME_TO_RULES.get(name)!.getPriority(base.game, base.game.getPlayerData(), rules(name), null);
        };
        // The refinery brings the first collector.
        const core = [s.yard, s.power, s.refinery, s.barracks, s.factory];

        test(`${s.country}: with a war factory and one collector the radar, a second refinery and a second war factory have no priority`, () => {
            expect(priorityOf(s.radar, core)).toBe(0);
            expect(priorityOf(s.refinery, core)).toBe(0);
            expect(priorityOf(s.factory, core)).toBe(0);
        });

        test(`${s.country}: with two collectors each has its priority again`, () => {
            expect(priorityOf(s.radar, [...core, s.collector!])).toBe(10);
            expect(priorityOf(s.refinery, [...core, s.collector!])).toBeCloseTo(10 * (2 / 3), 5);
            expect(priorityOf(s.factory, [...core, s.collector!])).toBe(7.5);
        });

        test(`${s.country}: without a war factory the second refinery keeps its priority (the refinery is then the only source of a collector)`, () => {
            expect(priorityOf(s.refinery, [s.yard, s.power, s.refinery, s.barracks])).toBeCloseTo(10 * (2 / 3), 5);
        });
    }

    test('a Yuri bot has no factory-built collector: its radar waits for the war factory only', () => {
        const yuri: Side = {
            country: 'YuriCountry', yard: 'YACNST', power: 'YAPOWR', refinery: 'YAREFN', barracks: 'YABRCK',
            factory: 'YAWEAP', radar: 'NAPSIS',
        };
        const priority = (owned: string[]) => {
            const base = new Base(yuri, owned, 3500);
            return BUILDING_NAME_TO_RULES.get('NAPSIS')!.getPriority(base.game, base.game.getPlayerData(), rules('NAPSIS'), null);
        };
        expect(priority(['YACNST', 'YAPOWR', 'YAREFN', 'YABRCK'])).toBe(0);
        expect(priority(['YACNST', 'YAPOWR', 'YAREFN', 'YABRCK', 'YAWEAP'])).toBe(10);
    });
});

describe('SPEC-BOT-17: a placed structure is not started again from its leftover request', () => {
    test('each mission pass makes new request objects (the queue controller tells a leftover request by identity)', () => {
        const base = new Base(AMERICANS, [AMERICANS.yard], 10000);
        const missions: MissionController = (base as any).missions;
        missions.onAiUpdate(base.context);
        const first = missions.getRequestedUnitTypes().get('GAPOWR');
        missions.onAiUpdate(base.context);
        const second = missions.getRequestedUnitTypes().get('GAPOWR');
        expect(first).toBeDefined();
        expect(second).toBeDefined();
        expect(second).not.toBe(first);
    });

    // The Soviet plant gives 150 against a drain of 85 with the war factory,
    // under the bot's margin of half a plant: a second plant is due there. The
    // Allied plant gives 200 and needs none before the radar.
    const OPENING: Record<string, string[]> = {
        Americans: ['GAPOWR', 'GAREFN', 'GAPILE', 'GAWEAP', 'CMIN', 'AMRADR'],
        Russians: ['NAPOWR', 'NAREFN', 'NAHAND', 'NAWEAP', 'HARV', 'NAPOWR', 'NARADR'],
    };
    for (const s of [AMERICANS, RUSSIANS]) {
        // The mission layer runs on every third update. Whatever the phase of
        // the placement against it, the opening is the same.
        for (const phase of [0, 1, 2]) {
            test(`${s.country}, phase ${phase}: the opening is ${OPENING[s.country].join(', ')}, with no other copy and no cancelled item`, () => {
                const base = new Base(s, [s.yard], 10000, config('turtle', 'air', 'barracks-first'), phase);
                for (let i = 0; i < 100 && !base.built().includes(s.radar); i++) {
                    base.step();
                }
                expect(base.events.filter((e) => e.startsWith('cancel'))).toEqual([]);
                expect(base.built()).toEqual(OPENING[s.country]);
            });
        }
    }

    test('a second copy that the mission layer asks for after the placement does start', () => {
        // A Soviet base that lost its power plants: the drain is 135, one plant
        // gives 150 and leaves the margin short, so a second one is due at once.
        const s = RUSSIANS;
        const base = new Base(s, [s.yard, s.refinery, s.barracks, s.factory, s.collector!, s.radar], 10000);
        const plants = () => base.events.filter((e) => e === s.power).length;
        for (let i = 0; i < 40 && plants() < 2; i++) {
            base.step();
        }
        expect(plants()).toBe(2);
        expect(base.events.filter((e) => e.startsWith('cancel'))).toEqual([]);
    });
});
