// yr-port row 1.4b-2b-2a trigger-cell-raise, AC-1..AC-23: the cell tags come alive. `[CellTags]` keeps the tag id as
// the string of the line (retail looks the tag up by name, TagTypeClass::FindOrCreate c:145575), each cell counts in
// its tag's InstanceCount, and the entry of a ground object into a cell raises the retail kinds in the retail order
// of FootClass::UpdatePosition 0x4D85D0 (c:180429-180482, a4 == 2): cell 1, 59, [53, 54]; row 25; column 26; then
// the object's own tag 34 (0x6F5090, c:626965-626967). A raise with a cell detaches that cell (0x485250(0),
// asm:1279353-1279367). HasOccured 0x71E940 for 34/53/54 (c:657575-657634), the stored house of the entry kinds
// (c:657568, c:664630-664631), and event 2, which no raise site holds.
// Spec: kflow/specs/triggers.md SPEC-TRIG-112..-115.
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { CellTagsReader } from '@/data/map/tag/CellTagsReader';
import { TriggerEventType as E } from '@/data/map/trigger/TriggerEventType';
import { TagRepeatType } from '@/data/map/tag/TagRepeatType';
import { EnterTileEvent } from '@/game/event/EnterTileEvent';
import { EventType } from '@/game/event/EventType';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { ObjectType } from '@/engine/type/ObjectType';
import { Vector3 } from '@/game/math/Vector3';
import { GameMap } from '@/game/GameMap';
import { ATTACH_HOUSE, eventAttach } from '@/game/trigger/triggerRaise';
import { TriggerConditionFactory } from '@/game/trigger/TriggerConditionFactory';
import { cell, events, fireTicks, grid, harness, spyChecks, tag, trigger, type Harness, type HarnessOptions } from './triggerHarness';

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

/** A ground vehicle of `owner`, off any bridge, alive; `tagId` gives it a tag of its map line. */
function unit(owner: any, tagId?: string, extra: Record<string, unknown> = {}): any {
    return {
        name: 'unit', owner, zone: ZoneType.Ground, onBridge: false, isDestroyed: false,
        tag: tagId === undefined ? undefined : { id: tagId },
        isInfantry: () => false, isTechno: () => true, isVehicle: () => true,
        rules: { type: ObjectType.Vehicle, index: 3, agent: false },
        position: { worldPosition: new Vector3(0, 0, 0) },
        ...extra,
    };
}

/** An infantryman with `Agent=yes` (rules index `index`), disguised as `disguise` when given. */
function spy(owner: any, disguise?: { owner?: any; rules?: any }, index = 7): any {
    return unit(owner, undefined, {
        isInfantry: () => true, isVehicle: () => false,
        rules: { type: ObjectType.Infantry, index, agent: true },
        disguiseTrait: { getDisguise: () => disguise },
    });
}

/** A `[CellTags]` line: `tagId` on the cell at (x, y). */
const on = (tagId: string, x: number, y: number) => ({ tagId, coords: { x, y } });

/** The cell at (x, y) of the harness's map. */
const at = (h: Harness, x: number, y: number) => h.context.map.tiles.getByMapCoords(x, y);

/** The object enters the cell, as MoveTrait sends it (EnterTileEvent(tile, object)). */
function enter(h: Harness, obj: any, x: number, y: number): void {
    const tile = at(h, x, y);
    obj.tile = tile;
    h.emit(new EnterTileEvent(tile, obj));
}

/** Records [tag id, kind, object, cell] for every raise, logic ones included, and lets each one run. */
function spyRaises(h: Harness): Array<[string, number, any, any]> {
    const seen: Array<[string, number, any, any]> = [];
    const raise = h.manager.raiseEvent.bind(h.manager);
    h.manager.raiseEvent = (t: any, kind: number, raiseEvents: any[], context: any, object?: any, raiseCell?: any) => {
        seen.push([t.tag.id, kind, object, raiseCell]);
        return raise(t, kind, raiseEvents, context, object, raiseCell);
    };
    return seen;
}

const pairs = (seen: Array<[string, number, any, any]>) => seen.map(([id, kind]) => [id, kind]);
const tagOf = (h: Harness, tagId: string) => h.manager.tags.find((t: any) => t.tag.id === tagId);

/** A Persistent tag `<id>-tag` whose one trigger holds event 0 (never true): every raise on it is seen, none fires. */
const watcher = (id: string) => trigger({ id, events: events([E.NoEvent, 0]), repeat: TagRepeatType.Repeat });

/** A Persistent tag with one trigger of `kind`, value `value`. */
const persistent = (id: string, kind: number, value = -1) => trigger({ id, events: events([kind, value]), repeat: TagRepeatType.Repeat });

function make(triggers: any[], opts: HarnessOptions): { h: Harness; seen: Array<[string, number, any, any]> } {
    const h = harness(triggers, { players: [houseA, houseB], cells: grid(12), ...opts });
    return { h, seen: spyRaises(h) };
}

describe('AC-1, AC-2 the cell tags: string ids and InstanceCount (SPEC-TRIG-112)', () => {
    test('1.4b-2b-2a AC-1 the reader keeps the tag id of a [CellTags] line as its string', () => {
        const section = new IniFile('[CellTags]\n1000123=01000123\n').getSection('CellTags') as any;
        expect(new CellTagsReader().read(section, 4)).toEqual([{ tagId: '01000123', coords: { x: 123, y: 1000 } }]);
    });

    test('1.4b-2b-2a AC-2 each [CellTags] cell counts in its tag\'s InstanceCount, after the objects, in [CellTags] order', () => {
        const obj = unit(houseA, 'C-tag');
        const { h } = make([watcher('C')], { objects: [obj], cellTags: [on('C-tag', 4, 2), on('C-tag', 1, 6)] });
        expect(tagOf(h, 'C-tag').instanceCount).toBe(3);
        expect([...tagOf(h, 'C-tag').attached]).toEqual([obj, at(h, 4, 2), at(h, 1, 6)]);
    });
});

describe('AC-3..AC-9 the raises of the entered cell and the cell detach (SPEC-TRIG-112, -113)', () => {
    test('1.4b-2b-2a AC-3 a ground object entering a tagged cell raises 1 then 59 on the cell tag, with itself as the raise object', () => {
        const mover = unit(houseB);
        const { h, seen } = make([watcher('W')], { cellTags: [on('W-tag', 4, 2)] });
        enter(h, mover, 4, 2);
        h.step();
        expect(seen.map(([id, kind, object, raiseCell]) => [id, kind, object, raiseCell])).toEqual([
            ['W-tag', 1, mover, at(h, 4, 2)],
            ['W-tag', 59, mover, at(h, 4, 2)],
        ]);
    });

    test('1.4b-2b-2a AC-4 an infantryman with Agent=yes raises 53 then 54 after 59; one without raises neither', () => {
        const { h, seen } = make([watcher('W')], { cellTags: [on('W-tag', 4, 2)] });
        enter(h, spy(houseB), 4, 2);
        h.step();
        expect(pairs(seen)).toEqual([['W-tag', 1], ['W-tag', 59], ['W-tag', 53], ['W-tag', 54]]);
        seen.length = 0;
        const plain = spy(houseB);
        plain.rules = { ...plain.rules, agent: false };
        enter(h, plain, 4, 2);
        h.step();
        expect(pairs(seen)).toEqual([['W-tag', 1], ['W-tag', 59]]);
    });

    test('1.4b-2b-2a AC-5 a cell with a bridge raises none of 1, 59, 53, 54 for an object under the bridge, and all four for one on it', () => {
        const cells = grid(12).map((c) => (c.rx === 4 && c.ry === 2 ? cell(4, 2, { onBridgeLandType: 1 }) : c));
        const { h, seen } = make([watcher('W')], { cells, cellTags: [on('W-tag', 4, 2)] });
        enter(h, spy(houseB), 4, 2);
        h.step();
        expect(pairs(seen)).toEqual([]);
        const onBridge = spy(houseB);
        onBridge.onBridge = true;
        enter(h, onBridge, 4, 2);
        h.step();
        expect(pairs(seen)).toEqual([['W-tag', 1], ['W-tag', 59], ['W-tag', 53], ['W-tag', 54]]);
    });

    test('1.4b-2b-2a AC-6 an object in the air raises no kind for its entry', () => {
        // A tagged cell, a row tag on its row and a tag of the object's own: a ground entry would raise 1, 59, 25, 34.
        const triggers = [watcher('W'), persistent('ROW', E.CrossesHorizontalLine), watcher('OBJ')];
        const cellTags = [on('W-tag', 4, 2), on('ROW-tag', 6, 2)];
        const walker = unit(houseB, 'OBJ-tag');
        const ground = make(triggers, { objects: [walker], cellTags });
        enter(ground.h, walker, 4, 2);
        ground.h.step();
        expect(pairs(ground.seen)).toEqual([['W-tag', 1], ['W-tag', 59], ['ROW-tag', 25], ['OBJ-tag', 34]]);
        const flyer = unit(houseB, 'OBJ-tag', { zone: ZoneType.Air });
        const air = make(triggers, { objects: [flyer], cellTags });
        enter(air.h, flyer, 4, 2);
        air.h.step();
        expect(pairs(air.seen)).toEqual([]);
    });

    test('1.4b-2b-2a AC-7 the raise of 1 detaches the entered cell, and 59 still walks the tag the cell held: a SemiPersistent tag on two cells, chain [1],[59], fires at 59', () => {
        const chain = tag('S-tag', TagRepeatType.OnceAll, 'A');
        const b = trigger({ id: 'B', events: events([59, -1]), tag: chain });
        const a = trigger({ id: 'A', events: events([E.EnteredBy, -1]), tag: chain, attached: b });
        const { h, seen } = make([a, b], { tags: [chain], cellTags: [on('S-tag', 4, 2), on('S-tag', 6, 6)] });
        enter(h, unit(houseB), 4, 2);
        h.step();
        expect(pairs(seen)).toEqual([['S-tag', 1], ['S-tag', 59]]);
        expect(h.fired).toEqual([['B', 0]]);
        expect([...tagOf(h, 'S-tag').attached]).toEqual([at(h, 6, 6)]);
    });

    test('1.4b-2b-2a AC-8 a Volatile cell tag that fires in a raise of 1 detaches the entered cell', () => {
        const { h } = make([trigger({ id: 'V', events: events([E.EnteredBy, -1]) })], { cellTags: [on('V-tag', 4, 2), on('V-tag', 6, 6)] });
        expect(tagOf(h, 'V-tag').instanceCount).toBe(2);
        enter(h, unit(houseB), 4, 2);
        h.step();
        expect(fireTicks(h, 'V')).toEqual([0]);
        expect(tagOf(h, 'V-tag').instanceCount).toBe(1);
        expect([...tagOf(h, 'V-tag').attached]).toEqual([at(h, 6, 6)]);
    });

    test('1.4b-2b-2a AC-9 a line raise that fires detaches the mover\'s cell, which drops the tag it holds', () => {
        // L (Volatile, [25]) on (5, 3) flags row 3; X (a watcher) is held by the mover's cell (2, 3) and by (7, 7).
        const { h } = make([trigger({ id: 'L', events: events([E.CrossesHorizontalLine, -1]) }), watcher('X')], {
            mapSize: { width: 5, height: 5 }, cellTags: [on('L-tag', 5, 3), on('X-tag', 2, 3), on('X-tag', 7, 7)],
        });
        enter(h, unit(houseB), 2, 3);
        h.step();
        expect(fireTicks(h, 'L')).toEqual([0]);
        expect([...tagOf(h, 'X-tag').attached]).toEqual([at(h, 7, 7)]);
        expect(tagOf(h, 'X-tag').instanceCount).toBe(1);
        // The cell that held L keeps it: the detach takes the raise cell, not the cell of the raised tag.
        expect([...tagOf(h, 'L-tag').attached]).toEqual([at(h, 5, 3)]);
    });
});

describe('AC-10..AC-14 the line raises (SPEC-TRIG-114)', () => {
    test('1.4b-2b-2a AC-10 an entry into a flagged row raises 25 on each tagged cell of that row whose chain has 25, in rising x', () => {
        const { h, seen } = make([persistent('R6', E.CrossesHorizontalLine), persistent('R2', E.CrossesHorizontalLine), watcher('N'), persistent('R4', E.CrossesHorizontalLine)], {
            mapSize: { width: 5, height: 5 },
            cellTags: [on('R6-tag', 6, 3), on('R2-tag', 2, 3), on('N-tag', 5, 3), on('R4-tag', 4, 3)],
        });
        enter(h, unit(houseB), 8, 3);
        h.step();
        expect(pairs(seen)).toEqual([['R2-tag', 25], ['R4-tag', 25], ['R6-tag', 25]]);
        seen.length = 0;
        enter(h, unit(houseB), 8, 4);
        h.step();
        expect(pairs(seen)).toEqual([]);
    });

    test('1.4b-2b-2a AC-11 the row scan covers x = 1 .. Size.W + Size.H - 1 (MapClass+0x124 from 0x565C10)', () => {
        expect((GameMap.prototype as any).getLineScanRect.call({ mapFile: { fullSize: { x: 0, y: 0, width: 3, height: 2 } } }))
            .toEqual({ x: 1, y: 1, width: 4, height: 4 });
        // Size 3 x 2: x = 1 .. 4. Cells at x = 0 and x = 5 are outside the scan.
        const { h, seen } = make([persistent('R0', E.CrossesHorizontalLine), persistent('R2', E.CrossesHorizontalLine), persistent('R5', E.CrossesHorizontalLine)], {
            mapSize: { width: 3, height: 2 },
            cellTags: [on('R0-tag', 0, 1), on('R2-tag', 2, 1), on('R5-tag', 5, 1)],
        });
        enter(h, unit(houseB), 3, 1);
        h.step();
        expect(pairs(seen)).toEqual([['R2-tag', 25]]);
    });

    test('1.4b-2b-2a AC-12 an entry into a flagged column raises 26 on each tagged cell of that column whose chain has 26, in rising y', () => {
        const { h, seen } = make([persistent('C5', E.CrossesVerticalLine), persistent('C2', E.CrossesVerticalLine)], {
            mapSize: { width: 5, height: 5 }, cellTags: [on('C5-tag', 4, 5), on('C2-tag', 4, 2)],
        });
        enter(h, unit(houseB), 4, 3);
        h.step();
        expect(pairs(seen)).toEqual([['C2-tag', 26], ['C5-tag', 26]]);
    });

    test('1.4b-2b-2a AC-13 a tag with both 25 and 26 flags its row only', () => {
        const both = trigger({ id: 'BOTH', events: events([E.CrossesHorizontalLine, -1], [E.CrossesVerticalLine, -1]), repeat: TagRepeatType.Repeat });
        const { h, seen } = make([both], { mapSize: { width: 5, height: 5 }, cellTags: [on('BOTH-tag', 4, 4)] });
        enter(h, unit(houseB), 4, 2);
        h.step();
        expect(pairs(seen)).toEqual([]);
        enter(h, unit(houseB), 2, 4);
        h.step();
        expect(pairs(seen)).toEqual([['BOTH-tag', 25]]);
    });

    test('1.4b-2b-2a AC-14 in a flagged row the column test reads the flag of the row\'s last scanned cell (asm:377074, asm:377103-377106)', () => {
        // Size 3 x 3: the scan is x, y = 1 .. 5, so the last cell of row 2 is (5, 2).
        const opts = (cellTags: any[]) => ({ mapSize: { width: 3, height: 3 }, cellTags });
        const triggers = [persistent('R', E.CrossesHorizontalLine), persistent('C3', E.CrossesVerticalLine), persistent('C5', E.CrossesVerticalLine)];
        // Column 3 is flagged (the entered cell's own flag), column 5 is not: no 26.
        const first = make(triggers, opts([on('R-tag', 2, 2), on('C3-tag', 3, 4)]));
        enter(first.h, unit(houseB), 3, 2);
        first.h.step();
        expect(pairs(first.seen)).toEqual([['R-tag', 25]]);
        // Column 5 flagged too, so (5, 2) carries the column flag: column 3, the entered column, is scanned.
        const second = make(triggers, opts([on('R-tag', 2, 2), on('C3-tag', 3, 4), on('C5-tag', 5, 4)]));
        enter(second.h, unit(houseB), 3, 2);
        second.h.step();
        expect(pairs(second.seen)).toEqual([['R-tag', 25], ['C3-tag', 26]]);
    });
});

describe('AC-15..AC-19 the object\'s own 34 and the HasOccured of 34, 53, 54, 59 (SPEC-TRIG-113, -115)', () => {
    test('1.4b-2b-2a AC-15 a tagged object raises 34 on its own tag after the cell and line raises of the entry', () => {
        const mover = unit(houseB, 'OBJ-tag');
        const { h, seen } = make([watcher('CELL'), persistent('ROW', E.CrossesHorizontalLine), watcher('OBJ')], {
            objects: [mover], mapSize: { width: 5, height: 5 }, cellTags: [on('CELL-tag', 3, 3), on('ROW-tag', 6, 3)],
        });
        enter(h, mover, 3, 3);
        h.step();
        expect(pairs(seen)).toEqual([['CELL-tag', 1], ['CELL-tag', 59], ['ROW-tag', 25], ['OBJ-tag', 34]]);
    });

    test('1.4b-2b-2a AC-16 event 34 holds while the object lies within 1280 leptons of the waypoint (RoundToInt), for an object of any house', () => {
        // Waypoint 7 at cell (10, 10): its centre is (2688, 0, 2688) in the port's world coordinates.
        const near = (dx: number, owner: any) => {
            const mover = unit(owner, 'N-tag', { position: { worldPosition: new Vector3(2688 + dx, 0, 2688) } });
            const { h } = make([trigger({ id: 'N', events: events([E.ComesNearWaypoint, 7]), repeat: TagRepeatType.Repeat })], {
                objects: [mover], waypoints: { 7: cell(10, 10) },
            });
            enter(h, mover, 1, 1);
            h.step();
            return fireTicks(h, 'N').length;
        };
        expect(near(1280.4, houseB)).toBe(1);
        expect(near(1280.6, houseB)).toBe(0);
        expect(near(-900, houseA)).toBe(1);
    });

    test('1.4b-2b-2a AC-17 event 53 holds only when the spy\'s disguise house, or its own when undisguised, is the first house of the value', () => {
        const fires = (agent: any) => {
            // Volatile: on a Persistent tag the latched 53 would hold again, by its mask bit, in the raise of 54.
            const { h } = make([trigger({ id: 'S', events: events([E.SpyEnteringAsHouse, 1]) })], { cellTags: [on('S-tag', 4, 2)] });
            enter(h, agent, 4, 2);
            h.step();
            return fireTicks(h, 'S').length;
        };
        expect(fires(spy(houseA, { owner: houseB }))).toBe(1);
        expect(fires(spy(houseB, { owner: houseA }))).toBe(0);
        expect(fires(spy(houseB))).toBe(1);
        expect(fires(spy(houseA))).toBe(0);
    });

    test('1.4b-2b-2a AC-18 event 54 holds only when the spy\'s disguise type is an infantry type whose index is the value', () => {
        const fires = (agent: any) => {
            const { h } = make([persistent('S', E.SpyEnteringAsInfantry, 4)], { cellTags: [on('S-tag', 4, 2)] });
            enter(h, agent, 4, 2);
            h.step();
            return fireTicks(h, 'S').length;
        };
        expect(fires(spy(houseA, { owner: houseB, rules: { type: ObjectType.Infantry, index: 4 } }))).toBe(1);
        expect(fires(spy(houseA, { owner: houseB, rules: { type: ObjectType.Vehicle, index: 4 } }))).toBe(0);
        expect(fires(spy(houseA, { owner: houseB, rules: { type: ObjectType.Infantry, index: 5 } }))).toBe(0);
        expect(fires(spy(houseA, undefined, 4))).toBe(1);
    });

    test('1.4b-2b-2a AC-19 event 59 applies the house test of event 1', () => {
        const fires = (owner: any) => {
            const { h } = make([persistent('F', 59, 1)], { cellTags: [on('F-tag', 4, 2)] });
            enter(h, unit(owner), 4, 2);
            h.step();
            return fireTicks(h, 'F').length;
        };
        expect(fires(houseB)).toBe(1);
        expect(fires(houseA)).toBe(0);
    });
});

describe('AC-20..AC-23 the stored house, event 2, and the deferred kinds', () => {
    for (const [kind, name, x, y, ex, ey] of [[E.CrossesHorizontalLine, '25', 2, 3, 6, 3], [E.CrossesVerticalLine, '26', 3, 2, 3, 6]] as const) {
        test(`1.4b-2b-2a AC-20 an event ${name} that holds by its mask bit gives the house it stored when its check last held`, () => {
            // Persistent [kind, 13 v2]: the first crossing (house B) latches the line event; the second (house A) holds it by
            // the bit, with no check, so the stored house stays B; 13 expires at tick 30 and the trigger fires with B.
            const t = trigger({ id: 'T', events: events([kind, -1], [E.ElapsedTime, 2]), repeat: TagRepeatType.Repeat });
            const { h } = make([t], { mapSize: { width: 5, height: 5 }, cellTags: [on('T-tag', x, y)] });
            enter(h, unit(houseB), ex, ey);
            h.step();
            expect(h.instance('T').eventHouse).toBe(houseB);
            enter(h, unit(houseA), ex, ey);
            h.runTo(30);
            expect(fireTicks(h, 'T')).toEqual([30]);
            expect(h.instance('T').eventHouse).toBe(houseB);
        });
    }

    test('1.4b-2b-2a AC-21 event 2 holds in no raise and on no walk', () => {
        const target = unit(houseA, 'SPIED-tag');
        const condition: any = new TriggerConditionFactory().create(events([E.SpiedBy, -1])[0], { id: 'T', name: 'T' });
        condition.setTargets([target]);
        condition.init({ getAllPlayers: () => [houseA, houseB] }, houseA);
        const infiltration = { type: EventType.BuildingInfiltration, target, source: spy(houseB) };
        expect(condition.check({}, [infiltration])).toEqual([]);
        const { h } = make([persistent('SPIED', E.SpiedBy)], { objects: [target] });
        expect(h.manager.raiseEvent(tagOf(h, 'SPIED-tag'), E.SpiedBy, [infiltration], h.context, target)).toBe(false);
        h.emit(infiltration);
        h.runTo(5);
        expect(fireTicks(h, 'SPIED')).toEqual([]);
    });

    test('1.4b-2b-2a AC-22 a tag with an event 2 and no house or map flag is raised like any other', () => {
        // Row 1.4b-2c-2 removed the gate on the raises (`isRaiseDriven`): every tag is raised (SPEC-TRIG-121). A raise of
        // 2 reaches the tag, and its event never holds (SPEC-TRIG-115).
        const target = unit(houseA, 'SPIED-tag');
        const { h } = make([persistent('SPIED', E.SpiedBy)], { objects: [target] });
        const calls = spyChecks(h, 'SPIED');
        expect(h.manager.raiseEvent(tagOf(h, 'SPIED-tag'), E.SpiedBy, [], h.context, target)).toBe(false);
        expect(calls.map(([index, , result]) => [index, result])).toEqual([[0, []]]);
    });

    test('1.4b-2b-2a AC-23 every cell kind is raised by its site, the bridge 31 too since row 1.4b-2b-2c', () => {
        // Until row 1.4b-2b-2c a tag with an event 31 kept its one walk per tick; its raise site is now the strip of
        // 0x575EE0 (c:311258-311408, TriggerBridgeRaise.test.ts AC-14), and the zone entry 24 is raised since row
        // 1.4b-2b-2b (0x4D85D0 c:180483-180512, TriggerZoneBridge.test.ts AC-15). Since row 1.4b-2c-2 the house flag
        // keeps no tag off a raise either (SPEC-TRIG-121); no cell kind carries it (0x71F680).
        const { h } = make([persistent('BR', E.DestroyedBridge, 0)], { cellTags: [on('BR-tag', 4, 2)] });
        expect(h.manager.raiseEvent(tagOf(h, 'BR-tag'), E.DestroyedBridge, [], h.context)).toBe(true);
        for (const kind of [1, 2, 24, 25, 26, 31, 34, 53, 54, 59]) {
            expect({ kind, house: eventAttach(kind) & ATTACH_HOUSE }).toEqual({ kind, house: 0 });
        }
    });
});

describe('1.4b-2b-2a review-1: the SemiPersistent targets, the duplicate [CellTags] line, the off-map shared cell', () => {
    test('1.4b-2b-2a review-1 a SemiPersistent cell tag fires its actions on its holders, not on the object that walked in', () => {
        // Action 14 (Change house, 0x6E0AA0) changes every techno whose tag chain holds the trigger (c:611292-611308)
        // and never reads the raise object; the entering unit holds no tag, so the actions get the cell, not the unit.
        const semi = trigger({ id: 'S', events: events([E.EnteredBy, -1]), repeat: TagRepeatType.OnceAll, actionType: 14 });
        const mover = unit(houseB);
        const { h } = make([semi], { cellTags: [on('S-tag', 4, 2)] });
        enter(h, mover, 4, 2);
        h.step();
        expect(fireTicks(h, 'S')).toEqual([0]);
        expect(h.firedTargets).toEqual([['S', [at(h, 4, 2)]]]);
    });

    test('1.4b-2b-2a review-1 a SemiPersistent tag raised by the object that holds it fires its actions on that object', () => {
        const semi = trigger({ id: 'O', events: events([E.ComesNearWaypoint, 7]), repeat: TagRepeatType.OnceAll, actionType: 14 });
        const mover = unit(houseB, 'O-tag', { position: { worldPosition: new Vector3(2688, 0, 2688) } });
        const { h } = make([semi], { objects: [mover], waypoints: { 7: cell(10, 10) } });
        enter(h, mover, 1, 1);
        h.step();
        expect(h.firedTargets).toEqual([['O', [mover]]]);
    });

    test('1.4b-2b-2a review-1 a second [CellTags] line for a cell that holds a tag is skipped (c:145597)', () => {
        const { h } = make([watcher('A'), watcher('B')], { cellTags: [on('A-tag', 4, 2), on('B-tag', 4, 2), on('B-tag', 6, 6)] });
        expect([...tagOf(h, 'A-tag').attached]).toEqual([at(h, 4, 2)]);
        expect(tagOf(h, 'B-tag').instanceCount).toBe(1);
        expect([...tagOf(h, 'B-tag').attached]).toEqual([at(h, 6, 6)]);
    });

    test('1.4b-2b-2a review-1 a row whose last scanned cell is off the grid makes the column test read the shared off-map flags (0x5657A0 c:298001-298013)', () => {
        // Size 3 x 3: the scan is x, y = 1 .. 5. The grid lacks (5, 2), the last scanned cell of row 2, and (1, 5), the
        // last scanned cell of column 1. Column 3 lies wholly on the grid, so only C1 can give the off-map cell the column
        // flag (c:300620-300624); the row tag R gives it the row flag (c:300605-300609).
        const cells = grid(6).filter((c) => !(c.rx === 5 && c.ry === 2) && !(c.rx === 1 && c.ry === 5));
        const opts = (cellTags: any[]) => ({ mapSize: { width: 3, height: 3 }, cells, cellTags });
        const triggers = [persistent('R', E.CrossesHorizontalLine), persistent('C3', E.CrossesVerticalLine), persistent('C1', E.CrossesVerticalLine)];
        const without = make(triggers, opts([on('R-tag', 2, 2), on('C3-tag', 3, 4)]));
        enter(without.h, unit(houseB), 3, 2);
        without.h.step();
        expect(pairs(without.seen)).toEqual([['R-tag', 25]]);
        const through = make(triggers, opts([on('R-tag', 2, 2), on('C3-tag', 3, 4), on('C1-tag', 1, 4)]));
        enter(through.h, unit(houseB), 3, 2);
        through.h.step();
        expect(pairs(through.seen)).toEqual([['R-tag', 25], ['C3-tag', 26]]);
    });
});
