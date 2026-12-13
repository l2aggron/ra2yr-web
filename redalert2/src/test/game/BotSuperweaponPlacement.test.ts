import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { ObjectType } from '@/engine/type/ObjectType';
import { QueueStatus, QueueType } from '@/game/player/production/ProductionQueue';
import {
    BUILDING_NAME_TO_RULES,
    getAdjacencyTiles,
    getDefaultPlacementLocation,
} from '@/game/ai/thirdpartbot/builtIn/bot/logic/building/buildingRules';
import { BaseBuildingMission } from '@/game/ai/thirdpartbot/builtIn/bot/logic/mission/missions/baseBuildingMission';

// Task bot-superweapon-tech (yr-port 5.6e). Measured at speed 6: a Yuri bot's
// Armory queue held YAGNTC as its best option with no placement location from
// tick 17585 to the end of the match (30066). The building mission asked for
// the top option only, so the queue stood idle for 12k ticks. The placement
// search kept a 2-cell gap, which with Adjacent=2 left a 3x3 building no cell.
//
// Task bot-opening-stall-mojosprt (yr-port 5.6j) adds the Soviet opening that
// the same placement code stalled on; see its describe block at the end.
//
// Costs, power, Adjacent= and the foundations (artmd.ini) are the retail ones.
const ini = new IniFile([
    '[YACNST]', 'Cost=3000', 'Adjacent=2', 'Power=0', 'ConstructionYard=yes',
    '[YAWEAP]', 'Cost=2000', 'Adjacent=2', 'Power=-25', 'Factory=UnitType',
    '[YATECH]', 'Cost=2000', 'Adjacent=2', 'Power=-100',
    '[NAPSIS]', 'Cost=1000', 'Adjacent=2', 'Power=-50',
    '[NACLON]', 'Cost=2500', 'Adjacent=2', 'Power=-200',
    '[YAPPET]', 'Cost=5000', 'Adjacent=2', 'Power=-200',
    '[YAGNTC]', 'Cost=2500', 'Adjacent=2', 'Power=-200',
    '[NACNST]', 'Cost=3000', 'Adjacent=2', 'Power=0', 'ConstructionYard=yes',
    '[NAPOWR]', 'Cost=600', 'Adjacent=2', 'Power=150',
    '[NAREFN]', 'Cost=2000', 'Adjacent=2', 'Power=-50', 'Refinery=yes',
    '[NAHAND]', 'Cost=500', 'Adjacent=2', 'Power=-10', 'Factory=InfantryType',
].join('\n'));

const FOUNDATION: Record<string, { width: number; height: number }> = {
    YACNST: { width: 4, height: 4 },
    YAWEAP: { width: 5, height: 3 },
    YATECH: { width: 3, height: 2 },
    NAPSIS: { width: 2, height: 2 },
    NACLON: { width: 2, height: 2 },
    YAPPET: { width: 3, height: 3 },
    YAGNTC: { width: 3, height: 3 },
    NACNST: { width: 4, height: 4 },
    NAPOWR: { width: 3, height: 2 },
    NAREFN: { width: 4, height: 3 },
    NAHAND: { width: 2, height: 2 },
};

const RULES = new Map<string, TechnoRules>();
const rules = (name: string): TechnoRules => {
    if (!RULES.has(name)) {
        RULES.set(name, new TechnoRules(ObjectType.Building, ini.getSection(name) as any, 0, {}));
    }
    return RULES.get(name)!;
};

type Placed = { name: string; rx: number; ry: number };
type Bounds = { min: number; max: number };

type BaseOpts = {
    credits?: number;
    noRoom?: Set<string>;
    /** The cells the engine takes a foundation cell on; unset means every cell of the map. */
    open?: (rx: number, ry: number) => boolean;
};

/**
 * A bot's base on a square stub map whose cells run from `bounds.min` to
 * `bounds.max` in both axes. `canPlaceBuilding` follows the engine
 * (ConstructionWorker.canPlaceAt): the foundation lies on the map, overlaps no
 * building, and touches some building's rect grown by the new type's Adjacent=
 * (an inclusive rectIntersect). A name in `noRoom` never fits anywhere. With
 * `open`, every foundation cell must also be an open one: the engine refuses a
 * cell in the player's shroud or on unbuildable ground
 * (ConstructionWorker.isTileBuildable).
 */
function botBase(placed: Placed[], bounds: Bounds, opts: BaseOpts = {}) {
    const owned = placed.map((p, i) => ({ id: i + 1, ...p, ...FOUNDATION[p.name] }));
    const searched = new Set<string>();
    const onMap = (x: number, y: number) => x >= bounds.min && x <= bounds.max && y >= bounds.min && y <= bounds.max;
    const playerData = {
        name: 'bot', credits: opts.credits ?? 10000, country: { name: 'YuriCountry' }, startLocation: { x: 0, y: 0 },
        power: { total: 1000, drain: 0, isLowPower: false },
    };
    const game: any = {
        getCurrentTick: () => 18000,
        getPlayerData: () => playerData,
        getVisibleUnits: (_n: string, _k: string, filter: (r: any) => boolean = () => true) =>
            owned.filter((o) => filter(rules(o.name))).map((o) => o.id),
        getGameObjectData: (id: number) => {
            const o = owned.find((x) => x.id === id);
            return o && { id, name: o.name, rules: rules(o.name), tile: { rx: o.rx, ry: o.ry } };
        },
        getUnitData: (id: number) => {
            const o = owned.find((x) => x.id === id);
            return o && {
                id, name: o.name, rules: rules(o.name), tile: { rx: o.rx, ry: o.ry },
                foundation: { width: o.width, height: o.height },
            };
        },
        getBuildingPlacementData: (name: string) => ({ foundation: FOUNDATION[name] }),
        canPlaceBuilding: (_player: string, name: string, tile: { rx: number; ry: number }) => {
            searched.add(name);
            if (opts.noRoom?.has(name)) {
                return false;
            }
            const { width, height } = FOUNDATION[name];
            if (!onMap(tile.rx, tile.ry) || !onMap(tile.rx + width - 1, tile.ry + height - 1)) {
                return false;
            }
            if (opts.open) {
                for (let dx = 0; dx < width; dx++) {
                    for (let dy = 0; dy < height; dy++) {
                        if (!opts.open(tile.rx + dx, tile.ry + dy)) {
                            return false;
                        }
                    }
                }
            }
            const overlaps = owned.some((o) =>
                tile.rx < o.rx + o.width && o.rx < tile.rx + width && tile.ry < o.ry + o.height && o.ry < tile.ry + height);
            const adj = rules(name).adjacent;
            const adjacent = owned.some((o) =>
                tile.rx <= o.rx + o.width + adj && o.rx - adj <= tile.rx + width &&
                tile.ry <= o.ry + o.height + adj && o.ry - adj <= tile.ry + height);
            return !overlaps && adjacent;
        },
        mapApi: {
            getAllTilesResourceData: () => [],
            getTilesInRect: (rect: { x: number; y: number; width: number; height: number }) => {
                const tiles = [];
                for (let dx = 0; dx < rect.width; dx++) {
                    for (let dy = 0; dy < rect.height; dy++) {
                        const rx = rect.x + dx;
                        const ry = rect.y + dy;
                        if (onMap(rx, ry)) {
                            tiles.push({ rx, ry, id: `${rx},${ry}` });
                        }
                    }
                }
                return tiles;
            },
        },
        rulesApi: { vehicleRules: { get: () => undefined } },
        // The refinery rule counts the refineries near each yard: none here.
        getUnitsInArea: () => [],
    };
    /** Free cells between a candidate of type `name` at `tile` and its nearest building (0 = touching). */
    const gap = (name: string, tile: { rx: number; ry: number }) => {
        const { width, height } = FOUNDATION[name];
        return Math.min(...owned.map((o) => Math.max(
            o.rx - (tile.rx + width), tile.rx - (o.rx + o.width),
            o.ry - (tile.ry + height), tile.ry - (o.ry + o.height),
        )));
    };
    return { game, playerData, searched, gap };
}

/** One idle-queue pass of a building mission over the base. */
function idlePass(base: ReturnType<typeof botBase>, queueType: QueueType, options: string[]) {
    const production: any = {
        getAvailableObjects: () => options.map(rules),
        getQueueData: () => ({ status: QueueStatus.Idle, type: queueType, size: 0, maxSize: 1, items: [] }),
    };
    const context: any = {
        game: base.game,
        player: { name: 'bot', production },
        matchAwareness: { getThreatCache: () => null },
    };
    const action: any = new BaseBuildingMission(queueType, () => undefined)._onAiUpdate(context);
    return { action, searched: [...base.searched].sort() };
}

/** One idle-queue pass of the Armory building mission over the base. */
function armoryPass(options: string[], noRoom: string[], owned: Placed[] = YURI_LATE) {
    const base = botBase(owned, { min: 0, max: 60 }, { noRoom: new Set(noRoom) });
    return idlePass(base, QueueType.Armory, options);
}

/** A Yuri base after its battle lab: yard, war factory, lab. */
const YURI_LATE: Placed[] = [
    { name: 'YACNST', rx: 20, ry: 20 },
    { name: 'YAWEAP', rx: 26, ry: 20 },
    { name: 'YATECH', rx: 20, ry: 26 },
];

// Option priorities with no personality (BasicBuilding, 10000 credits and a war
// factory): NAPSIS 10, NACLON 8, YAPPET 6, YAGNTC 4; YATECH is owned, so -100.
const OPTIONS = ['YAGNTC', 'YAPPET', 'NAPSIS', 'NACLON', 'YATECH'];

describe('5.6e: an idle structure queue asks for the best option that has a place', () => {
    test('AC-3: the top option has no place, so the next option with a place is requested at its own priority', () => {
        const { action } = armoryPass(OPTIONS, ['NAPSIS']);
        expect(action.type).toBe('buildStructureAtLocation');
        expect(action.rulesName).toBe('NACLON');
        expect(action.priority).toBe(8);
    });

    test('AC-3: two options without a place, the third is requested; an option at priority <= 0 is never tried', () => {
        const { action, searched } = armoryPass(OPTIONS, ['NAPSIS', 'NACLON']);
        expect([action.rulesName, action.priority]).toEqual(['YAPPET', 6]);
        expect(searched).toEqual(['NACLON', 'NAPSIS', 'YAPPET']);
    });

    test('AC-4: none of the first 3 options above priority 0 has a place, so nothing is requested though the 4th has one', () => {
        const { action, searched } = armoryPass(OPTIONS, ['NAPSIS', 'NACLON', 'YAPPET']);
        expect(action.type).toBe('noop');
        expect(searched).toEqual(['NACLON', 'NAPSIS', 'YAPPET']);
    });

    test('AC-4 control: the 4th option alone, with a place, is requested', () => {
        const { action } = armoryPass(['YAGNTC'], []);
        expect([action.rulesName, action.priority]).toEqual(['YAGNTC', 4]);
    });
});

describe('5.6e: getDefaultPlacementLocation falls back to a 1-cell gap', () => {
    const yardAt = (rx: number, ry: number): Placed[] => [{ name: 'YACNST', rx, ry }];

    test('AC-5: with no cell at a 2-cell gap, the search runs again with a 1-cell gap and returns a cell that fits', () => {
        // A 4x4 yard at (5,5) on a map of cells 1..12: a 3x3 building at a
        // 2-cell gap would stand at x or y = 0 or 11..13, off the map on every side.
        const base = botBase(yardAt(5, 5), { min: 1, max: 12 });
        const tile = getDefaultPlacementLocation(base.game, base.playerData as any, { x: 5, y: 5 } as any, rules('YAGNTC'));
        expect(tile).toBeDefined();
        expect(base.gap('YAGNTC', tile!)).toBe(1);
        expect(base.game.canPlaceBuilding('bot', 'YAGNTC', tile)).toBe(true);
    });

    test('AC-5 control: with a cell at a 2-cell gap, that cell is returned (no fallback)', () => {
        const base = botBase(yardAt(10, 10), { min: 0, max: 30 });
        const tile = getDefaultPlacementLocation(base.game, base.playerData as any, { x: 10, y: 10 } as any, rules('YAGNTC'));
        expect(base.gap('YAGNTC', tile!)).toBe(2);
    });

    test('AC-5 control: a caller that asks for a 1-cell gap gets no second search below it', () => {
        // A 4x4 yard at (4,4) on cells 1..10: a 3x3 building fits only touching
        // the yard (x or y = 1 or 8), never at a 1-cell gap.
        const base = botBase(yardAt(4, 4), { min: 1, max: 10 });
        expect(base.game.canPlaceBuilding('bot', 'YAGNTC', { rx: 1, ry: 4 })).toBe(true);
        const tile = getDefaultPlacementLocation(base.game, base.playerData as any, { x: 4, y: 4 } as any, rules('YAGNTC'), false, 1);
        expect(tile).toBeUndefined();
    });

    test('placement ring: a 2-cell gap on the east and south sides of a building is a candidate', () => {
        // A 4x4 yard in the map's north-west corner: west and north of it are
        // off the map, so only the east or south side can hold the 3x3 building.
        // The engine accepts a 2-cell gap there (Adjacent=2, inclusive).
        const base = botBase(yardAt(0, 0), { min: 0, max: 20 });
        const tile = getDefaultPlacementLocation(base.game, base.playerData as any, { x: 0, y: 0 } as any, rules('YAGNTC'));
        expect(tile).toBeDefined();
        expect(base.gap('YAGNTC', tile!)).toBe(2);
    });
});

// Task bot-opening-stall-mojosprt (yr-port 5.6j). Measured live at speed 6 on
// mojosprt.map, start 1, with the placement code from before task 5.6e: after
// its power plant the Soviet bot had no location for its refinery. A building
// with Adjacent=2 and the bot's 2-cell gap can stand only exactly 2 cells off
// its neighbours, and at tick 366 every such cell lay in the bot's own shroud
// (47 of the 54 candidates) or on cliff, rock, beach or ore. So the Structures
// mission asked for nothing. From tick 900 the adapter's fail-safe queued the
// refinery past the bot, and at Ready the queue controller cancelled it with a
// full refund ("no one is requesting anymore"): credits went 9400, 7400, 9400
// every 1260 ticks, and the bot kept two buildings until its defeat.
//
// The base is the measured one: the yard at (96,67), the power plant at
// (97,63), and as open cells the ones the engine took at tick 366. The live
// counts were 54 candidates and none placeable at the 2-cell gap, 100 and 15
// at the 1-cell gap; the first test holds the stub to them.
describe('5.6j: the Soviet opening on mojosprt start 1 finds a place for its refinery', () => {
    const MOJOSPRT_START_1: Placed[] = [
        { name: 'NACNST', rx: 96, ry: 67 },
        { name: 'NAPOWR', rx: 97, ry: 63 },
    ];
    const revealed = (rx: number, ry: number) =>
        (rx >= 92 && rx <= 103 && ry >= 62 && ry <= 74) || (rx === 91 && ry >= 68 && ry <= 73);
    const sovietBase = (open?: BaseOpts['open']) => botBase(MOJOSPRT_START_1, { min: 0, max: 200 }, { open });
    const placeable = (base: ReturnType<typeof botBase>, gap: number) => {
        const tiles = getAdjacencyTiles(base.game, base.playerData as any, rules('NAREFN'), false, gap);
        return { candidates: tiles.length, fit: tiles.filter((t) => base.game.canPlaceBuilding('bot', 'NAREFN', t)) };
    };

    test('the stub base has the measured candidates: none of 54 fits at the 2-cell gap, 15 of 100 at the 1-cell gap', () => {
        const base = sovietBase(revealed);
        const wide = placeable(base, 2);
        expect([wide.candidates, wide.fit.length]).toEqual([54, 0]);
        const narrow = placeable(base, 1);
        expect([narrow.candidates, narrow.fit.length]).toEqual([100, 15]);
        // The live run placed the refinery at (97,72), one cell south of the yard.
        expect(narrow.fit.some((t) => t.rx === 97 && t.ry === 72)).toBe(true);
    });

    test('AC-4: the refinery rule returns a cell at the 1-cell gap', () => {
        const base = sovietBase(revealed);
        const tile = BUILDING_NAME_TO_RULES.get('NAREFN')!.getPlacementLocation(base.game, base.playerData as any, rules('NAREFN'));
        expect(tile).toBeDefined();
        expect(base.gap('NAREFN', tile!)).toBe(1);
        expect(base.game.canPlaceBuilding('bot', 'NAREFN', tile)).toBe(true);
    });

    test('AC-4: the idle Structures queue asks for the refinery, so the fail-safe has nothing to queue past the bot', () => {
        // The options after the first power plant. NAREFN has 50 (SPEC-BOT-3a),
        // NAHAND 12, and NAPOWR 0 with the power covered.
        const { action } = idlePass(sovietBase(revealed), QueueType.Structures, ['NAPOWR', 'NAREFN', 'NAHAND']);
        expect(action.type).toBe('buildStructureAtLocation');
        expect([action.rulesName, action.priority]).toEqual(['NAREFN', 50]);
    });

    test('control: with every cell open the refinery stands at the 2-cell gap, so the closed cells are what forces the fallback', () => {
        const base = sovietBase();
        const tile = BUILDING_NAME_TO_RULES.get('NAREFN')!.getPlacementLocation(base.game, base.playerData as any, rules('NAREFN'));
        expect(base.gap('NAREFN', tile!)).toBe(2);
    });
});
