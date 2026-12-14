// yr-port row 1.4b-2a trigger-raise, AC-1..AC-20 and AC-22: a tag as retail TagClass (its trigger chain,
// its InstanceCount, its attach flags), the logic loop 0x55AFB0 (c:291289-291369) that raises the logic
// tags kind by kind, RaiseEvent 0x6E53A0 (c:614530-614600), the fired mask and the raised-kind test of
// RegisterEvent 0x7264C0 (c:664614-664649) and HasOccured 0x71E940 (c:657390-657543), and the mission
// timer that event 14 reads (c:657398-657408) and the loop stops (c:291343-291364).
// Spec: kflow/specs/triggers.md SPEC-TRIG-8..13, -16, -20..22, -90..97.
import { beforeEach, afterEach, describe, expect, spyOn, test } from 'bun:test';
import { TriggerEventType as E } from '@/data/map/trigger/TriggerEventType';
import { TagRepeatType } from '@/data/map/tag/TagRepeatType';
import { EventType } from '@/game/event/EventType';
import {
    ATTACH_CELL, ATTACH_HOUSE, ATTACH_LOGIC, ATTACH_MAP, ATTACH_OBJECT, actionAttach, eventAttach, runLogicLoop,
} from '@/game/trigger/triggerRaise';
import { events, fireTicks, harness, houseOwningBuilding0, spyChecks, tag, trigger, type Harness } from './triggerHarness';

let warn: ReturnType<typeof spyOn>;
beforeEach(() => {
    warn = spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
    warn.mockRestore();
});

const ALL_KINDS = [50, 27, 28, 36, 37, 45, 46, 13, 51, 14];
const openGates = { crate: () => true, variable: () => true, light: () => true, missionTimer: () => true };
const closedGates = { crate: () => false, variable: () => false, light: () => false, missionTimer: () => false };

/** Runs the loop over `tags` and returns the [tag, kind] of every raise; `fires` answers each raise. */
function raises(tags: string[], gates: typeof openGates, fires: (tagId: string, kind: number) => boolean = () => false): Array<[string, number]> {
    const seen: Array<[string, number]> = [];
    runLogicLoop(tags, gates, (tagId, kind) => {
        seen.push([tagId, kind]);
        return fires(tagId, kind);
    });
    return seen;
}

const kindsOf = (seen: Array<[string, number]>, tagId: string) => seen.filter(([id]) => id === tagId).map(([, kind]) => kind);

/** A crate pickup as the game dispatches it; the conditions read only the type. */
const cratePickup = () => ({ type: EventType.CratePickup });

/** The number of check calls on INI event `eventIndex` in `tick`. */
const checksAt = (calls: Array<[number, number, unknown]>, eventIndex: number, tick: number) =>
    calls.filter(([index, t]) => index === eventIndex && t === tick).length;

describe('AC-1..AC-5 the logic loop 0x55AFB0', () => {
    test('AC-1 with every gate open and no fire each tag gets 50, 27, 28, 36, 37, 45, 46, 13, 51, 14, tag by tag', () => {
        const seen = raises(['A', 'B'], openGates);
        expect(seen).toEqual([...ALL_KINDS.map((kind) => ['A', kind]), ...ALL_KINDS.map((kind) => ['B', kind])] as Array<[string, number]>);
    });

    test('AC-2 a raise that returns true ends the kinds of that tag for the tick', () => {
        for (const stopAt of ALL_KINDS) {
            const seen = raises(['A'], openGates, (_tag, kind) => kind === stopAt);
            expect(kindsOf(seen, 'A')).toEqual(ALL_KINDS.slice(0, ALL_KINDS.indexOf(stopAt) + 1));
        }
    });

    test('AC-3 after a raise on tag A returns true the next tag still gets every kind', () => {
        const seen = raises(['A', 'B'], openGates, (tagId, kind) => tagId === 'A' && kind === 28);
        expect(kindsOf(seen, 'A')).toEqual([50, 27, 28]);
        expect(kindsOf(seen, 'B')).toEqual(ALL_KINDS);
    });

    test('AC-4 a closed gate keeps its kinds out: 50 crate; 27, 28, 36, 37 variable; 45, 46 light; 14 mission timer', () => {
        const without = (gate: keyof typeof openGates) => kindsOf(raises(['A'], { ...openGates, [gate]: () => false }), 'A');
        expect(without('crate')).toEqual([27, 28, 36, 37, 45, 46, 13, 51, 14]);
        expect(without('variable')).toEqual([50, 45, 46, 13, 51, 14]);
        expect(without('light')).toEqual([50, 27, 28, 36, 37, 13, 51, 14]);
        expect(without('missionTimer')).toEqual([50, 27, 28, 36, 37, 45, 46, 13, 51]);
    });

    test('AC-4 the gates are read again at each tag: a gate that a fire on tag A opens lets tag B through', () => {
        // 0x55AFB0 reloads the Scenario pointer and reads the flag bytes inside the loop (c:291294, c:291300).
        let variable = false;
        const seen = raises(['A', 'B'], { ...closedGates, variable: () => variable }, (tagId, kind) => {
            if (tagId === 'A' && kind === 13) {
                variable = true;
                return true;
            }
            return false;
        });
        expect(kindsOf(seen, 'A')).toEqual([13]);
        expect(kindsOf(seen, 'B')).toEqual([27, 28, 36, 37, 13, 51]);
    });

    test('AC-5 with every gate closed each tag still gets 13 and 51', () => {
        expect(raises(['A', 'B'], closedGates)).toEqual([['A', 13], ['A', 51], ['B', 13], ['B', 51]]);
    });
});

describe('AC-6 the logic list', () => {
    test('AC-6 the attach flags of the event kinds and the action kinds are the retail tables', () => {
        // 0x71F680 asm:1375086-1375160 and 0x6E3EE0 asm:1276432-1276450.
        expect(eventAttach(E.ElapsedTime)).toBe(ATTACH_LOGIC);
        expect(eventAttach(E.MissionTimerExpired)).toBe(ATTACH_LOGIC);
        expect(eventAttach(E.GlobalIsSet)).toBe(ATTACH_LOGIC);
        expect(eventAttach(E.PickupCrateAny)).toBe(ATTACH_LOGIC);
        expect(eventAttach(E.ElapsedScenarioTime)).toBe(ATTACH_LOGIC);
        expect(eventAttach(E.NoEvent)).toBe(ATTACH_CELL | ATTACH_OBJECT);
        expect(eventAttach(E.EnteredBy)).toBe(ATTACH_CELL | ATTACH_OBJECT);
        expect(eventAttach(E.AnyEvent)).toBe(ATTACH_CELL | ATTACH_OBJECT | ATTACH_MAP | ATTACH_HOUSE | ATTACH_LOGIC);
        expect(eventAttach(E.BuildingExists)).toBe(ATTACH_HOUSE);
        expect(eventAttach(E.PickupCrate)).toBe(ATTACH_OBJECT);
        expect(eventAttach(E.DestroyedBridge)).toBe(ATTACH_CELL);
        expect([14, 32, 60, 61, 62, 91, 111].map(actionAttach)).toEqual(Array(7).fill(ATTACH_OBJECT));
        expect([0, 11, 13, 15, 28, 59, 63, 90, 92, 110, 112].map(actionAttach)).toEqual(Array(11).fill(0));
    });

    test('AC-6 the list holds the tags with 0x10 in [Tags] order, an object tag with action 14 and a house-mixed tag too; event 1 is left out', () => {
        const triggers = [
            trigger({ id: 'L1', events: events([E.ElapsedTime, 0]) }),
            trigger({ id: 'OBJ', events: events([E.EnteredBy, 0]) }),
            trigger({ id: 'ACT', events: events([E.ElapsedTime, 0]), actionType: 14 }),
            trigger({ id: 'MIX', events: events([E.ElapsedTime, 0], [E.BuildingExists, 0]) }),
            trigger({ id: 'L2', events: events([E.GlobalIsCleared, 3]) }),
        ];
        const byId = new Map(triggers.map((t) => [t.id, t.tag]));
        const tags = ['L2', 'OBJ', 'ACT', 'MIX', 'L1'].map((id) => byId.get(id));
        const h = harness(triggers, { tags });
        // Retail lists every tag with 0x10 (c:535506-535558, SPEC-TRIG-93): ACT (logic | object) and, since row
        // 1.4b-2c-2, MIX (logic | house), which also sits on its house list (c:535539-535558, SPEC-TRIG-99).
        expect(h.manager.logicTags.map((t: any) => t.tag.id)).toEqual(['L2-tag', 'ACT-tag', 'MIX-tag', 'L1-tag']);
        expect(h.manager.tags.map((t: any) => [t.tag.id, t.attach])).toEqual([
            ['L2-tag', ATTACH_LOGIC],
            ['OBJ-tag', ATTACH_CELL | ATTACH_OBJECT],
            ['ACT-tag', ATTACH_LOGIC | ATTACH_OBJECT],
            ['MIX-tag', ATTACH_LOGIC | ATTACH_HOUSE],
            ['L1-tag', ATTACH_LOGIC],
        ]);
    });

    test('AC-6 two logic tags that hold in one tick fire in [Tags] order, not in [Triggers] order', () => {
        const triggers = [
            trigger({ id: 'L1', events: events([E.ElapsedTime, 0]) }),
            trigger({ id: 'L2', events: events([E.ElapsedTime, 0]) }),
        ];
        const h = harness(triggers, { tags: [triggers[1].tag, triggers[0].tag] });
        h.step();
        expect(h.fired).toEqual([['L2', 0], ['L1', 0]]);
    });
});

describe('AC-7 the raised-kind test of HasOccured', () => {
    test('AC-7 event 50 is checked only by the raise of kind 50: once in the crate tick, never in the 13 and 51 raises', () => {
        const h = harness([trigger({ id: 'T', events: events([E.PickupCrateAny, 0]), repeat: TagRepeatType.Repeat })]);
        const calls = spyChecks(h, 'T');
        h.runTo(2);
        h.emit(cratePickup());
        h.runTo(5);
        expect(calls).toEqual([[0, 3, true]]);
        // The tag is Persistent and 50 is a latch kind, so the hold of tick 3 set the mask bit (AC-8). The
        // bit then holds the event in the 13 raise of every later tick: ResetTimers clears the bits of
        // kinds 13 and 51 only (0x726400 c:664586, c:664597).
        expect(fireTicks(h, 'T')).toEqual([3, 4, 5]);
    });

    test('AC-7 a kind outside the raised-kind list is checked in every raise: [27] gets the 13 and the 51 raise', () => {
        const h = harness([trigger({ id: 'T', events: events([E.GlobalIsSet, 3]) })]);
        const calls = spyChecks(h, 'T');
        h.step();
        expect(calls).toEqual([[0, 0, false], [0, 0, false]]);
    });
});

describe('AC-8..AC-11 the fired mask of RegisterEvent', () => {
    // INI line [50, 13]: the walk is the line reversed (SPEC-TRIG-6), so event 13 is walk index 0 and
    // event 50 is walk index 1.
    const crateThenTimer = (repeat: TagRepeatType) =>
        harness([trigger({ id: 'T', events: events([E.PickupCrateAny, 0], [E.ElapsedTime, 2]), repeat })]);

    test('AC-8 a latch kind that holds in a raise with the persistent flag set gets its mask bit', () => {
        const h = crateThenTimer(TagRepeatType.Repeat);
        h.runTo(4);
        expect(h.instance('T').mask).toBe(0);
        h.emit(cratePickup());
        h.step();
        expect(h.instance('T').mask).toBe(0b10);
        expect(fireTicks(h, 'T')).toEqual([]);
    });

    test('AC-9 Persistent [50, 13 v2] with a crate at tick 5 fires at tick 30: the bit holds event 50 with no check', () => {
        const h = crateThenTimer(TagRepeatType.Repeat);
        const calls = spyChecks(h, 'T');
        h.runTo(4);
        h.emit(cratePickup());
        h.runTo(65);
        expect(fireTicks(h, 'T')).toEqual([30, 60]);
        expect(calls.filter(([index]) => index === 0)).toEqual([[0, 5, true]]);
        expect(h.instance('T').mask).toBe(0b10);
    });

    test('AC-10 Volatile [50, 13 v2] with a crate at tick 5 leaves the mask 0 and does not fire at tick 30', () => {
        const h = crateThenTimer(TagRepeatType.OnceAny);
        h.runTo(4);
        h.emit(cratePickup());
        h.step();
        expect(h.instance('T').mask).toBe(0);
        h.runTo(40);
        expect(fireTicks(h, 'T')).toEqual([]);
    });

    test('AC-11 ResetTimers clears the mask bits of the kind-13 and kind-51 events and keeps the others', () => {
        // INI [50, 13, 51]: walk indices 51 -> 0, 13 -> 1, 50 -> 2. Enable runs ResetTimers (SPEC-TRIG-87).
        const h = harness([trigger({ id: 'T', events: events([E.PickupCrateAny, 0], [E.ElapsedTime, 2], [E.RandomDelay, 2]), repeat: TagRepeatType.Repeat })]);
        h.instance('T').mask = 0b111;
        h.manager.setTriggerEnabled('T', true);
        expect(h.instance('T').mask).toBe(0b100);
    });
});

describe('AC-12..AC-15 RaiseEvent over the chain of a tag', () => {
    /** ROOT -> A1 -> A2 on one tag: `[Tags]` names ROOT, each trigger links the next. */
    function chain(repeat: TagRepeatType, values: { root: number; a1: number; a2?: number }): any[] {
        const shared = tag('CHAIN-tag', repeat, 'ROOT');
        const a2 = values.a2 === undefined ? undefined : trigger({ id: 'A2', events: events([E.ElapsedTime, values.a2]), tag: shared });
        const a1 = trigger({ id: 'A1', events: events([E.ElapsedTime, values.a1]), tag: shared, attached: a2 });
        const root = trigger({ id: 'ROOT', events: events([E.ElapsedTime, values.root]), tag: shared, attached: a1 });
        return [root, a1, ...(a2 ? [a2] : [])];
    }

    test('AC-12 the chain of a tag is the linked triggers from the last linked to the root', () => {
        const h = harness(chain(TagRepeatType.Repeat, { root: 0, a1: 0, a2: 0 }));
        expect(h.manager.logicTags.map((t: any) => t.instances.map((i: any) => i.trigger.id))).toEqual([['A2', 'A1', 'ROOT']]);
    });

    test('AC-12 one raise that holds the triggers of a Persistent tag fires the last linked first and the root last', () => {
        const h = harness(chain(TagRepeatType.Repeat, { root: 0, a1: 0, a2: 0 }));
        h.step();
        expect(h.fired).toEqual([['A2', 0], ['A1', 0], ['ROOT', 0]]);
    });

    test('AC-13 a fire of one trigger of a Volatile tag finishes every trigger of the tag', () => {
        const h = harness(chain(TagRepeatType.OnceAny, { root: 0, a1: 10 }));
        h.runTo(200);
        expect(h.fired).toEqual([['ROOT', 0]]);
        expect(h.instance('A1').finished).toBe(true);
        expect(h.instance('ROOT').finished).toBe(true);
    });

    test('AC-13 two triggers of a Volatile tag that hold in the one raise both fire before the tag ends', () => {
        // 0x6E53A0 walks the whole chain (c:614537-614568) and queues the tag for deletion after it (c:614581).
        const h = harness(chain(TagRepeatType.OnceAny, { root: 0, a1: 0, a2: 10 }));
        h.runTo(200);
        expect(h.fired).toEqual([['A1', 0], ['ROOT', 0]]);
        expect(h.instance('A2').finished).toBe(true);
    });

    test('AC-14 a SemiPersistent logic tag attached to 0 or to 2 objects never fires its holding trigger', () => {
        const spec = { id: 'T', events: events([E.ElapsedTime, 0]), repeat: TagRepeatType.OnceAll };
        const none = harness([trigger(spec)]);
        const calls = spyChecks(none, 'T');
        none.runTo(40);
        expect(calls[0]).toEqual([0, 0, true]);
        expect(none.fired).toEqual([]);
        expect(none.manager.logicTags[0].instanceCount).toBe(0);
        const two = harness([trigger(spec)], { objects: [{ tag: { id: 'T-tag' } }, { tag: { id: 'T-tag' } }] });
        two.runTo(40);
        expect(two.fired).toEqual([]);
        expect(two.manager.logicTags[0].instanceCount).toBe(2);
    });

    test('AC-15 a SemiPersistent logic tag attached to 1 object fires its holding trigger once', () => {
        const h = harness([trigger({ id: 'T', events: events([E.ElapsedTime, 2]), repeat: TagRepeatType.OnceAll })], { objects: [{ tag: { id: 'T-tag' } }] });
        h.runTo(100);
        expect(h.fired).toEqual([['T', 30]]);
        expect(h.instance('T').finished).toBe(true);
    });
});

describe('AC-16..AC-18 the mission timer and event 14', () => {
    const timerTrigger = (repeat = TagRepeatType.OnceAny) => trigger({ id: 'T', events: events([E.MissionTimerExpired, 0]), repeat });

    test('AC-16 event 14 holds while the timer runs with no ticks left, and at no other time', () => {
        const h = harness([timerTrigger()]);
        const condition = h.instance('T').conditions[0];
        const holds = () => condition.check(h.context, [], h.instance('T').timer);
        expect(holds()).toBe(false);
        h.timer.setSeconds(1);
        h.timer.start();
        expect(holds()).toBe(false);
        h.timer.setSeconds(0);
        expect(holds()).toBe(true);
        h.timer.stop();
        expect(holds()).toBe(false);
    });

    test('AC-17 the update that ends with the timer expired stops it; a timer with ticks left keeps running', () => {
        const h = harness([]);
        h.timer.setSeconds(0);
        h.timer.start();
        h.manager.update(h.context);
        expect(h.timer.isRunning()).toBe(false);
        h.timer.setSeconds(1);
        h.timer.start();
        h.manager.update(h.context);
        expect(h.timer.isRunning()).toBe(true);
    });

    test('AC-18 a timer set to 2 seconds and started before the update of tick 7 fires [14] at tick 37, once', () => {
        const h = harness([timerTrigger(TagRepeatType.Repeat)]);
        h.runTo(6);
        h.timer.setSeconds(2);
        h.timer.start();
        h.runTo(120);
        expect(fireTicks(h, 'T')).toEqual([37]);
        expect(h.timer.isRunning()).toBe(false);
    });

    test('AC-18 event 14 on a tag that is not logic-only fires in the same tick', () => {
        // Action 14 attaches to an object (0x6E3EE0): the tag has the logic and the object flags, so it is on the logic list.
        const h = harness([trigger({ id: 'T', events: events([E.MissionTimerExpired, 0]), actionType: 14 })]);
        h.runTo(6);
        h.timer.setSeconds(2);
        h.timer.start();
        h.runTo(120);
        expect(fireTicks(h, 'T')).toEqual([37]);
    });
});

describe('AC-19, AC-20 the variable-changed flag (Scenario+0x34AA)', () => {
    /**
     * L, a logic tag that reads global 3, comes first; SET, a house-only tag (event 32, which its house holds), sets
     * global 3. Since row 1.4b-2c-2 a tag with event 8 has 0x10 too and sits on the logic list (c:535506-535537), so the
     * setter is a tag of the house pass, which runs every 8th tick before the logic loop (c:210614, SPEC-TRIG-99).
     */
    function setterAfterReader(readerEvents: any[]): Harness {
        return harness([
            trigger({ id: 'L', events: readerEvents }),
            trigger({ id: 'SET', events: events([E.BuildingExists, 0]), setsGlobal: 3, disabled: true }),
        ], { players: [houseOwningBuilding0()] });
    }

    test('AC-19 a global that an action of a non-logic tag sets in tick 8 fires the logic tag [27] in tick 8', () => {
        const h = setterAfterReader(events([E.GlobalIsSet, 3]));
        h.runTo(3);
        h.manager.setTriggerEnabled('SET', true);
        h.runTo(16);
        expect(h.fired).toEqual([['SET', 8], ['L', 8]]);
    });

    test('AC-20 the flag opens the variable raises in the tick of the change and is false when update returns', () => {
        // [27 g3, 13 v100] holds no walk here: the change re-arms the timer (SPEC-TRIG-23).
        const h = setterAfterReader(events([E.GlobalIsSet, 3], [E.ElapsedTime, 100]));
        const calls = spyChecks(h, 'L');
        h.runTo(3);
        expect(h.manager.variableChanged).toBe(false);
        h.manager.setTriggerEnabled('SET', true);
        h.runTo(8);
        expect(h.fired).toEqual([['SET', 8]]);
        // Raises 27, 28, 36, 37, 13, 51 in tick 8, the tick of the house pass that fires SET; raises 13, 51 in tick 9.
        expect(checksAt(calls, 0, 7)).toBe(2);
        expect(checksAt(calls, 0, 8)).toBe(6);
        expect(h.manager.variableChanged).toBe(false);
        h.step();
        expect(checksAt(calls, 0, 9)).toBe(2);
        expect(h.manager.variableChanged).toBe(false);
    });

    test('AC-20 a set to the value already held leaves the flag false', () => {
        const h = harness([]);
        h.manager.toggleGlobalVariable(3, false);
        h.manager.toggleLocalVariable(3, false);
        expect(h.manager.variableChanged).toBe(false);
        h.manager.toggleLocalVariable(3, true);
        expect(h.manager.variableChanged).toBe(true);
        h.manager.update(h.context);
        expect(h.manager.variableChanged).toBe(false);
    });
});

describe('AC-22 a tag that is not logic-only is walked by its raises', () => {
    test('AC-22 a mixed tag [13, 32] is walked by the logic raises 13 and 51 every tick and by the house raise 8 every 8th tick, and sets no mask bit', () => {
        // Row 1.4b-2c-2: the walk per tick is gone (SPEC-TRIG-121). The tag is on the logic list (0x10, c:535506-535537)
        // and on its house's list (8, c:535539-535558); neither 13 nor 32 is a latch kind (c:664632-664633).
        const h = harness([trigger({ id: 'T', events: events([E.ElapsedTime, 2], [E.BuildingExists, 0]), repeat: TagRepeatType.Repeat })], { players: [houseOwningBuilding0()] });
        const calls = spyChecks(h, 'T');
        h.runTo(31);
        expect(checksAt(calls, 0, 3)).toBe(2);
        expect(checksAt(calls, 1, 3)).toBe(2);
        expect(checksAt(calls, 0, 8)).toBe(3);
        expect(checksAt(calls, 1, 8)).toBe(3);
        expect(fireTicks(h, 'T')).toEqual([30]);
        expect(h.instance('T').mask).toBe(0);
    });
});
