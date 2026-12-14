import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { TriggerReader } from '@/data/map/trigger/TriggerReader';
import { TriggerEventType } from '@/data/map/trigger/TriggerEventType';
import { TriggerConditionFactory } from '@/game/trigger/TriggerConditionFactory';
import { EventType } from '@/game/event/EventType';

// Task destroyed-units-house (1.9c, AC-1..AC-4). Retail event 16 (TEventClass::Execute
// 0x71E940 c:657652) tests the TRIGGER's house (a3): its lost-unit counter >= P2. The
// counter (house+21556) is raised for a Unit, an Aircraft and an Infantry
// (RegisterKill 0x702D40 c:636259, 0x703230 c:636404). P1 is 0, so the house is not a parameter.

const reader = new TriggerReader();
function mapEvent(value: number): any {
    const section = new IniFile(`[Events]\nTRIG=1,${TriggerEventType.DestroyedUnits},0,${value}\n`).getSection('Events') as any;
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
const kill = (owner: any, unit = true, infantry = false, dontScore = false) => ({
    type: EventType.ObjectDestroy,
    target: { isUnit: () => unit, isInfantry: () => infantry, rules: { dontScore }, owner },
});

describe('destroyed-units-house', () => {
    test('AC-1 the condition takes the trigger house, not a parameter', () => {
        const c = build(2);
        expect(c.houseId).toBe(3);
        expect(c.threshold).toBe(2);
    });

    test('AC-2 false while one unit remains of the count, true at the last', () => {
        const c = build(2);
        expect(c.check({}, [kill(soviet)])).toBe(false);
        expect(c.check({}, [kill(soviet)])).toBe(true);
        expect(c.check({}, [])).toBe(true);
    });

    test('AC-2 two losses in one event batch count both', () => {
        expect(build(2).check({}, [kill(soviet), kill(soviet)])).toBe(true);
    });

    test('AC-3 another house, a building and an ownerless object are ignored', () => {
        const c = build(1);
        expect(c.check({}, [kill(allied)])).toBe(false);
        expect(c.check({}, [kill(soviet, false)])).toBe(false);
        expect(c.check({}, [{ type: EventType.ObjectDestroy, target: { isUnit: () => true, owner: undefined } }])).toBe(false);
        expect(c.check({}, [kill(soviet)])).toBe(true);
    });

    // RegisterKill 0x702D40 raises +21556 only inside `if (!type+3231)` (DontScore,
    // c:636172-636301); the infantry copy 0x703230 (c:636404) has no such gate.
    test('a DontScore vehicle or aircraft (V3ROCKET, DMISL, CMISL) is not counted', () => {
        const c = build(1);
        expect(c.check({}, [kill(soviet, true, false, true)])).toBe(false);
        expect(c.count).toBe(0);
    });

    test('a DontScore infantry is counted', () => {
        expect(build(1).check({}, [kill(soviet, true, true, true)])).toBe(true);
    });

    test('AC-4 the house is among the hash fields', () => {
        const c = build(1);
        const out: number[] = [];
        c.getHashFields(out);
        expect(out).toContain(3);
        expect(Object.keys(c.debugGetFields())).toEqual(['houseId', 'count']);
    });
});
