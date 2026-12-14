// yr-port row 1.4b-2b-2b trigger-zone-bridge, AC-1..AC-24: the zone entry 24 and the overflight 59.
// - Zone 24: at scenario start every tag with the map flag (events 8 and 24) joins the map list in tag order
//   (c:535505-535522), and its zone cell is the last `[CellTags]` cell that was not skipped (Tag+0x30, asm:1279435-1279443).
//   Each cell entry of a ground object runs the map list after the column raises 26 and before the object's own 34
//   (FootClass::UpdatePosition 0x4D85D0, c:180483-180512): a tag with an event 24 is raised with 24 when 0x56D100 holds
//   (c:304089-304127) - its cell inside the map diamond and outside the usable area of 0x578460 (c:313188-313211), or the
//   same zone as the mover's cell (0x56D230, the port's islands). HasOccured 24 is the house test of event 1
//   (c:657550-657573).
// - Overflight 59: every 16th frame each object in the air raises 59 on the tag of the cell under it, with itself and that
//   cell (0x4DA530, c:181812-181818).
// Spec: kflow/specs/triggers.md SPEC-TRIG-116, -117.
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { TriggerEventType as E } from '@/data/map/trigger/TriggerEventType';
import { TagRepeatType } from '@/data/map/tag/TagRepeatType';
import { EnterTileEvent } from '@/game/event/EnterTileEvent';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { ObjectType } from '@/engine/type/ObjectType';
import { Vector3 } from '@/game/math/Vector3';
import { MovementZone } from '@/game/type/MovementZone';
import { SpeedType } from '@/game/type/SpeedType';
import * as raising from '@/game/trigger/triggerRaise';
import { TriggerConditionFactory } from '@/game/trigger/TriggerConditionFactory';
import { cell, events, fireTicks, grid, harness, spyChecks, tag, trigger, type Harness, type HarnessOptions } from './triggerHarness';

let warn: ReturnType<typeof spyOn>;
beforeEach(() => {
    warn = spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
    warn.mockRestore();
});

/** The zone entry kind and the overflight kind, by number: the enum names 24 only after this row. */
const ZONE = 24;
const OVERFLOWN = 59;

/** HouseType 0 and HouseType 1, as `houseOfType` reads them. */
const houseA: any = { name: 'A', country: { id: 0 } };
const houseB: any = { name: 'B', country: { id: 1 } };

/** A spawned, alive ground vehicle of `owner`, off any bridge; `tagId` gives it a tag of its map line. */
function unit(owner: any, tagId?: string, extra: Record<string, unknown> = {}): any {
    return {
        name: 'unit', owner, zone: ZoneType.Ground, onBridge: false, isDestroyed: false, isSpawned: true,
        tag: tagId === undefined ? undefined : { id: tagId },
        isInfantry: () => false, isTechno: () => true, isVehicle: () => true, isBuilding: () => false,
        rules: { type: ObjectType.Vehicle, index: 3, agent: false, speedType: SpeedType.Track, movementZone: MovementZone.Normal },
        position: { worldPosition: new Vector3(0, 0, 0) },
        ...extra,
    };
}

/** An aircraft of `owner` in the air over `tile`. */
const flyer = (owner: any, tile: any, extra: Record<string, unknown> = {}) => unit(owner, undefined, { zone: ZoneType.Air, tile, isVehicle: () => false, ...extra });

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

/** Records [tag id, kind, object, cell, tick] for every raise, logic ones included, and lets each one run. */
function spyRaises(h: Harness): Array<[string, number, any, any, number]> {
    const seen: Array<[string, number, any, any, number]> = [];
    const raise = h.manager.raiseEvent.bind(h.manager);
    h.manager.raiseEvent = (t: any, kind: number, raiseEvents: any[], context: any, object?: any, raiseCell?: any) => {
        seen.push([t.tag.id, kind, object, raiseCell, h.context.currentTick]);
        return raise(t, kind, raiseEvents, context, object, raiseCell);
    };
    return seen;
}

const pairs = (seen: Array<[string, number, any, any, number]>) => seen.map(([id, kind]) => [id, kind]);
const tagOf = (h: Harness, tagId: string) => h.manager.tags.find((t: any) => t.tag.id === tagId);

/** A Persistent tag `<id>-tag` whose one trigger holds event 0 (never true): every raise on it is seen, none fires. */
const watcher = (id: string) => trigger({ id, events: events([E.NoEvent, 0]), repeat: TagRepeatType.Repeat });

/** A Persistent tag with one trigger of `kind`, value `value`. */
const persistent = (id: string, kind: number, value = -1) => trigger({ id, events: events([kind, value]), repeat: TagRepeatType.Repeat });

function make(triggers: any[], opts: HarnessOptions): { h: Harness; seen: Array<[string, number, any, any, number]> } {
    const h = harness(triggers, { players: [houseA, houseB], cells: grid(12), ...opts });
    return { h, seen: spyRaises(h) };
}

/** Zone 1 for x < 7, zone 2 for x >= 7, on both levels. */
const westEast = (c: any) => (c.rx < 7 ? 1 : 2);

describe('AC-1, AC-2 the event 24 is read and built', () => {
    test('1.4b-2b-2b AC-1 the reader keeps an [Events] line of kind 24 with its parameters', () => {
        expect(events([ZONE, 3])).toEqual([{ triggerId: 'TRIG', eventIndex: 0, type: ZONE, params: [0, '3'] }]);
    });

    test('1.4b-2b-2b AC-2 the condition factory builds a ZoneEntryCondition for an event 24, and the manager starts with it', () => {
        const condition: any = new TriggerConditionFactory().create({ triggerId: 'T', eventIndex: 0, type: ZONE, params: [0, '-1'] }, { id: 'T', name: 'T' });
        expect(condition.constructor.name).toBe('ZoneEntryCondition');
        const { h } = make([persistent('Z', ZONE)], { cellTags: [on('Z-tag', 8, 8)] });
        expect(h.instance('Z').conditions.map((c: any) => c.constructor.name)).toEqual(['ZoneEntryCondition']);
    });
});

describe('AC-3..AC-11 the zone raise of a cell entry (SPEC-TRIG-116)', () => {
    test('1.4b-2b-2b AC-3 a ground object entering any cell raises 24 on each map-list tag with an event 24, in [Tags] order, with itself and the entered cell', () => {
        const z1 = persistent('Z1', ZONE);
        const z2 = persistent('Z2', ZONE);
        const w = watcher('W');
        const mover = unit(houseB);
        const { h, seen } = make([z1, z2, w], {
            tags: [z2.tag, w.tag, z1.tag],
            cellTags: [on('Z1-tag', 8, 8), on('Z2-tag', 9, 7)],
        });
        enter(h, mover, 3, 9);
        h.step();
        expect(seen.map(([id, kind, object, raiseCell]) => [id, kind, object, raiseCell])).toEqual([
            ['Z2-tag', ZONE, mover, at(h, 3, 9)],
            ['Z1-tag', ZONE, mover, at(h, 3, 9)],
        ]);
        expect(h.manager.mapTags.map((t: any) => t.tag.id)).toEqual(['Z2-tag', 'Z1-tag']);
    });

    test('1.4b-2b-2b AC-4 a tag whose cell lies in another zone than the entered cell gets no 24 and no check of its chain runs', () => {
        const { h, seen } = make([persistent('Z', ZONE)], { zones: westEast, cellTags: [on('Z-tag', 8, 8)] });
        const checks = spyChecks(h, 'Z');
        enter(h, unit(houseB), 3, 9);
        h.step();
        expect(pairs(seen)).toEqual([]);
        expect(checks).toEqual([]);
        enter(h, unit(houseB), 8, 9);
        h.step();
        expect(pairs(seen)).toEqual([['Z-tag', ZONE]]);
    });

    test('1.4b-2b-2b AC-5 a tag cell inside the map diamond and outside the usable area holds the zone test for any mover', () => {
        // Size 10 x 10, LocalSize 2,2,6,6: usable is x+y > 14, x+y <= 28, x-y < 6, y-x < 6 (0x578460 at level 0); the
        // diamond is x+y > 10, x-y < 10, y-x < 10, x+y <= 30. (6, 6) is in the diamond and not usable; (5, 10) is usable.
        const opts = { zones: westEast, localSize: { x: 2, y: 2, width: 6, height: 6 } };
        const outside = make([persistent('Z', ZONE)], { ...opts, cellTags: [on('Z-tag', 6, 6)] });
        enter(outside.h, unit(houseB), 9, 9);
        outside.h.step();
        expect(pairs(outside.seen)).toEqual([['Z-tag', ZONE]]);
        const inside = make([persistent('Z', ZONE)], { ...opts, cellTags: [on('Z-tag', 5, 10)] });
        enter(inside.h, unit(houseB), 9, 9);
        inside.h.step();
        expect(pairs(inside.seen)).toEqual([]);
    });

    test('1.4b-2b-2b AC-5 the usable area of 0x578460 shifts by the cell level, and the diamond reads [Map] Size', () => {
        const size = { width: 10, height: 10 };
        const local = { x: 2, y: 2, width: 6, height: 6 };
        expect(raising.isWithinUsableArea(8, 7, 0, size, local)).toBe(true);
        expect(raising.isWithinUsableArea(8, 7, 1, size, local)).toBe(false);
        expect(raising.isWithinUsableArea(6, 6, 0, size, local)).toBe(false);
        expect(raising.isWithinUsableArea(14, 14, 0, size, local)).toBe(true);
        expect(raising.isWithinUsableArea(15, 14, 0, size, local)).toBe(false);
        expect(raising.isWithinUsableArea(10, 5, 0, size, local)).toBe(true);
        expect(raising.isWithinUsableArea(11, 5, 0, size, local)).toBe(false);
        expect(raising.isWithinUsableArea(5, 10, 0, size, local)).toBe(true);
        expect(raising.isWithinUsableArea(5, 11, 0, size, local)).toBe(false);
        expect(raising.inMapDiamond(6, 5, size)).toBe(true);
        expect(raising.inMapDiamond(5, 5, size)).toBe(false);
        expect(raising.inMapDiamond(15, 15, size)).toBe(true);
        expect(raising.inMapDiamond(15, 16, size)).toBe(false);
        expect(raising.inMapDiamond(16, 6, size)).toBe(false);
        expect(raising.inMapDiamond(14, 5, size)).toBe(true);
    });

    test('1.4b-2b-2b AC-6 the zone cell of a tag is its last [CellTags] cell that was not skipped', () => {
        // Z holds (8, 8) and (3, 9); its line for (9, 9) is skipped, as A holds that cell. Only (3, 9) and (4, 9) are zone 1.
        const zones = (c: any) => (c.ry === 9 && (c.rx === 3 || c.rx === 4) ? 1 : 2);
        const { h, seen } = make([persistent('Z', ZONE), watcher('A')], {
            zones, cellTags: [on('Z-tag', 8, 8), on('A-tag', 9, 9), on('Z-tag', 3, 9), on('Z-tag', 9, 9)],
        });
        enter(h, unit(houseB), 4, 9);
        h.step();
        expect(pairs(seen)).toEqual([['Z-tag', ZONE]]);
        enter(h, unit(houseB), 8, 9);
        h.step();
        expect(pairs(seen)).toEqual([['Z-tag', ZONE]]);
    });

    test('1.4b-2b-2b AC-7 a tag with an event 24 that holds no cell is never raised with 24 and never fires', () => {
        const holder = unit(houseA, 'Z-tag');
        const { h, seen } = make([persistent('Z', ZONE), persistent('Y', ZONE)], { objects: [holder], cellTags: [on('Y-tag', 8, 8)] });
        enter(h, unit(houseB), 5, 9);
        h.runTo(5);
        expect(pairs(seen)).toEqual([['Y-tag', ZONE]]);
        expect(fireTicks(h, 'Z')).toEqual([]);
    });

    test('1.4b-2b-2b AC-8 the zone of a tag cell with a bridge is read at bridge level; the mover\'s at its own level', () => {
        const cells = grid(12).map((c) => ((c.rx === 8 && c.ry === 8) || (c.rx === 5 && c.ry === 9) ? cell(c.rx, c.ry, { onBridgeLandType: 1 }) : c));
        const zones = (_c: any, onBridge: boolean) => (onBridge ? 7 : 1);
        const { h, seen } = make([persistent('Z', ZONE)], { cells, zones, cellTags: [on('Z-tag', 8, 8)] });
        enter(h, unit(houseB, undefined, { onBridge: true }), 5, 9);
        h.step();
        expect(pairs(seen)).toEqual([['Z-tag', ZONE]]);
        enter(h, unit(houseB), 5, 9);
        h.step();
        expect(pairs(seen)).toEqual([['Z-tag', ZONE]]);
    });

    test('1.4b-2b-2b AC-8 the zone graph is the mover\'s: its speed type, infantry or not, and whether it crushes all walls', () => {
        const keys: any[] = [];
        const zones = (_c: any, _onBridge: boolean, key: any) => {
            keys.push(key);
            return 1;
        };
        const { h } = make([persistent('Z', ZONE)], { zones, cellTags: [on('Z-tag', 8, 8)] });
        enter(h, unit(houseB, undefined, { rules: { type: ObjectType.Vehicle, speedType: SpeedType.Track, movementZone: MovementZone.CrusherAll } }), 5, 9);
        h.step();
        // The raise site reads both cells, and the check of the raised event reads them again.
        const key = { speedType: SpeedType.Track, isInfantry: false, crushesAllWalls: true };
        expect(keys.length).toBe(4);
        expect(keys).toEqual([key, key, key, key]);
    });

    test('1.4b-2b-2b AC-9 an entry raises 24 after the column raises 26 and before the object\'s own 34', () => {
        const mover = unit(houseB, 'OBJ-tag');
        const { h, seen } = make([persistent('C', E.CrossesVerticalLine), persistent('Z', ZONE), watcher('OBJ')], {
            objects: [mover], mapSize: { width: 5, height: 5 }, cellTags: [on('C-tag', 4, 5), on('Z-tag', 6, 6)],
        });
        enter(h, mover, 4, 3);
        h.step();
        expect(pairs(seen)).toEqual([['C-tag', 26], ['Z-tag', ZONE], ['OBJ-tag', 34]]);
    });

    test('1.4b-2b-2b AC-10 an untagged object entering an untagged cell on a map without line flags still runs the zone raises', () => {
        const { h, seen } = make([persistent('Z', ZONE)], { cellTags: [on('Z-tag', 8, 8)] });
        enter(h, unit(houseB), 5, 9);
        h.step();
        expect(pairs(seen)).toEqual([['Z-tag', ZONE]]);
    });

    test('1.4b-2b-2b AC-11 a Volatile 24 tag that fires makes the entered cell drop the tag it holds', () => {
        const { h } = make([trigger({ id: 'V', events: events([ZONE, -1]) }), watcher('X')], {
            cellTags: [on('V-tag', 8, 8), on('X-tag', 5, 9), on('X-tag', 7, 7)],
        });
        enter(h, unit(houseB), 5, 9);
        h.step();
        expect(fireTicks(h, 'V')).toEqual([0]);
        expect([...tagOf(h, 'X-tag').attached]).toEqual([at(h, 7, 7)]);
        expect([...tagOf(h, 'V-tag').attached]).toEqual([at(h, 8, 8)]);
    });
});

describe('AC-12..AC-17 HasOccured 24 and its raises (SPEC-TRIG-116, -93, -121)', () => {
    test('1.4b-2b-2b AC-12 event 24 applies the house test of event 1', () => {
        const fires = (owner: any) => {
            const { h } = make([persistent('F', ZONE, 1)], { cellTags: [on('F-tag', 8, 8)] });
            enter(h, unit(owner), 5, 9);
            h.step();
            return fireTicks(h, 'F').length;
        };
        expect(fires(houseB)).toBe(1);
        expect(fires(houseA)).toBe(0);
    });

    test('1.4b-2b-2b AC-13 an event 24 that holds gives the trigger the mover\'s owner as its event house', () => {
        const { h } = make([persistent('F', ZONE)], { cellTags: [on('F-tag', 8, 8)] });
        enter(h, unit(houseB), 5, 9);
        h.step();
        expect(fireTicks(h, 'F')).toEqual([0]);
        expect(h.instance('F').eventHouse).toBe(houseB);
    });

    test('1.4b-2b-2b AC-14 an object in the air raises no 24 for its entry', () => {
        const { h, seen } = make([persistent('Z', ZONE)], { cellTags: [on('Z-tag', 8, 8)], startTick: 1 });
        enter(h, unit(houseB, undefined, { zone: ZoneType.Air }), 5, 9);
        h.step();
        expect(pairs(seen)).toEqual([]);
        enter(h, unit(houseB), 5, 9);
        h.step();
        expect(pairs(seen)).toEqual([['Z-tag', ZONE]]);
    });

    test('1.4b-2b-2b AC-15 a tag with an event 24 and no house flag is raised only by an entry: a trigger whose only event is 24 does not fire at tick 0', () => {
        // Event 24 gives the cell and the map flags (0x71F680): no logic and no house list, so no pass raises the tag
        // and, with no entry, nothing walks its trigger (SPEC-TRIG-121).
        expect(raising.eventAttach(ZONE)).toBe(raising.ATTACH_CELL | raising.ATTACH_MAP);
        const { h } = make([trigger({ id: 'Z', events: events([ZONE, -1]) })], { cellTags: [on('Z-tag', 8, 8)] });
        expect(h.manager.logicTags).toEqual([]);
        expect([...h.manager.houseTags.values()].flat()).toEqual([]);
        h.runTo(5);
        expect(fireTicks(h, 'Z')).toEqual([]);
    });

    test('1.4b-2b-2b AC-16 a tag with an event 24 and an event 8 is on every list, and its 24 holds only for an entry in the zone of its cell', () => {
        // Row 1.4b-2c-2: event 8 gives the tag every flag (0x71F680), so it sits on the map, logic and house lists
        // (c:535505-535558). The logic and house raises leave 24 false (raised-kind-only, c:657504-657543); only the
        // zone raise of an entry in the zone of its cell holds it.
        const t = trigger({ id: 'T', events: events([ZONE, -1], [E.AnyEvent, 0]), repeat: TagRepeatType.Repeat });
        const { h } = make([t], { zones: westEast, cellTags: [on('T-tag', 8, 8)] });
        const tagT = tagOf(h, 'T-tag');
        expect([h.manager.mapTags.includes(tagT), h.manager.logicTags.includes(tagT), h.manager.houseTags.get(houseA)?.includes(tagT)]).toEqual([true, true, true]);
        enter(h, unit(houseB), 3, 9);
        h.step();
        h.step();
        enter(h, unit(houseB), 9, 9);
        h.step();
        // The entry out of the zone at tick 0 holds nothing. The zone raise of tick 2 holds 24 and latches it (a latch
        // kind, and the flag starts set for a Persistent tag: c:614539, c:664632-664633), so the logic raise 13 that
        // follows in tick 2 fires the trigger again by the mask bit.
        expect(fireTicks(h, 'T')).toEqual([2, 2]);
        expect(h.instance('T').mask).toBe(0b10);
    });

    test('1.4b-2b-2b AC-17 a tag with an event 31 is raised by the bridge strip since row 1.4b-2b-2c, and no kind is deferred', () => {
        // Row 1.4b-2b-2b left 31 as the one deferred kind; row 1.4b-2b-2c gave it its raise site, the strip of 0x575EE0
        // (c:311258-311408, TriggerBridgeRaise.test.ts AC-14), and removed the deferred list. Row 1.4b-2c-2 removed the
        // last gate on the raises (`isRaiseDriven`): every tag is raised (SPEC-TRIG-121).
        expect(raising.eventAttach(E.DestroyedBridge)).toBe(raising.ATTACH_CELL);
        expect(Object.keys(raising).filter((name) => name.startsWith('DEFERRED') || name === 'isRaiseDriven')).toEqual([]);
        const { h } = make([persistent('BR', E.DestroyedBridge, 0)], { cellTags: [on('BR-tag', 4, 2)] });
        expect(h.manager.raiseEvent(tagOf(h, 'BR-tag'), E.DestroyedBridge, [], h.context)).toBe(true);
    });
});

describe('AC-18..AC-24 the overflight 59 (SPEC-TRIG-117)', () => {
    test('1.4b-2b-2b AC-18 at a tick that is a multiple of 16, an object in the air raises 59 on the tag of the cell under it, with itself and that cell', () => {
        const { h, seen } = make([watcher('W')], { cellTags: [on('W-tag', 4, 2)], startTick: 15 });
        const plane = flyer(houseB, undefined);
        plane.tile = at(h, 4, 2);
        h.context.world.getAllObjects = () => [plane];
        h.runTo(16);
        expect(seen).toEqual([['W-tag', OVERFLOWN, plane, at(h, 4, 2), 16]]);
    });

    test('1.4b-2b-2b AC-19 at a tick that is not a multiple of 16 no overflight raise runs', () => {
        const { h, seen } = make([watcher('W')], { cellTags: [on('W-tag', 4, 2)], startTick: 1 });
        const plane = flyer(houseB, at(h, 4, 2));
        h.context.world.getAllObjects = () => [plane];
        h.runTo(31);
        expect(seen.map(([, , , , tick]) => tick)).toEqual([16]);
    });

    test('1.4b-2b-2b AC-20 an object on the ground, a building, an object not spawned or a dead one raises no overflight 59', () => {
        const { h, seen } = make([watcher('W')], { cellTags: [on('W-tag', 4, 2)], startTick: 16 });
        const tile = at(h, 4, 2);
        const plane = flyer(houseB, tile);
        h.context.world.getAllObjects = () => [
            unit(houseB, undefined, { tile }),
            flyer(houseB, tile, { isBuilding: () => true }),
            flyer(houseB, tile, { isSpawned: false }),
            flyer(houseB, tile, { isDestroyed: true }),
            flyer(houseB, tile, { isTechno: () => false }),
            plane,
        ];
        h.step();
        expect(seen.map(([id, kind, object]) => [id, kind, object])).toEqual([['W-tag', OVERFLOWN, plane]]);
    });

    test('1.4b-2b-2b AC-21 the overflight raises follow world object order, after the event raises of the tick', () => {
        const { h, seen } = make([watcher('W1'), watcher('W2'), watcher('W3')], {
            cellTags: [on('W1-tag', 4, 2), on('W2-tag', 6, 6), on('W3-tag', 7, 7)],
        });
        h.context.world.getAllObjects = () => [flyer(houseB, at(h, 6, 6)), flyer(houseA, at(h, 4, 2))];
        enter(h, unit(houseB), 7, 7);
        h.step();
        expect(pairs(seen)).toEqual([['W3-tag', 1], ['W3-tag', OVERFLOWN], ['W2-tag', OVERFLOWN], ['W1-tag', OVERFLOWN]]);
    });

    test('1.4b-2b-2b AC-22 an overflight raise of 59 applies the house test of event 1', () => {
        const fires = (owner: any) => {
            const { h } = make([persistent('F', OVERFLOWN, 1)], { cellTags: [on('F-tag', 4, 2)] });
            h.context.world.getAllObjects = () => [flyer(owner, at(h, 4, 2))];
            h.step();
            return { ticks: fireTicks(h, 'F'), house: h.instance('F').eventHouse };
        };
        expect(fires(houseB)).toEqual({ ticks: [0], house: houseB });
        expect(fires(houseA)).toEqual({ ticks: [], house: undefined });
    });

    test('1.4b-2b-2b AC-23 a Volatile tag that fires in an overflight raise makes the cell under the object drop its tag', () => {
        const { h } = make([trigger({ id: 'V', events: events([OVERFLOWN, -1]) })], { cellTags: [on('V-tag', 4, 2), on('V-tag', 6, 6)] });
        h.context.world.getAllObjects = () => [flyer(houseB, at(h, 4, 2))];
        h.step();
        expect(fireTicks(h, 'V')).toEqual([0]);
        expect([...tagOf(h, 'V-tag').attached]).toEqual([at(h, 6, 6)]);
    });

    test('1.4b-2b-2b AC-24 an overflight holds an event 59 and never an event 1, on a tag with and without the house flag', () => {
        // The chains [1] of R1 and [59] of R59 have no house flag; an event 8 gives [1, 8] and [59, 8] every flag. Since
        // row 1.4b-2c-2 the overflight raise 59 reaches all four (SPEC-TRIG-117, -121), and the house pass and the logic
        // loop of tick 0 leave 1 and 59 false (raised-kind-only, c:657504-657543).
        const r1 = persistent('R1', E.EnteredBy);
        const r59 = persistent('R59', OVERFLOWN);
        const w1 = trigger({ id: 'W1', events: events([E.EnteredBy, -1], [E.AnyEvent, 0]), repeat: TagRepeatType.Repeat });
        const w59 = trigger({ id: 'W59', events: events([OVERFLOWN, -1], [E.AnyEvent, 0]), repeat: TagRepeatType.Repeat });
        const { h } = make([r1, r59, w1, w59], { cellTags: [on('R1-tag', 1, 1), on('R59-tag', 2, 2), on('W1-tag', 3, 3), on('W59-tag', 4, 4)] });
        h.context.world.getAllObjects = () => [1, 2, 3, 4].map((n) => flyer(houseB, at(h, n, n)));
        h.step();
        expect(h.fired.map(([id]) => id).sort()).toEqual(['R59', 'W59']);
    });
});
