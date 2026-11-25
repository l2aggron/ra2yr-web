import { describe, expect, spyOn, test } from 'bun:test';
// HarvesterTrait first breaks the MoveTask import cycle (same trick as the other game tests).
import '@/game/gameobject/trait/HarvesterTrait';
import { GameApi } from '@/game/api/GameApi';
import { CrashableTrait } from '@/game/gameobject/trait/CrashableTrait';
import { CabHutTrait } from '@/game/gameobject/trait/CabHutTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { NotifyCrash } from '@/game/gameobject/trait/interface/NotifyCrash';
import { ObjectCrashingEvent } from '@/game/event/ObjectCrashingEvent';
import { LocomotorType } from '@/game/type/LocomotorType';
import { Traits } from '@/game/Traits';
import { Vector3 } from '@/game/math/Vector3';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { CheerTask } from '@/game/gameobject/task/CheerTask';
import { TaskRunner } from '@/game/gameobject/task/system/TaskRunner';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { StanceType } from '@/game/gameobject/infantry/StanceType';
import { SequenceType } from '@/game/art/SequenceType';
import { SelectionModel } from '@/game/gameobject/selection/SelectionModel';
import { SelectionLevel } from '@/game/gameobject/selection/SelectionLevel';
import { TerrainType } from '@/engine/type/TerrainType';
import { LandType } from '@/game/type/LandType';
import { SpeedType } from '@/game/type/SpeedType';
import { Terrain } from '@/game/map/Terrain';
import { TileOccupation } from '@/game/map/TileOccupation';
import { TileCollection } from '@/game/map/TileCollection';
import { PathFinder } from '@/game/map/pathFinder/PathFinder';

// Task upstream-take, S lane, G3-G5 (AC-15..AC-22).

describe('AC-15 GameApi.generateRandomInt is uniform over [min, max]', () => {
    function apiFeeding(next: () => number) {
        const api: any = new GameApi({ rules: {} } as any, false);
        api.generateRandom = next;
        return api as GameApi;
    }

    test('AC-15 an even grid of r in [0,1) gives min, inner values and max the same count', () => {
        const grid = 400;
        let i = 0;
        const api = apiFeeding(() => i++ / grid);
        const counts = new Map<number, number>();
        for (let n = 0; n < grid; n++) {
            const v = api.generateRandomInt(3, 6);
            counts.set(v, (counts.get(v) ?? 0) + 1);
        }
        expect([...counts.keys()].sort()).toEqual([3, 4, 5, 6]);
        for (const v of [3, 4, 5, 6]) {
            expect(counts.get(v)).toBe(100);
        }
    });

    test('AC-15 returns floor(r * (max - min + 1)) + min at the edges of the range', () => {
        expect(apiFeeding(() => 0).generateRandomInt(3, 6)).toBe(3);
        expect(apiFeeding(() => 0.999999).generateRandomInt(3, 6)).toBe(6);
        expect(apiFeeding(() => 0.5).generateRandomInt(0, 9)).toBe(5);
        expect(apiFeeding(() => 0.999999).generateRandomInt(7, 7)).toBe(7);
    });
});

describe('AC-16 / AC-17 CrashableTrait', () => {
    function crashingJet() {
        let crashCalls = 0;
        const spyTrait = { [NotifyCrash.onCrash]: () => { crashCalls++; } };
        const plainTrait = {};
        const worldPosition = new Vector3(1000, 5000, 0);
        const target: any = {
            isCrashing: true,
            direction: 90,
            rules: { locomotor: LocomotorType.Jumpjet, jumpjetCrash: 3 },
            traits: new Traits(),
            position: {
                worldPosition,
                tileElevation: 6,
                moveByLeptons3: (v: Vector3) => { worldPosition.add(v); },
            },
            tile: { onBridgeLandType: undefined },
            moveTrait: { handleTileChange: () => {}, handleElevationChange: () => {} },
        };
        Object.defineProperty(target, 'tileElevation', { get: () => target.position.tileElevation });
        target.traits.add(plainTrait);
        target.traits.add(spyTrait);
        const crashing: ObjectCrashingEvent[] = [];
        const destroyed: any[] = [];
        const context: any = {
            events: { dispatch: (e: any) => { if (e instanceof ObjectCrashingEvent) crashing.push(e); } },
            map: { isWithinHardBounds: () => true, getTileZone: () => ZoneType.Air, tileOccupation: {} },
            destroyObject: (obj: any) => destroyed.push(obj),
        };
        const trait: any = new CrashableTrait(target);
        return { trait, target, context, crashing, destroyed, worldPosition, crashCalls: () => crashCalls, spyTrait };
    }

    test('AC-16 first crashing tick notifies every NotifyCrash trait and dispatches one ObjectCrashingEvent, once over three ticks', () => {
        const w = crashingJet();
        for (let n = 0; n < 3; n++) {
            w.trait[NotifyTick.onTick](w.target, w.context);
        }
        expect(w.crashCalls()).toBe(1);
        expect(w.crashing.length).toBe(1);
        expect(w.crashing[0].gameObject).toBe(w.target);
        expect(w.destroyed.length).toBe(0);
    });

    test('AC-16 every NotifyCrash trait is told (two spies, one call each)', () => {
        const w = crashingJet();
        let second = 0;
        w.target.traits.add({ [NotifyCrash.onCrash]: () => { second++; } });
        w.trait[NotifyTick.onTick](w.target, w.context);
        w.trait[NotifyTick.onTick](w.target, w.context);
        expect(w.crashCalls()).toBe(1);
        expect(second).toBe(1);
    });

    test('AC-17 the crash motion advances on every tick including the first', () => {
        const w = crashingJet();
        const ys = [w.worldPosition.y];
        const dirs = [w.target.direction];
        for (let n = 0; n < 3; n++) {
            w.trait[NotifyTick.onTick](w.target, w.context);
            ys.push(w.worldPosition.y);
            dirs.push(w.target.direction);
        }
        // jumpjetCrash 3 -> the jet falls 3 leptons per tick, from the very first tick
        // (retail 0x54CA90 without a locomotor hold: a constant Crash, asm 586679-586697)
        expect(ys).toEqual([5000, 4997, 4994, 4991]);
        expect(new Set(dirs).size).toBe(4);
    });

    test('AC-17 a not-crashing target is left alone', () => {
        const w = crashingJet();
        w.target.isCrashing = false;
        w.trait[NotifyTick.onTick](w.target, w.context);
        expect(w.worldPosition.y).toBe(5000);
        expect(w.crashCalls()).toBe(0);
        expect(w.crashing.length).toBe(0);
    });
});

describe('AC-18 / AC-19 CabHutTrait.demolishBridge', () => {
    const piece = (opts: { low: boolean; water?: boolean; destroyed?: boolean }) => ({
        obj: {
            // A low bridge makes its own cell road (SPEC-BRDG-29), so whether it
            // spans water is the terrain's call, not the cell's land.
            tile: { terrainType: opts.water ? TerrainType.Water : TerrainType.Clear, landType: opts.low ? LandType.Road : LandType.Water },
            isLowBridge: () => opts.low,
            isDestroyed: !!opts.destroyed,
            deathType: undefined as any,
        },
    });
    function demolish(pieces: any[]) {
        const bridges = {
            findClosestBridgeSpec: () => ({ spec: true }),
            findBridgePieces: () => pieces,
        };
        const destroyedCalls: any[] = [];
        const context: any = {
            map: { getTileZone: (tile: any) => (tile.landType === LandType.Water ? ZoneType.Water : ZoneType.Ground) },
            destroyObject: (obj: any, attacker: any, flag: any) => destroyedCalls.push([obj, attacker, flag]),
        };
        const hut: any = new CabHutTrait({ tile: { rx: 0, ry: 0 } }, bridges);
        const attacker = { player: 'p' };
        hut.demolishBridge(context, attacker);
        return { destroyedCalls, attacker };
    }

    test('AC-18 destroys every piece not yet destroyed, except a low-bridge piece on a non-water tile', () => {
        const high = piece({ low: false });
        const lowWater = piece({ low: true, water: true });
        const lowLand = piece({ low: true, water: false });
        const { destroyedCalls, attacker } = demolish([high, lowWater, lowLand]);
        expect(destroyedCalls.map(c => c[0])).toEqual([high.obj, lowWater.obj]);
        expect(destroyedCalls.every(c => c[1] === attacker && c[2] === true)).toBe(true);
        expect(high.obj.deathType).toBeDefined();
        expect(lowLand.obj.deathType).toBeUndefined();
    });

    test('AC-19 a piece that is already destroyed is not destroyed again (any kind)', () => {
        const deadHigh = piece({ low: false, destroyed: true });
        const deadLowWater = piece({ low: true, water: true, destroyed: true });
        const deadLowLand = piece({ low: true, water: false, destroyed: true });
        const live = piece({ low: false });
        const { destroyedCalls } = demolish([deadHigh, deadLowWater, deadLowLand, live]);
        expect(destroyedCalls.map(c => c[0])).toEqual([live.obj]);
    });
});

describe('AC-20 CheerTask on an object that cannot cheer', () => {
    const cheerSequences = new Map([[SequenceType.Cheer, {}]]);
    const unit = (over: any) => ({
        isSpawned: true,
        stance: StanceType.None,
        isInfantry: () => true,
        art: { sequences: cheerSequences },
        ...over,
    });

    const cannotCheer: Array<[string, any]> = [
        ['not infantry', unit({ isInfantry: () => false })],
        ['no Cheer sequence', unit({ art: { sequences: new Map() } })],
        ['stance Prone', unit({ stance: StanceType.Prone })],
        ['stance Deployed', unit({ stance: StanceType.Deployed })],
    ];
    for (const [why, obj] of cannotCheer) {
        test(`AC-20 ${why}: onTick returns true and the non-cancellable task leaves the queue`, () => {
            const task = new CheerTask();
            expect(task.cancellable).toBe(false);
            const queue: any[] = [task];
            new TaskRunner().tick(queue, obj);
            expect(queue.length).toBe(0);
            expect(task.status).toBe(TaskStatus.Finished);
            expect(obj.stance).not.toBe(StanceType.Cheer);
            expect(new CheerTask().onTick(obj)).toBe(true);
        });
    }

    for (const stance of [StanceType.None, StanceType.Guard]) {
        test(`AC-20 an infantry with a Cheer sequence and stance ${StanceType[stance]} still cheers, then finishes`, () => {
            const obj = unit({ stance });
            const task = new CheerTask();
            const queue: any[] = [task];
            const runner = new TaskRunner();
            runner.tick(queue, obj);
            expect(obj.stance).toBe(StanceType.Cheer);
            expect(queue.length).toBe(1);
            for (let n = 0; n < 400 && queue.length; n++) {
                runner.tick(queue, obj);
            }
            expect(queue.length).toBe(0);
            expect(obj.stance).toBe(StanceType.None);
        });
    }
});

describe('AC-21 SelectionModel.isHovered', () => {
    const model = () => new SelectionModel({ isBuilding: () => false, rules: { selectable: true } } as any);
    test('AC-21 true exactly when the Hover bit is set: None, Hover, Selected, SelectedHover -> false, true, false, true', () => {
        const m = model();
        const seen: boolean[] = [];
        for (const level of [SelectionLevel.None, SelectionLevel.Hover, SelectionLevel.Selected, SelectionLevel.SelectedHover]) {
            m.setSelectionLevel(level);
            expect(m.getSelectionLevel()).toBe(level);
            seen.push(m.isHovered());
        }
        expect(seen).toEqual([false, true, false, true]);
        for (const value of seen) {
            expect(typeof value).toBe('boolean');
        }
    });
});

describe('AC-22 Terrain.computePath best-effort search toward an unreachable target', () => {
    const noopEvent = { subscribe: () => {}, unsubscribe: () => {} };

    /** A square map of clear ground; tiles inside `wallRect` are solid wall (speed 0). */
    function makeTerrain(size: number, wallRect: { from: number; to: number } | undefined) {
        const tiles: any[] = [];
        const tilesByRxy: any[] = new Array(size * size);
        for (let ry = 0; ry < size; ry++) {
            for (let rx = 0; rx < size; rx++) {
                const wall = !!wallRect && rx >= wallRect.from && rx <= wallRect.to && ry >= wallRect.from && ry <= wallRect.to;
                const tile = {
                    rx, ry, dx: rx - ry + size, dy: rx + ry, z: 0, rampType: 0, id: rx + '_' + ry,
                    landType: wall ? LandType.Wall : LandType.Clear, onBridgeLandType: undefined, terrainType: TerrainType.Clear,
                };
                tiles.push(tile);
                tilesByRxy[rx + ry * size] = tile;
            }
        }
        const collection: any = Object.create(TileCollection.prototype);
        collection.tiles = tiles;
        collection.tilesByRxy = tilesByRxy;
        collection.rSize = { width: size, height: size };
        collection.getByMapCoords = (x: number, y: number) =>
            x < 0 || y < 0 || x >= size || y >= size ? undefined : tilesByRxy[x + y * size];
        const occupation = new TileOccupation(collection);
        const mapBounds = {
            isWithinBounds: (t: any) => !!t && t.rx >= 0 && t.ry >= 0 && t.rx < size && t.ry < size,
            onLocalResize: noopEvent,
        };
        const landRules = { getLandRules: (landType: LandType) => ({ getSpeedModifier: () => (landType === LandType.Wall ? 0 : 1) }) };
        const terrain = new Terrain(collection, 'temperate' as any, mapBounds as any, occupation as any, landRules as any);
        return { terrain, tileAt: (rx: number, ry: number) => tilesByRxy[rx + ry * size] };
    }

    /** Runs computePath and returns the maxExpandedNodes of every PathFinder search it started. */
    function searchBudgets(run: () => void): number[] {
        const budgets: number[] = [];
        const find = PathFinder.prototype.find;
        const spy = spyOn(PathFinder.prototype, 'find').mockImplementation(function (this: any, ...args: [string, string]) {
            budgets.push(this.maxExpandedNodes);
            return find.apply(this, args);
        });
        try {
            run();
        } finally {
            spy.mockRestore();
        }
        return budgets;
    }

    test('AC-22 a target inside a solid block with no passable tile in reach is searched with at most 500 expanded nodes', () => {
        // The whole map is one solid block, so the search starts from the forced start node and
        // no fallback tile exists near the target: the "unreachable target" branch.
        const { terrain, tileAt } = makeTerrain(40, { from: 0, to: 39 });
        const budgets = searchBudgets(() => {
            terrain.computePath(SpeedType.Foot, false, tileAt(2, 2), false, tileAt(30, 30), false, { bestEffort: true });
        });
        expect(budgets.length).toBe(1);
        expect(budgets[0]).toBeLessThanOrEqual(500);
    });

    test('AC-22 a smaller caller budget is kept (min of the two)', () => {
        const { terrain, tileAt } = makeTerrain(40, { from: 0, to: 39 });
        const budgets = searchBudgets(() => {
            terrain.computePath(SpeedType.Foot, false, tileAt(2, 2), false, tileAt(30, 30), false, { bestEffort: true, maxExpandedNodes: 50 });
        });
        expect(budgets).toEqual([50]);
    });

    test('AC-22 a reachable target keeps the caller budget uncapped', () => {
        const { terrain, tileAt } = makeTerrain(40, undefined);
        const budgets = searchBudgets(() => {
            terrain.computePath(SpeedType.Foot, false, tileAt(2, 2), false, tileAt(30, 30), false, { bestEffort: true });
        });
        expect(budgets).toEqual([Number.POSITIVE_INFINITY]);
    });
});
