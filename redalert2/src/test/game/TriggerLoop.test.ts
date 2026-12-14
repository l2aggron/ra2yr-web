// yr-port row 1.4b-1 trigger-walk, AC-1..AC-18: one walk of one trigger as retail RegisterEvent
// 0x7264C0 does it (c:664612-664650). The reader prepends each event, so the list in memory is the
// INI line reversed (0x727240 c:665588-665589); the walk checks every event, with no break
// (c:664619-664642). A trigger has one timer {start +0x34, duration +0x3C} that kinds 13 and 51 test
// as `Frame - start >= duration` (0x71E940 c:657384-657397); ResetTimers 0x726400 (c:664576-664600)
// arms it at the constructor (0x725FA0 c:664485), at Enable (asm:1389115-1389118), after a holding
// walk whose persistent flag is set (c:664643-664647) and when a variable on one of its events
// changes (0x689670 c:538954-538960, 0x689910 c:539073-539079, 0x7263A0/0x7263D0).
// Spec: kflow/specs/triggers.md SPEC-TRIG-6, -15, -17..-19, -23, -24, -86..-90.
import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { beforeEach, afterEach, describe, expect, spyOn, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { TriggerReader } from '@/data/map/trigger/TriggerReader';
import { TriggerEventType as E } from '@/data/map/trigger/TriggerEventType';
import { TagRepeatType } from '@/data/map/tag/TagRepeatType';
import { EventType } from '@/game/event/EventType';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { TriggerManager } from '@/game/trigger/TriggerManager';

const reader = new TriggerReader();

/** The events of one `[Events]` line through the real reader, in INI order: pairs of [kind, value]. */
function events(...pairs: Array<[number, number]>): any[] {
    const line = [pairs.length, ...pairs.flatMap(([kind, value]) => [kind, 0, value])].join(',');
    const section = new IniFile(`[Events]\nTRIG=${line}\n`).getSection('Events') as any;
    return (reader as any).readEvents(section).events.get('TRIG');
}

interface TriggerSpec {
    id: string;
    events: any[];
    repeat?: TagRepeatType;
    disabled?: boolean;
    /** The campaign slider flags; the harness runs at slider 1 (Normal). */
    flags?: [boolean, boolean, boolean];
}

function trigger(spec: TriggerSpec): any {
    const [easy, medium, hard] = spec.flags ?? [true, true, true];
    return {
        id: spec.id, name: spec.id, houseName: '<none>', disabled: spec.disabled ?? false,
        difficulties: { easy, medium, hard },
        events: spec.events, actions: [{ type: 0 }],
        tag: { id: `${spec.id}-tag`, repeatType: spec.repeat ?? TagRepeatType.OnceAny },
    };
}

interface Harness {
    manager: any;
    context: any;
    /** [trigger id, tick] per fire, in fire order. */
    fired: Array<[string, number]>;
    /** The [min, max] of every generateRandomInt call. */
    draws: Array<[number, number]>;
    emit(event: any): void;
    /** Runs one update at the current tick, then advances the tick. */
    step(): void;
    /** Steps until (and including) `tick`. */
    runTo(tick: number): void;
    instance(id: string): any;
}

/**
 * A TriggerManager over a stub game at tick `startTick`: a campaign at slider 1 with `players`, the
 * map's `triggers` and the tagged `objects`. Each fire is recorded, not executed. `random` answers
 * generateRandomInt (default: the minimum).
 */
function harness(triggers: any[], opts: { startTick?: number; players?: any[]; objects?: any[]; random?: (min: number, max: number) => number; locals?: Map<number, any> } = {}): Harness {
    const manager: any = new TriggerManager();
    const fired: Harness['fired'] = [];
    const draws: Harness['draws'] = [];
    let listener: (event: any) => void = () => {};
    const context: any = {
        isCampaign: true,
        gameOpts: { campaign: { scenario: 'test.map', difficulty: 1 } },
        rules: { globalVariableNames: [] },
        map: { getCellTags: () => [], getVariables: () => opts.locals ?? new Map(), getTriggers: () => triggers },
        world: { getAllObjects: () => opts.objects ?? [] },
        events: { subscribe: (fn: (event: any) => void) => { listener = fn; return { dispose: () => undefined }; } },
        getAllPlayers: () => opts.players ?? [],
        currentTick: opts.startTick ?? 0,
        generateRandomInt: (min: number, max: number) => {
            draws.push([min, max]);
            return (opts.random ?? ((lo: number) => lo))(min, max);
        },
    };
    // The variable events read the store through the game's `triggers` (GlobalVariableCondition.ts).
    context.triggers = manager;
    manager.executorFactory = {
        create: (_action: any, trig: any) => ({ execute: () => fired.push([trig.id, context.currentTick]) }),
    };
    manager.init(context);
    const step = () => {
        manager.update(context);
        context.currentTick++;
    };
    return {
        manager, context, fired, draws,
        emit: (event) => listener(event),
        step,
        runTo: (tick) => {
            while (context.currentTick <= tick) step();
        },
        instance: (id) => manager.triggerInstances.get(id),
    };
}

/** A house of HouseType 0 (the one `House=<none>` names) that owns a building of type index 0. */
const houseOwningBuilding0 = () => ({ country: { id: 0 }, buildings: [{ rules: { index: 0 } }] });

/** The ticks at which trigger `id` fired. */
const fireTicks = (h: Harness, id: string) => h.fired.filter(([fid]) => fid === id).map(([, tick]) => tick);

/** Wraps every condition's check of trigger `id`: records [eventIndex, tick, result] per call. */
function spyChecks(h: Harness, id: string): Array<[number, number, unknown]> {
    const calls: Array<[number, number, unknown]> = [];
    for (const condition of h.instance(id).conditions) {
        const check = condition.check.bind(condition);
        condition.check = (...args: any[]) => {
            const result = check(...args);
            calls.push([condition.event.eventIndex, h.context.currentTick, result]);
            return result;
        };
    }
    return calls;
}

let warn: ReturnType<typeof spyOn>;
beforeEach(() => {
    warn = spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
    warn.mockRestore();
});

describe('AC-1 the walk order is the INI line reversed', () => {
    test('AC-1 a trigger with events 0, 1, 2 (a variable event in the middle) checks 2, 1, 0', () => {
        const h = harness([trigger({ id: 'T', events: events([E.ElapsedTime, 5], [E.GlobalIsSet, 3], [E.NoEvent, 0]) })]);
        expect(h.instance('T').conditions.map((c: any) => c.event.eventIndex)).toEqual([2, 1, 0]);
        const calls = spyChecks(h, 'T');
        h.step();
        expect(calls.map(([index]) => index)).toEqual([2, 1, 0]);
    });
});

describe('AC-2 a false event does not stop the walk', () => {
    test('AC-2 a false ElapsedTime and a false GlobalIsSet still let the walk check every later event', () => {
        const h = harness([trigger({ id: 'T', events: events([E.AnyEvent, 0], [E.GlobalIsSet, 5], [E.ElapsedTime, 5]) })]);
        const calls = spyChecks(h, 'T');
        h.step();
        expect(calls.map(([index, , result]) => [index, result])).toEqual([[2, false], [1, false], [0, true]]);
    });
});

describe('AC-3..AC-6 the timer armed at build', () => {
    test('AC-3 kind 13 value 10 made at tick 37 gives the timer {37, 150}', () => {
        const h = harness([trigger({ id: 'T', events: events([E.ElapsedTime, 10]) })], { startTick: 37 });
        expect(h.instance('T').timer).toEqual({ start: 37, duration: 150 });
    });

    test('AC-4 kind 51 value 7 gives (R + 3) * 15 with one draw of generateRandomInt(0, 7)', () => {
        const h = harness([trigger({ id: 'T', events: events([E.RandomDelay, 7]) })], { startTick: 4, random: () => 4 });
        expect(h.draws).toEqual([[0, 7]]);
        expect(h.instance('T').timer).toEqual({ start: 4, duration: (4 + 3) * 15 });
    });

    test('AC-5 of two timer events the first of the INI line sets the timer; every kind 51 still draws', () => {
        const two13 = harness([trigger({ id: 'T', events: events([E.ElapsedTime, 2], [E.ElapsedTime, 5]) })]);
        expect(two13.instance('T').timer.duration).toBe(30);
        const first51 = harness([trigger({ id: 'T', events: events([E.RandomDelay, 4], [E.ElapsedTime, 9]) })], { random: () => 1 });
        expect(first51.instance('T').timer.duration).toBe((1 + 2) * 15);
        expect(first51.draws).toEqual([[0, 4]]);
        const first13 = harness([trigger({ id: 'T', events: events([E.ElapsedTime, 9], [E.RandomDelay, 4]) })], { random: () => 1 });
        expect(first13.instance('T').timer.duration).toBe(135);
        expect(first13.draws).toEqual([[0, 4]]);
    });

    test('AC-6 a trigger made disabled (its flag, or a zero slider flag) still arms its timer', () => {
        const h = harness([
            trigger({ id: 'OFF', events: events([E.ElapsedTime, 2]), disabled: true }),
            trigger({ id: 'SLIDER', events: events([E.RandomDelay, 6]), flags: [true, false, true] }),
        ], { startTick: 11, random: () => 2 });
        expect(h.instance('OFF').disabled).toBe(true);
        expect(h.instance('SLIDER').disabled).toBe(true);
        expect(h.instance('OFF').timer).toEqual({ start: 11, duration: 30 });
        expect(h.instance('SLIDER').timer).toEqual({ start: 11, duration: (2 + 3) * 15 });
        expect(h.draws).toEqual([[0, 6]]);
    });
});

describe('AC-7, AC-8 the expiry test is tick - start >= duration', () => {
    test('AC-7 kind 13 value 10 made at tick 0 is false through tick 149 and fires at tick 150', () => {
        const h = harness([trigger({ id: 'T', events: events([E.ElapsedTime, 10]) })]);
        const calls = spyChecks(h, 'T');
        h.runTo(160);
        expect(fireTicks(h, 'T')).toEqual([150]);
        expect(calls.find(([, tick]) => tick === 149)?.[2]).toBe(false);
        expect(calls.find(([, tick]) => tick === 150)?.[2]).toBe(true);
    });

    test('AC-8 kind 13 and kind 51 of one trigger flip true on the same tick', () => {
        const h = harness([trigger({ id: 'T', events: events([E.ElapsedTime, 10], [E.RandomDelay, 4]) })], { random: () => 4 });
        const calls = spyChecks(h, 'T');
        h.runTo(160);
        expect(fireTicks(h, 'T')).toEqual([150]);
        const at = (tick: number) => calls.filter(([, t]) => t === tick).map(([index, , result]) => [index, result]);
        expect(at(149)).toEqual([[1, false], [0, false]]);
        expect(at(150)).toEqual([[1, true], [0, true]]);
    });
});

describe('AC-9..AC-11 the re-arm after a holding walk', () => {
    test('AC-9 a Persistent tag re-arms the timer at each fire: kind 13 value 2 fires at 30, 60, 90', () => {
        const h = harness([trigger({ id: 'T', events: events([E.ElapsedTime, 2]), repeat: TagRepeatType.Repeat })]);
        h.runTo(95);
        expect(fireTicks(h, 'T')).toEqual([30, 60, 90]);
        expect(h.instance('T').timer).toEqual({ start: 90, duration: 30 });
    });

    test('AC-10 a SemiPersistent tag with targets left and no flag event leaves the timer as it was', () => {
        const objects = [{ tag: { id: 'T-tag' } }, { tag: { id: 'T-tag' } }];
        const h = harness([trigger({ id: 'T', events: events([E.ElapsedTime, 2]), repeat: TagRepeatType.OnceAll })], { objects });
        const calls = spyChecks(h, 'T');
        h.runTo(31);
        expect(calls.find(([, tick]) => tick === 30)?.[2]).toBe(true);
        expect(fireTicks(h, 'T')).toEqual([]);
        expect(h.instance('T').timer).toEqual({ start: 0, duration: 30 });
    });

    test('AC-11 kind 32 held by test re-arms the timer on a SemiPersistent tag with targets left', () => {
        const objects = [{ tag: { id: 'T-tag' } }, { tag: { id: 'T-tag' } }];
        const h = harness([trigger({ id: 'T', events: events([E.ElapsedTime, 2], [E.BuildingExists, 0]), repeat: TagRepeatType.OnceAll })], { objects, players: [houseOwningBuilding0()] });
        h.runTo(30);
        expect(fireTicks(h, 'T')).toEqual([]);
        expect(h.instance('T').timer).toEqual({ start: 30, duration: 30 });
        h.runTo(61);
        expect(h.instance('T').timer).toEqual({ start: 60, duration: 30 });
    });

    test('AC-11 kind 32 held by test re-arms the timer on a Volatile tag at its fire', () => {
        const h = harness([trigger({ id: 'T', events: events([E.ElapsedTime, 2], [E.BuildingExists, 0]) })], { players: [houseOwningBuilding0()] });
        h.runTo(40);
        expect(fireTicks(h, 'T')).toEqual([30]);
        expect(h.instance('T').timer).toEqual({ start: 30, duration: 30 });
    });

    test('AC-11 kind 32 that holds on a trigger with no house leaves the timer as it was', () => {
        // 0x71E940 sets the flag for kind 32 only inside `if (a3)` (c:657639, c:657710); with no house
        // it goes to LABEL_122 and holds without the flag (c:657740-657776, SPEC-TRIG-26).
        const objects = [{ tag: { id: 'T-tag' } }, { tag: { id: 'T-tag' } }];
        const h = harness([trigger({ id: 'T', events: events([E.ElapsedTime, 2], [E.BuildingExists, 0]), repeat: TagRepeatType.OnceAll })], { objects });
        expect(h.instance('T').house).toBeUndefined();
        const calls = spyChecks(h, 'T');
        h.runTo(61);
        expect(calls.filter(([index, tick]) => index === 1 && tick === 30).map(([, , result]) => result)).toEqual([true]);
        expect(fireTicks(h, 'T')).toEqual([]);
        expect(h.instance('T').timer).toEqual({ start: 0, duration: 30 });
    });
});

describe('AC-12, AC-13 Enable and Disable', () => {
    test('AC-12 enabling a trigger whose slider flag is 1 re-arms its timer; it fires 30 ticks later', () => {
        const h = harness([trigger({ id: 'T', events: events([E.ElapsedTime, 2]), disabled: true })]);
        h.runTo(49);
        h.manager.setTriggerEnabled('T', true);
        expect(h.instance('T').timer).toEqual({ start: 50, duration: 30 });
        h.runTo(90);
        expect(fireTicks(h, 'T')).toEqual([80]);
    });

    test('AC-12 Enable of a trigger whose slider flag is 0 leaves the timer and the trigger as they were', () => {
        const h = harness([trigger({ id: 'T', events: events([E.ElapsedTime, 2]), flags: [true, false, true] })]);
        h.runTo(49);
        h.manager.setTriggerEnabled('T', true);
        expect(h.instance('T').timer).toEqual({ start: 0, duration: 30 });
        expect(h.instance('T').disabled).toBe(true);
    });

    test('AC-13 disabling a trigger leaves its timer unchanged', () => {
        const h = harness([trigger({ id: 'T', events: events([E.ElapsedTime, 2]) })]);
        h.runTo(19);
        h.manager.setTriggerEnabled('T', false);
        expect(h.instance('T').timer).toEqual({ start: 0, duration: 30 });
        expect(h.instance('T').disabled).toBe(true);
    });
});

describe('AC-14..AC-17 a variable change re-arms the triggers that read it', () => {
    /** T1, T2, DIS read variable 5 (DIS disabled), T3 reads 6, DONE reads 5 and finishes at tick 0. */
    function variableTriggers(isSet: number, isCleared: number): any[] {
        return [
            trigger({ id: 'T1', events: events([isSet, 5], [E.ElapsedTime, 100]) }),
            trigger({ id: 'T2', events: events([isCleared, 5], [E.ElapsedTime, 100]) }),
            trigger({ id: 'T3', events: events([isSet, 6], [E.ElapsedTime, 100]) }),
            trigger({ id: 'DIS', events: events([isSet, 5], [E.ElapsedTime, 100]), disabled: true }),
            trigger({ id: 'DONE', events: events([isCleared, 5]) }),
        ];
    }

    const starts = (h: Harness) => Object.fromEntries(['T1', 'T2', 'T3', 'DIS', 'DONE'].map((id) => [id, h.instance(id).timer.start]));

    test('AC-14 a global set to a new value re-arms every unfinished trigger with 27/28 on that index, and no other', () => {
        const h = harness(variableTriggers(E.GlobalIsSet, E.GlobalIsCleared));
        h.runTo(39);
        expect(h.instance('DONE').finished).toBe(true);
        h.manager.toggleGlobalVariable(5, true);
        expect(starts(h)).toEqual({ T1: 40, T2: 40, T3: 0, DIS: 40, DONE: 0 });
    });

    test('AC-15 a local set to a new value re-arms every unfinished trigger with 36/37 on that index, and no other', () => {
        const h = harness(variableTriggers(E.LocalIsSet, E.LocalIsCleared));
        h.runTo(39);
        expect(h.instance('DONE').finished).toBe(true);
        h.manager.toggleLocalVariable(5, true);
        expect(starts(h)).toEqual({ T1: 40, T2: 40, T3: 0, DIS: 40, DONE: 0 });
    });

    test('AC-14 a local set does not re-arm a trigger that reads the global with that index', () => {
        const h = harness(variableTriggers(E.GlobalIsSet, E.GlobalIsCleared));
        h.runTo(39);
        h.manager.toggleLocalVariable(5, true);
        expect(starts(h)).toEqual({ T1: 0, T2: 0, T3: 0, DIS: 0, DONE: 0 });
    });

    test('AC-16 an unset global set to false changes nothing: no entry, no re-arm, the hash as it was', () => {
        const h = harness(variableTriggers(E.GlobalIsSet, E.GlobalIsCleared));
        h.runTo(39);
        const before = { hash: h.manager.getHash(), state: h.manager.debugGetState() };
        h.manager.toggleGlobalVariable(5, false);
        expect({ hash: h.manager.getHash(), state: h.manager.debugGetState() }).toEqual(before);
        expect(before.state.globalVariables).toEqual([]);
    });

    test('AC-16 a global set true twice re-arms once; a local seeded true set true changes nothing', () => {
        const locals = new Map([[5, { name: 'Seeded', value: true, clone() { return { ...this }; } }]]);
        const h = harness([...variableTriggers(E.GlobalIsSet, E.GlobalIsCleared), trigger({ id: 'L', events: events([E.LocalIsSet, 5], [E.ElapsedTime, 100]) })], { locals });
        h.runTo(39);
        h.manager.toggleGlobalVariable(5, true);
        h.runTo(44);
        const before = { hash: h.manager.getHash(), state: h.manager.debugGetState() };
        h.manager.toggleGlobalVariable(5, true);
        h.manager.toggleLocalVariable(5, true);
        expect({ hash: h.manager.getHash(), state: h.manager.debugGetState() }).toEqual(before);
        expect(h.instance('T1').timer.start).toBe(40);
        expect(h.instance('L').timer.start).toBe(0);
    });

    test('AC-17 [GlobalIsSet 5, ElapsedTime 10] with global 5 set at tick 40 fires at tick 190, not before', () => {
        const h = harness([trigger({ id: 'T', events: events([E.GlobalIsSet, 5], [E.ElapsedTime, 10]) })]);
        h.runTo(39);
        h.manager.toggleGlobalVariable(5, true);
        h.runTo(189);
        expect(fireTicks(h, 'T')).toEqual([]);
        h.runTo(200);
        expect(fireTicks(h, 'T')).toEqual([190]);
    });
});

describe('AC-18 the event house is the owner from the event first in the INI line', () => {
    test('AC-18 two entry events that hold in one tick: the house of INI event 0 wins', () => {
        const houseA: any = { name: 'A', country: { id: 0 } };
        const houseB: any = { name: 'B', country: { id: 1 } };
        const target = { tag: { id: 'T-tag' } };
        const h = harness([trigger({ id: 'T', events: events([E.EnteredBy, 0], [E.EnteredBy, 1]), repeat: TagRepeatType.Repeat })], {
            players: [houseA, houseB], objects: [target],
        });
        h.emit({ type: EventType.EnterObject, target, source: { owner: houseA, zone: ZoneType.Ground } });
        h.emit({ type: EventType.EnterObject, target, source: { owner: houseB, zone: ZoneType.Ground } });
        h.step();
        expect(fireTicks(h, 'T')).toEqual([0]);
        expect(h.instance('T').eventHouse).toBe(houseA);
    });
});
