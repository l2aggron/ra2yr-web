// yr-port row 1.4b-2c-2 trigger-house-pass, AC-1..AC-20: the house lists and the kind-8 pass of retail. At scenario start
// every tag with the house flag goes on the list of the house that owns its root trigger (c:535539-535558); on every
// frame that is a multiple of 8, each house, in house order, raises kind 8 on its list from the last tag to the first
// (0x4F8440 c:210614-210618), after the object raises of the frame and before the logic loop of the next one (0x55AFB0
// c:291288-291577). The walk per tick without a kind is gone: a trigger is walked only inside a raise of a kind.
// Spec: kflow/specs/triggers.md SPEC-TRIG-99, -121.
//
// Every level here starts to hold at a tick that is not a multiple of 8: the harness starts at tick 0, which is one, so
// a fire at tick 0 passes at any cadence. Every negative test has a housed root trigger, so the house list is not
// empty by default.
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { TriggerEventType as E } from '@/data/map/trigger/TriggerEventType';
import { TagRepeatType } from '@/data/map/tag/TagRepeatType';
import { EnterTileEvent } from '@/game/event/EnterTileEvent';
import { EventType } from '@/game/event/EventType';
import { InflictDamageEvent } from '@/game/event/InflictDamageEvent';
import { ObjectAttackedEvent } from '@/game/event/ObjectAttackedEvent';
import { ObjectDestroyEvent } from '@/game/event/ObjectDestroyEvent';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { ObjectType } from '@/engine/type/ObjectType';
import { Vector3 } from '@/game/math/Vector3';
import { TriggerConditionFactory } from '@/game/trigger/TriggerConditionFactory';
import { LATCH_KINDS, PLAIN_KINDS, RAISED_KIND_ONLY } from '@/game/trigger/triggerRaise';
import { PlainKindCondition } from '@/game/trigger/condition/PlainKindCondition';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { cell, events, fireTicks, harness, tag, trigger, type Harness, type HarnessOptions } from './triggerHarness';

let warn: ReturnType<typeof spyOn>;
beforeEach(() => {
    warn = spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
    warn.mockRestore();
});

/** The HouseType names of the harness, index 0 and 1. */
const COUNTRIES = ['A', 'B'];

/**
 * A house of HouseType `country`: `buildings` is what event 32 reads (BuildingExistsCondition.ts), `justBuilt` what
 * events 19-22 read (Player.getJustBuilt). Both start empty, so a level holds only after the test sets it.
 */
function house(name: string, country: number): any {
    const built: Record<number, number> = {};
    return {
        name, country: { id: country }, buildings: [] as any[], credits: 0,
        getJustBuilt: (type: number) => built[type] ?? -1,
        setJustBuilt: (type: number, index: number) => { built[type] = index; },
    };
}

/** House `h` owns a building of type index 0 from now on: event 32 with value 0 holds for it. */
const giveBuilding0 = (h: any) => h.buildings.push({ rules: { index: 0 } });

/** A trigger whose only event is 32 "Building exists" with value 0: house flag only (0x71F680), a level. */
const housed = (id: string, houseName: string, repeat = TagRepeatType.OnceAny, extra: Record<string, unknown> = {}) =>
    trigger({ id, events: events([E.BuildingExists, 0]), repeat, house: houseName, ...extra });

/** The harness over the two HouseTypes; no two houses are allied (the walk per tick handed a death to event 7's check). */
function make(triggers: any[], opts: HarnessOptions): Harness {
    const h = harness(triggers, { countries: COUNTRIES, ...opts });
    h.context.alliances = { areAllied: () => false };
    return h;
}

/** The tag ids on the house list of `player`, in list order; [] for a house with no list. */
const listOf = (h: Harness, player: any): string[] => (h.manager.houseTags?.get(player) ?? []).map((t: any) => t.tag.id);

/** Every tag id on any house list. */
const allListed = (h: Harness): string[] => [...(h.manager.houseTags?.values() ?? [])].flat().map((t: any) => t.tag.id);

const tagOf = (h: Harness, tagId: string) => h.manager.tags.find((t: any) => t.tag.id === tagId);

/** Records [tag id, kind, tick, events] for every raise, logic ones included, and lets each one run. */
function spyRaises(h: Harness): Array<[string, number, number, any[]]> {
    const seen: Array<[string, number, number, any[]]> = [];
    const raise = h.manager.raiseEvent.bind(h.manager);
    h.manager.raiseEvent = (t: any, kind: number, raiseEvents: any[], context: any, ...rest: any[]) => {
        seen.push([t.tag.id, kind, context.currentTick, raiseEvents]);
        return raise(t, kind, raiseEvents, context, ...rest);
    };
    return seen;
}

/** Wraps every condition's check of trigger `id`: records [eventIndex, tick, the events argument] per call. */
function spyCheckEvents(h: Harness, id: string): Array<[number, number, any[]]> {
    const calls: Array<[number, number, any[]]> = [];
    for (const condition of h.instance(id).conditions) {
        const check = condition.check.bind(condition);
        condition.check = (...args: any[]) => {
            calls.push([condition.event.eventIndex, h.context.currentTick, args[1]]);
            return check(...args);
        };
    }
    return calls;
}

/** A techno, not a vehicle, that a map line tagged with `tagId`, owned by `owner`, at full health. */
function techno(name: string, tagId: string, owner: any): any {
    return {
        name, tag: { id: tagId }, owner, zone: ZoneType.Ground, onBridge: false, isDestroyed: false,
        isTechno: () => true, isVehicle: () => false, isInfantry: () => true, isBuilding: () => false,
        rules: { type: ObjectType.Infantry, index: 3, agent: false },
        position: { worldPosition: new Vector3(0, 0, 0) },
        healthTrait: { hitPoints: 100, maxHitPoints: 100, health: 100 },
    };
}

describe('1.4b-2c-2 the house lists at scenario start (c:535539-535558, SPEC-TRIG-99)', () => {
    test('1.4b-2c-2 AC-1 each tag with the house flag is on the list of its root trigger\'s house, in [Tags] order', () => {
        const a = house('a', 0);
        const b = house('b', 1);
        const triggers = [
            housed('H1', 'A'), housed('H2', 'B'), housed('H3', 'A'),
            trigger({ id: 'L', events: events([E.ElapsedTime, 2]), house: 'A' }),
        ];
        const byId = new Map(triggers.map((t) => [t.id, t.tag]));
        const h = make(triggers, { players: [a, b], tags: ['H3', 'L', 'H1', 'H2'].map((id) => byId.get(id)) });
        expect(listOf(h, a)).toEqual(['H3-tag', 'H1-tag']);
        expect(listOf(h, b)).toEqual(['H2-tag']);
        // The logic-only tag has no house flag (0x71F680): on no house list.
        expect(allListed(h)).not.toContain('L-tag');
    });

    test('1.4b-2c-2 AC-2 a tag whose root trigger names a house that no player has is on no list and never fires', () => {
        const a = house('a', 0);
        giveBuilding0(a);
        // ORPHAN names HouseType B and no house has it (c:535543): no list. With no trigger house event 32 holds by the
        // last step (SPEC-TRIG-26), so the walk per tick fired it every tick.
        const h = make([housed('ORPHAN', 'B', TagRepeatType.Repeat), housed('OWNED', 'A', TagRepeatType.Repeat)], { players: [a] });
        expect(allListed(h)).not.toContain('ORPHAN-tag');
        h.runTo(40);
        expect(fireTicks(h, 'ORPHAN')).toEqual([]);
        // The control: the same tag with a house of its type is listed and fires.
        expect(listOf(h, a)).toEqual(['OWNED-tag']);
        expect(fireTicks(h, 'OWNED').length).toBeGreaterThan(0);
    });

    test('1.4b-2c-2 AC-3 a chain whose linked trigger names another house is on the root trigger\'s house list only', () => {
        const a = house('a', 0);
        const b = house('b', 1);
        const chain = tag('C-tag', TagRepeatType.Repeat, 'ROOT');
        const linked = trigger({ id: 'LINKED', events: events([E.BuildingExists, 0]), tag: chain, house: 'B' });
        const root = trigger({ id: 'ROOT', events: events([E.BuildingExists, 0]), tag: chain, house: 'A', attached: linked });
        const h = make([root, linked], { players: [a, b], tags: [chain] });
        // The owner is Tag→TagType+0xA0, the root TriggerType, and its HouseType (c:535542).
        expect(listOf(h, a)).toEqual(['C-tag']);
        expect(listOf(h, b)).toEqual([]);
    });
});

describe('1.4b-2c-2 the cadence of the house pass (0x4F8440 c:210614, SPEC-TRIG-99)', () => {
    test('1.4b-2c-2 AC-4 a house-only tag whose events come to hold at tick 3 fires first at tick 8', () => {
        const a = house('a', 0);
        const h = make([housed('T', 'A')], { players: [a] });
        h.runTo(2);
        giveBuilding0(a);
        h.runTo(20);
        expect(fireTicks(h, 'T')).toEqual([8]);
    });

    test('1.4b-2c-2 AC-5 a Persistent house-only tag whose events hold fires at ticks 0, 8, 16, 24, 32 and at no other tick below 40', () => {
        const a = house('a', 0);
        giveBuilding0(a);
        const h = make([housed('T', 'A', TagRepeatType.Repeat)], { players: [a] });
        h.runTo(39);
        expect(fireTicks(h, 'T')).toEqual([0, 8, 16, 24, 32]);
    });
});

describe('1.4b-2c-2 the order of the house pass (c:210614-210618, c:291572-291577)', () => {
    /**
     * Two houses with three Volatile house-only tags each, interleaved in [Tags] order, the house of HouseType B first
     * in house order. Every level comes to hold at tick 3, so all six fire in the pass of tick 8.
     */
    function sixTags(): Harness {
        const a = house('a', 0);
        const b = house('b', 1);
        const ids = ['A1', 'B1', 'A2', 'B2', 'A3', 'B3'];
        const h = make(ids.map((id) => housed(id, id[0])), { players: [b, a] });
        h.runTo(2);
        giveBuilding0(a);
        giveBuilding0(b);
        h.runTo(8);
        return h;
    }

    test('1.4b-2c-2 AC-6 the house pass takes the houses in house order', () => {
        const h = sixTags();
        const order = h.fired.map(([id]) => id[0]);
        expect(h.fired.every(([, tick]) => tick === 8)).toBe(true);
        // House B is first in house order, so every B tag fires before any A tag; [Tags] order interleaves them.
        expect(order).toEqual(['B', 'B', 'B', 'A', 'A', 'A']);
    });

    test('1.4b-2c-2 AC-7 the house pass raises one house\'s list from its last tag to its first', () => {
        const h = sixTags();
        expect(h.fired.map(([id]) => id)).toEqual(['B3', 'B2', 'B1', 'A3', 'A2', 'A1']);
    });

    test('1.4b-2c-2 AC-8 on a tick that is a multiple of 8 the house raises come after that tick\'s object raises', () => {
        const a = house('a', 0);
        const enemyHouse = house('enemy', 1);
        const target = techno('obj', 'OBJ-tag', a);
        const enemy = { name: 'enemy', owner: enemyHouse, isTechno: () => true };
        const h = make([
            housed('H', 'A', TagRepeatType.Repeat),
            trigger({ id: 'OBJ', events: events([E.AttackedByAny, 0]), repeat: TagRepeatType.Repeat }),
        ], { players: [a, enemyHouse], objects: [target] });
        const seen = spyRaises(h);
        h.runTo(7);
        h.emit(new ObjectAttackedEvent(target, { obj: enemy, player: enemyHouse }, false, 10));
        h.step();
        const atEight = seen.filter(([, , tick]) => tick === 8).map(([id, kind]) => [id, kind]);
        expect(atEight).toEqual([['OBJ-tag', 6], ['OBJ-tag', 44], ['H-tag', 8]]);
    });

    test('1.4b-2c-2 AC-9 on a tick that is a multiple of 8 the house raises come before that tick\'s logic loop', () => {
        const a = house('a', 0);
        const h = make([
            trigger({ id: 'L', events: events([E.ElapsedTime, 100]), repeat: TagRepeatType.Repeat }),
            housed('H', 'A', TagRepeatType.Repeat),
        ], { players: [a] });
        const seen = spyRaises(h);
        h.runTo(8);
        const atEight = seen.filter(([, , tick]) => tick === 8).map(([id, kind]) => [id, kind]);
        expect(atEight).toEqual([['H-tag', 8], ['L-tag', 13], ['L-tag', 51]]);
    });
});

describe('1.4b-2c-2 what a raise of kind 8 tests (0x71E940 c:657504-657543, 0x7264C0 c:664632-664633)', () => {
    test('1.4b-2c-2 AC-10 an event of a raised-kind-only kind with its mask bit clear is false in a house raise, with no check', () => {
        const a = house('a', 0);
        giveBuilding0(a);
        const h = make([trigger({ id: 'T', events: events([E.BuildingExists, 0], [E.EnteredBy, -1]), repeat: TagRepeatType.Repeat, house: 'A' })], { players: [a] });
        const calls = spyCheckEvents(h, 'T');
        h.runTo(20);
        expect(fireTicks(h, 'T')).toEqual([]);
        // INI event 1 is the EnteredBy: no house raise reaches its check.
        expect(calls.filter(([index]) => index === 1)).toEqual([]);
        // INI event 0, 32, is tested by each house raise: ticks 0, 8, 16.
        expect(calls.filter(([index]) => index === 0).map(([, tick]) => tick)).toEqual([0, 8, 16]);
    });

    test('1.4b-2c-2 AC-10 control: with its mask bit set, the event of a raised-kind-only kind holds in a house raise', () => {
        const a = house('a', 0);
        const enemyHouse = house('enemy', 1);
        const holder = techno('obj', 'T-tag', a);
        const killer = { obj: { name: 'enemy', owner: enemyHouse, isTechno: () => true }, player: enemyHouse };
        // Persistent [7, 32]: the death raises 7, which holds with no test (SPEC-TRIG-108) and latches (7 is a latch
        // kind, the flag starts set for a Persistent tag, c:614539); 32 is false until the building comes at tick 5.
        expect(LATCH_KINDS.has(E.DestroyedByAny)).toBe(true);
        const h = make([trigger({ id: 'T', events: events([E.DestroyedByAny, 0], [E.BuildingExists, 0]), repeat: TagRepeatType.Repeat, house: 'A' })], { players: [a, enemyHouse], objects: [holder] });
        h.runTo(2);
        h.emit(new ObjectDestroyEvent(holder, killer, false));
        h.runTo(4);
        expect(fireTicks(h, 'T')).toEqual([]);
        giveBuilding0(a);
        h.runTo(20);
        expect(fireTicks(h, 'T')).toEqual([8, 16]);
    });

    test('1.4b-2c-2 AC-11 the checks of a house raise receive no game event', () => {
        const a = house('a', 0);
        giveBuilding0(a);
        const h = make([housed('T', 'A', TagRepeatType.Repeat)], { players: [a] });
        const calls = spyCheckEvents(h, 'T');
        h.runTo(7);
        // A game event of tick 8 that a walk per tick would hand to every check (c:210617 passes no object and the
        // empty cell, c:207483).
        h.emit({ type: EventType.CratePickup, source: undefined, target: undefined });
        h.step();
        const atEight = calls.filter(([, tick]) => tick === 8);
        expect(atEight.length).toBe(1);
        expect(atEight[0][2]).toEqual([]);
    });

    test('1.4b-2c-2 AC-12 an event 20 of a Persistent trigger that holds in a house raise holds in every later raise', () => {
        const a = house('a', 0);
        const h = make([trigger({ id: 'T', events: events([E.BuildUnit, 5]), repeat: TagRepeatType.Repeat, house: 'A' })], { players: [a] });
        h.runTo(2);
        a.setJustBuilt(ObjectType.Vehicle, 5);
        h.runTo(9);
        // 20 is a latch kind and a flag kind with a house (c:657639): the raise of tick 8 sets its bit.
        expect(h.instance('T').mask & 1).toBe(1);
        a.setJustBuilt(ObjectType.Vehicle, 6);
        h.runTo(33);
        expect(fireTicks(h, 'T')).toEqual([8, 16, 24, 32]);
    });
});

describe('1.4b-2c-2 the persistence of a house raise, which has no raise object (0x6E53A0 c:614541-614597)', () => {
    /** A house-only tag of persistence `repeat` held by `holders` objects; its level comes to hold at tick 3. */
    function heldTag(repeat: TagRepeatType, holders: number): { h: Harness; objects: any[] } {
        const a = house('a', 0);
        const objects = Array.from({ length: holders }, (_, i) => techno(`o${i}`, 'T-tag', a));
        const h = make([housed('T', 'A', repeat)], { players: [a], objects });
        h.runTo(2);
        giveBuilding0(a);
        h.runTo(40);
        return { h, objects };
    }

    test('1.4b-2c-2 AC-13 while two objects hold a SemiPersistent tag on a house list, the house raise fires nothing', () => {
        const { h } = heldTag(TagRepeatType.OnceAll, 2);
        expect(fireTicks(h, 'T')).toEqual([]);
    });

    test('1.4b-2c-2 AC-14 while two objects hold a SemiPersistent tag on a house list, the house raise detaches no object', () => {
        const { h, objects } = heldTag(TagRepeatType.OnceAll, 2);
        expect(tagOf(h, 'T-tag').instanceCount).toBe(2);
        expect(objects.every((o) => h.manager.holderTag.get(o) === tagOf(h, 'T-tag'))).toBe(true);
    });

    test('1.4b-2c-2 AC-15 while one object holds a SemiPersistent tag on a house list, the house raise fires it', () => {
        const { h } = heldTag(TagRepeatType.OnceAll, 1);
        expect(fireTicks(h, 'T')).toEqual([8]);
    });

    test('1.4b-2c-2 AC-13 edge: while no object holds a SemiPersistent tag on a house list, the house raise fires nothing', () => {
        // FireActions fires a SemiPersistent tag only when its holder count is exactly 1 (c:614562-614567): 0 is not 1.
        const { h } = heldTag(TagRepeatType.OnceAll, 0);
        expect(fireTicks(h, 'T')).toEqual([]);
    });

    test('1.4b-2c-2 AC-16 when a house raise fires a Volatile tag, the other triggers of the tag fire in no later raise', () => {
        const a = house('a', 0);
        const chain = tag('C-tag', TagRepeatType.OnceAny, 'ROOT');
        // ROOT holds from tick 3; LINKED, event 32 with value 1, from tick 20. Neither has the logic flag, so the house
        // pass is the tag's only raise.
        const linked = trigger({ id: 'LINKED', events: events([E.BuildingExists, 1]), tag: chain, house: 'A' });
        const root = trigger({ id: 'ROOT', events: events([E.BuildingExists, 0]), tag: chain, house: 'A', attached: linked });
        const h = make([root, linked], { players: [a], tags: [chain] });
        h.runTo(2);
        giveBuilding0(a);
        h.runTo(19);
        a.buildings.push({ rules: { index: 1 } });
        h.runTo(64);
        expect(h.fired).toEqual([['ROOT', 8]]);
        expect([h.instance('ROOT').finished, h.instance('LINKED').finished]).toEqual([true, true]);
    });
});

describe('1.4b-2c-2 a tag with the house flag gets the raises of its holders and its cells (SPEC-TRIG-98, -121)', () => {
    test('1.4b-2c-2 AC-17 an object that holds a tag with the house flag and dies at tick 3 raises the death kinds on that tag at tick 3', () => {
        const a = house('a', 0);
        const enemyHouse = house('enemy', 1);
        const holder = techno('obj', 'T-tag', a);
        const killer = { obj: { name: 'enemy', owner: enemyHouse, isTechno: () => true }, player: enemyHouse };
        // Event 32 with value 1 never holds, so no raise fires and none detaches the holder: every death kind of
        // Record_The_Kill (0x702D40 c:636136-636166) reaches the tag.
        const h = make([trigger({ id: 'T', events: events([E.DestroyedByAny, 0], [E.BuildingExists, 1]), repeat: TagRepeatType.Repeat, house: 'A' })], { players: [a, enemyHouse], objects: [holder] });
        const seen = spyRaises(h);
        h.runTo(2);
        h.emit(new ObjectDestroyEvent(holder, killer, false));
        h.step();
        expect(seen.filter(([, , tick]) => tick === 3).map(([id, kind]) => [id, kind])).toEqual([
            ['T-tag', 6], ['T-tag', 4], ['T-tag', 7], ['T-tag', 48], ['T-tag', 29],
        ]);
        // The raise 7 held event 7 and latched it (SPEC-TRIG-16).
        expect(h.instance('T').mask & 0b10).toBe(0b10);
    });

    test('1.4b-2c-2 AC-18 an object that enters a cell whose tag has the house flag raises 1 on that tag', () => {
        const a = house('a', 0);
        giveBuilding0(a);
        const cells = [cell(4, 2)];
        const mover = techno('mover', 'none', a);
        mover.tag = undefined;
        const h = make([trigger({ id: 'T', events: events([E.EnteredBy, -1], [E.BuildingExists, 0]), house: 'A' })], {
            players: [a], cells, cellTags: [{ tagId: 'T-tag', coords: { x: 4, y: 2 } }],
        });
        const seen = spyRaises(h);
        h.runTo(2);
        mover.tile = cells[0];
        h.emit(new EnterTileEvent(cells[0], mover));
        h.step();
        expect(seen.filter(([, kind, tick]) => tick === 3 && kind === 1).map(([id]) => id)).toEqual(['T-tag']);
        expect(fireTicks(h, 'T')).toEqual([3]);
    });

    test('1.4b-2c-2 AC-19 a tag with both the logic flag and the house flag is on the logic list', () => {
        const a = house('a', 0);
        const h = make([trigger({ id: 'MIX', events: events([E.ElapsedTime, 2], [E.BuildingExists, 0]), house: 'A' })], { players: [a] });
        expect(h.manager.logicTags.map((t: any) => t.tag.id)).toEqual(['MIX-tag']);
        expect(listOf(h, a)).toEqual(['MIX-tag']);
    });
});

describe('1.4b-2c-2 the raised-only kinds collapse into one condition (SPEC-TRIG-94, -108)', () => {
    test('1.4b-2c-2 AC-20 the factory builds exactly the PLAIN_KINDS as PlainKindCondition, each a raised-kind-only kind', () => {
        // PlainKindCondition has no check: it is sound only for a kind the walk decides before a check, which is a
        // kind of RAISED_KIND_ONLY (false in a raise of another kind) that holds with no test in its own raise.
        for (const kind of PLAIN_KINDS) expect([kind, RAISED_KIND_ONLY.has(kind)]).toEqual([kind, true]);
        const factory = new TriggerConditionFactory();
        const plain: number[] = [];
        for (let kind = 0; kind <= 61; kind++) {
            let condition: any;
            try {
                condition = factory.create(events([kind, 0])[0], { id: 'T', name: 'T' });
            } catch {
                // The factory throws for a kind it does not handle: no condition, so not a PlainKindCondition.
                continue;
            }
            if (condition instanceof PlainKindCondition) plain.push(kind);
        }
        expect(plain).toEqual([...PLAIN_KINDS].sort((x, y) => x - y));
    });
});

const gameRes = locateGameRes();
if (!gameRes.dir) {
    console.warn(`[TriggerHousePass] gameres-export not found; AC-25 skipped. Searched: ${gameRes.searched.join(', ')}`);
}

describe.skipIf(!gameRes.dir)('1.4b-2c-2 the house pass on a retail map', () => {
    test('1.4b-2c-2 AC-25 sov06lmd with no player action: "Objective 1" fires at 3000, 6000 and 9000, "Soviet MCV Exists" and "Yuri Taunt Hideaway" never', async () => {
        // census.md C6 and N2: the two triggers have only events the reader drops (60 and 4), so no pass reaches them;
        // "Soviet MCV Exists" (no holders) no longer turns "Objective 1" off. "Yuri Taunt Hideaway" (tag 0BA3B1CC) has
        // 21 building holders, and a raise at any of them fires its empty chain; the guard below tells that case apart
        // from a house-pass regression. Ticks 0..9100 take about 1.3 s headless (2026-12-14).
        const mapName = 'sov06lmd.map';
        const mapFile = loadMapFile(await loadHeadlessEngine(gameRes.dir!), mapName);
        const game: any = await createHeadlessGame({
            mapFile, gameOpts: createCampaignGameOpts(mapName, 6), gameId: 'house-pass', timestamp: 1_765_670_400_000,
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
        expect(manager.tags.some((t: any) => t.tag.id === '0BA3B1CC')).toBe(true);
        const tauntRaises: number[] = [];
        const raise = manager.raiseEvent.bind(manager);
        manager.raiseEvent = (tag: any, kind: number, ...rest: any[]) => {
            if (tag.tag.id === '0BA3B1CC') tauntRaises.push(kind);
            return raise(tag, kind, ...rest);
        };
        while (game.currentTick <= 9100) game.update();
        // A red here means a holder of the taunt tag was raised (combat reached it), not that the house pass broke.
        expect(tauntRaises).toEqual([]);
        const named = (name: string) => fires.filter(([n]) => n === name).map(([, tick]) => tick);
        expect(named('Objective 1')).toEqual([3000, 6000, 9000]);
        expect(named('Soviet MCV Exists')).toEqual([]);
        expect(named('Yuri Taunt Hideaway')).toEqual([]);
    }, 300_000);
});
