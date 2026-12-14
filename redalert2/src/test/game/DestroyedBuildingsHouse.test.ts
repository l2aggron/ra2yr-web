import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { TriggerReader } from '@/data/map/trigger/TriggerReader';
import { TriggerEventType } from '@/data/map/trigger/TriggerEventType';
import { TriggerConditionFactory } from '@/game/trigger/TriggerConditionFactory';
import { EventType } from '@/game/event/EventType';

// Task destroyed-buildings-house (1.9d, AC-1..AC-4). Retail event 15 (TEventClass::Execute
// 0x71E940 c:657648) tests the TRIGGER's house (a3): its lost-building counter (house+21640) >= P2.
// TechnoClass::RegisterKill 0x702D40 raises it in its building case (c:636272-636281), inside the
// `if (!type+3231)` DontScore block (c:636172-636301), for a type that is not Insignificant (type+562).

const reader = new TriggerReader();
function mapEvent(value: number): any {
    const section = new IniFile(`[Events]\nTRIG=1,${TriggerEventType.DestroyedBuildings},0,${value}\n`).getSection('Events') as any;
    return (reader as any).readEvents(section).events.get('TRIG')[0];
}

const soviet: any = { country: { id: 3, name: 'Soviet' } };
const allied: any = { country: { id: 4, name: 'Americans' } };
const game: any = { getAllPlayers: () => [allied, soviet] };
const trigger = { id: 'TRIG', name: 'T', houseName: 'Soviet' };

function build(threshold: number): any {
    const c: any = new TriggerConditionFactory().create(mapEvent(threshold), trigger);
    c.init(game);
    return c;
}
const kill = (owner: any, building = true, insignificant = false, dontScore = false) => ({
    type: EventType.ObjectDestroy,
    target: { isBuilding: () => building, rules: { insignificant, dontScore }, owner },
});

describe('destroyed-buildings-house', () => {
    test('AC-1 the condition takes the trigger house, not a parameter', () => {
        const c = build(2);
        expect(c.houseId).toBe(3);
        expect(c.threshold).toBe(2);
    });

    test('AC-2 false below the threshold, true at it', () => {
        const c = build(2);
        expect(c.check({}, [kill(soviet)])).toBe(false);
        expect(c.check({}, [kill(soviet)])).toBe(true);
        expect(c.check({}, [])).toBe(true);
    });

    test('AC-2 two losses in one event batch count both', () => {
        expect(build(2).check({}, [kill(soviet), kill(soviet)])).toBe(true);
    });

    test('AC-3 another house, a unit and an ownerless object are ignored', () => {
        const c = build(1);
        expect(c.check({}, [kill(allied)])).toBe(false);
        expect(c.check({}, [kill(soviet, false)])).toBe(false);
        expect(c.check({}, [{ type: EventType.ObjectDestroy, target: { isBuilding: () => true, rules: {}, owner: undefined } }])).toBe(false);
        expect(c.check({}, [kill(soviet)])).toBe(true);
    });

    test('an Insignificant building is not counted (type+562)', () => {
        const c = build(1);
        expect(c.check({}, [kill(soviet, true, true)])).toBe(false);
        expect(c.count).toBe(0);
    });

    test('a DontScore building is not counted (type+3231 block)', () => {
        const c = build(1);
        expect(c.check({}, [kill(soviet, true, false, true)])).toBe(false);
        expect(c.count).toBe(0);
    });

    test('AC-4 the house is among the hash fields', () => {
        const c = build(1);
        const out: number[] = [];
        c.getHashFields(out);
        expect(out).toContain(3);
        expect(Object.keys(c.debugGetFields())).toEqual(['houseId', 'count']);
    });
});
