import { describe, expect, test } from 'bun:test';
// HarvesterTrait first breaks the MoveTask import cycle (same trick as the other game tests).
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { TriggerReader } from '@/data/map/trigger/TriggerReader';
import { TriggerEventType } from '@/data/map/trigger/TriggerEventType';
import { TriggerActionType } from '@/data/map/trigger/TriggerActionType';
import { TriggerConditionFactory } from '@/game/trigger/TriggerConditionFactory';
import { TriggerExecutorFactory } from '@/game/trigger/TriggerExecutorFactory';
import { TriggerManager } from '@/game/trigger/TriggerManager';
import { GameObject } from '@/game/gameobject/GameObject';
import { EventType } from '@/game/event/EventType';
import { ObjectType } from '@/engine/type/ObjectType';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';

// Task upstream-take, S lane, G1 (AC-1..AC-4). Conditions and executors take
// the whole map event / action as their first constructor argument and read the
// parameter from event.params[1]; TriggerManager.update calls
// condition.check(context, events). Events and actions below come out of the
// real TriggerReader, so their shape is the one the game sees.

const reader = new TriggerReader();

/** One event line "1,<type>,1,<value>" through the real reader. */
function mapEvent(type: number, value: string | number): any {
    const section = new IniFile(`[Events]\nTRIG=1,${type},1,${value}\n`).getSection('Events') as any;
    const { events } = (reader as any).readEvents(section);
    return events.get('TRIG')[0];
}

/** One action line through the real reader; params[1] carries `value`. */
function mapAction(type: number, value: string | number): any {
    const section = new IniFile(`[Actions]\nTRIG=1,${type},0,${value},0,0,0,0,A\n`).getSection('Actions') as any;
    const { actions } = (reader as any).readActions(section);
    return actions.get('TRIG')[0];
}

const trigger = { id: 'TRIG', name: 'T', houseName: 'Soviet' };
const conditions = new TriggerConditionFactory();
const executors = new TriggerExecutorFactory();

describe('AC-1 conditions read their parameter from event.params[1]', () => {
    // [event type name, field that holds the parameter, map value]
    const cases: Array<[string, string, number]> = [
        ['CreditsBelow', 'threshold', 4321],
        ['CreditsExceed', 'threshold', 4322],
        ['DestroyedAll', 'houseId', 7],
        ['DestroyedAllBuildings', 'houseId', 8],
        ['DestroyedAllUnits', 'houseId', 9],
        ['DestroyedAllUnitsLand', 'houseId', 10],
        ['DestroyedAllUnitsNaval', 'houseId', 11],
        ['DestroyedBuildings', 'threshold', 12],
        ['DestroyedUnits', 'threshold', 13],
        ['BuildBuilding', 'objectIndex', 14],
        ['BuildUnit', 'objectIndex', 15],
        ['BuildInfantry', 'objectIndex', 16],
        ['BuildAircraft', 'objectIndex', 17],
        ['SpyEnteringAsHouse', 'houseId', 18],
        ['SpyEnteringAsInfantry', 'infantryIdx', 19],
    ];
    for (const [name, field, value] of cases) {
        test(`AC-1 ${name} stores ${field} = map value ${value}, not NaN`, () => {
            const event = mapEvent((TriggerEventType as any)[name], value);
            expect(event.params[1]).toBe(String(value));
            const condition: any = conditions.create(event, trigger);
            expect(Number.isNaN(condition[field])).toBe(false);
            expect(condition[field]).toBe(value);
        });
    }

    test('AC-1 BuildBuilding keeps the object type the factory gave it', () => {
        const condition: any = conditions.create(mapEvent(TriggerEventType.BuildBuilding, 3), trigger);
        expect(condition.objectType).toBe(ObjectType.Building);
        expect(condition.objectIndex).toBe(3);
    });
});

describe('AC-2 conditions read the game events from the second argument of check(context, events)', () => {
    const context = { notAnEventList: true, rules: {} };
    /** A house of HouseType `id` whose owned sets hold `left` (the objects carry their ObjectType). */
    const owner = (id: number, left: any[] = []) => ({
        country: { id },
        getOwnedObjectsByType: (type: ObjectType) => left.filter((o) => o.type === type),
    });
    const destroyEvent = (target: any) => ({ type: EventType.ObjectDestroy, target });
    const unitTarget = (o: any) => ({ isUnit: () => true, isVehicle: () => true, owner: o });
    /** A vehicle on the map, counted by events 9 and 56 (and by 55 when `naval`). */
    const tank = (naval = false) => ({ type: ObjectType.Vehicle, rules: { naval }, isBuilding: () => false });
    // The value 5 names the first house of HouseType 5, by identity (trigger-houses, row 1.4).
    const house6 = owner(6);
    const created = (type: number, value: number, house5: any) => {
        const c: any = conditions.create(mapEvent(type, value), trigger);
        c.init({ getAllPlayers: () => [house5, house6] });
        return c;
    };
    // Row 1.4b-2c-1 (trigger-house-levels): events 9, 55 and 56 read the counters of the value house at the
    // walk (0x71E940 c:657741-657773, SPEC-TRIG-119) and take the event list as the second argument without
    // reading it, so a destroy event alone does not decide them; the house's last unit leaving does.

    test('AC-2 DestroyedAllUnits: a destroy event while a unit is left -> false, no unit left -> true with no events', () => {
        const left = [tank()];
        const c = created(TriggerEventType.DestroyedAllUnits, 5, owner(5, left));
        expect(c.check(context, [destroyEvent(unitTarget(house6))])).toBe(false);
        expect(c.check(context, [])).toBe(false);
        left.length = 0;
        expect(c.check(context, [])).toBe(true);
    });

    test('AC-2 DestroyedAllUnits: an event of another house does not fire it', () => {
        const c = created(TriggerEventType.DestroyedAllUnits, 5, owner(5, [tank()]));
        expect(c.check(context, [destroyEvent(unitTarget(house6))])).toBe(false);
    });

    test('AC-2 DestroyedAllUnitsLand: a land unit left -> false, none left -> true with no events', () => {
        const left = [tank()];
        const c = created(TriggerEventType.DestroyedAllUnitsLand, 5, owner(5, left));
        expect(c.check(context, [])).toBe(false);
        left.length = 0;
        expect(c.check(context, [])).toBe(true);
    });

    test('AC-2 DestroyedAllUnitsNaval: a naval unit left -> false, none left -> true with no events', () => {
        const left = [tank(true)];
        const c = created(TriggerEventType.DestroyedAllUnitsNaval, 5, owner(5, left));
        expect(c.check(context, [])).toBe(false);
        left.length = 0;
        expect(c.check(context, [])).toBe(true);
    });

    const techno = { isTechno: () => true };
    function withTargets(name: string) {
        const c: any = conditions.create(mapEvent((TriggerEventType as any)[name], 0), trigger);
        c.setTargets([techno]);
        return c;
    }

    test('AC-2 DestroyedOrCaptured: a destroy or owner-change event on a watched target is returned', () => {
        const c = withTargets('DestroyedOrCaptured');
        expect(c.check(context, [])).toEqual([]);
        expect(c.check(context, [{ type: EventType.ObjectDestroy, target: techno }])).toEqual([techno]);
        expect(c.check(context, [{ type: EventType.ObjectOwnerChange, target: techno }])).toEqual([techno]);
    });

    test('AC-2 DestroyedOrCapturedOrInfiltrated: an infiltration of a watched target is returned', () => {
        const c = withTargets('DestroyedOrCapturedOrInfiltrated');
        expect(c.check(context, [])).toEqual([]);
        expect(c.check(context, [{ type: EventType.BuildingInfiltration, target: techno }])).toEqual([techno]);
    });

    test('AC-2 HealthBelowAny: a health change crossing the threshold is returned', () => {
        const c = withTargets('HalfHealthAny');
        expect(c.check(context, [])).toEqual([]);
        const crossing = { type: EventType.HealthChange, target: techno, currentHealth: 40, prevHealth: 60 };
        expect(c.check(context, [crossing])).toEqual([techno]);
        expect(c.check(context, [{ ...crossing, currentHealth: 55 }])).toEqual([]);
    });

    test('AC-2 HealthBelowCombat: damage crossing the threshold is returned', () => {
        const c = withTargets('HalfHealthCombat');
        expect(c.check(context, [])).toEqual([]);
        const crossing = { type: EventType.InflictDamage, target: techno, currentHealth: 40, prevHealth: 60 };
        expect(c.check(context, [crossing])).toEqual([techno]);
        expect(c.check(context, [{ ...crossing, type: EventType.HealthChange }])).toEqual([]);
    });

    test('AC-2 SpyEnteringAsHouse: infiltration by a spy disguised as the named house', () => {
        const house4 = { country: { id: 4 } };
        const house5b = { country: { id: 5 } };
        const c: any = conditions.create(mapEvent(TriggerEventType.SpyEnteringAsHouse, 4), trigger);
        c.setTargets([techno]);
        c.init({ getAllPlayers: () => [house4, house5b] });
        expect(c.check(context, [])).toEqual([]);
        // 1.4b-2b-2a: the raise of 53 is an agent's entry into a cell of the tag (c:180438-180445), not an infiltration.
        const spy = (owner: any) => ({ zone: ZoneType.Ground, isInfantry: () => true, rules: { agent: true }, disguiseTrait: { getDisguise: () => ({ owner }) } });
        expect(c.check(context, [{ type: EventType.EnterTile, target: techno, source: spy(house4) }])).toEqual([techno]);
        expect(c.check(context, [{ type: EventType.EnterTile, target: techno, source: spy(house5b) }])).toEqual([]);
    });

    test('AC-2 SpyEnteringAsInfantry: infiltration by a spy disguised as the named infantry', () => {
        const c = withTargets('SpyEnteringAsInfantry');
        c.infantryIdx = 4;
        expect(c.check(context, [])).toEqual([]);
        // 1.4b-2b-2a: an agent's cell entry, and the shown type must be an InfantryType (WhatAmI 16, c:657599-657614).
        const spy = (idx: number) => ({ zone: ZoneType.Ground, isInfantry: () => true, rules: { agent: true }, disguiseTrait: { getDisguise: () => ({ rules: { type: ObjectType.Infantry, index: idx } }) } });
        expect(c.check(context, [{ type: EventType.EnterTile, target: techno, source: spy(4) }])).toEqual([techno]);
        expect(c.check(context, [{ type: EventType.EnterTile, target: techno, source: spy(3) }])).toEqual([]);
    });

    // 1.4b-2c-1 review 1: event 9 no longer reads the event list (a level, SPEC-TRIG-119), so the hand-off is pinned on
    // PickupCrateAny (50), whose check reads the tick's CratePickup events.
    test('AC-2 TriggerManager.update hands (context, events) to check: PickupCrateAny fires the trigger', () => {
        const manager: any = new TriggerManager();
        const condition: any = conditions.create(mapEvent(TriggerEventType.PickupCrateAny, 0), trigger);
        manager.triggerInstances.set('TRIG', {
            trigger: { id: 'TRIG', actions: [], tag: { repeatType: 0 } },
            conditions: [condition],
            targets: [],
            attached: new Set(),
            disabled: false,
            finished: false,
        });
        manager.update({ countdownTimer: { stopIfExpired: () => undefined } });
        expect(manager.triggerInstances.get('TRIG').finished).toBe(false);
        manager.pendingGameEvents.push({ type: EventType.CratePickup, target: {} });
        manager.update({ countdownTimer: { stopIfExpired: () => undefined } });
        expect(manager.triggerInstances.get('TRIG').finished).toBe(true);
    });
});

describe('AC-3 CreditsBelow reports the credits of the event house against the threshold', () => {
    function build(credits: number) {
        const player: any = { country: { name: 'Soviet' }, credits };
        const c: any = conditions.create(mapEvent(TriggerEventType.CreditsBelow, 1000), trigger);
        // TriggerManager hands the trigger's house to init (trigger-houses, row 1.4, SPEC-TRIG-62).
        c.init({ getAllPlayers: () => [{ country: { name: 'Other' }, credits: 0 }, player] }, player);
        return { c, player };
    }
    test('AC-3 above the threshold -> false, below -> true, at the threshold -> false', () => {
        const { c, player } = build(1500);
        expect(c.check({}, [])).toBe(false);
        player.credits = 999;
        expect(c.check({}, [])).toBe(true);
        player.credits = 1000;
        expect(c.check({}, [])).toBe(false);
    });
});

describe('AC-4 executors read their parameter from action.params[1]', () => {
    test('AC-4 FireSale sells the buildings of the house named in params[1] only', () => {
        const sold: any[] = [];
        const mine = { buildings: [{ n: 'a' }, { n: 'b' }], country: { id: 3 } };
        const other = { buildings: [{ n: 'c' }], country: { id: 4 } };
        const game: any = { getAllPlayers: () => [other, mine], sellTrait: { sell: (b: any) => sold.push(b) } };
        const action = mapAction(TriggerActionType.FireSale, 3);
        expect(action.params[1]).toBe('3');
        (executors.create(action, trigger) as any).execute(game);
        expect(sold).toEqual(mine.buildings);
    });

    test('AC-4 ChangeHouse gives the targets to the house named in params[1]', () => {
        const to = { country: { id: 6 } };
        const decoy = { country: { id: 7 } };
        const changed: any[] = [];
        const game: any = {
            map: { startingLocations: [] },
            getAllPlayers: () => [decoy, to],
            changeObjectOwner: (obj: any, p: any) => changed.push([obj, p]),
        };
        const obj: any = Object.create(GameObject.prototype);
        obj.isSpawned = true;
        (executors.create(mapAction(TriggerActionType.ChangeHouse, 6), trigger) as any).execute(game, [obj]);
        expect(changed).toEqual([[obj, to]]);
    });

    test('AC-4 GlobalSet / GlobalClear toggle the variable with the index in params[1]', () => {
        const triggers = new TriggerManager();
        const context: any = { triggers };
        (executors.create(mapAction(TriggerActionType.GlobalSet, 12), trigger) as any).execute(context);
        expect(triggers.getGlobalVariable(12 as any)).toBe(true);
        expect(triggers.getGlobalVariable('0')).toBe(false);
        (executors.create(mapAction(TriggerActionType.GlobalClear, 12), trigger) as any).execute(context);
        expect(triggers.getGlobalVariable(12 as any)).toBe(false);
    });
});

describe('ChangeHouse / AllChangeHouse with a house without a start location (scenario-load AC-8)', () => {
    // 4475 is the first location house id (start location 0); one start on the map.
    const LOCATION_0 = 4475;
    const gameWith = (players: any[], changed: any[]): any => ({
        map: { startingLocations: [{ x: 1, y: 1 }] },
        getAllPlayers: () => players,
        changeObjectOwner: (obj: any, p: any) => changed.push([obj, p]),
    });
    const spawnedObject = () => {
        const obj: any = Object.create(GameObject.prototype);
        obj.isSpawned = true;
        return obj;
    };

    test('ChangeHouse to a location id does not match a campaign house and changes nothing, without a throw', () => {
        const campaign = { startLocation: undefined, country: { id: 6 } };
        const changed: any[] = [];
        const obj = spawnedObject();
        const executor = executors.create(mapAction(TriggerActionType.ChangeHouse, LOCATION_0), trigger) as any;
        expect(() => executor.execute(gameWith([campaign], changed), [obj])).not.toThrow();
        expect(changed).toEqual([]);
        // The same id finds a skirmish house sitting on start location 0.
        const skirmish = { startLocation: 0, country: { id: 7 } };
        executor.execute(gameWith([campaign, skirmish], changed), [obj]);
        expect(changed).toEqual([[obj, skirmish]]);
    });

    test('AllChangeHouse to a location id does not match a campaign house and changes nothing, without a throw', () => {
        const owned = [{ n: 'a' }];
        const source = { startLocation: undefined, country: { id: 3, name: trigger.houseName }, getOwnedObjects: () => owned };
        const campaign = { startLocation: undefined, country: { id: 6, name: 'Other' } };
        const changed: any[] = [];
        // The trigger's house is the source (trigger-houses, row 1.4); TriggerManager passes the instance.
        const houses = { house: source, eventHouse: undefined };
        const executor = executors.create(mapAction(TriggerActionType.AllChangeHouse, LOCATION_0), trigger) as any;
        expect(() => executor.execute(gameWith([source, campaign], changed), [], houses)).not.toThrow();
        expect(changed).toEqual([]);
        const skirmish = { startLocation: 0, country: { id: 7, name: 'Third' } };
        executor.execute(gameWith([source, campaign, skirmish], changed), [], houses);
        expect(changed).toEqual([[owned[0], skirmish]]);
    });
});
