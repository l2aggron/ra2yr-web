import { beforeEach, describe, expect, test } from 'bun:test';
import { lossGame, type LossGame, type StandIn } from './lossHarness';
import type { Player } from '@/game/Player';
import { IniFile } from '@/data/IniFile';
import { TriggerReader } from '@/data/map/trigger/TriggerReader';
import { TriggerEventType } from '@/data/map/trigger/TriggerEventType';
import { TriggerConditionFactory } from '@/game/trigger/TriggerConditionFactory';
import { EventType } from '@/game/event/EventType';

// Task destroyed-units-house (1.9c, AC-1..AC-4). Retail event 16 (TEventClass::Execute
// 0x71E940 c:657652) tests the TRIGGER's house (a3): its lost-unit counter >= P2. The
// counter (house+21556) is raised for a Unit, an Aircraft and an Infantry
// (RegisterKill 0x702D40 c:636259, 0x703230 c:636404). P1 is 0, so the house is not a parameter.
// Row 1.4b-2c-1 (trigger-house-levels): the event reads that counter of the whole game at every walk
// (Player.getUnitsLost over Vehicle, Infantry and Aircraft, SPEC-TRIG-54), so the tests kill the
// stand-ins through the real Game.destroyObject, which picks the counter path (lossHarness.ts), and
// then walk the condition.

const reader = new TriggerReader();
function mapEvent(value: number): any {
    const section = new IniFile(`[Events]\nTRIG=1,${TriggerEventType.DestroyedUnits},0,${value}\n`).getSection('Events') as any;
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
const count = (c: any) => c.debugGetFields().count;

describe('destroyed-units-house', () => {
    test('1.9c AC-1 the condition takes the trigger house, not a parameter', () => {
        const c = build(2);
        expect(c.houseId).toBe(3);
        expect(c.threshold).toBe(2);
    });

    test('1.9c AC-2 false while one unit remains of the count, true at the last', () => {
        const c = build(2);
        kill('MTNK', g.soviet);
        expect(walk(c)).toBe(false);
        kill('MTNK', g.soviet);
        expect(walk(c)).toBe(true);
        expect(walk(c)).toBe(true);
    });

    test('1.9c AC-2 two losses in one event batch count both', () => {
        const c = build(2);
        kill('MTNK', g.soviet);
        kill('E1', g.soviet);
        expect(walk(c)).toBe(true);
    });

    test('1.9c AC-3 another house, a building and an ownerless object are ignored', () => {
        const c = build(1);
        kill('MTNK', g.allied);
        expect(walk(c)).toBe(false);
        kill('GAPOWR', g.soviet);
        expect(walk(c)).toBe(false);
        // An ownerless destroy event in the walk's list does not count: the event reads the house counter only.
        expect(walk(c, [{ type: EventType.ObjectDestroy, target: { isUnit: () => true, owner: undefined } }])).toBe(false);
        kill('MTNK', g.soviet);
        expect(walk(c)).toBe(true);
    });

    test('1.9c an aircraft loss counts (house+21556 rises for an Aircraft, c:636259)', () => {
        const c = build(1);
        kill('ORCA', g.soviet);
        expect(walk(c)).toBe(true);
    });

    // Task destroy-counter-path (1.9e). Retail 0x5F5390 (c:418993-419000) picks RegisterKill(House)
    // 0x703230 (no DontScore gate) when a source house exists and there is no destroyer techno or it
    // is not that house's; otherwise RegisterDestruction(Techno) 0x702D40 (DontScore block).
    test('1.9e AC-2 a DontScore vehicle with no attacker info is not counted (techno path)', () => {
        const c = build(1);
        kill('V3ROCKET', g.soviet);
        expect(walk(c)).toBe(false);
        expect(count(c)).toBe(0);
    });

    test('1.9e AC-1 a DontScore vehicle killed on the house path (player, no object) is counted', () => {
        const c = build(1);
        kill('V3ROCKET', g.soviet, { player: g.allied });
        expect(walk(c)).toBe(true);
    });

    test('1.9e AC-1 an attacker object of another house than the attacker player is the house path', () => {
        const c = build(1);
        kill('V3ROCKET', g.soviet, { player: g.allied, obj: techno(g.soviet) });
        expect(walk(c)).toBe(true);
    });

    test('1.9e AC-2 an attacker object owned by the attacker player is the techno path: DontScore vehicle not counted', () => {
        const c = build(1);
        kill('V3ROCKET', g.soviet, { player: g.soviet, obj: techno(g.soviet) });
        expect(walk(c)).toBe(false);
        expect(count(c)).toBe(0);
    });

    test('1.9e AC-2 a DontScore infantry killed by its own house techno is not counted', () => {
        const c = build(1);
        kill('DSINF', g.soviet, { player: g.allied, obj: techno(g.allied) });
        expect(walk(c)).toBe(false);
        expect(count(c)).toBe(0);
    });

    test('1.9e AC-2 a DontScore infantry with no attacker info is not counted', () => {
        const c = build(1);
        kill('DSINF', g.soviet);
        expect(walk(c)).toBe(false);
    });

    test('1.9e AC-1 a DontScore infantry on the house path is counted', () => {
        const c = build(1);
        kill('DSINF', g.soviet, { player: g.allied });
        expect(walk(c)).toBe(true);
    });

    test('1.9e AC-2 an attacker info with no player is the techno path', () => {
        const c = build(1);
        kill('V3ROCKET', g.soviet, { obj: techno(g.allied) });
        expect(walk(c)).toBe(false);
    });

    // Task destroyer-info-producers (1.9f): the attacker info may name retail's destroyer techno
    // apart from the scorer `obj` (a sub-bullet's parent shooter, a spawned missile).
    test('1.9f AC-11 a DontScore vehicle whose destroyer is owned by the attacker player is not counted', () => {
        const c = build(1);
        kill('V3ROCKET', g.soviet, { player: g.allied, destroyer: techno(g.allied) });
        expect(walk(c)).toBe(false);
        expect(count(c)).toBe(0);
    });

    test('1.9f AC-11 the destroyer wins over obj: a destroyer of the attacker house is the techno path', () => {
        const c = build(1);
        kill('DSINF', g.soviet, { player: g.allied, obj: techno(g.soviet), destroyer: techno(g.allied) });
        expect(walk(c)).toBe(false);
        expect(count(c)).toBe(0);
    });

    test('a non-DontScore unit counts on the techno path', () => {
        const c = build(1);
        kill('E1', g.soviet, { player: g.soviet, obj: techno(g.soviet) });
        expect(walk(c)).toBe(true);
    });

    test('1.9c AC-4 the house is among the hash fields', () => {
        const c = build(1);
        const out: number[] = [];
        c.getHashFields(out);
        expect(out).toContain(3);
        expect(Object.keys(c.debugGetFields())).toEqual(['houseId', 'count']);
    });
});
