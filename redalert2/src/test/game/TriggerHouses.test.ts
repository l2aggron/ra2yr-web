// yr-port row 1.4 trigger-houses, AC-1..AC-11: the house of a trigger, the house in the value of
// an event and the house in the value of an action. Retail: the trigger's house is the first house
// of the HouseType that `House=` names (reader 0x727240 c:665507-665512, finder 0x502D30
// asm:460097-460124); an event value names a house by HouseType index and compares identity
// (0x71E940 c:657558-657565, c:657581-657583); the action house resolver 0x6E45E0
// (c:613572-613583) maps 8997 to the house that raised the trigger (Trigger+0x2C, written from
// TEvent+0x54 at 0x7264C0 c:664630-664631) and -1 to no house.
// Spec: kflow/specs/triggers.md SPEC-TRIG-62..65, -25..-27; kflow/specs/houses-scenario.md SPEC-HSCN-9, -62.
// Every case keeps two houses of one HouseType where the plan says so: a lookup by country id
// passes with one house per type and fails only there.
import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { TriggerReader } from '@/data/map/trigger/TriggerReader';
import { TriggerEventType } from '@/data/map/trigger/TriggerEventType';
import { TriggerActionType } from '@/data/map/trigger/TriggerActionType';
import { TriggerConditionFactory } from '@/game/trigger/TriggerConditionFactory';
import { TriggerExecutorFactory } from '@/game/trigger/TriggerExecutorFactory';
import { TriggerManager } from '@/game/trigger/TriggerManager';
import { Rules } from '@/game/rules/Rules';
import { GameObject } from '@/game/gameobject/GameObject';
import { EventType } from '@/game/event/EventType';
import { ObjectType } from '@/engine/type/ObjectType';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { SuperWeaponType } from '@/game/type/SuperWeaponType';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';

const reader = new TriggerReader();
const conditions = new TriggerConditionFactory();
const executors = new TriggerExecutorFactory();

/** One event line "1,<type>,0,<value>" through the real reader. */
function mapEvent(type: number, value: number): any {
    const section = new IniFile(`[Events]\nTRIG=1,${type},0,${value}\n`).getSection('Events') as any;
    return (reader as any).readEvents(section).events.get('TRIG')[0];
}

/** One action line through the real reader; params[1] carries `value`. */
function mapAction(type: number, value: number): any {
    const section = new IniFile(`[Actions]\nTRIG=1,${type},0,${value},0,0,0,0,A\n`).getSection('Actions') as any;
    return (reader as any).readActions(section).actions.get('TRIG')[0];
}

/**
 * Rules with only the [Countries] list and the country sections read: 0 Americans, 1 Alliance
 * (`Name=Korea`), 2 Russians. Every other reader of Rules.init is stubbed, as in
 * AboreusHarvest.test.ts.
 */
function countryRules(): Rules {
    const ini = [
        '[Countries]', '0=Americans', '1=Alliance', '2=Russians',
        '[Americans]', 'Side=GDI',
        '[Alliance]', 'Name=Korea', 'Side=GDI',
        '[Russians]', 'Side=Nod',
    ].join('\n');
    const proto = Rules.prototype as any;
    const keep = ['readCountries'];
    const readers = Object.getOwnPropertyNames(proto)
        .filter((name) => /^(read|build)/.test(name) && !keep.includes(name) && typeof proto[name] === 'function');
    const saved = readers.map((name) => [name, proto[name]] as const);
    const readObjectTypes = proto.readObjectTypes;
    for (const name of readers) proto[name] = () => {};
    proto.readObjectTypes = function (this: Rules, section: string, typeMap: Map<number, string>) {
        if (section === 'Countries') readObjectTypes.call(this, section, typeMap);
    };
    try {
        return new Rules(new IniFile(ini));
    } finally {
        for (const [name, fn] of saved) proto[name] = fn;
    }
}

/** A house as the trigger code reads it: a country with an index, credits, buildings, objects. */
function house(name: string, countryId: number, countryName: string, extra: Record<string, unknown> = {}): any {
    return {
        name, country: { id: countryId, name: countryName }, credits: 5000, buildings: [], defeated: false,
        startLocation: undefined, getOwnedObjects: () => [], getOwnedObjectsByType: () => [],
        ...extra,
    };
}

/** A trigger as TriggerReader builds it, with one event and one action, on a volatile tag. */
function trigger(id: string, houseName: string, event: any, action: any): any {
    return {
        id, houseName, name: id, disabled: false,
        difficulties: { easy: true, medium: true, hard: true },
        events: event ? [event] : [], actions: action ? [action] : [],
        tag: { id: `${id}-tag`, repeatType: 0, triggerId: id },
    };
}

interface Harness {
    manager: any;
    context: any;
    fired: Array<{ triggerId: string; actionType: number }>;
    emit(event: any): void;
}

/**
 * A TriggerManager over a stub game at tick 0: `players` in house order, the country rules above, the
 * map's `triggers`, and `objects` that the world holds (tagged ones become targets). The
 * executors are real unless `recordOnly`, which records each fire instead. Tick 0 is a frame of the
 * house pass (0x4F8440 c:210614, SPEC-TRIG-99), so one `update` raises kind 8 on every house list.
 */
function harness(triggers: any[], players: any[], opts: { objects?: any[]; recordOnly?: boolean; game?: Record<string, unknown> } = {}): Harness {
    const manager: any = new TriggerManager();
    const fired: Harness['fired'] = [];
    let listener: (event: any) => void = () => {};
    if (opts.recordOnly) {
        manager.executorFactory = {
            create: (action: any, trig: any) => ({ execute: () => fired.push({ triggerId: trig.id, actionType: action.type }) }),
        };
    }
    const context: any = {
        isCampaign: true,
        gameOpts: { campaign: { scenario: 'test.map', difficulty: 1 } },
        rules: countryRules(),
        map: { getCellTags: () => [], getVariables: () => [], getTriggers: () => triggers, getTags: () => triggers.map((t) => t.tag), startingLocations: [] },
        countdownTimer: { isExpired: () => false, stopIfExpired: () => undefined },
        currentTick: 0,
        world: { getAllObjects: () => opts.objects ?? [] },
        events: { subscribe: (fn: (event: any) => void) => { listener = fn; return { dispose: () => undefined }; } },
        getAllPlayers: () => players,
        ...opts.game,
    };
    manager.init(context);
    return { manager, context, fired, emit: (event) => listener(event) };
}

/** An object that a map line tagged with the trigger's tag, so it is a target of the trigger. */
function taggedTarget(triggerId: string): any {
    return { tag: { id: `${triggerId}-tag` }, isTechno: () => true };
}

/** A unit that enters `target`, owned by `owner`. */
function enterEvent(target: any, owner: any): any {
    return { type: EventType.EnterObject, target, source: { owner, zone: ZoneType.Ground } };
}

let warn: ReturnType<typeof spyOn>;
beforeEach(() => {
    warn = spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
    warn.mockRestore();
});

describe('AC-1 the trigger house is the first house of the HouseType that House= names', () => {
    test('AC-1 House=russians (ID, other case) reads the first Russians house of two', () => {
        const poor = house('Ru1', 2, 'Russians', { credits: 0 });
        const rich = house('Ru2', 2, 'Russians', { credits: 99_999 });
        const t = trigger('T1', 'russians', mapEvent(TriggerEventType.CreditsBelow, 1000), mapAction(TriggerActionType.NoAction, 0));
        const h = harness([t], [house('Am', 0, 'Americans'), poor, rich], { recordOnly: true });
        h.manager.update(h.context);
        expect(h.fired.map((f) => f.triggerId)).toEqual(['T1']);
    });

    test('AC-1 the second house of the type is not the trigger house: only the first one is read', () => {
        const rich = house('Ru1', 2, 'Russians', { credits: 99_999 });
        const poor = house('Ru2', 2, 'Russians', { credits: 0 });
        const t = trigger('T1', 'Russians', mapEvent(TriggerEventType.CreditsBelow, 1000), mapAction(TriggerActionType.NoAction, 0));
        const h = harness([t], [rich, poor], { recordOnly: true });
        h.manager.update(h.context);
        expect(h.fired).toEqual([]);
    });

    test('AC-1 House=KOREA matches the Name= of Alliance, without case', () => {
        const korea = house('Ko', 1, 'Alliance', { credits: 0 });
        const t = trigger('T1', 'KOREA', mapEvent(TriggerEventType.CreditsBelow, 1000), mapAction(TriggerActionType.NoAction, 0));
        const h = harness([t], [house('Am', 0, 'Americans', { credits: 0 }), korea], { recordOnly: true });
        h.manager.update(h.context);
        expect(h.fired.map((f) => f.triggerId)).toEqual(['T1']);
        expect(warn).not.toHaveBeenCalled();
    });

    test('AC-1 an action of the trigger house acts on that house: AllChangeHouse moves the first Russians house\'s objects', () => {
        const moved: any[] = [];
        const ownedByRu1 = [{ n: 'ru1-tank' }];
        const ownedByRu2 = [{ n: 'ru2-tank' }];
        const ru1 = house('Ru1', 2, 'Russians', { getOwnedObjects: () => ownedByRu1 });
        const ru2 = house('Ru2', 2, 'Russians', { getOwnedObjects: () => ownedByRu2 });
        const am = house('Am', 0, 'Americans');
        const t = trigger('T1', 'RUSSIANS', mapEvent(TriggerEventType.ElapsedTime, 0), mapAction(TriggerActionType.AllChangeHouse, 0));
        const h = harness([t], [ru1, ru2, am], { game: { changeObjectOwner: (obj: any, to: any) => moved.push([obj.n, to.name]) } });
        h.manager.forceTrigger('T1', h.context);
        expect(moved).toEqual([['ru1-tank', 'Am']]);
    });
});

describe('AC-2 House=<none> is the first house of HouseType 0', () => {
    test('AC-2 <none> reads the first Americans house', () => {
        const t = trigger('T1', '<none>', mapEvent(TriggerEventType.CreditsBelow, 1000), mapAction(TriggerActionType.NoAction, 0));
        const h = harness([t], [house('Ru', 2, 'Russians', { credits: 99_999 }), house('Am1', 0, 'Americans', { credits: 0 }), house('Am2', 0, 'Americans', { credits: 99_999 })], { recordOnly: true });
        h.manager.update(h.context);
        expect(h.fired.map((f) => f.triggerId)).toEqual(['T1']);
    });

    test('AC-2 <NONE> in any case, and the second Americans house is not read', () => {
        const t = trigger('T1', '<NONE>', mapEvent(TriggerEventType.CreditsBelow, 1000), mapAction(TriggerActionType.NoAction, 0));
        const h = harness([t], [house('Am1', 0, 'Americans', { credits: 99_999 }), house('Am2', 0, 'Americans', { credits: 0 })], { recordOnly: true });
        h.manager.update(h.context);
        expect(h.fired).toEqual([]);
        expect(warn).not.toHaveBeenCalled();
    });
});

describe('AC-3 an unknown House= leaves the trigger with no house and logs one warning', () => {
    test('AC-3 one warning that names the trigger and the house', () => {
        const t = trigger('T1', 'Atlantis', mapEvent(TriggerEventType.ElapsedTime, 0), mapAction(TriggerActionType.NoAction, 0));
        harness([t], [house('Am', 0, 'Americans')], { recordOnly: true });
        const houseWarnings = warn.mock.calls.filter((call: any[]) => String(call[0]).includes('Atlantis'));
        expect(houseWarnings.length).toBe(1);
        expect(String(houseWarnings[0][0])).toContain('T1');
    });

    test('AC-3 no house: the trigger\'s IronCurtain finds no house and does nothing', () => {
        const activated: any[] = [];
        const t = trigger('T1', 'Atlantis', mapEvent(TriggerEventType.ElapsedTime, 0), mapAction(TriggerActionType.IronCurtainAt, 0));
        const h = harness([t], [house('Atlantis', 0, 'Atlantis')], {
            game: {
                map: { getCellTags: () => [], getVariables: () => [], getTriggers: () => [t], getTags: () => [t.tag], startingLocations: [], getTileAtWaypoint: () => ({}) },
                rules: Object.assign(countryRules(), { superWeaponRules: new Map([['IC', { type: SuperWeaponType.IronCurtain }]]) }),
                traits: { get: () => ({ activateEffect: (...args: any[]) => activated.push(args) }) },
            },
        });
        h.manager.forceTrigger('T1', h.context);
        expect(activated).toEqual([]);
    });
});

/** An infantryman with Agent=yes on the ground, disguised as a unit of `owner` (row 1.4b-2b-2a, SPEC-TRIG-115). */
const agentDisguisedAs = (owner: any) => ({
    zone: ZoneType.Ground, isInfantry: () => true, rules: { agent: true }, disguiseTrait: { getDisguise: () => ({ owner }) },
});

describe('AC-4 an entry or spy event with value V holds only for the first house of HouseType V', () => {
    const ru1 = house('Ru1', 2, 'Russians');
    const ru2 = house('Ru2', 2, 'Russians');
    const game: any = { getAllPlayers: () => [house('Am', 0, 'Americans'), ru1, ru2] };
    const target = { isTechno: () => true, ry: 5, rx: 5 };
    const entryKinds: Array<[string, number, any]> = [
        ['EnteredBy (1)', TriggerEventType.EnteredBy, (owner: any) => enterEvent(target, owner)],
        ['CrossesHorizontalLine (25)', TriggerEventType.CrossesHorizontalLine, (owner: any) => ({ type: EventType.EnterTile, target, source: { owner, zone: ZoneType.Ground } })],
        ['CrossesVerticalLine (26)', TriggerEventType.CrossesVerticalLine, (owner: any) => ({ type: EventType.EnterTile, target, source: { owner, zone: ZoneType.Ground } })],
    ];
    for (const [name, type, eventOf] of entryKinds) {
        test(`AC-4 ${name}: an object of the second Russians house does not hold it, one of the first does`, () => {
            const c: any = conditions.create(mapEvent(type, 2), { id: 'T', name: 'T', houseName: 'Americans' });
            c.setTargets([target]);
            c.init(game, undefined);
            expect(c.check(game, [eventOf(ru2)])).toEqual([]);
            expect(c.check(game, [eventOf(ru1)])).toEqual([target]);
        });
    }

    test('AC-4 SpyEnteringAsHouse (53): a spy disguised as the second Russians house does not hold it', () => {
        const c: any = conditions.create(mapEvent(TriggerEventType.SpyEnteringAsHouse, 2), { id: 'T', name: 'T', houseName: 'Americans' });
        c.setTargets([target]);
        c.init(game, undefined);
        // 1.4b-2b-2a: the raise of 53 is an agent's entry into a cell of the tag (c:180438-180445), not an infiltration.
        const spy = (owner: any) => ({ type: EventType.EnterTile, target, source: agentDisguisedAs(owner) });
        expect(c.check(game, [spy(ru2)])).toEqual([]);
        expect(c.check(game, [spy(ru1)])).toEqual([target]);
    });

    test('AC-4 EnteredBy with value -1 holds for an object of any house', () => {
        const c: any = conditions.create(mapEvent(TriggerEventType.EnteredBy, -1), { id: 'T', name: 'T', houseName: 'Americans' });
        c.setTargets([target]);
        c.init(game, undefined);
        expect(c.check(game, [enterEvent(target, ru2)])).toEqual([target]);
    });
});

describe('AC-5 an entry or kind-53 value that names a HouseType with no house is false', () => {
    // Alliance (1) has no house; the entering object claims country 1 but belongs to no listed house.
    const stray = house('Stray', 1, 'Alliance');
    const game: any = { getAllPlayers: () => [house('Am', 0, 'Americans'), house('Ru', 2, 'Russians')] };
    const target = { isTechno: () => true, ry: 5, rx: 5 };

    test('AC-5 EnteredBy (1) with value 1: no house of Alliance, so false for any object', () => {
        const c: any = conditions.create(mapEvent(TriggerEventType.EnteredBy, 1), { id: 'T', name: 'T', houseName: 'Americans' });
        c.setTargets([target]);
        c.init(game, undefined);
        expect(c.check(game, [enterEvent(target, stray)])).toEqual([]);
    });

    test('AC-5 SpyEnteringAsHouse (53) with value 1: false; with value -1: false too (0x71E940 c:657581)', () => {
        const spy = { type: EventType.EnterTile, target, source: agentDisguisedAs(stray) };
        for (const value of [1, -1]) {
            const c: any = conditions.create(mapEvent(TriggerEventType.SpyEnteringAsHouse, value), { id: 'T', name: 'T', houseName: 'Americans' });
            c.setTargets([target]);
            c.init(game, undefined);
            expect({ value, result: c.check(game, [spy]) }).toEqual({ value, result: [] });
        }
    });
});

describe('AC-6 a destroyed-all or low-power value that names a HouseType with no house is true', () => {
    // HouseType 1 (Alliance) has no house in the list.
    const game: any = { getAllPlayers: () => [house('Am', 0, 'Americans'), house('Ru', 2, 'Russians')], rules: {} };
    const kinds: Array<[string, number]> = [
        ['DestroyedAllUnits (9)', TriggerEventType.DestroyedAllUnits],
        ['DestroyedAllBuildings (10)', TriggerEventType.DestroyedAllBuildings],
        ['DestroyedAll (11)', TriggerEventType.DestroyedAll],
        ['LowPower (30)', TriggerEventType.LowPower],
        ['DestroyedAllUnitsNaval (55)', TriggerEventType.DestroyedAllUnitsNaval],
        ['DestroyedAllUnitsLand (56)', TriggerEventType.DestroyedAllUnitsLand],
    ];
    for (const [name, type] of kinds) {
        test(`AC-6 ${name} with value 1 and no Alliance house holds with no event`, () => {
            const c: any = conditions.create(mapEvent(type, 1), { id: 'T', name: 'T', houseName: 'Americans' });
            c.init(game, undefined);
            expect(c.check(game, [])).toBe(true);
        });
    }

    test('AC-6 DestroyedAll (11) with an existing house reads the first house of the type only', () => {
        // Row 1.4b-2c-1: event 11 reads the value house's counters at the walk (0x71E940 c:657756-657759,
        // SPEC-TRIG-119), so the house that owns an infantryman on the map decides it, not a destroy event.
        const infantryman = { type: ObjectType.Infantry, rules: {}, isBuilding: () => false };
        const owning = { getOwnedObjectsByType: (type: ObjectType) => (type === ObjectType.Infantry ? [infantryman] : []) };
        const evaluate = (first: Record<string, unknown>, second: Record<string, unknown>) => {
            const g: any = { getAllPlayers: () => [house('Ru1', 2, 'Russians', first), house('Ru2', 2, 'Russians', second)], rules: {} };
            const c: any = conditions.create(mapEvent(TriggerEventType.DestroyedAll, 2), { id: 'T', name: 'T', houseName: 'Americans' });
            c.init(g, undefined);
            return c.check(g, []);
        };
        expect(evaluate({}, owning)).toBe(true);
        expect(evaluate(owning, {})).toBe(false);
    });
});

test('CreditsExceed fires at P2 and stays false one credit below', () => {
    const player = house('Ru', 2, 'Russians', { credits: 999 });
    const t = trigger('T1', 'Russians', mapEvent(TriggerEventType.CreditsExceed, 1000), mapAction(TriggerActionType.NoAction, 0));
    const h = harness([t], [player], { recordOnly: true });
    h.manager.update(h.context);
    expect(h.fired).toHaveLength(0);
    player.credits = 1000;
    h.manager.update(h.context);
    expect(h.fired).toHaveLength(1);
});

describe('AC-7 with no trigger house the own-house kinds 12, 15, 16 and 52 are true', () => {
    const kinds: Array<[string, number, number]> = [
        ['CreditsExceed (12)', TriggerEventType.CreditsExceed, 1000],
        ['DestroyedBuildings (15)', TriggerEventType.DestroyedBuildings, 3],
        ['DestroyedUnits (16)', TriggerEventType.DestroyedUnits, 3],
        ['CreditsBelow (52)', TriggerEventType.CreditsBelow, 1000],
    ];
    for (const [name, type, value] of kinds) {
        test(`AC-7 ${name}: a trigger whose House= names no HouseType fires on the first update`, () => {
            // A trigger with no house is on no house list (c:535543, SPEC-TRIG-99), so the event is tested in a raise of
            // another kind: event 13 with value 0 puts the tag on the logic list, whose raise 13 tests every kind outside
            // the raised-kind-only switch (0x71E940 c:657504-657543), and the event holds by the last step (c:657740-657776).
            const t = trigger('T1', 'Atlantis', mapEvent(type, value), mapAction(TriggerActionType.NoAction, 0));
            t.events.push({ ...mapEvent(TriggerEventType.ElapsedTime, 0), eventIndex: 1 });
            const h = harness([t], [house('Am', 0, 'Americans')], { recordOnly: true });
            h.manager.update(h.context);
            expect(h.fired.map((f) => f.triggerId)).toEqual(['T1']);
        });
    }
});

describe('AC-8 an action house of 8997 is the owner of the object of the last entry event', () => {
    test('AC-8 FireSale 8997 sells the buildings of the second Russians house whose unit entered', () => {
        const sold: string[] = [];
        const ru1 = house('Ru1', 2, 'Russians', { buildings: [{ n: 'ru1-yard' }] });
        const ru2 = house('Ru2', 2, 'Russians', { buildings: [{ n: 'ru2-yard' }] });
        const target = taggedTarget('T1');
        const t = trigger('T1', 'Americans', mapEvent(TriggerEventType.EnteredBy, -1), mapAction(TriggerActionType.FireSale, 8997));
        const h = harness([t], [house('Am', 0, 'Americans'), ru1, ru2], {
            objects: [target], game: { sellTrait: { sell: (b: any) => sold.push(b.n) } },
        });
        h.emit(enterEvent(target, ru2));
        h.manager.update(h.context);
        expect(sold).toEqual(['ru2-yard']);
    });

    test('AC-8 ChangeHouse 8997 gives the targets to the house whose unit entered', () => {
        const changed: Array<[string, string]> = [];
        const ru1 = house('Ru1', 2, 'Russians');
        const ru2 = house('Ru2', 2, 'Russians');
        const target: any = Object.assign(Object.create(GameObject.prototype), { isSpawned: true, n: 'depot', tag: { id: 'T1-tag' }, isTechno: () => true });
        const t = trigger('T1', 'Americans', mapEvent(TriggerEventType.EnteredBy, 2), mapAction(TriggerActionType.ChangeHouse, 8997));
        const h = harness([t], [house('Am', 0, 'Americans'), ru1, ru2], {
            objects: [target], game: { changeObjectOwner: (obj: any, to: any) => changed.push([obj.n, to.name]) },
        });
        h.emit(enterEvent(target, ru1));
        h.manager.update(h.context);
        expect(changed).toEqual([['depot', 'Ru1']]);
    });

    test('AC-8 before any entry event, 8997 names no house and FireSale sells nothing', () => {
        const sold: string[] = [];
        const t = trigger('T1', 'Russians', mapEvent(TriggerEventType.ElapsedTime, 0), mapAction(TriggerActionType.FireSale, 8997));
        const h = harness([t], [house('Ru1', 2, 'Russians', { buildings: [{ n: 'ru1-yard' }] })], {
            game: { sellTrait: { sell: (b: any) => sold.push(b.n) } },
        });
        h.manager.forceTrigger('T1', h.context);
        expect(sold).toEqual([]);
    });
});

describe('AC-9 an action house of -1 changes nothing', () => {
    const am = house('Am', 0, 'Americans', { buildings: [{ n: 'am-yard' }], getOwnedObjects: () => [{ n: 'am-tank' }] });
    test('AC-9 FireSale -1 sells nothing', () => {
        const sold: string[] = [];
        const t = trigger('T1', 'Americans', null, mapAction(TriggerActionType.FireSale, -1));
        const h = harness([t], [am], { game: { sellTrait: { sell: (b: any) => sold.push(b.n) } } });
        h.manager.forceTrigger('T1', h.context);
        expect(sold).toEqual([]);
    });

    test('AC-9 ChangeHouse -1 and AllChangeHouse -1 change no owner', () => {
        const changed: any[] = [];
        const target: any = Object.assign(Object.create(GameObject.prototype), { isSpawned: true, tag: { id: 'T1-tag' } });
        const t = trigger('T1', 'Americans', null, mapAction(TriggerActionType.ChangeHouse, -1));
        t.actions.push(mapAction(TriggerActionType.AllChangeHouse, -1));
        const h = harness([t], [am, house('Ru', 2, 'Russians')], { objects: [target], game: { changeObjectOwner: (...args: any[]) => changed.push(args) } });
        h.manager.forceTrigger('T1', h.context);
        expect(changed).toEqual([]);
    });

    test('AC-9 Cheer -1 makes no house cheer (0x6DD8B0 case 113 goes through 0x6E45E0)', () => {
        const cheered: string[] = [];
        const soldier = { unitOrderTrait: { isIdle: () => true, addTask: () => cheered.push('am-gi') } };
        const amWithGi = house('Am', 0, 'Americans', { getOwnedObjectsByType: () => [soldier] });
        const t = trigger('T1', 'Americans', null, mapAction(TriggerActionType.Cheer, -1));
        const h = harness([t], [amWithGi]);
        h.manager.forceTrigger('T1', h.context);
        expect(cheered).toEqual([]);
    });
});

describe('AC-10 an action house of a HouseType index is the first house of that type', () => {
    test('AC-10 FireSale 2 sells the first Russians house only', () => {
        const sold: string[] = [];
        const ru1 = house('Ru1', 2, 'Russians', { buildings: [{ n: 'ru1-yard' }] });
        const ru2 = house('Ru2', 2, 'Russians', { buildings: [{ n: 'ru2-yard' }] });
        const t = trigger('T1', 'Americans', null, mapAction(TriggerActionType.FireSale, 2));
        const h = harness([t], [house('Am', 0, 'Americans'), ru1, ru2], { game: { sellTrait: { sell: (b: any) => sold.push(b.n) } } });
        h.manager.forceTrigger('T1', h.context);
        expect(sold).toEqual(['ru1-yard']);
    });

    test('AC-10 Cheer 2 cheers the first Russians house even when it is defeated', () => {
        const cheered: string[] = [];
        const gi = (n: string) => ({ unitOrderTrait: { isIdle: () => true, addTask: () => cheered.push(n) } });
        const ru1 = house('Ru1', 2, 'Russians', { defeated: true, getOwnedObjectsByType: () => [gi('ru1-gi')] });
        const ru2 = house('Ru2', 2, 'Russians', { getOwnedObjectsByType: () => [gi('ru2-gi')] });
        const t = trigger('T1', 'Americans', null, mapAction(TriggerActionType.Cheer, 2));
        const h = harness([t], [ru1, ru2]);
        h.manager.forceTrigger('T1', h.context);
        expect(cheered).toEqual(['ru1-gi']);
    });

    test('AC-10 ChangeHouse 4475 gives the targets to the house on start location 0', () => {
        const changed: Array<[string, string]> = [];
        const target: any = Object.assign(Object.create(GameObject.prototype), { isSpawned: true, n: 'depot', tag: { id: 'T1-tag' } });
        const onStart0 = house('P0', 2, 'Russians', { startLocation: 0 });
        const t = trigger('T1', 'Americans', null, mapAction(TriggerActionType.ChangeHouse, 4475));
        const h = harness([t], [house('Am', 0, 'Americans', { startLocation: 1 }), onStart0], {
            objects: [target],
            game: {
                map: { getCellTags: () => [], getVariables: () => [], getTriggers: () => [t], getTags: () => [t.tag], startingLocations: [{}, {}] },
                changeObjectOwner: (obj: any, to: any) => changed.push([obj.n, to.name]),
            },
        });
        h.manager.forceTrigger('T1', h.context);
        expect(changed).toEqual([['depot', 'P0']]);
    });
});

const TIMEOUT_MS = 300_000;
const gameRes = locateGameRes();

describe.skipIf(!gameRes.dir)('AC-11 sov06lmd: every trigger has a house, and no house warning is logged', () => {
    test('AC-11 81 triggers, a house for each, no warning about a trigger house', async () => {
        warn.mockRestore();
        const engine = await loadHeadlessEngine(gameRes.dir!);
        const mapFile: any = loadMapFile(engine, 'sov06lmd.map');
        const game: any = await createHeadlessGame({
            mapFile, gameOpts: createCampaignGameOpts('sov06lmd.map', 6), gameId: 'trigger-houses',
            timestamp: 1_765_670_400_000, localPlayerName: mapFile.basic.player,
        });
        warn = spyOn(console, 'warn').mockImplementation(() => {});
        game.start();
        const instances = [...game.triggers.triggerInstances.values()];
        expect(instances.length).toBe(81);
        const players = game.getAllPlayers();
        const withoutHouse = instances.filter((instance: any) => !players.includes(instance.house)).map((instance: any) => instance.trigger.id);
        expect(withoutHouse).toEqual([]);
        // Each trigger's house has the HouseType its House= names (Russians, Americans, Alliance, YuriCountry).
        const mismatched = instances.filter((instance: any) => instance.house?.country?.name !== instance.trigger.houseName).map((instance: any) => instance.trigger.id);
        expect(mismatched).toEqual([]);
        const houseWarnings = warn.mock.calls.filter((call: any[]) => /house/i.test(String(call[0])) && /trigger/i.test(String(call[0])));
        expect(houseWarnings).toEqual([]);
    }, TIMEOUT_MS);
});
