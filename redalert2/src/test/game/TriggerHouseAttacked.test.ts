// yr-port row 1.4b-2c-3 trigger-house-attacked, AC-1..AC-18: the second raiser of the house list. Retail
// HouseClass::NotifyUnderAttack 0x4F93E0 raises kind 6 on every tag of the house list, from the first tag to the last,
// with no object and the empty cell (c:210963-210968). Two sites call it: BuildingClass::ReceiveDamage 0x442230 for a
// hit with a shooter that leaves the building alive (c:57966-57976), and TemporalClass::Fire 0x71AF20 at the first link
// (c:654454-654467). Both skip an Insignificant type and an IsVehicle building (0x465D40). Spec: kflow/specs/triggers.md
// SPEC-TRIG-122..-124.
//
// Most hits come at tick 3 to isolate kind 6. Tick 16 also exercises the overflight and house passes.
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { TriggerEventType as E } from '@/data/map/trigger/TriggerEventType';
import { TagRepeatType } from '@/data/map/tag/TagRepeatType';
import { EventType } from '@/game/event/EventType';
import { ObjectAttackedEvent } from '@/game/event/ObjectAttackedEvent';
import { TemporalWarpStartEvent } from '@/game/event/TemporalWarpStartEvent';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { ObjectType } from '@/engine/type/ObjectType';
import { Vector3 } from '@/game/math/Vector3';
import { cell, events, fireTicks, harness, trigger, type Harness, type HarnessOptions } from './triggerHarness';

let warn: ReturnType<typeof spyOn>;
beforeEach(() => {
    warn = spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
    warn.mockRestore();
});

/** The HouseType names of the harness, index 0 and 1. */
const COUNTRIES = ['A', 'B'];

/** A house of HouseType `country`; `buildings` is what event 32 reads (BuildingExistsCondition.ts), empty at first. */
function house(name: string, country: number): any {
    return { name, country: { id: country }, buildings: [] as any[], credits: 0 };
}

/** House `h` owns a building of type index 0 from now on: event 32 with value 0 holds for it. */
const giveBuilding0 = (h: any) => h.buildings.push({ rules: { index: 0 } });

/** A trigger whose only event is 32 "Building exists" with value 0: house flag only (0x71F680), a level. */
const housed = (id: string, houseName: string, repeat = TagRepeatType.OnceAny) =>
    trigger({ id, events: events([E.BuildingExists, 0]), repeat, house: houseName });

function make(triggers: any[], opts: HarnessOptions): Harness {
    const h = harness(triggers, { countries: COUNTRIES, ...opts });
    h.context.alliances = { areAllied: () => false };
    return h;
}

interface BuildingOptions {
    tagId?: string;
    insignificant?: boolean;
    undeploysInto?: string;
    foundation?: { width: number; height: number };
    health?: number;
}

/** A building of `owner` at full health; `tagId` names the tag its map line gives it (none by default). */
function building(name: string, owner: any, opts: BuildingOptions = {}): any {
    const health = opts.health ?? 100;
    return {
        name, tag: opts.tagId === undefined ? undefined : { id: opts.tagId }, owner,
        zone: ZoneType.Ground, onBridge: false, isDestroyed: false,
        isTechno: () => true, isVehicle: () => false, isInfantry: () => false, isBuilding: () => true,
        rules: { type: ObjectType.Building, index: 7, insignificant: opts.insignificant ?? false, undeploysInto: opts.undeploysInto ?? '' },
        art: { foundation: opts.foundation ?? { width: 2, height: 2 } },
        position: { worldPosition: new Vector3(0, 0, 0) },
        healthTrait: { hitPoints: health, maxHitPoints: 100, health },
    };
}

/** An infantryman of `owner`: a techno that is not a building. */
function infantry(name: string, owner: any): any {
    return {
        name, owner, zone: ZoneType.Ground, onBridge: false, isDestroyed: false,
        isTechno: () => true, isVehicle: () => false, isInfantry: () => true, isBuilding: () => false,
        rules: { type: ObjectType.Infantry, index: 3, insignificant: false, agent: false },
        position: { worldPosition: new Vector3(0, 0, 0) },
        healthTrait: { hitPoints: 100, maxHitPoints: 100, health: 100 },
    };
}

/** Attacker info with a shooting techno of `owner`. */
const shotBy = (owner: any) => ({ obj: { name: `shooter-${owner.name}`, owner, isTechno: () => true }, player: owner });

/** Records [tag id, kind, tick, events, object, cell] for every raise and lets each one run. */
function spyRaises(h: Harness): Array<[string, number, number, any[], unknown, unknown]> {
    const seen: Array<[string, number, number, any[], unknown, unknown]> = [];
    const raise = h.manager.raiseEvent.bind(h.manager);
    h.manager.raiseEvent = (t: any, kind: number, raiseEvents: any[], context: any, object?: unknown, cell?: unknown) => {
        seen.push([t.tag.id, kind, context.currentTick, raiseEvents, object, cell]);
        return raise(t, kind, raiseEvents, context, object, cell);
    };
    return seen;
}

/** The [tag id, kind] of every raise at `tick`. */
const raisesAt = (seen: ReturnType<typeof spyRaises>, tick: number) =>
    seen.filter(([, , t]) => t === tick).map(([id, kind]) => [id, kind]);

/** The tag ids that got a raise of 6 at `tick`, in raise order. */
const sixesAt = (seen: ReturnType<typeof spyRaises>, tick: number) =>
    seen.filter(([, kind, t]) => kind === E.AttackedByAny && t === tick).map(([id]) => id);

/**
 * Two houses with three Repeat house-only tags each, interleaved in [Tags] order (A1, B1, A2, B2, A3, B3); house B
 * first in house order. No level holds, so nothing fires; the spy shows the raises.
 */
function twoHouses(objects: (a: any, b: any) => any[] = () => []) {
    const a = house('a', 0);
    const b = house('b', 1);
    const objs = objects(a, b);
    const ids = ['A1', 'B1', 'A2', 'B2', 'A3', 'B3'];
    const h = make(ids.map((id) => housed(id, id[0], TagRepeatType.Repeat)), { players: [b, a], objects: objs });
    const seen = spyRaises(h);
    h.runTo(2);
    return { a, b, h, seen, objs };
}

/** Emits `event` at tick 3 and steps through it. */
function hitAtThree(h: Harness, event: any): void {
    expect(h.context.currentTick).toBe(3);
    h.emit(event);
    h.step();
}

describe('1.4b-2c-3 the raise of 6 on the house list (0x4F93E0 c:210963-210968, SPEC-TRIG-122)', () => {
    test('1.4b-2c-3 AC-1 a hit with a shooter that damages a building and leaves it alive raises 6 on each tag of its owner\'s list', () => {
        const a = house('a', 0);
        const b = house('b', 1);
        // The building holds a tag of its own (an object trigger), so the hit also has object raises.
        const target = building('gapile', a, { tagId: 'OBJ-tag' });
        const h = make([
            housed('A1', 'A', TagRepeatType.Repeat), housed('B1', 'B', TagRepeatType.Repeat),
            housed('A2', 'A', TagRepeatType.Repeat), housed('A3', 'A', TagRepeatType.Repeat),
            trigger({ id: 'OBJ', events: events([E.AttackedByAny, 0]), repeat: TagRepeatType.Repeat }),
        ], { players: [b, a], objects: [target] });
        const seen = spyRaises(h);
        h.runTo(2);
        hitAtThree(h, new ObjectAttackedEvent(target, shotBy(b), false, 10));
        const sixes = sixesAt(seen, 3).filter((id) => id !== 'OBJ-tag');
        expect([...sixes].sort()).toEqual(['A1-tag', 'A2-tag', 'A3-tag']);
        // The house of the shooter gets nothing.
        expect(sixesAt(seen, 3)).not.toContain('B1-tag');
    });

    test('1.4b-2c-3 AC-2 the raises of 6 run from the first tag of the list to the last', () => {
        const { a, b, h, seen } = twoHouses();
        hitAtThree(h, new ObjectAttackedEvent(building('gapile', a), shotBy(b), false, 10));
        expect(sixesAt(seen, 3)).toEqual(['A1-tag', 'A2-tag', 'A3-tag']);
    });

    test('1.4b-2c-3 AC-3 the house raises of a hit come after the object raises 6 and 44 of that hit', () => {
        const a = house('a', 0);
        const b = house('b', 1);
        // BOTH has events 6 and 32: object flag and house flag, so the building holds it and it is on A's list too.
        const target = building('gapile', a, { tagId: 'BOTH-tag' });
        const h = make([
            housed('H1', 'A', TagRepeatType.Repeat),
            trigger({ id: 'BOTH', events: events([E.AttackedByAny, 0], [E.BuildingExists, 0]), repeat: TagRepeatType.Repeat, house: 'A' }),
            housed('H2', 'A', TagRepeatType.Repeat),
        ], { players: [a, b], objects: [target] });
        const seen = spyRaises(h);
        h.runTo(2);
        hitAtThree(h, new ObjectAttackedEvent(target, shotBy(b), false, 10));
        // Retail: the object raises are inside ObjectClass::ReceiveDamage (c:419005-419024), Notify after it (c:57975).
        // The tag the building holds and that is also on the list gets 6, 44, then 6 again.
        expect(raisesAt(seen, 3)).toEqual([
            ['BOTH-tag', 6], ['BOTH-tag', 44],
            ['H1-tag', 6], ['BOTH-tag', 6], ['H2-tag', 6],
        ]);
    });

    test('1.4b-2c-3 review-1 two events of one tick', () => {
        const a = house('a', 0);
        const b = house('b', 1);
        const first = building('gapile', a, { tagId: 'FIRST-tag' });
        const second = building('napowr', b, { tagId: 'SECOND-tag' });
        const h = make([
            ...['FIRST', 'SECOND'].map(id => trigger({ id, events: events([E.AttackedByAny, 0]), repeat: TagRepeatType.Repeat })),
            housed('A1', 'A'), housed('B1', 'B'), housed('A2', 'A'), housed('B2', 'B'),
        ], { players: [a, b], objects: [first, second] });
        const seen = spyRaises(h);
        h.runTo(2);
        h.emit(new ObjectAttackedEvent(first, shotBy(b), false, 10));
        hitAtThree(h, new ObjectAttackedEvent(second, shotBy(a), false, 10));
        expect(raisesAt(seen, 3)).toEqual([
            ['FIRST-tag', 6], ['FIRST-tag', 44], ['A1-tag', 6], ['A2-tag', 6],
            ['SECOND-tag', 6], ['SECOND-tag', 44], ['B1-tag', 6], ['B2-tag', 6],
        ]);
    });

    test('1.4b-2c-3 review-1 tick 16', () => {
        const a = house('a', 0);
        const b = house('b', 1);
        const tile = cell(4, 5);
        const flyer = { ...infantry('jumpjet', b), zone: ZoneType.Air, isSpawned: true, tile };
        const target = building('gapile', a);
        const h = make([
            housed('A1', 'A'), housed('A2', 'A'),
            trigger({ id: 'AIR', events: events([E.EnteredOrOverflownBy, 1]), repeat: TagRepeatType.Repeat }),
        ], {
            players: [a, b], objects: [target, flyer], cells: [tile],
            cellTags: [{ tagId: 'AIR-tag', coords: { x: 4, y: 5 } }],
        });
        const seen = spyRaises(h);
        h.runTo(15);
        h.emit(new ObjectAttackedEvent(target, shotBy(b), false, 10));
        h.step();
        expect(raisesAt(seen, 16)).toEqual([
            ['A1-tag', 6], ['A2-tag', 6], ['AIR-tag', 59], ['A2-tag', 8], ['A1-tag', 8],
        ]);
    });

    test('1.4b-2c-3 AC-4 a hit on a building that holds no tag raises 6 on its owner\'s list', () => {
        const { a, b, h, seen } = twoHouses();
        const target = building('gapile', a);
        expect(h.manager.holderTag.has(target)).toBe(false);
        hitAtThree(h, new ObjectAttackedEvent(target, shotBy(b), false, 10));
        expect(sixesAt(seen, 3)).toEqual(['A1-tag', 'A2-tag', 'A3-tag']);
    });

    test('1.4b-2c-3 AC-5 a raise of 6 on a house list passes no object, no cell and an empty event list', () => {
        const { a, b, h, seen } = twoHouses();
        hitAtThree(h, new ObjectAttackedEvent(building('gapile', a), shotBy(b), false, 10));
        const sixes = seen.filter(([, kind, t]) => kind === E.AttackedByAny && t === 3);
        expect(sixes.length).toBe(3);
        for (const [, , , raiseEvents, object, cell] of sixes) {
            expect(raiseEvents).toEqual([]);
            expect(object).toBeUndefined();
            expect(cell).toBeUndefined();
        }
    });
});

describe('1.4b-2c-3 the gates of the damage site (0x442230 c:57966-57976, SPEC-TRIG-123)', () => {
    test('1.4b-2c-3 AC-6 a hit that kills the building raises no 6 on a house list', () => {
        const { a, b, h, seen } = twoHouses();
        hitAtThree(h, new ObjectAttackedEvent(building('gapile', a, { health: 0 }), shotBy(b), false, 100));
        expect(sixesAt(seen, 3)).toEqual([]);
    });

    test('1.4b-2c-3 AC-7 a hit with no shooter (a house alone) raises no 6 on a house list', () => {
        const { a, b, h, seen } = twoHouses();
        hitAtThree(h, new ObjectAttackedEvent(building('gapile', a), { player: b }, false, 10));
        expect(sixesAt(seen, 3)).toEqual([]);
        // Control: the same hit with a shooter raises.
        h.emit(new ObjectAttackedEvent(building('gapile', a), shotBy(b), false, 10));
        h.step();
        expect(sixesAt(seen, 4)).toEqual(['A1-tag', 'A2-tag', 'A3-tag']);
    });

    test('1.4b-2c-3 AC-8 a hit of damage 0 or below raises no 6 on a house list', () => {
        const { a, b, h, seen } = twoHouses();
        h.emit(new ObjectAttackedEvent(building('gapile', a), shotBy(b), false, 0));
        hitAtThree(h, new ObjectAttackedEvent(building('gapile', a), shotBy(b), false, -20));
        expect(sixesAt(seen, 3)).toEqual([]);
        h.emit(new ObjectAttackedEvent(building('gapile', a), shotBy(b), false, 1));
        h.step();
        expect(sixesAt(seen, 4)).toEqual(['A1-tag', 'A2-tag', 'A3-tag']);
    });

    test('1.4b-2c-3 AC-9 a hit on an Insignificant building raises no 6 on a house list', () => {
        const { a, b, h, seen } = twoHouses();
        hitAtThree(h, new ObjectAttackedEvent(building('gawall', a, { insignificant: true }), shotBy(b), false, 10));
        expect(sixesAt(seen, 3)).toEqual([]);
    });

    test('1.4b-2c-3 AC-10 a hit on an UndeploysInto building on a 1x1 foundation raises no 6 on a house list', () => {
        const { a, b, h, seen } = twoHouses();
        hitAtThree(h, new ObjectAttackedEvent(building('mcvdeployed', a, { undeploysInto: 'MCV', foundation: { width: 1, height: 1 } }), shotBy(b), false, 10));
        expect(sixesAt(seen, 3)).toEqual([]);
        // Control: UndeploysInto on a 4x4 foundation is no vehicle (0x465D40).
        h.emit(new ObjectAttackedEvent(building('gacnst', a, { undeploysInto: 'AMCV', foundation: { width: 4, height: 4 } }), shotBy(b), false, 10));
        h.step();
        expect(sixesAt(seen, 4)).toEqual(['A1-tag', 'A2-tag', 'A3-tag']);
    });

    test('1.4b-2c-3 AC-11 a building that changes owner after the hit in the same tick raises the list of the owner at the hit', () => {
        const { a, b, h, seen } = twoHouses();
        const target = building('gapile', a);
        h.emit(new ObjectAttackedEvent(target, shotBy(b), false, 10));
        // A capture later in the same tick, before the trigger pass.
        target.owner = b;
        h.step();
        expect(sixesAt(seen, 3)).toEqual(['A1-tag', 'A2-tag', 'A3-tag']);
    });

    test('1.4b-2c-3 AC-16 a shooter of the building\'s own house or of an ally raises 6 on the house list', () => {
        const { a, b, h, seen } = twoHouses();
        h.context.alliances = { areAllied: () => true };
        // No alliance test at 0x442230: own fire and allied fire count.
        hitAtThree(h, new ObjectAttackedEvent(building('gapile', a), shotBy(a), false, 10));
        expect(sixesAt(seen, 3)).toEqual(['A1-tag', 'A2-tag', 'A3-tag']);
        h.emit(new ObjectAttackedEvent(building('gapile', b), shotBy(a), false, 10));
        h.step();
        expect(sixesAt(seen, 4)).toEqual(['B1-tag', 'B2-tag', 'B3-tag']);
    });

    test('1.4b-2c-3 AC-17 a hit on a target that is not a building raises no 6 on a house list', () => {
        const { a, b, h, seen } = twoHouses();
        hitAtThree(h, new ObjectAttackedEvent(infantry('e1', a), shotBy(b), false, 10));
        expect(sixesAt(seen, 3)).toEqual([]);
    });
});

describe('1.4b-2c-3 what a raise of 6 on a house list tests (0x71E940, SPEC-TRIG-108)', () => {
    test('1.4b-2c-3 AC-12 a raise of 6 fires a listed trigger of 6 and a level that holds, where the kind-8 pass does not', () => {
        const a = house('a', 0);
        const b = house('b', 1);
        giveBuilding0(a);
        const h = make([trigger({ id: 'T', events: events([E.AttackedByAny, 0], [E.BuildingExists, 0]), repeat: TagRepeatType.Repeat, house: 'A' })], { players: [a, b] });
        h.runTo(20);
        // The pass of ticks 0, 8, 16 reaches T: 6 is raised-kind-only and never latches, so it is false there.
        expect(fireTicks(h, 'T')).toEqual([]);
        h.emit(new ObjectAttackedEvent(building('gapile', a), shotBy(b), false, 10));
        h.step();
        expect(fireTicks(h, 'T')).toEqual([21]);
    });

    test('1.4b-2c-3 AC-13 a hit at tick 3 fires a house-only trigger whose level holds at tick 3, not at tick 8', () => {
        const a = house('a', 0);
        const b = house('b', 1);
        const h = make([housed('T', 'A')], { players: [a, b] });
        h.runTo(0);
        giveBuilding0(a);
        h.runTo(2);
        hitAtThree(h, new ObjectAttackedEvent(building('gapile', a), shotBy(b), false, 10));
        h.runTo(20);
        expect(fireTicks(h, 'T')).toEqual([3]);
    });

    test('1.4b-2c-3 AC-14 a raise of 6 on a house list finds event 44 false while its mask bit is clear', () => {
        const a = house('a', 0);
        const b = house('b', 1);
        giveBuilding0(a);
        // 44 with value 1 names HouseType B, the shooter's house; 32 holds.
        const h = make([trigger({ id: 'T', events: events([E.BuildingExists, 0], [E.AttackedByHouse, 1]), repeat: TagRepeatType.Repeat, house: 'A' })], { players: [a, b] });
        const seen = spyRaises(h);
        h.runTo(2);
        hitAtThree(h, new ObjectAttackedEvent(building('gapile', a), shotBy(b), false, 10));
        expect(sixesAt(seen, 3)).toEqual(['T-tag']);
        expect(h.instance('T').mask).toBe(0);
        expect(fireTicks(h, 'T')).toEqual([]);
    });

    test('1.4b-2c-3 AC-15 two qualifying hits in one tick fire a Persistent listed trigger twice in that tick', () => {
        const a = house('a', 0);
        const b = house('b', 1);
        const h = make([housed('T', 'A', TagRepeatType.Repeat)], { players: [a, b] });
        h.runTo(0);
        giveBuilding0(a);
        h.runTo(2);
        h.emit(new ObjectAttackedEvent(building('gapile', a), shotBy(b), false, 10));
        hitAtThree(h, new ObjectAttackedEvent(building('gapowr', a), shotBy(b), false, 10));
        expect(fireTicks(h, 'T')).toEqual([3, 3]);
    });
});

describe('1.4b-2c-3 the temporal site (0x71AF20 c:654454-654467, SPEC-TRIG-124)', () => {
    const eraser = (owner: any) => ({ name: 'eraser', owner });

    test('1.4b-2c-3 AC-18 a TemporalWarpStartEvent on a building raises 6 on the list of its owner; Insignificant, IsVehicle and a non-building do not', () => {
        const { a, b, h, seen } = twoHouses();
        // No damage and no alive gate: the first link of a temporal is enough.
        hitAtThree(h, new TemporalWarpStartEvent(building('gapile', a), eraser(b)));
        expect(sixesAt(seen, 3)).toEqual(['A1-tag', 'A2-tag', 'A3-tag']);
        h.emit(new TemporalWarpStartEvent(building('gawall', a, { insignificant: true }), eraser(b)));
        h.emit(new TemporalWarpStartEvent(building('mcvdeployed', a, { undeploysInto: 'MCV', foundation: { width: 1, height: 1 } }), eraser(b)));
        h.emit(new TemporalWarpStartEvent(infantry('e1', a), eraser(b)));
        h.step();
        expect(sixesAt(seen, 4)).toEqual([]);
    });

    test('1.4b-2c-3 AC-18 the temporal raise goes to the owner at the link', () => {
        const { a, b, h, seen } = twoHouses();
        const target = building('gapile', a);
        h.emit(new TemporalWarpStartEvent(target, eraser(b)));
        target.owner = b;
        h.step();
        expect(sixesAt(seen, 3)).toEqual(['A1-tag', 'A2-tag', 'A3-tag']);
        expect(new TemporalWarpStartEvent(target, eraser(a)).type).toBe(EventType.TemporalWarpStart);
    });
});
