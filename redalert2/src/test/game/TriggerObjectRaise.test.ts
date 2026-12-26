// yr-port row 1.4b-2b-1 trigger-object-raise, AC-1..AC-22: the tags of objects are raised kind by kind from
// the game events of the port, as retail raises them from its object sites through RaiseEvent 0x6E53A0
// (`TeamClass::Update_0` in ReSource): the damage kinds of ObjectClass::ReceiveDamage (c:418891-419024),
// the death kinds of Record_The_Kill (Techno 0x702D40 c:636136-636166, Unit 0x744720 c:687177-687189),
// the capture (0x7014A0 c:635190), the entry (c:237392-237969, c:680260) and the crate (c:103904). A raise
// that fires detaches its object (c:614571-614580), so InstanceCount falls (0x5F5B50 asm:873347-873353).
// Spec: kflow/specs/triggers.md SPEC-TRIG-98, -107..-111.
import { beforeEach, afterEach, describe, expect, spyOn, test } from 'bun:test';
import { TriggerEventType as E } from '@/data/map/trigger/TriggerEventType';
import { TagRepeatType } from '@/data/map/tag/TagRepeatType';
import { InflictDamageEvent } from '@/game/event/InflictDamageEvent';
import { ObjectAttackedEvent } from '@/game/event/ObjectAttackedEvent';
import { ObjectDestroyEvent } from '@/game/event/ObjectDestroyEvent';
import { ObjectOwnerChangeEvent } from '@/game/event/ObjectOwnerChangeEvent';
import { EnterObjectEvent } from '@/game/event/EnterObjectEvent';
import { CratePickupEvent } from '@/game/event/CratePickupEvent';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { EventType } from '@/game/event/EventType';
import { GameObject } from '@/game/gameobject/GameObject';
import { ChangeHouseExecutor } from '@/game/trigger/executor/ChangeHouseExecutor';
import { events, fireTicks, harness, houseOwningBuilding0, tag, trigger, type Harness } from './triggerHarness';

let warn: ReturnType<typeof spyOn>;
beforeEach(() => {
    warn = spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
    warn.mockRestore();
});

/** HouseType 0 and HouseType 1, as `houseOfType` reads them. */
const houseA: any = { name: 'A', country: { id: 0 } };
const houseB: any = { name: 'B', country: { id: 1 } };

/** A techno that a map line tagged with `tagId`: Strength 100, full health, owned by house A. */
function techno(name: string, tagId: string, vehicle = false): any {
    return {
        name, tag: { id: tagId }, owner: houseA, zone: ZoneType.Ground,
        isTechno: () => true, isVehicle: () => vehicle, isBuilding: () => false,
        healthTrait: { hitPoints: 100, maxHitPoints: 100, health: 100 },
    };
}

/** The weapon info of an attack by `attacker` (Warhead.ts WeaponInfo: the shooter and its house). */
const by = (attacker: any) => ({ obj: attacker, player: attacker.owner });
const enemy: any = { name: 'enemy', owner: houseB, isTechno: () => true };

/**
 * One hit as the port dispatches it: HealthTrait.inflictDamage sends InflictDamage, then Warhead.inflictDamage
 * sends ObjectAttacked (Warhead.ts), with the target's health already at its new value.
 */
function hit(h: Harness, target: any, weapon: any, from: number, to: number): void {
    const max = target.healthTrait.maxHitPoints;
    const percent = (hp: number) => (hp === 0 ? 0 : Math.max(1, Math.floor((hp * 100) / max)));
    target.healthTrait.hitPoints = to;
    target.healthTrait.health = percent(to);
    h.emit(new (InflictDamageEvent as any)(target, weapon, from - to, percent(to), percent(from), from, to, max));
    h.emit(new ObjectAttackedEvent(target, weapon, false, from - to));
}

/** A death as Game.destroyObject dispatches it; `killer` is the attacker info, undefined for none. */
function die(h: Harness, target: any, killer: any): void {
    target.healthTrait.hitPoints = 0;
    target.healthTrait.health = 0;
    h.emit(new ObjectDestroyEvent(target, killer, false));
}

/** Records [tag id, kind, object] for every raise, logic ones included, and lets each one run. */
function spyRaises(h: Harness): Array<[string, number, any]> {
    const seen: Array<[string, number, any]> = [];
    const raise = h.manager.raiseEvent.bind(h.manager);
    h.manager.raiseEvent = (tag: any, kind: number, raiseEvents: any[], context: any, object?: any) => {
        seen.push([tag.tag.id, kind, object]);
        return raise(tag, kind, raiseEvents, context, object);
    };
    return seen;
}

const kindsOn = (seen: Array<[string, number, any]>, tagId = 'W-tag') => seen.filter(([id]) => id === tagId).map(([, kind]) => kind);
const tagOf = (h: Harness, tagId: string) => h.manager.tags.find((t: any) => t.tag.id === tagId);

/**
 * A watcher: a Persistent tag `W-tag` whose one trigger holds event 0 (never true), so every raise on it
 * shows in `spyRaises` and none fires or detaches. Its flags are cell and object only (0x71F680), so it is
 * a tag of the raises.
 */
function watched(objects: any[]): { h: Harness; seen: Array<[string, number, any]> } {
    const h = harness([trigger({ id: 'W', events: events([E.NoEvent, 0]), repeat: TagRepeatType.Repeat })], { objects, players: [houseA, houseB] });
    return { h, seen: spyRaises(h) };
}

describe('mission-hangs ownership raises', () => {
    test('AC-2 action 14 cannot raise its persistent tag again', () => {
        const obj = Object.assign(Object.create(GameObject.prototype), techno('NANRCT', 'A-tag'), { isSpawned: true });
        const a = trigger({ id: 'A', events: events([29, 0]), repeat: TagRepeatType.Repeat, actionType: 14 });
        a.actions[0].params = [0, 1];
        const h = harness([a], { objects: [obj], players: [houseA, houseB] });
        h.manager.executorFactory.create = (action: any) => new ChangeHouseExecutor(action, a);
        let changes = 0;
        h.context.changeObjectOwner = (target: any, owner: any) => {
            changes++;
            const old = target.owner;
            target.owner = owner;
            h.emit(new ObjectOwnerChangeEvent(target, old));
        };
        h.emit(new ObjectOwnerChangeEvent(obj, houseB));
        h.step();
        expect(changes).toBe(1);
        h.step();
        expect(changes).toBe(1);
    });

    for (const nested of ['force', 'raise', 'deferred']) {
        // A forced trigger does not set the busy byte of its tag (0x7265C0), so its own change raises it once more.
        test(`AC-2 nested ${nested} keeps the raising tags busy`, () => {
            const [a, b] = ['A', 'B'].map(id => techno(id, id + '-tag'));
            const h = harness(['A', 'B'].map(id => trigger({ id, events: events([29, 0]), repeat: TagRepeatType.Repeat })), { objects: [a, b] });
            const calls: string[] = [];
            const change = (obj: any) => h.emit(new ObjectOwnerChangeEvent(obj, houseB));
            h.manager.executorFactory.create = (_: any, t: any) => ({ execute() {
                calls.push(t.id);
                if (t.id === 'B') {
                    change(a);
                    change(b);
                } else if (nested === 'force') h.manager.forceTrigger('B', h.context);
                else if (nested === 'raise') h.manager.raiseEvent(tagOf(h, 'B-tag'), 29, [], h.context);
                else change(b);
            } });
            change(a);
            h.runTo(4);
            expect(calls).toEqual(nested === 'force' ? ['A', 'B', 'B'] : ['A', 'B']);
        });
    }

    test('AC-3 a team copy of the busy tag is raised: the busy byte belongs to one tag object', () => {
        const [a, b] = ['a', 'b'].map(id => techno(id, 'none'));
        const h = harness([trigger({ id: 'A', events: events([29, 0]), repeat: TagRepeatType.Repeat })], { objects: [a, b] });
        const copies = [a, b].map(obj => {
            const copy = h.manager.createTeamTag('A-tag');
            obj.tag = copy;
            h.manager.tagChanged(obj, undefined, copy);
            return copy;
        });
        h.step();
        const fired: number[] = [];
        h.manager.executorFactory.create = (_: any, t: any) => ({ execute() {
            fired.push(copies.indexOf(t.tag));
            h.emit(new ObjectOwnerChangeEvent(b, houseB));
        } });
        h.emit(new ObjectOwnerChangeEvent(a, houseB));
        h.runTo(5);
        expect(fired).toEqual([0, 1]);
    });

    test('AC-3 another tag and AC-4 an external change each receive 48 and 29', () => {
        const a = techno('a', 'A-tag'), b = techno('b', 'B-tag');
        const h = harness([trigger({ id: 'A', events: events([29, 0]), repeat: TagRepeatType.Repeat }),
            trigger({ id: 'B', events: events([0, 0]), repeat: TagRepeatType.Repeat })], { objects: [a, b] });
        const walk = spyOn(h.manager, 'walk');
        const kinds = (id: string) => walk.mock.calls.filter(args => args[0] === h.instance(id)).map(args => args[1]);
        h.manager.executorFactory.create = () => ({ execute() { h.emit(new ObjectOwnerChangeEvent(b, houseA)); } });
        h.emit(new ObjectOwnerChangeEvent(a, houseA));
        h.step();
        expect(kinds('A')).toEqual([48, 29]);
        h.step();
        expect(kinds('B')).toEqual([48, 29]);
    });

    test('AC-2 the sender path does not change the world hash', () => {
        function pendingHash(nested: boolean) {
            const obj = techno('a', 'A-tag');
            const h = harness([trigger({ id: 'A', events: events([29, 0]), repeat: TagRepeatType.Repeat })], { objects: [obj] });
            const send = () => h.emit(new ObjectOwnerChangeEvent(obj, houseA));
            if (nested) h.manager.executingTags = [tagOf(h, 'A-tag').tag];
            send();
            return h.manager.getHash();
        }
        expect(pendingHash(true)).toBe(pendingHash(false));
    });
});

describe('AC-1..AC-6 the damage raises of ReceiveDamage (c:418891-419024)', () => {
    test('1.4b-2b-1 AC-1 a hit from 60 to 40 of 100 with an attacker raises 39 then 42', () => {
        const obj = techno('obj', 'W-tag');
        const { h, seen } = watched([obj]);
        hit(h, obj, by(enemy), 60, 40);
        h.step();
        expect(kindsOn(seen).slice(0, 2)).toEqual([39, 42]);
    });

    test('1.4b-2b-1 AC-2 a hit from 60 to 20 crosses ConditionRed 0.25: 40 then 43, no 39 or 42', () => {
        const obj = techno('obj', 'W-tag');
        const { h, seen } = watched([obj]);
        hit(h, obj, by(enemy), 60, 20);
        h.step();
        expect(kindsOn(seen).slice(0, 2)).toEqual([40, 43]);
        expect(kindsOn(seen)).not.toContain(39);
        expect(kindsOn(seen)).not.toContain(42);
    });

    test('1.4b-2b-1 AC-3 the first hit from full strength raises 38, 41, then 41 again', () => {
        const obj = techno('obj', 'W-tag');
        const { h, seen } = watched([obj]);
        hit(h, obj, by(enemy), 100, 90);
        h.step();
        expect(kindsOn(seen).slice(0, 3)).toEqual([38, 41, 41]);
    });

    test('1.4b-2b-1 AC-4 a hit with no attacker raises none of 38, 39, 40, 6, 44', () => {
        const obj = techno('obj', 'W-tag');
        const { h, seen } = watched([obj]);
        hit(h, obj, undefined, 100, 20);
        h.step();
        // Red (43) and the first damage (41 once): the kinds that need no attacker.
        expect(kindsOn(seen)).toEqual([43, 41]);
        const halved = techno('halved', 'W-tag');
        const second = watched([halved]);
        halved.healthTrait.hitPoints = 60;
        hit(second.h, halved, undefined, 60, 40);
        second.h.step();
        expect(kindsOn(second.seen)).toEqual([42]);
    });

    test('1.4b-2b-1 AC-5 an ObjectAttacked event with an attacker on a live target raises 6 then 44, after the damage kinds', () => {
        const obj = techno('obj', 'W-tag');
        const { h, seen } = watched([obj]);
        hit(h, obj, by(enemy), 60, 40);
        h.step();
        expect(kindsOn(seen)).toEqual([39, 42, 6, 44]);
    });

    test('1.4b-2b-1 AC-6 a hit that kills raises no 6 and no 44 for its ObjectAttacked event', () => {
        const obj = techno('obj', 'W-tag');
        const { h, seen } = watched([obj]);
        hit(h, obj, by(enemy), 60, 0);
        h.step();
        // c:418897 leaves out the yellow test on a killing hit (`else if`); red still holds (c:418901-418903).
        expect(kindsOn(seen)).toEqual([40, 43]);
    });
});

describe('AC-7..AC-12 the death, capture, entry and crate raises', () => {
    test('1.4b-2b-1 AC-7 a tagged infantryman or building that dies with a killer raises 6, 4, 7, 48, 29', () => {
        const obj = techno('obj', 'W-tag');
        const { h, seen } = watched([obj]);
        die(h, obj, by(enemy));
        h.step();
        expect(kindsOn(seen)).toEqual([6, 4, 7, 48, 29]);
    });

    test('1.4b-2b-1 AC-8 a tagged vehicle that dies with a killer raises 7, 48, 29, 6, 4', () => {
        const obj = techno('tank', 'W-tag', true);
        const { h, seen } = watched([obj]);
        die(h, obj, by(enemy));
        h.step();
        expect(kindsOn(seen)).toEqual([7, 48, 29, 6, 4]);
    });

    test('1.4b-2b-1 R2-1 a tagged vehicle killed by a house alone raises only 6 and 4 (house path 0x703230)', () => {
        // ReceiveDamage calls vtbl+228 = 0x703230 when only a house killed (c:418997-419000); it raises 6 and 4,
        // and 7, 48, 29 only for WhatAmI != 1, so not for a Unit (c:636326-636356). A non-vehicle gets all five.
        for (const [vehicle, kinds] of [[true, [6, 4]], [false, [6, 4, 7, 48, 29]]] as const) {
            const obj = techno('obj', 'W-tag', vehicle);
            const { h, seen } = watched([obj]);
            die(h, obj, { player: houseB });
            h.step();
            expect(kindsOn(seen)).toEqual([...kinds]);
        }
    });

    test('1.4b-2b-1 AC-9 a tagged object that dies with no killer raises only 48 and 29', () => {
        for (const vehicle of [false, true]) {
            const obj = techno('obj', 'W-tag', vehicle);
            const { h, seen } = watched([obj]);
            die(h, obj, undefined);
            h.step();
            expect(kindsOn(seen)).toEqual([48, 29]);
        }
    });

    test('1.4b-2b-1 AC-10 a tagged object that changes owner raises 48 then 29', () => {
        const obj = techno('obj', 'W-tag');
        const { h, seen } = watched([obj]);
        obj.owner = houseB;
        h.emit(new ObjectOwnerChangeEvent(obj, houseA));
        h.step();
        expect(kindsOn(seen)).toEqual([48, 29]);
    });

    test('1.4b-2b-1 AC-11 an entry raises 1 on the tag of the target, with the entering object as the raise object', () => {
        const building = techno('building', 'W-tag');
        const { h, seen } = watched([building]);
        const gi: any = { name: 'gi', owner: houseB, zone: ZoneType.Ground };
        h.emit(new EnterObjectEvent(building, gi));
        h.step();
        expect(seen.filter(([id]) => id === 'W-tag').map(([, kind, object]) => [kind, object])).toEqual([[1, gi]]);
    });

    test('1.4b-2b-1 AC-11 event 1 in an entry raise tests the owner of the entering object', () => {
        const building = techno('building', 'E-tag');
        const h = harness([trigger({ id: 'E', events: events([E.EnteredBy, 0]), repeat: TagRepeatType.Repeat })], { objects: [building], players: [houseA, houseB] });
        const seen = spyRaises(h);
        h.emit(new EnterObjectEvent(building, { owner: houseB, zone: ZoneType.Ground }));
        h.step();
        expect(fireTicks(h, 'E')).toEqual([]);
        h.emit(new EnterObjectEvent(building, { owner: houseA, zone: ZoneType.Ground }));
        h.step();
        expect(fireTicks(h, 'E')).toEqual([1]);
        expect(kindsOn(seen, 'E-tag')).toEqual([1, 1]);
    });

    test('1.4b-2b-1 AC-12 a tagged unit that picks up a crate raises 49 on its tag, with itself as the raise object', () => {
        const unit = techno('unit', 'W-tag', true);
        const { h, seen } = watched([unit]);
        h.manager.raiseCratePickup(unit);
        expect(seen).toContainEqual(['W-tag', 49, unit]);
        h.emit(new CratePickupEvent({}, unit.owner, unit, {}));
        h.step();
        expect(seen.filter(([id]) => id === 'W-tag').map(([, kind, object]) => [kind, object])).toEqual([[49, unit]]);
    });
});

describe('SPEC-CRATE-4 event 50 waits for the raise of 49', () => {
    for (const dies of [true, false]) {
        test(`the picker ${dies ? 'dies: no 50' : 'lives: one 50'}`, () => {
            const unit = techno('unit', 'W-tag', true);
            const { h, seen } = watched([unit]);
            const raise = h.manager.raiseEvent.bind(h.manager);
            h.manager.raiseEvent = (...args: any[]) => {
                if (args[1] === 49 && dies) unit.isDestroyed = true;
                return (raise as any)(...args);
            };
            h.manager.raiseCratePickup(unit);
            expect(seen).toContainEqual(['W-tag', 49, unit]);
            expect(h.manager.pendingGameEvents.filter((e: any) => e.type === EventType.CratePickup)).toHaveLength(dies ? 0 : 1);
        });
    }
});

describe('AC-13, AC-14 the event in a raise of its own kind', () => {
    test('1.4b-2b-1 AC-13 each of 6, 7, 29, 38-43, 48, 49 holds in a raise of its kind with no call of its check', () => {
        for (const kind of [6, 7, 29, 38, 39, 40, 41, 42, 43, 48, 49]) {
            const obj = techno('obj', 'K-tag');
            const h = harness([trigger({ id: 'K', events: events([kind, 0]), repeat: TagRepeatType.Repeat })], { objects: [obj], players: [houseA, houseB] });
            // Row 1.4b-2c-2: the condition of these kinds has no check of its own (PlainKindCondition.ts); a check put
            // on it that answers false shows that the raise does not reach it (c:657637-657639, SPEC-TRIG-108).
            const calls: number[] = [];
            for (const condition of h.instance('K').conditions) {
                condition.check = () => { calls.push(kind); return false; };
            }
            expect(h.manager.raiseEvent(tagOf(h, 'K-tag'), kind, [], h.context, obj)).toBe(true);
            expect(calls).toEqual([]);
            expect(fireTicks(h, 'K')).toEqual([0]);
        }
    });

    test('1.4b-2b-1 AC-14 event 44 with value -1 is false in a raise of 44; value 1 holds for an attacker of HouseType 1', () => {
        const any = techno('any', 'ANY-tag');
        const one = techno('one', 'ONE-tag');
        const h = harness([
            trigger({ id: 'ANY', events: events([E.AttackedByHouse, -1]) }),
            trigger({ id: 'ONE', events: events([E.AttackedByHouse, 1]) }),
        ], { objects: [any, one], players: [houseA, houseB] });
        any.healthTrait.hitPoints = 60;
        one.healthTrait.hitPoints = 60;
        hit(h, any, by(enemy), 60, 40);
        hit(h, one, by(enemy), 60, 40);
        h.step();
        expect(fireTicks(h, 'ANY')).toEqual([]);
        expect(fireTicks(h, 'ONE')).toEqual([0]);
    });
});

describe('AC-15..AC-20 the detach of RaiseEvent (c:614571-614580) and InstanceCount', () => {
    test('1.4b-2b-1 AC-15 a Volatile tag that fires in a raise detaches the raising object', () => {
        const a = techno('a', 'T-tag');
        const b = techno('b', 'T-tag');
        const h = harness([trigger({ id: 'T', events: events([E.AttackedByAny, 0]) })], { objects: [a, b], players: [houseA, houseB] });
        expect(tagOf(h, 'T-tag').instanceCount).toBe(2);
        a.healthTrait.hitPoints = 60;
        hit(h, a, by(enemy), 60, 40);
        h.step();
        expect(fireTicks(h, 'T')).toEqual([0]);
        expect([...tagOf(h, 'T-tag').attached]).toEqual([b]);
        expect(tagOf(h, 'T-tag').instanceCount).toBe(1);
    });

    test('1.4b-2b-1 AC-16 a SemiPersistent trigger that holds while InstanceCount is 2 fires nothing and detaches the raising object', () => {
        const a = techno('a', 'T-tag');
        const b = techno('b', 'T-tag');
        const h = harness([trigger({ id: 'T', events: events([E.AttackedByAny, 0]), repeat: TagRepeatType.OnceAll })], { objects: [a, b], players: [houseA, houseB] });
        a.healthTrait.hitPoints = 60;
        hit(h, a, by(enemy), 60, 40);
        h.step();
        expect(fireTicks(h, 'T')).toEqual([]);
        expect([...tagOf(h, 'T-tag').attached]).toEqual([b]);
        // InstanceCount is 1 now: the next hold fires, with the raising object as its target.
        b.healthTrait.hitPoints = 60;
        hit(h, b, by(enemy), 60, 40);
        h.step();
        expect(h.firedTargets).toEqual([['T', [b]]]);
    });

    test('1.4b-2b-1 AC-17 three objects of a SemiPersistent [48] tag die one by one: one fire, at the third death, on the third object', () => {
        const objs = ['a', 'b', 'c'].map((name) => techno(name, 'T-tag'));
        const h = harness([trigger({ id: 'T', events: events([E.DestroyedOrCapturedOrInfiltrated, 0]), repeat: TagRepeatType.OnceAll })], { objects: objs, players: [houseA, houseB] });
        const counts: number[] = [];
        for (const obj of objs) {
            die(h, obj, by(enemy));
            h.step();
            counts.push(tagOf(h, 'T-tag').instanceCount);
        }
        h.runTo(10);
        // The first two holds detach (3 -> 2 -> 1); the third fires with InstanceCount 1 and detaches nothing (c:614562-614567).
        expect(counts).toEqual([2, 1, 1]);
        expect(fireTicks(h, 'T')).toEqual([2]);
        expect(h.firedTargets).toEqual([['T', [objs[2]]]]);
    });

    test('1.4b-2b-1 AC-18 after a raise detaches the object, the later raises of the same death find no tag on it', () => {
        const a = techno('a', 'T-tag');
        const b = techno('b', 'T-tag');
        const h = harness([trigger({ id: 'T', events: events([E.DestroyedByAny, 0]), repeat: TagRepeatType.OnceAll })], { objects: [a, b], players: [houseA, houseB] });
        const seen = spyRaises(h);
        die(h, a, by(enemy));
        h.step();
        // 6 and 4 hold nothing; 7 holds with InstanceCount 2, so it detaches `a`; 48 and 29 find no tag.
        expect(kindsOn(seen, 'T-tag')).toEqual([6, 4, 7]);
        expect([...tagOf(h, 'T-tag').attached]).toEqual([b]);
    });

    test('1.4b-2b-1 AC-19 a Persistent tag that fires in a raise keeps the raising object attached', () => {
        const a = techno('a', 'T-tag');
        const h = harness([trigger({ id: 'T', events: events([E.AttackedByAny, 0]), repeat: TagRepeatType.Repeat })], { objects: [a], players: [houseA, houseB] });
        a.healthTrait.hitPoints = 80;
        hit(h, a, by(enemy), 80, 70);
        h.step();
        hit(h, a, by(enemy), 70, 65);
        h.step();
        expect(fireTicks(h, 'T')).toEqual([0, 1]);
        expect([...tagOf(h, 'T-tag').attached]).toEqual([a]);
    });

    test('1.4b-2b-1 AC-20 two game events of one tick that hold a Volatile tag fire it once, at the first', () => {
        const a = techno('a', 'T-tag');
        const b = techno('b', 'T-tag');
        const h = harness([trigger({ id: 'T', events: events([E.AttackedByAny, 0]) })], { objects: [a, b], players: [houseA, houseB] });
        a.healthTrait.hitPoints = 60;
        b.healthTrait.hitPoints = 60;
        hit(h, a, by(enemy), 60, 40);
        hit(h, b, by(enemy), 60, 40);
        h.step();
        expect(fireTicks(h, 'T')).toEqual([0]);
        // The fire at `a` detached `a`; the destroyed tag fired nothing at `b`, so `b` keeps it.
        expect([...tagOf(h, 'T-tag').attached]).toEqual([b]);
    });
});

describe('AC-21, AC-22 the raises beside the walk and the logic loop', () => {
    test('1.4b-2b-1 AC-21 a Persistent [7, 13 v2] tag fires at the first expiry of 13 after the death (7 latched, then the logic raise 13)', () => {
        const a = techno('a', 'T-tag');
        const h = harness([trigger({ id: 'T', events: events([E.DestroyedByAny, 0], [E.ElapsedTime, 2]), repeat: TagRepeatType.Repeat })], { objects: [a], players: [houseA, houseB] });
        h.runTo(4);
        die(h, a, by(enemy));
        h.runTo(31);
        // Walk order is the INI line reversed: 13 is bit 0, 7 is bit 1.
        expect(h.instance('T').mask & 0b10).toBe(0b10);
        expect(fireTicks(h, 'T')).toEqual([30]);
    });

    test('1.4b-2b-1 AC-22 an object raise, a house raise and a logic raise that fire in one tick fire in that order', () => {
        // Row 1.4b-2c-2: the walk per tick gave way to the house pass of tick 0, a multiple of 8. A retail frame runs its
        // objects, then its houses (c:291541-291577), and the logic loop of the next frame (c:291288-291341).
        const a = techno('a', 'OBJ-tag');
        const triggers = [
            trigger({ id: 'LOGIC', events: events([E.ElapsedTime, 0]) }),
            trigger({ id: 'HOUSE', events: events([E.BuildingExists, 0]) }),
            trigger({ id: 'OBJ', events: events([E.AttackedByAny, 0]) }),
        ];
        const h = harness(triggers, { objects: [a], players: [houseOwningBuilding0(), houseB] });
        a.healthTrait.hitPoints = 60;
        hit(h, a, by(enemy), 60, 40);
        h.step();
        expect(h.fired).toEqual([['OBJ', 0], ['HOUSE', 0], ['LOGIC', 0]]);
    });
});

describe('review round 1 of row 1.4b-2b-1', () => {
    test('1.4b-2b-1 R1-1 a hit whose attacker info names only a house raises 41 once and 42/43 by stage, none of 38, 39, 40, 6, 44', () => {
        // LightningStormEffect.ts sends `{ player }` with no shooter; retail raises 38-40, the second 41, 6 and 44
        // only with the shooting techno v30 (c:418938, c:418954, c:418972, c:418986, c:419007, c:419018).
        const obj = techno('obj', 'W-tag');
        const { h, seen } = watched([obj]);
        const storm = { player: houseB };
        hit(h, obj, storm, 100, 40);
        h.step();
        expect(kindsOn(seen)).toEqual([42, 41]);
        seen.length = 0;
        hit(h, obj, storm, 40, 20);
        h.step();
        expect(kindsOn(seen)).toEqual([43]);
    });

    test('1.4b-2b-1 R1-1 event 44 in a raise of 44 is false with no shooter, true with a shooter of the value house (c:657637)', () => {
        const obj = techno('obj', 'H-tag');
        const h = harness([trigger({ id: 'H', events: events([E.AttackedByHouse, 1]), repeat: TagRepeatType.Repeat })], { objects: [obj], players: [houseA, houseB] });
        const attacked = (attacker: any) => [{ type: EventType.ObjectAttacked, target: obj, attacker, incidental: false, targetDies: false, damage: 10 }];
        expect(h.manager.raiseEvent(tagOf(h, 'H-tag'), 44, attacked({ player: houseB }), h.context, obj)).toBe(false);
        expect(h.manager.raiseEvent(tagOf(h, 'H-tag'), 44, attacked({ obj: enemy, player: houseB }), h.context, obj)).toBe(true);
        expect(fireTicks(h, 'H')).toEqual([0]);
    });

    /**
     * A house-only chain of two linked triggers on the list of its house (SPEC-TRIG-99): A, the root, holds from tick 0;
     * B holds from tick 20, when the house gets a building of type index 1, so a later house pass would fire it.
     */
    function houseChain(repeat: TagRepeatType, objects: any[] = []): Harness {
        const chain = tag('T-tag', repeat, 'A');
        // BuildingExists (32) gives the house flag only (0x71F680): the house pass of every 8th tick raises the tag.
        const b = trigger({ id: 'B', events: events([E.BuildingExists, 1]), tag: chain });
        const a = trigger({ id: 'A', events: events([E.BuildingExists, 0]), tag: chain, attached: b });
        const owner = houseOwningBuilding0();
        const h = harness([a, b], { players: [owner], tags: [chain], objects });
        h.runTo(19);
        owner.buildings.push({ rules: { index: 1 } });
        h.runTo(40);
        return h;
    }

    test('1.4b-2b-1 R1-2 a Volatile tag of two linked triggers on a house list: the fire of one finishes both (c:614581)', () => {
        const h = houseChain(TagRepeatType.OnceAny);
        expect(h.fired).toEqual([['A', 0]]);
        expect([h.instance('A').finished, h.instance('B').finished]).toEqual([true, true]);
    });

    test('1.4b-2b-1 R1-2 a SemiPersistent tag of two linked triggers on a house list: the fire of one finishes both (c:614581)', () => {
        const h = houseChain(TagRepeatType.OnceAll, [{ tag: { id: 'T-tag' } }]);
        expect(h.fired).toEqual([['A', 0]]);
        expect([h.instance('A').finished, h.instance('B').finished]).toEqual([true, true]);
    });

    test('1.4b-2b-1 R1-5 a hit of 0 damage with a shooter raises nothing: ReceiveDamage returns first (c:418888)', () => {
        // The Chrono Legionnaire's hit: Warhead.inflictDamage sends ObjectAttacked with damage 0 and HealthTrait
        // sends no InflictDamage.
        const obj = techno('obj', 'W-tag');
        const { h, seen } = watched([obj]);
        h.emit(new ObjectAttackedEvent(obj, by(enemy), false, 0));
        h.step();
        expect(kindsOn(seen)).toEqual([]);
    });

    test('1.4b-2b-1 R2-3 a heal (damage below 0) with a shooter raises nothing (c:419037-419043)', () => {
        const obj = techno('obj', 'W-tag');
        const { h, seen } = watched([obj]);
        h.emit(new ObjectAttackedEvent(obj, by(enemy), false, -20));
        h.step();
        expect(kindsOn(seen)).toEqual([]);
    });
});
