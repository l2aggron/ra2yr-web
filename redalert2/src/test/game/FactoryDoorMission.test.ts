import { describe, expect, test } from 'bun:test';
// Game/FactoryTrait sit in an import cycle (MoveTask <-> harvester tasks);
// loading HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { BuildStatus } from '@/game/gameobject/BuildStatus';
import { ScatterTask } from "@/game/gameobject/task/ScatterTask";
import { FactoryDoorStage, FactoryStatus, FactoryTrait } from '@/game/gameobject/trait/FactoryTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { ExitFactoryTask, isOnContactWarFactoryCell } from '@/game/gameobject/task/move/ExitFactoryTask';
import { TaskRunner } from '@/game/gameobject/task/system/TaskRunner';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { ProductionQueue, QueueStatus, QueueType } from '@/game/player/production/ProductionQueue';
import { MissionControlRules } from '@/game/rules/MissionControlRules';
import { FactoryType, TechnoRules } from '@/game/rules/TechnoRules';
import { LocomotorType } from '@/game/type/LocomotorType';
import { Mission } from '@/game/type/Mission';

// Task yr-factory-door-holds-next-delivery (yr-port 5.5e).
//
// Retail BuildingClass::Mission_Unload 0x44D880, the WeaponsFactory branch
// (gamemd.exe.c:66085-66581). Every call is one poll and returns the delay to
// the next one, RoundToInt([Unload] Rate x 900) + Random(0, 2) (c:66578-66580),
// so .016 polls every 14-16 ticks with one synced draw per poll. One stage per
// poll: 0 arms the door timer for DeployTime x 900 (c:66203-66228), 1 clears the
// exit cell (c:66229-66235), 2 waits for the door and sends the unit, or closes
// if the unit is gone (c:66236-66385), 3 waits for the link +0x418 to drop and
// arms the closing timer (c:66386-66393), 4 waits for it and ends the mission
// (c:66394-66400). KickOutUnit 0x443C60 (c:59396-59428) refuses a factory whose
// mission is Unload, so the next Ready vehicle waits for the closed door or
// goes to another idle war factory.

// Verbatim excerpt of [GAWEAP] in kflow/sources/gamemd-decompile/cache/rulesmd.ini.
const RULES_INI = `
[GAWEAP]
WeaponsFactory=yes
Factory=UnitType
DeployTime=.044
`;
const GAWEAP = new TechnoRules(ObjectType.Building, new IniFile(RULES_INI).getSection('GAWEAP'), 0, {} as any);
const FOUNDATION = { width: 5, height: 3 };
const MTNK: any = { type: ObjectType.Vehicle, name: 'MTNK', trainable: false, consideredAircraft: false };

/** trunc(.016 x 900) = 14: the Unload poll before the draw. */
const POLL_BASE = 14;
/** trunc(.044 x 900) = 39: the door timer each way. */
const DOOR_TICKS = 39;

interface SceneOpts {
    /** The value every Random(0, 2) returns. */
    draw?: number;
    /** War factories of the owner; the first is the primary one. */
    factories?: number;
    /** Items in the vehicle queue, Ready from the start. */
    items?: number;
}

function scene(opts: SceneOpts = {}) {
    const draw = opts.draw ?? 0;
    const tiles = new Map<string, any>();
    const tileAt = (rx: number, ry: number) => {
        const key = rx + ',' + ry;
        if (!tiles.has(key)) {
            tiles.set(key, { rx, ry, z: 0 });
        }
        return tiles.get(key);
    };
    const onFootprint = (tile: any, building: any) => tile.rx >= building.tile.rx &&
        tile.rx < building.tile.rx + FOUNDATION.width &&
        tile.ry >= building.tile.ry &&
        tile.ry < building.tile.ry + FOUNDATION.height;

    const draws: { tick: number; min: number; max: number }[] = [];
    const spawned: { unit: any; tile: any; tick: number }[] = [];
    const units: any[] = [];
    const ground = new Map<any, any[]>();
    const unload = new MissionControlRules();
    // Any other mission polls far slower, so reading the wrong record shows.
    const other = new MissionControlRules();
    other.rate = 0.1;
    const world: any = {
        currentTick: 100,
        generateRandomInt: (min: number, max: number) => {
            draws.push({ tick: world.currentTick, min, max });
            return draw;
        },
        rules: { missionControl: (mission: Mission) => mission === Mission.Unload ? unload : other },
        map: {
            tiles: { getByMapCoords: tileAt },
            getGroundObjectsOnTile: (tile: any) => ground.get(tile) ?? [],
            tileOccupation: {
                isTileOccupiedBy: (tile: any, building: any) => onFootprint(tile, building),
                getObjectsOnTileByLayer: () => [],
            },
        },
        createUnitForPlayer: (rules: any, owner: any) => {
            const unit: any = {
                rules,
                owner,
                isDestroyed: false,
                isSpawned: true,
                zone: ZoneType.Ground,
                direction: 0,
                position: { tileElevation: 0, subCell: undefined },
                isInfantry: () => false,
                tasks: [] as any[],
                moves: [] as { tick: number; task: any }[],
            };
            unit.unitOrderTrait = {
                addTask: (task: any) => unit.tasks.push(task),
                // The exit move is recorded, not run: MoveTask's path machinery
                // wants a whole live game and is exercised elsewhere.
                addTaskNext: (task: any) => unit.moves.push({ tick: world.currentTick, task }),
                getCurrentTask: () => unit.tasks[0],
                hasTasks: () => unit.tasks.length > 0,
            };
            units.push(unit);
            return unit;
        },
        spawnObject: (unit: any, tile: any) => {
            unit.tile = tile;
            spawned.push({ unit, tile, tick: world.currentTick });
        },
        traits: { filter: () => [] },
        events: { dispatch: () => undefined },
    };

    const queue = new ProductionQueue(QueueType.Vehicles, 10, 10);
    queue.push(MTNK, opts.items ?? 1, 100);
    queue.status = QueueStatus.Ready;

    let primary: any;
    const owner: any = {
        name: 'allies',
        buildings: new Set<any>(),
        canProduceVeteran: () => false,
        addUnitsBuilt: () => undefined,
    };
    owner.production = {
        getPrimaryFactory: () => primary,
        getQueueForFactory: () => queue,
    };
    const factories: any[] = [];
    for (let i = 0; i < (opts.factories ?? 1); i++) {
        const rx = 10 + 20 * i;
        const ry = 20;
        const building: any = {
            name: 'GAWEAP',
            rules: GAWEAP,
            owner,
            isSpawned: true,
            buildStatus: BuildStatus.Ready,
            tile: tileAt(rx, ry),
            art: { height: 4 },
            getFoundation: () => FOUNDATION,
            warpedOutTrait: { isActive: () => false },
        };
        building.factoryTrait = new FactoryTrait(FactoryType.UnitType);
        building.rallyTrait = {
            getRallyPoint: () => tileAt(rx + FOUNDATION.width + 3, ry + 1),
            findRallyNodeForUnit: () => undefined,
        };
        owner.buildings.add(building);
        factories.push(building);
    }
    primary = factories[0];

    const runner = new TaskRunner();
    /** One game tick: the buildings' traits first, then the units' orders. */
    const step = () => {
        world.currentTick++;
        for (const factory of factories) {
            factory.factoryTrait[NotifyTick.onTick](factory, world);
        }
        for (const unit of units) {
            if (!unit.isDestroyed) {
                runner.tick(unit.tasks, unit);
            }
        }
    };
    const stepUntil = (done: () => boolean, limit = 400) => {
        for (let i = 0; i < limit; i++) {
            if (done()) return;
            step();
        }
        throw new Error('the condition never came true');
    };
    /** Drives the unit off the footprint, as its exit move would. */
    const clear = (unit: any) => {
        unit.tile = tileAt(unit.tile.rx + 8, unit.tile.ry);
    };
    return { world, queue, factories, spawned, draws, step, stepUntil, clear, tileAt, ground };
}

/** Delivers the first unit and returns its spawn tick. */
function deliverFirst(s: ReturnType<typeof scene>) {
    s.stepUntil(() => s.spawned.length > 0);
    return s.spawned[0];
}

describe('the unit waits for the third poll (AC-1, AC-2)', () => {
    for (const draw of [0, 2]) {
        const interval = POLL_BASE + draw;
        test(`all draws ${draw}: the move comes ${3 * interval} ticks after stage 0`, () => {
            const s = scene({ draw });
            const first = deliverFirst(s);
            const unit = first.unit;
            // Stage 0 polls in the delivery tick.
            expect(s.draws.map((d) => d.tick)).toEqual([first.tick]);
            s.stepUntil(() => unit.moves.length > 0);
            expect(unit.moves.length).toBe(1);
            expect(unit.moves[0].task).toBeInstanceOf(ExitFactoryTask);
            expect(unit.moves[0].tick - first.tick).toBe(3 * interval);
            // The polls are stage 0, 1, 2 (door not open yet: 2 x interval < 39) and 2 again.
            expect(2 * interval).toBeLessThan(DOOR_TICKS);
            expect(s.draws.map((d) => d.tick - first.tick)).toEqual([0, interval, 2 * interval, 3 * interval]);
            expect(s.draws.every((d) => d.min === 0 && d.max === 2)).toBe(true);
        });
    }

    test('until the move the unit holds an order a player cannot cancel', () => {
        const s = scene();
        const unit = deliverFirst(s).unit;
        for (let i = 0; i < 40; i++) {
            expect(unit.tasks.length).toBe(1);
            expect(unit.tasks[0].cancellable).toBe(false);
            s.step();
        }
        expect(unit.moves.length).toBe(0);
    });
});

describe('the door closes 42..64 ticks after the unit clears (AC-3, AC-4)', () => {
    // Clearing right after a poll waits a whole interval for stage 3; clearing
    // on a poll tick starts the closing timer at once.
    const cases = [
        { draw: 0, clearAfterMove: 15, held: 55 },
        { draw: 0, clearAfterMove: 28, held: 42 },
        { draw: 2, clearAfterMove: 1, held: 63 },
    ];
    for (const { draw, clearAfterMove, held } of cases) {
        test(`all draws ${draw}, cleared ${clearAfterMove} ticks after the move: closed ${held} ticks later`, () => {
            const s = scene({ draw });
            const unit = deliverFirst(s).unit;
            const factory = s.factories[0].factoryTrait;
            s.stepUntil(() => unit.moves.length > 0);
            const clearAt = unit.moves[0].tick + clearAfterMove;
            s.stepUntil(() => s.world.currentTick === clearAt - 1);
            s.clear(unit);
            s.step();
            expect(factory.deliveringUnit).toBeUndefined();
            expect(factory.isDoorOpen()).toBe(true);
            s.stepUntil(() => !factory.isDoorOpen());
            const closed = s.world.currentTick - clearAt;
            expect(closed).toBe(held);
            expect(closed).toBeGreaterThanOrEqual(42);
            expect(closed).toBeLessThanOrEqual(64);
            expect(factory.status).toBe(FactoryStatus.Idle);
        });
    }
});

describe('the next Ready vehicle waits for the closed door (AC-5)', () => {
    test('a second item made Ready during stage 1 spawns only after the door has closed', () => {
        const s = scene({ items: 2 });
        const first = deliverFirst(s);
        const factory = s.factories[0].factoryTrait;
        expect(s.queue.status).toBe(QueueStatus.Active);
        // Stage 1 runs on the poll 14 ticks after the delivery.
        s.stepUntil(() => s.world.currentTick === first.tick + 5);
        s.queue.status = QueueStatus.Ready;
        s.stepUntil(() => first.unit.moves.length > 0);
        s.stepUntil(() => s.world.currentTick === first.unit.moves[0].tick + 15);
        s.clear(first.unit);
        let closedAt: number | undefined;
        s.stepUntil(() => {
            if (closedAt === undefined && !factory.isDoorOpen()) closedAt = s.world.currentTick;
            return s.spawned.length > 1;
        });
        expect(closedAt).toBeDefined();
        const second = s.spawned[1];
        expect(second.tick).toBeGreaterThan(closedAt!);
        // ceiling: retail's stage-4 hand-off to Guard is not traced, so the gap
        // after the closed door is pinned only from below (see FactoryTrait stage 4).
        expect(second.tick - closedAt!).toBeGreaterThanOrEqual(1);
        expect(second.tick - first.tick).toBeGreaterThanOrEqual(42 + 15 + 42);
    });
});

describe('the door mission draws only on its polls (AC-7)', () => {
    test('one draw per poll of a delivery, and none while the factory is idle', () => {
        const s = scene();
        const first = deliverFirst(s);
        const factory = s.factories[0].factoryTrait;
        s.stepUntil(() => first.unit.moves.length > 0);
        s.stepUntil(() => s.world.currentTick === first.unit.moves[0].tick + 15);
        s.clear(first.unit);
        s.stepUntil(() => !factory.isDoorOpen());
        // Polls at 0, 14, 28, 42 (move), 56 (unit inside), 70 (closing timer),
        // 84, 98, 112 (door closed): nine, the last one included.
        expect(s.draws.map((d) => d.tick - first.tick)).toEqual([0, 14, 28, 42, 56, 70, 84, 98, 112]);
        const delivered = s.draws.length;
        for (let i = 0; i < 300; i++) s.step();
        expect(s.draws.length).toBe(delivered);
    });

    test('a war factory that never delivers never draws', () => {
        const s = scene({ items: 0 });
        s.queue.status = QueueStatus.Idle;
        for (let i = 0; i < 300; i++) s.step();
        expect(s.draws.length).toBe(0);
        expect(s.spawned.length).toBe(0);
    });
});

describe('a unit gone before stage 2 goes straight to the close (AC-6)', () => {
    test('stage 2 finds no unit once the door is open and arms the closing timer', () => {
        const s = scene();
        const first = deliverFirst(s);
        const factory = s.factories[0].factoryTrait;
        s.stepUntil(() => s.world.currentTick === first.tick + 20);
        first.unit.isDestroyed = true;
        s.stepUntil(() => !factory.isDoorOpen());
        // Stage 2 at 42 (door open, no unit): closing timer to 81, polls 56, 70, 84.
        expect(s.world.currentTick - first.tick).toBe(84);
        expect(first.unit.moves.length).toBe(0);
        expect(s.draws.map((d) => d.tick - first.tick)).toEqual([0, 14, 28, 42, 56, 70, 84]);
    });
});

describe('another idle war factory takes the Ready vehicle (AC-8)', () => {
    test('while the primary factory closes its door, the second one delivers', () => {
        const s = scene({ factories: 2, items: 2 });
        const first = deliverFirst(s);
        const [primary, sibling] = s.factories;
        expect(primary.factoryTrait.deliveringUnit).toBe(first.unit);
        s.stepUntil(() => first.unit.moves.length > 0);
        s.stepUntil(() => s.world.currentTick === first.unit.moves[0].tick + 15);
        s.clear(first.unit);
        s.step();
        expect(primary.factoryTrait.deliveringUnit).toBeUndefined();
        expect(primary.factoryTrait.isDoorOpen()).toBe(true);
        s.queue.status = QueueStatus.Ready;
        s.step();
        expect(s.spawned.length).toBe(2);
        const second = s.spawned[1];
        expect(second.tick).toBe(s.world.currentTick);
        expect(sibling.factoryTrait.deliveringUnit).toBe(second.unit);
        expect(second.tile).toBe(s.tileAt(sibling.tile.rx + 2, sibling.tile.ry + 1));
        expect(primary.factoryTrait.isDoorOpen()).toBe(true);
    });
});

describe('a sale stops the delivery at the door (SPEC-PROD-45)', () => {
    test('stage 2 under BuildDown gives no move and lets the unit go', () => {
        const s = scene();
        const first = deliverFirst(s);
        s.stepUntil(() => s.world.currentTick === first.tick + 30);
        s.factories[0].buildStatus = BuildStatus.BuildDown;
        s.stepUntil(() => s.world.currentTick === first.tick + 50);
        expect(first.unit.moves.length).toBe(0);
        expect(first.unit.tasks.length).toBe(0);
    });
});

describe('the hand-off goes only to the same building type (yr-factory-handoff-same-type)', () => {
    for (const [name, taker] of [['GAWEAP', 1], ['NAWEAP', 0]] as const) test(`AC-1: beside a GAWEAP with its door open an idle ${name} ${taker ? 'takes' : 'leaves'} the Ready vehicle`, () => {
        const s = scene({ factories: 2, items: 2 });
        s.factories[0].name = 'GAWEAP';
        s.factories[1].name = name;
        const first = deliverFirst(s);
        s.queue.status = QueueStatus.Ready;
        s.stepUntil(() => first.unit.moves.length > 0);
        s.stepUntil(() => s.world.currentTick === first.unit.moves[0].tick + 15);
        s.clear(first.unit);
        s.stepUntil(() => s.spawned.length > 1);
        const at = s.factories.findIndex((f: any) => {
            const { rx, ry } = s.spawned[1].tile;
            return rx >= f.tile.rx && rx < f.tile.rx + FOUNDATION.width && ry >= f.tile.ry && ry < f.tile.ry + FOUNDATION.height;
        });
        expect(at).toBe(taker);
    });
});

describe('the factory link protects a held vehicle (yr-factory-held-unit-chronoshift)', () => {
    test('AC-1: from the delivery to the release the vehicle counts as in contact with its war factory', () => {
        const s = scene();
        const first = deliverFirst(s);
        first.unit.isVehicle = () => true;
        first.unit.tile = first.tile;
        first.unit.unitOrderTrait.getCurrentTask = () => first.unit.tasks[0];
        expect(isOnContactWarFactoryCell(first.unit, s.world.map)).toBe(true);
        first.unit.tile = s.tileAt(first.tile.rx + 40, first.tile.ry);
        expect(isOnContactWarFactoryCell(first.unit, s.world.map)).toBe(false);
    });
});

describe('SPEC-PROD-54 gate clearance', () => {
    function delivery() {
        const s = scene();
        const first = deliverFirst(s);
        const gate = s.tileAt(14, 21);
        const factory = s.factories[0].factoryTrait;
        const queued: any[] = [];
        const stand = (tile = gate, type = ObjectType.Vehicle) => {
            const tasks: any[] = [];
            const obj: any = {
                tile, type, tasks, rules: {}, owner: s.factories[0].owner,
                isVehicle: () => type === ObjectType.Vehicle,
                isInfantry: () => type === ObjectType.Infantry,
                isOverlay: () => type === ObjectType.Overlay,
                isSmudge: () => type === ObjectType.Smudge,
                unitOrderTrait: {
                    getTasks: () => tasks,
                    addTask: (task: any) => { queued.push(obj); tasks.push(task); },
                    addTaskNext: (task: any) => tasks.splice(1, 0, task),
                    canResume: () => true,
                },
            };
            s.ground.set(tile, [...s.world.map.getGroundObjectsOnTile(tile), obj]);
            return obj;
        };
        const poll = () => {
            const next = s.world.currentTick + POLL_BASE;
            s.stepUntil(() => s.world.currentTick === next);
            return factory.debugGetState().doorStage;
        };
        return { ...s, first, stand, queued, gate, poll };
    }

    test('AC-1 AC-5: a blocker skipped mid-step holds past DeployTime until the first empty poll', () => {
        const s = delivery();
        const stuck = s.stand();
        stuck.tasks.push({ isRunning: () => false });
        stuck.moveTrait = { isMoving: () => true };
        for (let i = 0; i < 4; i++) expect(s.poll()).toBe(FactoryDoorStage.ClearExit);
        expect(s.first.unit.moves).toHaveLength(0);
        s.clear(stuck);
        expect(s.poll()).toBe(FactoryDoorStage.Release);
        expect(s.first.unit.moves).toHaveLength(0);
        expect(s.poll()).toBe(FactoryDoorStage.AwaitClear);
        expect(s.first.unit.moves).toHaveLength(1);
    });

    test('AC-2 AC-3: both houses on the gate, then all eight neighbours clockwise from north', () => {
        const s = delivery();
        const tank = s.stand();
        tank.owner = { name: 'enemy' };
        const gi = s.stand(s.gate, ObjectType.Infantry);
        const ring = [[14, 20], [15, 20], [15, 21], [15, 22], [14, 22], [13, 22], [13, 21], [13, 20]]
            .map(([x, y]) => s.stand(s.tileAt(x, y)));
        s.stand(s.tileAt(15, 21)).onBridge = true;
        s.poll();
        const expected = [tank, gi, ...ring];
        expect(s.queued).toHaveLength(expected.length);
        expected.forEach((obj, i) => {
            expect(s.queued[i]).toBe(obj);
            expect(obj.tasks[0]).toBeInstanceOf(ScatterTask);
            expect(obj.tasks[0].options?.awayFrom).toEqual(i >= 2 ? { x: 3712, y: 5504 } : undefined);
        });
    });

    test('AC-2 AC-3: deployed infantry stands up and goes, a hovercraft stays', () => {
        const s = delivery();
        const gi = s.stand(s.gate, ObjectType.Infantry);
        const beside = s.stand(s.tileAt(15, 21), ObjectType.Infantry);
        const stood: any[] = [];
        for (const man of [gi, beside]) {
            man.deployerTrait = { isDeployed: () => !stood.includes(man), setDeployed: (on: boolean) => { if (!on) stood.push(man); } };
        }
        const robot = s.stand(s.tileAt(14, 22));
        robot.rules.locomotor = LocomotorType.Hover;
        s.poll();
        expect(stood).toEqual([gi, beside]);
        expect(s.queued).toEqual([gi, beside]);
        expect(robot.tasks).toHaveLength(0);
    });

    test('AC-4 AC-6: bridge, reservation, invisible or destroyed unit and decals leave the gate empty', () => {
        const s = delivery();
        s.stand().onBridge = true;
        s.stand().tile = s.tileAt(16, 21);
        s.stand().rules.invisibleInGame = true;
        s.stand().isDestroyed = true;
        s.stand(s.gate, ObjectType.Overlay);
        s.stand(s.gate, ObjectType.Smudge);
        s.stand(s.tileAt(15, 22));
        expect(s.poll()).toBe(FactoryDoorStage.Release);
        expect(s.queued).toHaveLength(0);
    });

    test('AC-7: each blocked poll draws once after queueing scatters', () => {
        const s = delivery();
        const blocker = s.stand(s.gate, ObjectType.Terrain);
        const neighbour = s.stand(s.tileAt(15, 22));
        // Mark the enqueue with a distinct draw. Real ScatterTask draws later on start.
        neighbour.unitOrderTrait.addTask = () => s.world.generateRandomInt(0, 4);
        s.poll();
        s.poll();
        expect(s.draws.map(d => [d.tick - s.first.tick, d.min, d.max])).toEqual([
            [0, 0, 2], [14, 0, 4], [14, 0, 2], [28, 0, 4], [28, 0, 2],
        ]);
        expect(blocker.tasks).toHaveLength(0);
    });

    test('AC-8: a running order restarts behind the scatter', () => {
        const s = delivery();
        const tank = s.stand();
        const resumed = {};
        let cancelled = false;
        const order = { isRunning: () => true, cancellable: true, duplicate: () => resumed, cancel: () => { cancelled = true; } };
        tank.tasks.push(order);
        s.poll();
        expect(cancelled).toBe(true);
        expect(tank.tasks[1]).toBeInstanceOf(ScatterTask);
        expect(tank.tasks[2]).toBe(resumed);
    });
});
