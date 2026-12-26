import '@/game/gameobject/trait/HarvesterTrait';
// yr-port row 1.4b-2c-1 trigger-house-levels, AC-1..AC-21: retail tests the house events as levels, the counters of a
// house at the time of the walk, not as a destroy or a spawn in that tick. Addresses are gamemd.exe 1.001, `c:` lines of
// kflow/sources/gamemd-decompile/RA2YR_ReSource/decompile-results/gamemd.exe.c.
// - HasOccured 0x71E940, the value house FindOwner(V) (c:657741-657773): 9 the Active unit and infantry totals (+21860,
//   +21880), 10 OwnedBuildings (+752), 11 all three, 55 the naval count (+748), 56 (+744 - +748) and +756.
// - AddTracking 0x4FF700 (c:216210-216264): Insignificant or DontScore types are never counted; a building that undeploys
//   into a gatherer or whose type IsVehicle (1x1 undeploy) counts as a unit (+744), any other building in +752.
// - The trigger's own house (c:657639-657739): 15 the lost buildings +21640 >= V, 16 the lost units +21556 >= V, 19-22 the
//   last-built type +620/+628/+624/+632 == V. Without a house the walk goes to LABEL_122 and the event holds.
// - JustBuilt 0x4FB6B0 (c:212564-212611) writes the last-built index; HouseClass ctor 0x4F54A0 (c:207880-207883) sets all
//   four to -1; the building capture 0x44D5D0 (c:65946-65952) writes +620 of the new owner outside map load.
// AC-20, AC-21 (and AC-18) run on the retail maps, headless, where gameres-export is present.
// Spec: kflow/specs/triggers.md SPEC-TRIG-119, -120, -26, -51, -54.
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { TriggerEventType as E } from '@/data/map/trigger/TriggerEventType';
import { TriggerConditionFactory } from '@/game/trigger/TriggerConditionFactory';
import { ObjectType } from '@/engine/type/ObjectType';
import { ObjectDestroyEvent } from '@/game/event/ObjectDestroyEvent';
import { ObjectSpawnEvent } from '@/game/event/ObjectSpawnEvent';
import { Player } from '@/game/Player';
import { Game, countsAsShortGameBuilding, countsAsShortGameOffAsset } from '@/game/Game';
import { Traits } from '@/game/Traits';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { houseOfType } from '@/game/trigger/triggerHouse';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes, type HeadlessEngine } from '@/test/support/headlessGame';
import { events, harness, trigger } from './triggerHarness';

let warn: ReturnType<typeof spyOn>;
beforeEach(() => {
    warn = spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
    warn.mockRestore();
});

const conditions = new TriggerConditionFactory();

/** A house of HouseType `id`, the real Player with a stub country. */
const house = (name: string, id: number): Player => new Player(name, { id, isPassive: () => false } as any);

let nextId = 1;
/**
 * An owned object as the level reads it: its ObjectType, its rules flags, its art foundation (a building that undeploys
 * into a non-gatherer counts as a building unless the foundation is 1x1), and `limboData` when it is in limbo.
 */
function obj(type: ObjectType, rules: Record<string, unknown> = {}, extra: Record<string, unknown> = {}): any {
    return {
        id: `o${nextId++}`, name: String(rules.name ?? 'X'), type,
        rules: { insignificant: false, dontScore: false, naval: false, undeploysInto: '', ...rules },
        art: { foundation: { width: 2, height: 2 } },
        isBuilding: () => type === ObjectType.Building,
        isUnit: () => type !== ObjectType.Building,
        isVehicle: () => type === ObjectType.Vehicle,
        isTechno: () => true,
        limboData: undefined,
        ...extra,
    };
}
const building = (rules: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => obj(ObjectType.Building, rules, extra);
const vehicle = (rules: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => obj(ObjectType.Vehicle, rules, extra);
const infantry = (rules: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => obj(ObjectType.Infantry, rules, extra);
const aircraft = (rules: Record<string, unknown> = {}) => obj(ObjectType.Aircraft, rules);

function own(owner: Player, ...objects: any[]): void {
    for (const o of objects) owner.addOwnedObject(o);
}

/** Game rules stub: SMIN gathers (rulesmd.ini [SMIN] ResourceGatherer=yes), AMCV does not. */
const vehicleRules: Record<string, { resourceGatherer: boolean }> = { SMIN: { resourceGatherer: true }, AMCV: { resourceGatherer: false } };
const rules = {
    hasObject: (name: string, type: ObjectType) => type === ObjectType.Vehicle && name in vehicleRules,
    getObject: (name: string) => vehicleRules[name],
};

/** A condition of `kind` with value `value` on a trigger of `ownHouse`, made as TriggerManager makes it. */
function made(kind: number, value: number, players: Player[], ownHouse?: Player): any {
    const [event] = events([kind, value]);
    const game = { getAllPlayers: () => players, rules };
    const c: any = conditions.create(event, { id: 'TRIG', name: 'TRIG', houseName: 'Americans' });
    c.init(game, ownHouse);
    return { condition: c, check: (evts: any[] = []) => c.check(game, evts) };
}

/** The destroy event Game.destroyObject dispatches after the object left its house. */
const destroyed = (target: any, owner: Player) => new ObjectDestroyEvent({ ...target, owner, isDestroyed: true }, undefined, false);

const HOUSE = 5;

describe('1.4b-2c-1 events 9, 10, 11, 55, 56 read the value house counters (SPEC-TRIG-119)', () => {
    test('1.4b-2c-1 AC-1 event 10 holds on the next walk after the last counted building leaves with no destroy event', () => {
        const value = house('Value', HOUSE);
        const plant = building();
        own(value, plant);
        const e = made(E.DestroyedAllBuildings, HOUSE, [value]);
        expect(e.check()).toBe(false);
        // A sale: Game.unspawnObject takes the building out of its house and dispatches no destroy event.
        value.removeOwnedObject(plant);
        expect(e.check()).toBe(true);
    });

    test('1.4b-2c-1 AC-2 event 10 holds while the house owns only Insignificant, DontScore, YAREFN and 1x1-undeploy buildings', () => {
        const value = house('Value', HOUSE);
        own(value,
            building({ insignificant: true }),
            building({ dontScore: true }),
            building({ name: 'YAREFN', undeploysInto: 'SMIN' }),
            building({ undeploysInto: 'AMCV' }, { art: { foundation: { width: 1, height: 1 } } }));
        expect(made(E.DestroyedAllBuildings, HOUSE, [value]).check()).toBe(true);
    });

    test('1.4b-2c-1 AC-3 event 10 is false on the next walk after the house gets a counted building back', () => {
        const value = house('Value', HOUSE);
        const e = made(E.DestroyedAllBuildings, HOUSE, [value]);
        expect(e.check([destroyed(building(), value)])).toBe(true);
        own(value, building({ undeploysInto: 'AMCV' }));
        expect(e.check()).toBe(false);
    });

    test('1.4b-2c-1 AC-4 event 9 holds while the house owns aircraft and no vehicle or infantry on the map', () => {
        const value = house('Value', HOUSE);
        own(value, aircraft(), aircraft());
        expect(made(E.DestroyedAllUnits, HOUSE, [value]).check([destroyed(vehicle(), value)])).toBe(true);
    });

    test('1.4b-2c-1 AC-5 event 9 holds while the only infantryman of the house is in limbo', () => {
        const value = house('Value', HOUSE);
        own(value, infantry({}, { limboData: { selected: false } }));
        expect(made(E.DestroyedAllUnits, HOUSE, [value]).check([destroyed(vehicle(), value)])).toBe(true);
    });

    test('1.4b-2c-1 AC-5 control: a vehicle in a Tank Bunker counts as on the map, so event 9 is false', () => {
        const value = house('Value', HOUSE);
        own(value, vehicle({}, { limboData: { selected: false, keepRendered: true, inTankBunker: true } }));
        expect(made(E.DestroyedAllUnits, HOUSE, [value]).check()).toBe(false);
    });

    test('1.4b-2c-1 AC-6 event 11 is false while the house owns a counted building and no unit', () => {
        const value = house('Value', HOUSE);
        const e = made(E.DestroyedAll, HOUSE, [value]);
        expect(e.check([destroyed(vehicle(), value)])).toBe(true);
        own(value, building());
        expect(e.check()).toBe(false);
    });

    test('1.4b-2c-1 AC-6 control: event 11 is false while the house owns an infantryman on the map and no building', () => {
        const value = house('Value', HOUSE);
        own(value, infantry());
        expect(made(E.DestroyedAll, HOUSE, [value]).check()).toBe(false);
    });

    test('1.4b-2c-1 AC-7 event 55 holds while the house owns no Naval vehicle that is not Insignificant or DontScore', () => {
        const value = house('Value', HOUSE);
        own(value, vehicle({ naval: true, dontScore: true }), vehicle({ naval: true, insignificant: true }), vehicle());
        expect(made(E.DestroyedAllUnitsNaval, HOUSE, [value]).check([destroyed(vehicle({ naval: true }), value)])).toBe(true);
    });

    test('1.4b-2c-1 AC-7 control: a counted Naval vehicle in limbo keeps event 55 false', () => {
        const value = house('Value', HOUSE);
        own(value, vehicle({ naval: true }, { limboData: { selected: false } }));
        expect(made(E.DestroyedAllUnitsNaval, HOUSE, [value]).check()).toBe(false);
    });

    test('1.4b-2c-1 AC-8 event 56 is false while the only land unit of the house is a vehicle in limbo', () => {
        const value = house('Value', HOUSE);
        const e = made(E.DestroyedAllUnitsLand, HOUSE, [value]);
        expect(e.check([destroyed(vehicle(), value)])).toBe(true);
        own(value, vehicle({}, { limboData: { selected: false } }));
        expect(e.check()).toBe(false);
    });

    test('1.4b-2c-1 AC-9 event 56 is false while the house owns a YAREFN and no other unit', () => {
        const value = house('Value', HOUSE);
        own(value, building({ name: 'YAREFN', undeploysInto: 'SMIN' }));
        expect(made(E.DestroyedAllUnitsLand, HOUSE, [value]).check([destroyed(vehicle(), value)])).toBe(false);
    });

    test('1.4b-2c-1 AC-9 control: event 56 holds while the house owns only Naval vehicles and buildings', () => {
        const value = house('Value', HOUSE);
        own(value, vehicle({ naval: true }), building());
        expect(made(E.DestroyedAllUnitsLand, HOUSE, [value]).check()).toBe(true);
    });

    test('1.4b-2c-1 review 1 event 9 counts an Insignificant vehicle and drops a DontScore infantryman (SPEC-END-16)', () => {
        // RegisterGain 0x502A80 tests DontScore only, never Insignificant (HasOccured 9 c:657751-657753).
        const insignificant = house('Value', HOUSE);
        own(insignificant, vehicle({ insignificant: true }));
        expect(made(E.DestroyedAllUnits, HOUSE, [insignificant]).check()).toBe(false);
        const dontScore = house('Value', HOUSE);
        own(dontScore, infantry({ dontScore: true }));
        expect(made(E.DestroyedAllUnits, HOUSE, [dontScore]).check()).toBe(true);
    });

    test('1.4b-2c-1 review 1 event 56 is false while the only infantryman of the house is in limbo (+756)', () => {
        // AddTracking case 14 (c:216257-216263) counts the infantryman whatever its limbo state.
        const value = house('Value', HOUSE);
        own(value, infantry({}, { limboData: { selected: false } }));
        expect(made(E.DestroyedAllUnitsLand, HOUSE, [value]).check()).toBe(false);
    });

    test('1.4b-2c-1 review 1 event 56 is false while the house owns only a 1x1-undeploy building (+744)', () => {
        // AddTracking case 5 (c:216243): a building whose type IsVehicle counts as a unit, AMCV is no gatherer.
        const value = house('Value', HOUSE);
        own(value, building({ undeploysInto: 'AMCV' }, { art: { foundation: { width: 1, height: 1 } } }));
        expect(made(E.DestroyedAllUnitsLand, HOUSE, [value]).check()).toBe(false);
    });

    test('1.4b-2c-1 AC-10 with no house of the value HouseType the events 9, 10, 11, 55 and 56 hold', () => {
        const other = house('Other', HOUSE + 1);
        own(other, building(), vehicle(), infantry(), vehicle({ naval: true }));
        const kinds = [E.DestroyedAllUnits, E.DestroyedAllBuildings, E.DestroyedAll, E.DestroyedAllUnitsNaval, E.DestroyedAllUnitsLand];
        expect(kinds.map((kind) => made(kind, HOUSE, [other]).check())).toEqual([true, true, true, true, true]);
    });

    test('1.4b-2c-1 the value house is the first house of the HouseType: the second one is not read', () => {
        const first = house('First', HOUSE);
        const second = house('Second', HOUSE);
        own(second, building());
        expect(made(E.DestroyedAllBuildings, HOUSE, [first, second]).check()).toBe(true);
        own(first, building());
        expect(made(E.DestroyedAllBuildings, HOUSE, [first, second]).check()).toBe(false);
    });
});

/** The house of HouseType 0, which the harness trigger's `House=<none>` names. */
const ownHouse = () => house('Own', 0);

describe('1.4b-2c-1 events 15 and 16 read the trigger house loss counters of the whole game (SPEC-TRIG-54)', () => {
    test('1.4b-2c-1 AC-11 a unit lost while the trigger is disabled counts for event 16 after it is enabled', () => {
        const own0 = ownHouse();
        const h = harness([trigger({ id: 'T', events: events([E.DestroyedUnits, 1]), disabled: true })], { players: [own0] });
        h.step();
        // Game.destroyObject: the loss goes to the owner (Game.ts addUnitsLost), then the destroy event.
        own0.addUnitsLost(ObjectType.Vehicle, 1);
        h.emit(destroyed(vehicle(), own0));
        h.step();
        h.manager.setTriggerEnabled('T', true);
        // Event 16 has only the house flag (0x71F680): the house pass of tick 8 is the first raise after the enable
        // (0x4F8440 c:210614, SPEC-TRIG-99).
        h.runTo(8);
        expect(h.fired).toEqual([['T', 8]]);
    });

    test('1.4b-2c-1 AC-12 a building lost while the trigger is disabled counts for event 15 after it is enabled', () => {
        const own0 = ownHouse();
        const h = harness([trigger({ id: 'T', events: events([E.DestroyedBuildings, 1]), disabled: true })], { players: [own0] });
        h.step();
        own0.addUnitsLost(ObjectType.Building, 1);
        h.emit(destroyed(building(), own0));
        h.step();
        h.manager.setTriggerEnabled('T', true);
        // Event 15 has only the house flag: the house pass of tick 8 is the first raise after the enable (c:210614).
        h.runTo(8);
        expect(h.fired).toEqual([['T', 8]]);
    });

    test('1.4b-2c-1 event 16 sums the vehicle, infantry and aircraft losses, and event 15 ignores them', () => {
        const own0 = ownHouse();
        own0.addUnitsLost(ObjectType.Vehicle, 1);
        own0.addUnitsLost(ObjectType.Infantry, 1);
        own0.addUnitsLost(ObjectType.Aircraft, 1);
        expect(made(E.DestroyedUnits, 3, [own0], own0).check()).toBe(true);
        expect(made(E.DestroyedUnits, 4, [own0], own0).check()).toBe(false);
        expect(made(E.DestroyedBuildings, 1, [own0], own0).check()).toBe(false);
    });
});

/** A type as FactoryTrait hands it to addUnitsBuilt: its ObjectType and its index in the type list. */
const builtType = (type: ObjectType, index: number, dontScore = false) => ({ type, index, name: `T${index}`, buildLimit: 0, dontScore });

describe('1.4b-2c-1 events 19-22 read the last-built type of the trigger house (SPEC-TRIG-120)', () => {
    test('1.4b-2c-1 AC-13 with no trigger house the events 19, 20, 21 and 22 hold', () => {
        const kinds = [E.BuildBuilding, E.BuildUnit, E.BuildInfantry, E.BuildAircraft];
        expect(kinds.map((kind) => made(kind, 3, [house('Other', 1)], undefined).check())).toEqual([true, true, true, true]);
    });

    test('1.4b-2c-1 AC-14 a vehicle of index V completed by a factory holds event 20 with value V on a walk 100 ticks later', () => {
        // Event 20 has only the house flag (0x71F680), so the walk is the house pass of tick 104, the first multiple of 8
        // after the enable at tick 100 (0x4F8440 c:210614, SPEC-TRIG-99).
        const own0 = ownHouse();
        const h = harness([trigger({ id: 'T', events: events([E.BuildUnit, 7]), disabled: true })], { players: [own0] });
        // FactoryTrait: addUnitsBuilt at completion, then the unit spawns.
        own0.addUnitsBuilt(builtType(ObjectType.Vehicle, 7) as any, 1);
        h.emit(new ObjectSpawnEvent(vehicle({ index: 7 })));
        h.runTo(99);
        h.manager.setTriggerEnabled('T', true);
        h.runTo(104);
        expect(h.fired).toEqual([['T', 104]]);
    });

    test('1.4b-2c-1 AC-15 a later vehicle of another index makes event 20 with value V false', () => {
        // The level of the event, read by its check. A trigger whose walk already held event 20 with the persistent flag
        // set keeps it held by its mask bit (0x7264C0 c:664625, c:664632-664633; TriggerHousePass.test.ts AC-12).
        const own0 = ownHouse();
        const e = made(E.BuildUnit, 7, [own0], own0);
        own0.addUnitsBuilt(builtType(ObjectType.Vehicle, 7) as any, 1);
        expect(e.check()).toBe(true);
        own0.addUnitsBuilt(builtType(ObjectType.Vehicle, 8) as any, 1);
        expect(e.check()).toBe(false);
        // Another category does not overwrite it: a building of index 7 leaves the vehicle index at 8.
        own0.addUnitsBuilt(builtType(ObjectType.Building, 7) as any, 1);
        expect(e.check()).toBe(false);
    });

    test('1.4b-2c-1 AC-15 a DontScore type still sets the last-built index (0x4FB6B0 writes it before the DontScore test)', () => {
        const own0 = ownHouse();
        own0.addUnitsBuilt(builtType(ObjectType.Infantry, 4, true) as any, 1);
        expect(made(E.BuildInfantry, 4, [own0], own0).check()).toBe(true);
    });

    test('1.4b-2c-1 AC-16 a building of index V spawned by a map line or a reinforcement leaves event 19 with value V false', () => {
        const own0 = ownHouse();
        const spawned = building({ index: 2 }, { owner: own0 });
        own0.addOwnedObject(spawned);
        expect(made(E.BuildBuilding, 2, [own0], own0).check([new ObjectSpawnEvent(spawned)])).toBe(false);
    });

    test('1.4b-2c-1 AC-17 a building that changes owner after map load sets the new owner\'s last-built building index', () => {
        const from = house('From', 1);
        const to = house('To', 0);
        const game: any = Object.create(Game.prototype);
        game.traits = new Traits();
        game.events = { dispatch: () => undefined };
        game.sellTrait = { computePurchaseValue: () => 0 };
        game.localPlayer = undefined;
        const plant = building({ index: 11 }, { onOwnerChange: () => undefined, team: undefined });
        game.changeObjectOwner(plant, from);
        expect(from.getJustBuilt(ObjectType.Building)).toBe(-1);
        game.changeObjectOwner(plant, to);
        expect(to.getJustBuilt(ObjectType.Building)).toBe(11);
        expect(made(E.BuildBuilding, 11, [to], to).check()).toBe(true);
        // A unit that changes owner sets nothing (0x44D5D0 is the building's capture).
        const tank = vehicle({ index: 3 }, { onOwnerChange: () => undefined, team: undefined });
        game.changeObjectOwner(tank, from);
        game.changeObjectOwner(tank, to);
        expect(to.getJustBuilt(ObjectType.Vehicle)).toBe(-1);
    });
});

const gameRes = locateGameRes();
if (!gameRes.dir) {
    console.warn(`[TriggerHouseLevels] gameres-export not found; AC-18, AC-20, AC-21 skipped. Searched: ${gameRes.searched.join(', ')}`);
}
let engine: Promise<HeadlessEngine> | undefined;
const getEngine = () => (engine ??= loadHeadlessEngine(gameRes.dir!));
const MAP_TIMEOUT_MS = 300_000;

/**
 * Updates the game up to and including the first tick at or after the current one that is a multiple of 8, the tick of a
 * house pass (0x4F8440 c:210614, SPEC-TRIG-99), and returns that tick. `game.update` runs the tick `game.currentTick`.
 */
function runThroughHousePass(game: any): number {
    const pass = Math.ceil(game.currentTick / 8) * 8;
    while (game.currentTick <= pass) game.update();
    return pass;
}

/** True when the tag whose chain holds `instance` is on a house list and not on the logic list. */
function onHouseListOnly(game: any, instance: any): boolean {
    const manager = game.triggers as any;
    const owns = (t: any) => t.instances.includes(instance);
    return [...manager.houseTags.values()].flat().some(owns) && !manager.logicTags.some(owns);
}

/** A started campaign game on a retail map, with each trigger fire recorded as [trigger name, tick]. */
async function mapGame(mapName: string): Promise<{ game: any; fires: Array<[string, number]> }> {
    const mapFile = loadMapFile(await getEngine(), mapName);
    const game = await createHeadlessGame({
        mapFile, gameOpts: createCampaignGameOpts(mapName, 6), gameId: 'house-levels', timestamp: 1_765_670_400_000,
        localPlayerName: mapFile.basic.player,
    });
    game.start();
    const manager = game.triggers as any;
    const fires: Array<[string, number]> = [];
    const execute = manager.executeActions.bind(manager);
    manager.executeActions = (instance: any, targets: any, context: any) => {
        fires.push([instance.trigger.name, game.currentTick]);
        return execute(instance, targets, context);
    };
    return { game, fires };
}

const LEVEL_KINDS = new Set<number>([E.DestroyedAllBuildings, E.DestroyedAll]);

/** The objects of `owner` that event `kind` counts: the buildings of +752 for 10, those and the Active units and infantry for 11. */
function countedBy(kind: number, owner: any, game: any): any[] {
    return owner.getOwnedObjects(true).filter((o: any) => o.isBuilding()
        ? countsAsShortGameBuilding(o, game.rules)
        : kind === E.DestroyedAll && (o.isVehicle() || o.isInfantry()) && countsAsShortGameOffAsset(o, game.rules));
}

/**
 * The first trigger of the map, in `[Triggers]` order, with an event 10 or 11 whose value houses own counted objects at
 * the start and whose other events hold at the start (the local variables of all01umd); it is enabled by the test, as an
 * action 53 of the map would.
 */
function scannedTrigger(game: any): { instance: any; houses: Array<{ kind: number; owner: any }> } {
    for (const instance of (game.triggers as any).triggerInstances.values()) {
        const levels = instance.conditions.filter((c: any) => LEVEL_KINDS.has(c.event.type));
        const others = instance.conditions.filter((c: any) => !LEVEL_KINDS.has(c.event.type));
        if (!instance.difficultyAllowed || levels.length === 0) continue;
        const houses = levels.map((c: any) => ({ kind: c.event.type, owner: houseOfType(Number(c.event.params[1]), game.getAllPlayers()) }));
        if (houses.every((h: any) => h.owner && countedBy(h.kind, h.owner, game).length > 0)
            && others.every((c: any) => { const held = c.check(game, []); return Array.isArray(held) ? held.length > 0 : held === true; })) {
            return { instance, houses };
        }
    }
    throw new Error('no trigger with an event 10 or 11 whose value houses own counted objects and whose other events hold');
}

describe.skipIf(!gameRes.dir)('1.4b-2c-1 the levels on the retail maps', () => {
    test('campaign AC-18 SOV01 parses every event', async () => {
        const map = loadMapFile(await getEngine(), 'sov01umd.map');
        expect([...map.unknownEventTypes]).toEqual([]);
    }, MAP_TIMEOUT_MS);

    test('1.4b-2c-1 AC-18 the map objects leave the last-built index of every house at -1 (sov06lmd)', async () => {
        const { game } = await mapGame('sov06lmd.map');
        const types = [ObjectType.Building, ObjectType.Vehicle, ObjectType.Infantry, ObjectType.Aircraft];
        const placed = game.getAllPlayers().filter((p: any) => p.getOwnedObjects(true).length > 0);
        expect(placed.length).toBeGreaterThan(1);
        const indexes = game.getAllPlayers().map((p: any) => [p.name, types.map((t) => p.getJustBuilt(t))]);
        expect(indexes).toEqual(game.getAllPlayers().map((p: any) => [p.name, [-1, -1, -1, -1]]));
    }, MAP_TIMEOUT_MS);

    for (const mapName of ['sov06lmd.map', 'all02umd.map', 'all04dmd.map']) {
        test(`1.4b-2c-1 AC-20 AC-21 ${mapName}: the scanned event 10 or 11 does not fire while its house owns counted objects, then fires in the first house pass after they leave with no destroy event`, async () => {
            const { game, fires } = await mapGame(mapName);
            const { instance, houses } = scannedTrigger(game);
            const name = instance.trigger.name;
            // Row 1.4b-2c-2: the trigger is raised only by its house pass, every 8th frame (c:210614); before that row
            // the walk per tick tested it in the next update.
            expect({ name, houseOnly: onHouseListOnly(game, instance) }).toEqual({ name, houseOnly: true });
            (game.triggers as any).setTriggerEnabled(instance.trigger.id, true);
            runThroughHousePass(game);
            expect({ name, fired: fires.filter(([n]) => n === name) }).toEqual({ name, fired: [] });
            for (const { kind, owner } of houses) {
                for (const o of countedBy(kind, owner, game)) {
                    if (o.isSpawned) game.unspawnObject(o);
                    else owner.removeOwnedObject(o);
                }
            }
            const tick = runThroughHousePass(game);
            expect({ name, fired: fires.filter(([n]) => n === name) }).toEqual({ name, fired: [[name, tick]] });
        }, MAP_TIMEOUT_MS);
    }

    test('1.4b-2c-1 AC-20 all01umd: no value house of an event 10 or 11 owns a counted object at the start, so the first such trigger fires in the first update after it is enabled (F12)', async () => {
        // all01umd fills those houses later (paradrops, reinforcements); census.md lists the triggers.
        const { game, fires } = await mapGame('all01umd.map');
        const instances = [...(game.triggers as any).triggerInstances.values()]
            .filter((i: any) => i.conditions.some((c: any) => LEVEL_KINDS.has(c.event.type)));
        expect(instances.length).toBeGreaterThan(0);
        const owning = instances.flatMap((i: any) => i.conditions.filter((c: any) => LEVEL_KINDS.has(c.event.type)).map((c: any) => {
            const owner = houseOfType(Number(c.event.params[1]), game.getAllPlayers());
            return owner ? countedBy(c.event.type, owner, game).length : 0;
        }));
        expect(owning.every((n: number) => n === 0)).toBe(true);
        const [first] = instances;
        expect(first.trigger.name).toBe('Paradrop_I_Death');
        (game.triggers as any).setTriggerEnabled(first.trigger.id, true);
        const tick = game.currentTick;
        game.update();
        expect(fires.filter(([n]) => n === 'Paradrop_I_Death')).toEqual([['Paradrop_I_Death', tick]]);
    }, MAP_TIMEOUT_MS);
});
