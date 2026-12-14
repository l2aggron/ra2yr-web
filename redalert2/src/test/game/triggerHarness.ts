// The TriggerManager harness that TriggerLoop.test.ts (row 1.4b-1), TriggerRaise.test.ts (row 1.4b-2a),
// TriggerObjectRaise.test.ts (row 1.4b-2b-1), TriggerCellRaise.test.ts (row 1.4b-2b-2a), TriggerZoneBridge.test.ts
// (row 1.4b-2b-2b), TriggerBridgeRaise.test.ts (row 1.4b-2b-2c) and TriggerHousePass.test.ts (row 1.4b-2c-2) share: a manager over a stub
// game, with the real trigger reader for `[Events]` lines, the real mission timer, and executors that record each fire
// instead of running it.
import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { IniFile } from '@/data/IniFile';
import { TriggerReader } from '@/data/map/trigger/TriggerReader';
import { TagRepeatType } from '@/data/map/tag/TagRepeatType';
import { CountdownTimer } from '@/game/CountdownTimer';
import { TriggerManager } from '@/game/trigger/TriggerManager';
import { GameMap } from '@/game/GameMap';

const reader = new TriggerReader();

/** The events of one `[Events]` line through the real reader, in INI order: pairs of [kind, value]. */
export function events(...pairs: Array<[number, number]>): any[] {
    const line = [pairs.length, ...pairs.flatMap(([kind, value]) => [kind, 0, value])].join(',');
    const section = new IniFile(`[Events]\nTRIG=${line}\n`).getSection('Events') as any;
    return (reader as any).readEvents(section).events.get('TRIG');
}

export interface TriggerSpec {
    id: string;
    events: any[];
    repeat?: TagRepeatType;
    disabled?: boolean;
    /** The campaign slider flags; the harness runs at slider 1 (Normal). */
    flags?: [boolean, boolean, boolean];
    /** The tag of the root trigger this one is linked under; default: a tag of its own, `<id>-tag`. */
    tag?: any;
    /** The trigger this one links to (`[Triggers]` token 2), which shares the tag. */
    attached?: any;
    /** The action kind (default 0). The harness never runs it; the kind decides the attach flags. */
    actionType?: number;
    /** A global slot the recorded fire sets to true, as action 28 would. */
    setsGlobal?: number;
    /** The trigger's `House=` (a name of `HarnessOptions.countries`); default `<none>`, HouseType 0. */
    house?: string;
}

/** A map tag as TagsReader makes it: `triggerId` names the root trigger of its chain. */
export function tag(id: string, repeat: TagRepeatType, rootTriggerId: string): any {
    return { id, repeatType: repeat, name: id, triggerId: rootTriggerId };
}

export function trigger(spec: TriggerSpec): any {
    const [easy, medium, hard] = spec.flags ?? [true, true, true];
    return {
        id: spec.id, name: spec.id, houseName: spec.house ?? '<none>', disabled: spec.disabled ?? false,
        difficulties: { easy, medium, hard },
        events: spec.events, actions: [{ type: spec.actionType ?? 0, setsGlobal: spec.setsGlobal }],
        tag: spec.tag ?? tag(`${spec.id}-tag`, spec.repeat ?? TagRepeatType.OnceAny, spec.id),
        attachedTrigger: spec.attached,
    };
}

export interface Harness {
    manager: any;
    context: any;
    /** The mission timer, `context.countdownTimer`. */
    timer: CountdownTimer;
    /** [trigger id, tick] per fire, in fire order. */
    fired: Array<[string, number]>;
    /** [trigger id, the targets the actions got] per fire, in fire order. */
    firedTargets: Array<[string, any[]]>;
    /** The [min, max] of every generateRandomInt call. */
    draws: Array<[number, number]>;
    emit(event: any): void;
    /** One game tick: the manager's update, the mission timer's update, then the tick advances. */
    step(): void;
    /** Steps until (and including) `tick`. */
    runTo(tick: number): void;
    instance(id: string): any;
}

export interface HarnessOptions {
    startTick?: number;
    players?: any[];
    objects?: any[];
    random?: (min: number, max: number) => number;
    locals?: Map<number, any>;
    /** The map's `[Tags]` list in section order; default: the triggers' tags in trigger order. */
    tags?: any[];
    /** The map's cells (objects with `rx`, `ry`, and `onBridgeLandType` where a bridge is); `tiles.getByMapCoords` finds them. */
    cells?: any[];
    /** The map's `[CellTags]` lines as CellTagsReader makes them, in section order. */
    cellTags?: Array<{ tagId: string; coords: { x: number; y: number } }>;
    /** `[Map] Size` width and height (default 10 x 10); the real `GameMap.getLineScanRect` reads them. */
    mapSize?: { width: number; height: number };
    /** The cell of each waypoint number, for event 34. */
    waypoints?: Record<number, any>;
    /** `[Map] LocalSize` in cells (default: x = y = 0 and the width and height of `mapSize`), read by the usable-area test of event 24. */
    localSize?: { x: number; y: number; width: number; height: number };
    /**
     * The zone fake behind `map.terrain.getIslandIdMap(speedType, isInfantry, crushesAllWalls).get(cell, onBridge)`: the zone id of
     * `cell` at bridge level when `onBridge`, for the graph of `key`; undefined for a cell in no zone. Default: every cell is zone 1.
     */
    zones?: (cell: any, onBridge: boolean, key: { speedType: unknown; isInfantry: boolean; crushesAllWalls: boolean }) => number | undefined;
    /** The HouseType names in index order, which a trigger's `house` names (rules `[Countries]`); default none. */
    countries?: string[];
}

/** A cell of the map at retail cell X `rx`, Y `ry`, height 0, with no bridge. */
export function cell(rx: number, ry: number, extra: Record<string, unknown> = {}): any {
    return { rx, ry, z: 0, onBridgeLandType: undefined, ...extra };
}

/** Every cell with 0 <= rx, ry < size. */
export function grid(size: number): any[] {
    const cells: any[] = [];
    for (let ry = 0; ry < size; ry++) {
        for (let rx = 0; rx < size; rx++) cells.push(cell(rx, ry));
    }
    return cells;
}

/**
 * A TriggerManager over a stub game at tick `startTick`: a campaign at slider 1 with `players`, the
 * map's `triggers` and tags, and the tagged `objects`. Each fire is recorded, not executed; a trigger
 * made with `setsGlobal` also sets that global. `random` answers generateRandomInt (default: the minimum).
 */
export function harness(triggers: any[], opts: HarnessOptions = {}): Harness {
    const manager: any = new TriggerManager();
    const fired: Harness['fired'] = [];
    const firedTargets: Harness['firedTargets'] = [];
    const draws: Harness['draws'] = [];
    const timer = new CountdownTimer();
    let listener: (event: any) => void = () => {};
    const tags = opts.tags ?? [...new Set(triggers.map((t) => t.tag))];
    const size = opts.mapSize ?? { width: 10, height: 10 };
    const zones = opts.zones ?? (() => 1);
    const context: any = {
        isCampaign: true,
        gameOpts: { campaign: { scenario: 'test.map', difficulty: 1 } },
        // [AudioVisual] ConditionRed as rulesmd.ini sets it, read by the damage raises (SPEC-TRIG-107).
        rules: {
            globalVariableNames: [], audioVisual: { conditionRed: 0.25 },
            findCountryByName: (name: string) => opts.countries?.find((id) => id.toLowerCase() === name.toLowerCase()),
            getCountryNames: () => opts.countries ?? [],
        },
        map: {
            getCellTags: () => opts.cellTags ?? [],
            getVariables: () => opts.locals ?? new Map(),
            getTriggers: () => triggers,
            getTags: () => tags,
            tiles: { getByMapCoords: (x: number, y: number) => opts.cells?.find((c) => c.rx === x && c.ry === y) },
            getLineScanRect: () => (GameMap.prototype as any).getLineScanRect.call({ mapFile: { fullSize: size } }),
            getTileAtWaypoint: (n: number) => opts.waypoints?.[n],
            // MapBounds keeps the full size in half cells (MapBounds.fromMapFile) and the raw local size in cells.
            mapBounds: {
                getFullSize: () => ({ width: 2 * size.width, height: 2 * size.height }),
                getRawLocalSize: () => opts.localSize ?? { x: 0, y: 0, width: size.width, height: size.height },
            },
            terrain: {
                getIslandIdMap: (speedType: unknown, isInfantry: boolean, crushesAllWalls: boolean) => ({
                    get: (tile: any, onBridge: boolean) => zones(tile, onBridge, { speedType, isInfantry, crushesAllWalls }),
                }),
            },
        },
        world: { getAllObjects: () => opts.objects ?? [] },
        events: {
            subscribe: (fn: (event: any) => void) => { listener = fn; return { dispose: () => undefined }; },
            dispatch: (event: any) => listener(event),
        },
        getAllPlayers: () => opts.players ?? [],
        currentTick: opts.startTick ?? 0,
        countdownTimer: timer,
        generateRandomInt: (min: number, max: number) => {
            draws.push([min, max]);
            return (opts.random ?? ((lo: number) => lo))(min, max);
        },
    };
    // The variable events read the store through the game's `triggers` (GlobalVariableCondition.ts).
    context.triggers = manager;
    manager.executorFactory = {
        create: (action: any, trig: any) => ({
            execute: (_context: any, targets: any[]) => {
                fired.push([trig.id, context.currentTick]);
                firedTargets.push([trig.id, [...targets]]);
                if (action.setsGlobal !== undefined) {
                    manager.toggleGlobalVariable(action.setsGlobal, true);
                }
            },
        }),
    };
    manager.init(context);
    // Game.update runs the triggers, then the mission timer (Game.ts).
    const step = () => {
        manager.update(context);
        timer.update(context);
        context.currentTick++;
    };
    return {
        manager, context, timer, fired, firedTargets, draws,
        emit: (event) => listener(event),
        step,
        runTo: (tick) => {
            while (context.currentTick <= tick) step();
        },
        instance: (id) => manager.triggerInstances.get(id),
    };
}

/**
 * A bridge piece as the trigger code reads it (row 1.4b-2b-2c): a bridge overlay whose BridgeTrait carries `spec`
 * (Bridges.ts `BridgeSpec`: the head cells `start`, `end` with `rx`, `ry`, and `isHigh`); `spec` undefined gives a
 * piece with no spec. Not alive once `isDestroyed` is set.
 */
export function bridgePiece(spec: { start: { rx: number; ry: number }; end: { rx: number; ry: number }; isHigh: boolean } | undefined, extra: Record<string, unknown> = {}): any {
    return {
        name: 'bridge', isDestroyed: false,
        isOverlay: () => true, isBridge: () => true, isVehicle: () => false, isTechno: () => false,
        bridgeTrait: { bridgeSpec: spec },
        ...extra,
    };
}

/** A house of HouseType 0 (the one `House=<none>` names) that owns a building of type index 0. */
export const houseOwningBuilding0 = () => ({ country: { id: 0 }, buildings: [{ rules: { index: 0 } }] });

/** The ticks at which trigger `id` fired. */
export const fireTicks = (h: Harness, id: string) => h.fired.filter(([fid]) => fid === id).map(([, tick]) => tick);

/**
 * Wraps every condition's check of trigger `id`: records [eventIndex, tick, result] per call. A condition with no check
 * of its own (PlainKindCondition, which the walk decides before any check, SPEC-TRIG-108) gets one that answers false,
 * so a call that must not happen shows in the record.
 */
export function spyChecks(h: Harness, id: string): Array<[number, number, unknown]> {
    const calls: Array<[number, number, unknown]> = [];
    for (const condition of h.instance(id).conditions) {
        const check = condition.check?.bind(condition) ?? (() => false);
        condition.check = (...args: any[]) => {
            const result = check(...args);
            calls.push([condition.event.eventIndex, h.context.currentTick, result]);
            return result;
        };
    }
    return calls;
}
