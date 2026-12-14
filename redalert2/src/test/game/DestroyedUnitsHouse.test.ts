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
    // TriggerManager hands the trigger's house to init (trigger-houses, row 1.4, SPEC-TRIG-62).
    c.init(game, soviet);
    return c;
}
const kill = (owner: any, unit = true, infantry = false, dontScore = false, attackerInfo?: any) => ({
    type: EventType.ObjectDestroy,
    target: { isUnit: () => unit, isInfantry: () => infantry, rules: { dontScore }, owner },
    attackerInfo,
});

describe('destroyed-units-house', () => {
    test('1.9c AC-1 the condition takes the trigger house, not a parameter', () => {
        const c = build(2);
        expect(c.houseId).toBe(3);
        expect(c.threshold).toBe(2);
    });

    test('1.9c AC-2 false while one unit remains of the count, true at the last', () => {
        const c = build(2);
        expect(c.check({}, [kill(soviet)])).toBe(false);
        expect(c.check({}, [kill(soviet)])).toBe(true);
        expect(c.check({}, [])).toBe(true);
    });

    test('1.9c AC-2 two losses in one event batch count both', () => {
        expect(build(2).check({}, [kill(soviet), kill(soviet)])).toBe(true);
    });

    test('1.9c AC-3 another house, a building and an ownerless object are ignored', () => {
        const c = build(1);
        expect(c.check({}, [kill(allied)])).toBe(false);
        expect(c.check({}, [kill(soviet, false)])).toBe(false);
        expect(c.check({}, [{ type: EventType.ObjectDestroy, target: { isUnit: () => true, owner: undefined } }])).toBe(false);
        expect(c.check({}, [kill(soviet)])).toBe(true);
    });

    // Task destroy-counter-path (1.9e). Retail 0x5F5390 (c:418993-419000) picks RegisterKill(House)
    // 0x703230 (no DontScore gate) when a source house exists and there is no destroyer techno or it
    // is not that house's; otherwise RegisterDestruction(Techno) 0x702D40 (DontScore block).
    test('1.9e AC-2 a DontScore vehicle with no attacker info is not counted (techno path)', () => {
        const c = build(1);
        expect(c.check({}, [kill(soviet, true, false, true)])).toBe(false);
        expect(c.count).toBe(0);
    });

    test('1.9e AC-1 a DontScore vehicle killed on the house path (player, no object) is counted', () => {
        expect(build(1).check({}, [kill(soviet, true, false, true, { player: allied })])).toBe(true);
    });

    test('1.9e AC-1 an attacker object of another house than the attacker player is the house path', () => {
        const attacker = { owner: soviet };
        expect(build(1).check({}, [kill(soviet, true, false, true, { player: allied, obj: attacker })])).toBe(true);
    });

    test('1.9e AC-2 an attacker object owned by the attacker player is the techno path: DontScore vehicle not counted', () => {
        const c = build(1);
        expect(c.check({}, [kill(soviet, true, false, true, { player: soviet, obj: { owner: soviet } })])).toBe(false);
        expect(c.count).toBe(0);
    });

    test('1.9e AC-2 a DontScore infantry killed by its own house techno is not counted', () => {
        const c = build(1);
        expect(c.check({}, [kill(soviet, true, true, true, { player: allied, obj: { owner: allied } })])).toBe(false);
        expect(c.count).toBe(0);
    });

    test('1.9e AC-2 a DontScore infantry with no attacker info is not counted', () => {
        expect(build(1).check({}, [kill(soviet, true, true, true)])).toBe(false);
    });

    test('1.9e AC-1 a DontScore infantry on the house path is counted', () => {
        expect(build(1).check({}, [kill(soviet, true, true, true, { player: allied })])).toBe(true);
    });

    test('1.9e AC-2 an attacker info with no player is the techno path', () => {
        expect(build(1).check({}, [kill(soviet, true, false, true, { obj: { owner: allied } })])).toBe(false);
    });

    // Task destroyer-info-producers (1.9f): the attacker info may name retail's destroyer techno
    // apart from the scorer `obj` (a sub-bullet's parent shooter, a spawned missile).
    test('1.9f AC-11 a DontScore vehicle whose destroyer is owned by the attacker player is not counted', () => {
        const c = build(1);
        expect(c.check({}, [kill(soviet, true, false, true, { player: allied, destroyer: { owner: allied } })])).toBe(false);
        expect(c.count).toBe(0);
    });

    test('1.9f AC-11 the destroyer wins over obj: a destroyer of the attacker house is the techno path', () => {
        const c = build(1);
        expect(c.check({}, [kill(soviet, true, true, true, { player: allied, obj: { owner: soviet }, destroyer: { owner: allied } })])).toBe(false);
        expect(c.count).toBe(0);
    });

    test('a non-DontScore unit counts on the techno path', () => {
        expect(build(1).check({}, [kill(soviet, true, true, false, { player: soviet, obj: { owner: soviet } })])).toBe(true);
    });

    test('1.9c AC-4 the house is among the hash fields', () => {
        const c = build(1);
        const out: number[] = [];
        c.getHashFields(out);
        expect(out).toContain(3);
        expect(Object.keys(c.debugGetFields())).toEqual(['houseId', 'count']);
    });
});
