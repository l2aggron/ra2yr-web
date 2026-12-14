import { beforeEach, describe, expect, test } from 'bun:test';
import { lossGame, type LossGame, type StandIn } from './lossHarness';
import type { Player } from '@/game/Player';
import { IniFile } from '@/data/IniFile';
import { TriggerReader } from '@/data/map/trigger/TriggerReader';
import { TriggerEventType } from '@/data/map/trigger/TriggerEventType';
import { TriggerConditionFactory } from '@/game/trigger/TriggerConditionFactory';
import { EventType } from '@/game/event/EventType';

// Task destroyed-buildings-house (1.9d, AC-1..AC-4). Retail event 15 (TEventClass::Execute
// 0x71E940 c:657648) tests the TRIGGER's house (a3): its lost-building counter (house+21640) >= P2.
// TechnoClass::RegisterKill 0x702D40 raises it in its building case (c:636272-636281), inside the
// `if (!type+3231)` DontScore block (c:636172-636301), for a type that is not Insignificant (type+562).
// Row 1.4b-2c-1 (trigger-house-levels): the event reads that counter of the whole game at every walk
// (Player.getUnitsLost(Building), SPEC-TRIG-54), so the tests kill the stand-ins through the real
// Game.destroyObject, which picks the counter path (lossHarness.ts), and then walk the condition.

const reader = new TriggerReader();
function mapEvent(value: number): any {
    const section = new IniFile(`[Events]\nTRIG=1,${TriggerEventType.DestroyedBuildings},0,${value}\n`).getSection('Events') as any;
    return (reader as any).readEvents(section).events.get('TRIG')[0];
}

let g: LossGame;
beforeEach(() => {
    g = lossGame();
});
const trigger = { id: 'TRIG', name: 'T', houseName: 'Soviet' };

function build(threshold: number): any {
    const c: any = new TriggerConditionFactory().create(mapEvent(threshold), trigger);
    // TriggerManager hands the trigger's house to init (trigger-houses, row 1.4, SPEC-TRIG-62).
    c.init({ getAllPlayers: () => [g.allied, g.soviet] }, g.soviet);
    return c;
}
/** Kills a new stand-in `name` of `owner` through Game.destroyObject with `attackerInfo` (no attacker: undefined). */
const kill = (name: StandIn, owner: Player, attackerInfo?: any) => g.game.destroyObject(g.spawn(name, owner), attackerInfo);
/** A techno of `owner` on the map, to stand as the attacker object or the destroyer. */
const techno = (owner: Player) => g.spawn('MTNK', owner);
const walk = (c: any, events: any[] = []) => c.check({}, events);

describe('destroyed-buildings-house', () => {
    test('1.9d AC-1 the condition takes the trigger house, not a parameter', () => {
        const c = build(2);
        expect(c.houseId).toBe(3);
        expect(c.threshold).toBe(2);
    });

    test('1.9d AC-2 false below the threshold, true at it', () => {
        const c = build(2);
        kill('GAPOWR', g.soviet);
        expect(walk(c)).toBe(false);
        kill('GAPOWR', g.soviet);
        expect(walk(c)).toBe(true);
        expect(walk(c)).toBe(true);
    });

    test('1.9d AC-2 two losses in one event batch count both', () => {
        const c = build(2);
        kill('GAPOWR', g.soviet);
        kill('GAPOWR', g.soviet);
        expect(walk(c)).toBe(true);
    });

    test('1.9d AC-3 another house, a unit and an ownerless object are ignored', () => {
        const c = build(1);
        kill('GAPOWR', g.allied);
        expect(walk(c)).toBe(false);
        kill('MTNK', g.soviet);
        expect(walk(c)).toBe(false);
        // An ownerless destroy event in the walk's list does not count: the event reads the house counter only.
        expect(walk(c, [{ type: EventType.ObjectDestroy, target: { isBuilding: () => true, rules: {}, owner: undefined } }])).toBe(false);
        kill('GAPOWR', g.soviet);
        expect(walk(c)).toBe(true);
    });

    test('an Insignificant building is not counted (type+562)', () => {
        const c = build(1);
        kill('GAWALL', g.soviet);
        expect(walk(c)).toBe(false);
        expect(c.debugGetFields().count).toBe(0);
    });

    // Task destroy-counter-path (1.9e): 0x5F5390 (c:418993-419000) picks the counter path per event.
    test('1.9e AC-4 a DontScore building on the techno path is not counted (type+3231 block)', () => {
        const c = build(1);
        kill('DSBLDG', g.soviet);
        expect(walk(c)).toBe(false);
        kill('DSBLDG', g.soviet, { player: g.soviet, obj: techno(g.soviet) });
        expect(walk(c)).toBe(false);
        expect(c.debugGetFields().count).toBe(0);
    });

    test('1.9e AC-3 a DontScore building on the house path is counted (RegisterKill 0x703230, c:636417-636422)', () => {
        const c = build(1);
        kill('DSBLDG', g.soviet, { player: g.allied });
        expect(walk(c)).toBe(true);
    });

    test('1.9e AC-3 an attacker object of another house than the attacker player is the house path', () => {
        const c = build(1);
        kill('DSBLDG', g.soviet, { player: g.allied, obj: techno(g.soviet) });
        expect(walk(c)).toBe(true);
    });

    // Task destroyer-info-producers (1.9f): the destroyer techno decides the path where it is named.
    test('1.9f AC-12 a DontScore building whose destroyer is owned by the attacker player is not counted', () => {
        const c = build(1);
        kill('DSBLDG', g.soviet, { player: g.allied, destroyer: techno(g.allied) });
        expect(walk(c)).toBe(false);
        expect(c.debugGetFields().count).toBe(0);
    });

    test('1.9e AC-5 an Insignificant building is not counted on the house path either', () => {
        const c = build(1);
        kill('DSWALL', g.soviet, { player: g.allied });
        expect(walk(c)).toBe(false);
        kill('GAWALL', g.soviet, { player: g.allied });
        expect(walk(c)).toBe(false);
        expect(c.debugGetFields().count).toBe(0);
    });

    test('1.9d AC-4 the house is among the hash fields', () => {
        const c = build(1);
        const out: number[] = [];
        c.getHashFields(out);
        expect(out).toContain(3);
        expect(Object.keys(c.debugGetFields())).toEqual(['houseId', 'count']);
    });
});
