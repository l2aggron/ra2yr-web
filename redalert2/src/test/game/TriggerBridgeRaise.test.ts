// yr-port row 1.4b-2b-2c trigger-bridge-raise, AC-1..AC-22: the bridge 31 comes from the bridge code. Each destroyed
// bridge piece raises 31 on the tag of every cell of the strip of 0x575EE0 (c:311258-311408): along x, at each x in
// rising order, (x, r), (x, r + 1), (x, r - 1), (x, r - 2) with r the middle row of the bridge (c:311331-311367), along y
// the same across the column (c:311368-311403); a low bridge from its start head to its end head, the end left out, a
// high bridge from one step past its start head (0x570AE0 c:307129-307144) and none when the far head is 30 or more
// steps away (c:307009-307039). The raise has no object and no cell (c:614571-614580), and HasOccured 31 holds with no
// test in a raise of 31 (c:657524, c:657541-657543, c:657772-657776).
// AC-20..AC-22 run on the retail maps all02umd and all04dmd, headless, where gameres-export is present.
// Spec: kflow/specs/triggers.md SPEC-TRIG-118.
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { TriggerEventType as E } from '@/data/map/trigger/TriggerEventType';
import { TagRepeatType } from '@/data/map/tag/TagRepeatType';
import { ObjectDestroyEvent } from '@/game/event/ObjectDestroyEvent';
import { InflictDamageEvent } from '@/game/event/InflictDamageEvent';
import { ObjectAttackedEvent } from '@/game/event/ObjectAttackedEvent';
import { ATTACH_CELL, bridgeStrip, eventAttach } from '@/game/trigger/triggerRaise';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { getLandType } from '@/game/type/LandType';
import { ZoneType, getZoneType } from '@/game/gameobject/unit/ZoneType';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes, type HeadlessEngine } from '@/test/support/headlessGame';
import { bridgePiece, cell, events, fireTicks, grid, harness, spyChecks, trigger, type Harness, type HarnessOptions } from './triggerHarness';

let warn: ReturnType<typeof spyOn>;
beforeEach(() => {
    warn = spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
    warn.mockRestore();
});

const BRIDGE = E.DestroyedBridge;

/** HouseType 0 and HouseType 1, as `houseOfType` reads them. */
const houseA: any = { name: 'A', country: { id: 0 } };
const houseB: any = { name: 'B', country: { id: 1 } };

/** A low bridge along x with heads at (2, 3) and (6, 3): its strip row is 4, its steps x = 2..5. */
const LOW_X = { start: { rx: 2, ry: 3 }, end: { rx: 6, ry: 3 }, isHigh: false };
/** A low bridge along y with heads at (3, 2) and (3, 6): its strip column is 4, its steps y = 2..5. */
const LOW_Y = { start: { rx: 3, ry: 2 }, end: { rx: 3, ry: 6 }, isHigh: false };
/** LOW_X as a high bridge: its steps x = 3..5. */
const HIGH_X = { ...LOW_X, isHigh: true };

/** A `[CellTags]` line: `tagId` on the cell at (x, y). */
const on = (tagId: string, x: number, y: number) => ({ tagId, coords: { x, y } });

/** A Persistent tag `<id>-tag` whose one trigger holds event 0 (never true): every raise on it is seen, none fires. */
const watcher = (id: string) => trigger({ id, events: events([E.NoEvent, 0]), repeat: TagRepeatType.Repeat });

/** A trigger whose one event is 31, on a tag `<id>-tag` of `repeat`. */
const onBridge = (id: string, repeat: TagRepeatType) => trigger({ id, events: events([BRIDGE, 0]), repeat });

/** A Persistent trigger with an event 31 and an event 8: the 8 gives its tag every flag, so it sits on the logic and house lists too. */
const walked = (id: string) => trigger({ id, events: events([BRIDGE, 0], [E.AnyEvent, 0]), repeat: TagRepeatType.Repeat });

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

function make(triggers: any[], opts: HarnessOptions): { h: Harness; seen: Array<[string, number, any, any, number]> } {
    const h = harness(triggers, { players: [houseA, houseB], cells: grid(12), ...opts });
    return { h, seen: spyRaises(h) };
}

/** The piece dies as Game.destroyObject reports it: alive flag off, then the ObjectDestroy event. */
function destroy(h: Harness, piece: any): void {
    piece.isDestroyed = true;
    h.emit(new ObjectDestroyEvent(piece, undefined, false));
}

/** A watcher tag `W<x>_<y>-tag` on every cell with x in [x0, x1] and y in [y0, y1]. */
function watchArea(x0: number, x1: number, y0: number, y1: number): { triggers: any[]; cellTags: Array<ReturnType<typeof on>> } {
    const triggers: any[] = [];
    const cellTags: Array<ReturnType<typeof on>> = [];
    for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
            triggers.push(watcher(`W${x}_${y}`));
            cellTags.push(on(`W${x}_${y}-tag`, x, y));
        }
    }
    return { triggers, cellTags };
}

/** The tag ids the strip raises in order, one per [x, y]. */
const ids = (cells: Array<[number, number]>) => cells.map(([x, y]) => [`W${x}_${y}-tag`, BRIDGE]);

/** The strip of a bridge along x on row `r` over the steps `xs`, in retail order. */
const stripX = (xs: number[], r: number): Array<[number, number]> => xs.flatMap((x) => [[x, r], [x, r + 1], [x, r - 1], [x, r - 2]] as Array<[number, number]>);
/** The strip of a bridge along y on column `c` over the steps `ys`, in retail order. */
const stripY = (ys: number[], c: number): Array<[number, number]> => ys.flatMap((y) => [[c, y], [c + 1, y], [c - 1, y], [c - 2, y]] as Array<[number, number]>);

describe('AC-1..AC-6 the strip of a destroyed bridge piece (SPEC-TRIG-118)', () => {
    test('1.4b-2b-2c AC-1 a destroyed bridge piece raises 31 on the tag of each strip cell that holds one, with no object and no cell', () => {
        const a = onBridge('A', TagRepeatType.Repeat);
        const b = onBridge('B', TagRepeatType.Repeat);
        const c = onBridge('C', TagRepeatType.Repeat);
        const { h, seen } = make([a, b, c], { cellTags: [on('B-tag', 5, 2), on('A-tag', 3, 4), on('C-tag', 5, 6)] });
        destroy(h, bridgePiece(LOW_X));
        h.step();
        expect(seen).toEqual([['A-tag', BRIDGE, undefined, undefined, 0], ['B-tag', BRIDGE, undefined, undefined, 0]]);
        expect(h.fired.map(([id]) => id)).toEqual(['A', 'B']);
    });

    test('1.4b-2b-2c AC-2 along x the strip raises, at each x in rising order, (x, r), (x, r + 1), (x, r - 1), (x, r - 2) with r = start.ry + 1', () => {
        const { triggers, cellTags } = watchArea(0, 8, 0, 7);
        const { h, seen } = make(triggers, { cellTags });
        destroy(h, bridgePiece(LOW_X));
        h.step();
        expect(pairs(seen)).toEqual(ids(stripX([2, 3, 4, 5], 4)));
    });

    test('1.4b-2b-2c AC-3 along y the strip raises, at each y in rising order, (c, y), (c + 1, y), (c - 1, y), (c - 2, y) with c = start.rx + 1', () => {
        const { triggers, cellTags } = watchArea(0, 7, 0, 8);
        const { h, seen } = make(triggers, { cellTags });
        destroy(h, bridgePiece(LOW_Y));
        h.step();
        expect(pairs(seen)).toEqual(ids(stripY([2, 3, 4, 5], 4)));
    });

    test('1.4b-2b-2c AC-4 a low bridge strip starts at the start head step and ends before the end head step', () => {
        const { triggers, cellTags } = watchArea(0, 8, 4, 4);
        const { h, seen } = make(triggers, { cellTags });
        destroy(h, bridgePiece(LOW_X));
        h.step();
        expect(pairs(seen)).toEqual(ids([[2, 4], [3, 4], [4, 4], [5, 4]]));
    });

    test('1.4b-2b-2c AC-5 a high bridge strip starts two steps past spec.start and ends before the end head', () => {
        const { triggers, cellTags } = watchArea(0, 8, 4, 4);
        const { h, seen } = make(triggers, { cellTags });
        destroy(h, bridgePiece(HIGH_X));
        h.step();
        expect(pairs(seen)).toEqual(ids([[4, 4], [5, 4]]));
    });

    test('1.4b-2b-2c AC-6 a high bridge whose heads are 30 or more cells apart raises no 31; 29 apart it does', () => {
        const cells: any[] = [];
        for (let x = 0; x <= 34; x++) {
            for (let y = 2; y <= 5; y++) cells.push(cell(x, y));
        }
        const raises = (endX: number) => {
            const { h, seen } = make([watcher('W')], { cells, mapSize: { width: 40, height: 40 }, cellTags: [on('W-tag', 10, 4)] });
            destroy(h, bridgePiece({ start: { rx: 1, ry: 3 }, end: { rx: endX, ry: 3 }, isHigh: true }));
            h.step();
            return pairs(seen);
        };
        expect(raises(30)).toEqual([['W-tag', BRIDGE]]);
        expect(raises(31)).toEqual([['W-tag', BRIDGE]]);
        expect(raises(32)).toEqual([]);
        expect(raises(33)).toEqual([]);
    });

    test('1.4b-2b-2d AC-14 along y a high bridge raises at length 30 but stops at 31', () => {
        const strip = (ry: number) => [...bridgeStrip({ start: { rx: 3, ry: 0 }, end: { rx: 3, ry }, isHigh: true })];
        expect(strip(30)).toHaveLength(28 * 4);
        expect(strip(31)).toEqual([]);
    });

    test('1.4b-2b-2c AC-6 the reach of 30 does not cut a low bridge: one 32 cells long still raises at its far step', () => {
        const cells: any[] = [];
        for (let x = 0; x <= 34; x++) {
            for (let y = 2; y <= 5; y++) cells.push(cell(x, y));
        }
        const { h, seen } = make([watcher('W')], { cells, mapSize: { width: 40, height: 40 }, cellTags: [on('W-tag', 32, 4)] });
        destroy(h, bridgePiece({ start: { rx: 1, ry: 3 }, end: { rx: 33, ry: 3 }, isHigh: false }));
        h.step();
        expect(pairs(seen)).toEqual([['W-tag', BRIDGE]]);
    });
});

describe('AC-7..AC-13 what a raise of 31 does to a tag (SPEC-TRIG-118, -10..-13, -109)', () => {
    test('1.4b-2b-2c AC-7 a raise of 31 holds the event 31 with no call of its check', () => {
        const { h } = make([onBridge('P', TagRepeatType.Repeat)], { cellTags: [on('P-tag', 3, 4)] });
        const checks = spyChecks(h, 'P');
        destroy(h, bridgePiece(LOW_X));
        h.step();
        expect(fireTicks(h, 'P')).toEqual([0]);
        expect(checks).toEqual([]);
    });

    test('1.4b-2b-2c AC-8 a raise of 31 that fires a Volatile tag leaves its InstanceCount unchanged', () => {
        const { h } = make([onBridge('V', TagRepeatType.OnceAny)], { cellTags: [on('V-tag', 3, 4), on('V-tag', 9, 9)] });
        destroy(h, bridgePiece(LOW_X));
        h.step();
        expect(fireTicks(h, 'V')).toEqual([0]);
        expect(tagOf(h, 'V-tag').instanceCount).toBe(2);
        expect([...tagOf(h, 'V-tag').attached]).toEqual([h.context.map.tiles.getByMapCoords(3, 4), h.context.map.tiles.getByMapCoords(9, 9)]);
    });

    test('1.4b-2b-2c AC-9 a SemiPersistent tag with an InstanceCount above 1 is raised with 31 and fires none of its triggers', () => {
        const { h, seen } = make([onBridge('S', TagRepeatType.OnceAll)], { cellTags: [on('S-tag', 3, 4), on('S-tag', 9, 9)] });
        destroy(h, bridgePiece(LOW_X));
        h.step();
        expect(pairs(seen)).toEqual([['S-tag', BRIDGE]]);
        expect(fireTicks(h, 'S')).toEqual([]);
        expect(tagOf(h, 'S-tag').instanceCount).toBe(2);
    });

    test('1.4b-2b-2c AC-10 a Persistent tag on two cells of one strip fires twice for one destroyed piece', () => {
        const { h } = make([onBridge('P', TagRepeatType.Repeat)], { cellTags: [on('P-tag', 3, 4), on('P-tag', 4, 2)] });
        destroy(h, bridgePiece(LOW_X));
        h.step();
        expect(fireTicks(h, 'P')).toEqual([0, 0]);
    });

    test('1.4b-2b-2c AC-11 a Volatile tag that fires at one strip cell fires nothing at the later strip cells that hold it', () => {
        const { h, seen } = make([onBridge('V', TagRepeatType.OnceAny)], { cellTags: [on('V-tag', 3, 4), on('V-tag', 4, 2)] });
        destroy(h, bridgePiece(LOW_X));
        h.step();
        expect(pairs(seen)).toEqual([['V-tag', BRIDGE], ['V-tag', BRIDGE]]);
        expect(fireTicks(h, 'V')).toEqual([0]);
        h.step();
        expect(fireTicks(h, 'V')).toEqual([0]);
    });

    test('1.4b-2b-2c AC-12 n bridge pieces destroyed in one tick fire a Persistent trigger on a strip cell n times', () => {
        const { h } = make([onBridge('P', TagRepeatType.Repeat)], { cellTags: [on('P-tag', 3, 4)] });
        for (let n = 0; n < 3; n++) destroy(h, bridgePiece(LOW_X));
        h.step();
        expect(fireTicks(h, 'P')).toEqual([0, 0, 0]);
    });

    test('1.4b-2b-2c AC-13 the strip raises of a destroyed piece run before the house pass and the logic loop of that tick', () => {
        // Row 1.4b-2c-2: the walk per tick gave way to the house pass of tick 0 and the logic loop (SPEC-TRIG-99, -121).
        // W, a Persistent [8] on the cell (3, 6), off the strip, holds in both the house raise 8 and the logic raise 13
        // (c:291541-291577, then c:291288-291341); R fires in the strip raise of the same tick, before them.
        const anyEvent = trigger({ id: 'W', events: events([E.AnyEvent, 0]), repeat: TagRepeatType.Repeat });
        const { h } = make([anyEvent, onBridge('R', TagRepeatType.Repeat)], { cellTags: [on('W-tag', 3, 6), on('R-tag', 4, 4)] });
        destroy(h, bridgePiece(LOW_X));
        h.step();
        expect(h.fired.map(([id]) => id)).toEqual(['R', 'W', 'W']);
    });
});

describe('AC-14..AC-19 which tags 31 reaches and when its event holds (SPEC-TRIG-118, -90, -93)', () => {
    test('1.4b-2b-2c AC-14 a tag with an event 31 and no house flag is raised by the strip alone', () => {
        // Event 31 gives the cell flag only (0x71F680): no pass list holds the tag, and since row 1.4b-2c-2 nothing walks
        // a trigger outside a raise (SPEC-TRIG-121), so the strip raise is its one way in.
        expect(eventAttach(BRIDGE)).toBe(ATTACH_CELL);
        const { h } = make([onBridge('P', TagRepeatType.Repeat)], { cellTags: [on('P-tag', 3, 4)] });
        const tagP = tagOf(h, 'P-tag');
        expect([h.manager.logicTags.includes(tagP), [...h.manager.houseTags.values()].flat().includes(tagP)]).toEqual([false, false]);
        destroy(h, bridgePiece(LOW_X));
        h.step();
        expect(fireTicks(h, 'P')).toEqual([0]);
    });

    test('1.4b-2b-2c AC-15 while no bridge piece is destroyed, a trigger whose only event is 31 does not fire and its check never runs', () => {
        const { h } = make([onBridge('P', TagRepeatType.Repeat)], { cellTags: [on('P-tag', 3, 4)] });
        const checks = spyChecks(h, 'P');
        h.runTo(5);
        expect(fireTicks(h, 'P')).toEqual([]);
        expect(checks).toEqual([]);
    });

    test('1.4b-2b-2c AC-16 the event 31 of a tag with the house flag holds only in a tick whose destroyed piece strip covers one of its cells', () => {
        // (3, 2) lies in the strip row r - 2 of LOW_X and in none of its piece rows; (3, 6) lies in neither. Since row
        // 1.4b-2c-2 the strip raise reaches a tag with the house flag too (SPEC-TRIG-121); its house raise 8 and its logic
        // raises leave 31 false (raised-kind-only, c:657504-657543).
        const { h } = make([walked('IN'), walked('OUT')], { cellTags: [on('IN-tag', 3, 2), on('OUT-tag', 3, 6)] });
        expect(h.manager.houseTags.get(houseA).map((t: any) => t.tag.id)).toEqual(['IN-tag', 'OUT-tag']);
        h.step();
        destroy(h, bridgePiece(LOW_X));
        h.step();
        h.step();
        expect(fireTicks(h, 'IN')).toEqual([1]);
        expect(fireTicks(h, 'OUT')).toEqual([]);
    });

    test('1.4b-2b-2c AC-17 a hit that leaves a bridge piece alive raises no 31', () => {
        const { h, seen } = make([onBridge('P', TagRepeatType.Repeat)], { cellTags: [on('P-tag', 3, 4)] });
        const piece = bridgePiece(LOW_X, { healthTrait: { health: 50 }, isBuilding: () => false });
        const shooter = { owner: houseB };
        h.emit(new InflictDamageEvent(piece, { obj: shooter }, 100, 0.5, 1, 1000, 500, 1000));
        h.emit(new ObjectAttackedEvent(piece, { obj: shooter }, false, 500));
        h.step();
        expect(pairs(seen)).toEqual([]);
        destroy(h, piece);
        h.step();
        expect(pairs(seen)).toEqual([['P-tag', BRIDGE]]);
        expect(fireTicks(h, 'P')).toEqual([1]);
    });

    test('1.4b-2b-2c AC-18 a destroyed bridge piece with no bridge spec raises no 31', () => {
        const { h, seen } = make([onBridge('P', TagRepeatType.Repeat)], { cellTags: [on('P-tag', 3, 4)] });
        destroy(h, bridgePiece(undefined));
        destroy(h, { ...bridgePiece(LOW_X), isBridge: () => false });
        h.step();
        expect(pairs(seen)).toEqual([]);
        destroy(h, bridgePiece(LOW_X));
        h.step();
        expect(pairs(seen)).toEqual([['P-tag', BRIDGE]]);
    });

    test('1.4b-2b-2c AC-19 a raise of another kind holds no event 31; a raise of 31 holds it', () => {
        const { h } = make([onBridge('P', TagRepeatType.Repeat)], { cellTags: [on('P-tag', 3, 4)] });
        const tagP = tagOf(h, 'P-tag');
        for (const kind of [E.ElapsedTime, E.EnteredBy, E.DestroyedByAny]) {
            expect({ kind, fired: h.manager.raiseEvent(tagP, kind, [], h.context) }).toEqual({ kind, fired: false });
        }
        expect(fireTicks(h, 'P')).toEqual([]);
        expect(h.manager.raiseEvent(tagP, BRIDGE, [], h.context)).toBe(true);
        expect(fireTicks(h, 'P')).toEqual([0]);
    });
});

const gameRes = locateGameRes();
if (!gameRes.dir) {
    console.warn(`[TriggerBridgeRaise] gameres-export not found; AC-20..AC-22 skipped. Searched: ${gameRes.searched.join(', ')}`);
}
let engine: Promise<HeadlessEngine> | undefined;
const getEngine = () => (engine ??= loadHeadlessEngine(gameRes.dir!));
const MAP_TIMEOUT_MS = 300_000;

/** A started campaign game on a retail map, with each trigger fire recorded as [trigger name, tick] and each raise of 31 as [tag id, tick]. */
async function mapGame(mapName: string): Promise<{ game: any; fires: Array<[string, number]>; raises: Array<[string, number]> }> {
    const mapFile = loadMapFile(await getEngine(), mapName);
    const game = await createHeadlessGame({
        mapFile, gameOpts: createCampaignGameOpts(mapName, 6), gameId: 'bridge-raise', timestamp: 1_765_670_400_000,
        localPlayerName: mapFile.basic.player,
    });
    game.start();
    const manager = game.triggers as any;
    const fires: Array<[string, number]> = [];
    const raises: Array<[string, number]> = [];
    const execute = manager.executeActions.bind(manager);
    manager.executeActions = (instance: any, targets: any, context: any) => {
        fires.push([instance.trigger.name, game.currentTick]);
        return execute(instance, targets, context);
    };
    const raise = manager.raiseEvent.bind(manager);
    manager.raiseEvent = (t: any, kind: number, ...rest: any[]) => {
        if (kind === BRIDGE) raises.push([t.tag.id, game.currentTick]);
        return raise(t, kind, ...rest);
    };
    return { game, fires, raises };
}

/** The distinct bridge specs of the map, as the pieces carry them. */
function bridgeSpecs(game: any): any[] {
    const specs = new Set<any>();
    for (const obj of game.world.getAllObjects()) {
        if (obj.isOverlay() && obj.isBridge() && obj.bridgeTrait?.bridgeSpec) specs.add(obj.bridgeTrait.bridgeSpec);
    }
    return [...specs];
}

/** The tag cells of every tag whose chain has an event 31, as [trigger name, cell]. */
function bridgeTagCells(game: any): Array<[string, any]> {
    const cells: Array<[string, any]> = [];
    for (const t of (game.triggers as any).tags) {
        if (!t.kinds.has(BRIDGE)) continue;
        for (const holder of t.attached) {
            if (!('rx' in holder) || typeof holder.isOverlay === 'function') continue;
            cells.push([t.instances.map((i: any) => i.trigger.name).join('+'), holder]);
        }
    }
    return cells;
}

const inStrip = (spec: any, c: any) => [...bridgeStrip(spec)].some(({ x, y }) => x === c.rx && y === c.ry);

describe.skipIf(!gameRes.dir)('AC-20..AC-22 the bridge 31 on the retail maps (SPEC-TRIG-118)', () => {
    test('1.4b-2b-2c AC-20 a destroyed piece of the bridge under Bridge2_Broke on all02umd raises 31 on its tag and fires it in that tick', async () => {
        // Both bridges of the pair have specs. The high bridges of all02umd span land
        // (clear, road, cliff cells), so the piece is the one in the column of the tag cell, not a water piece.
        const { game, fires, raises } = await mapGame('all02umd.map');
        const [[, tagCell]] = bridgeTagCells(game).filter(([name]) => name === 'Bridge2_Broke');
        const spec = bridgeSpecs(game).find((s) => inStrip(s, tagCell));
        const piece = game.world.getAllObjects().find((o: any) => o.isOverlay() && o.isBridge() && o.bridgeTrait?.bridgeSpec === spec
            && o.tile.rx === tagCell.rx);
        expect(piece).toBeDefined();
        game.update();
        const tick = game.currentTick;
        const tagId = (game.triggers as any).holderTag.get(tagCell).tag.id;
        game.destroyObject(piece, undefined, true);
        game.update();
        expect(fires.filter(([name]) => name === 'Bridge2_Broke')).toEqual([['Bridge2_Broke', tick]]);
        expect(raises.some(([id, at]) => id === tagId && at === tick)).toBe(true);
    }, MAP_TIMEOUT_MS);

    for (const [ac, name, x, y] of [
        [16, 'Bridge1_Broke', 112, 154],
        [17, 'Bridge3_Broke', 130, 60],
    ] as const) {
        test(`1.4b-2b-2d AC-${ac} destroying (${x}, ${y}) fires ${name} once in that tick`, async () => {
            const { game, fires } = await mapGame('all02umd.map');
            const piece = game.world.getAllObjects().find((o: any) => o.isOverlay() && o.isBridge()
                && o.tile.rx === x && o.tile.ry === y);
            expect(piece).toBeDefined();
            game.update();
            const tick = game.currentTick;
            game.destroyObject(piece, undefined, true);
            game.update();
            expect(fires.filter(([trigger]) => trigger === name)).toEqual([[name, tick]]);
        }, MAP_TIMEOUT_MS);
    }

    test('1.4b-2b-2c AC-21 the tag cells with 31 on all02umd and all04dmd each lie in the strip of one bridge', async () => {
        const where: Record<string, Array<[string, number]>> = {};
        for (const mapName of ['all02umd.map', 'all04dmd.map']) {
            const { game } = await mapGame(mapName);
            const specs = bridgeSpecs(game);
            for (const [name, c] of bridgeTagCells(game)) {
                where[name] = specs.filter((s) => inStrip(s, c)).map((s) => [`${s.start.rx},${s.start.ry}`, 1]);
            }
        }
        expect(where).toEqual({
            Bridge1_Broke: [['104,154', 1]],
            Bridge2_Broke: [['104,149', 1]],
            Bridge3_Broke: [['125,60', 1]],
            Bridge4_Broke: [['125,55', 1]],
            'Bridge Detect': [['154,67', 1]],
            '2nd Bridge Detect': [['139,109', 1]],
        });
    }, MAP_TIMEOUT_MS);

    test('1.4b-2b-2c AC-22 the repair of a destroyed bridge by its hut raises no 31', async () => {
        const { game, raises } = await mapGame('all04dmd.map');
        const [[, tagCell]] = bridgeTagCells(game).filter(([name]) => name === 'Bridge Detect');
        const spec = bridgeSpecs(game).find((s) => inStrip(s, tagCell));
        const hut = game.world.getAllObjects().find((o: any) => {
            const bounds = o.cabHutTrait?.findClosestBridgeBounds();
            return bounds && bounds.start === spec.start && bounds.end === spec.end;
        });
        expect(hut).toBeDefined();
        const piece = game.world.getAllObjects().find((o: any) => o.isOverlay() && o.isBridge() && o.bridgeTrait?.bridgeSpec === spec
            && getZoneType(getLandType(o.tile.terrainType)) === ZoneType.Water);
        game.update();
        game.destroyObject(piece, undefined, true);
        game.update();
        const afterDestroy = raises.length;
        expect(afterDestroy).toBeGreaterThan(0);
        expect(hut.cabHutTrait.canRepairBridge()).toBe(true);
        hut.cabHutTrait.repairBridge(game, hut.owner);
        game.update();
        game.update();
        expect(raises.length).toBe(afterDestroy);
        expect(spec.start === hut.cabHutTrait.findClosestBridgeBounds().start).toBe(true);
    }, MAP_TIMEOUT_MS);
});
