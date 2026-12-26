import '@/game/GameFactory';
import { classes, doorHoldTask } from './classes';
import { Mission } from '../type/Mission';
import { HarvesterStatus } from '../gameobject/trait/HarvesterTrait';
import { TaskGroup } from '../gameobject/task/system/TaskGroup';
import { PackBuildingTask } from '../gameobject/task/morph/PackBuildingTask';
import { Graph } from '@/util/Graph';
import { GatherOreTask } from '../gameobject/task/harvester/GatherOreTask';
import { CallbackTask } from '../gameobject/task/system/CallbackTask';
import { WaitMinutesTask } from '../gameobject/task/system/WaitMinutesTask';
import { MoveResult } from '../gameobject/trait/MoveTrait';
import { Box2 } from '../math/Box2';
import AppLogger from '@/util/logger';
import { expect, test } from 'bun:test';
import { Prng } from '../Prng';
import { encode, restore, compress, decompress } from './index';
import { TeamData } from '../team/TeamData';
import { WeaponTargeting } from '../WeaponTargeting';
import { EventDispatcher } from '@/util/event';
import { QuadTree } from '@/util/QuadTree';

function fixture(): any {
    const rules = { types: new Map([['a', {}]]) };
    const item = { rule: rules.types.get('a') };
    return {
        rules, gameOpts: {}, currentTick: 17, prng: new Prng(123),
        world: { item, map: new Map([[9, item], [2, item]]), set: new Set([8, 3]) },
        getHash() { return this.currentTick + this.world.map.size; },
    };
}

test('fixture AC-1/3/7 text preserves cycles, order, anchors, static paths and numeric values', async () => {
    const a = fixture(), b = fixture();
    const world = b.world;
    a.world.self = a.world;
    a.world.values = [undefined, -0, NaN, Infinity, -Infinity, , 4];
    a.world.bytes = new Uint16Array([7, 300]);
    const snapshot = await decompress(await compress(encode(a)));
    b.currentTick = 0;
    restore(b, snapshot);
    expect(b.getHash()).toBe(a.getHash());
    expect(b.world).toBe(world);
    expect(world.self).toBe(world);
    expect(world.item).not.toBe(a.world.item);
    expect(world.item.rule).toBe(b.rules.types.get('a'));
    expect([...world.map.keys()]).toEqual([9, 2]);
    expect(world.map.get(2)).toBe(world.item);
    expect([...world.set]).toEqual([8, 3]);
    expect(world.values).toStrictEqual(a.world.values);
    expect(world.bytes).toStrictEqual(a.world.bytes);
});

test('fixture AC-4 unknown prototype reports path', () => {
    const a = fixture();
    a.world.item.bad = new class Unknown {};
    expect(() => encode(a)).toThrow(/class.*game.world.item.bad/i);
});

test('fixture AC-5 unknown closure reports path', () => {
    const a = fixture();
    a.world.item.callback = () => 7;
    expect(() => encode(a)).toThrow(/function.*game.world.item.callback/i);
});

test('fixture AC-6/8 save preserves the complete random stream', () => {
    const a = fixture(), b = fixture(), control = fixture();
    for (let i = 0; i < 731; i++) {
        a.prng.generateRandom();
        control.prng.generateRandom();
    }
    restore(b, JSON.parse(JSON.stringify(encode(a))));
    for (let i = 0; i < 1000; i++) {
        const next = control.prng.generateRandom();
        expect(a.prng.generateRandom()).toBe(next);
        expect(b.prng.generateRandom()).toBe(next);
    }
});

test('fixture refuses mutated version and hash', () => {
    const snapshot = encode(fixture());
    expect(() => restore(fixture(), { ...snapshot, version: 0 })).toThrow(/version/i);
    expect(() => restore(fixture(), { ...snapshot, hash: -1 })).toThrow(/hash/i);
});


function withHooks(isAntiGround = true) {
    const game = fixture();
    const attached = new Set([1]);
    const tag = { attached, get instanceCount() { return attached.size; } };
    game.triggers = { tagInstances: new Map([[1, tag]]) };
    game.teamData = new TeamData(game.rules);
    game.world.events = new EventDispatcher();
    game.world.events.subscribe((n: number) => game.currentTick += n);
    game.world.targeting = new WeaponTargeting(0, { isAntiGround, isAntiAir: false },
        {} as any, {} as any, { name: 'A', rules: {} } as any, { prism: { type: 'B' } } as any);
    game.map = {
        terrain: { passabilityGraphs: new Map(), invalidatedTiles: new Map() },
        technosByTile: new QuadTree(undefined!, {
            getKey: () => game.world.item, maxDepth: 1, splitThreshold: 1, joinThreshold: 1,
        }),
    };
    return game;
}

test('fixture fresh subscriptions, tile lookup and terrain cache survive overlay', () => {
    const source = withHooks(), fresh = withHooks();
    fresh.map.terrain.passabilityGraphs.set("extra", {});
    source.currentTick = 5;
    restore(fresh, JSON.parse(JSON.stringify(encode(source))));
    fresh.world.events.dispatch(null, 3);
    expect(fresh.currentTick).toBe(8);
    expect(source.currentTick).toBe(5);
    expect(fresh.map.technosByTile.config.getKey()).toBe(fresh.world.item);
    expect(fresh.map.terrain.passabilityGraphs.size).toBe(0);
});

test('fixture restored targeting rebuilds its checks', () => {
    const source = withHooks(false), fresh = withHooks();
    expect(fresh.world.targeting.canTarget()).toBe(true);
    expect(source.world.targeting.canTarget()).toBe(false);
    restore(fresh, JSON.parse(JSON.stringify(encode(source))));
    expect(fresh.world.targeting.canTarget()).toBe(false);
});

test('fixture trigger count follows restored attachments', () => {
    const source = withHooks(), fresh = withHooks();
    restore(fresh, JSON.parse(JSON.stringify(encode(source))));
    const tag = fresh.triggers.tagInstances.get(1);
    tag.attached.add(2);
    expect(tag.instanceCount).toBe(2);
    expect(source.triggers.tagInstances.get(1).instanceCount).toBe(1);
});

test('fixture team allocator keeps old types and allocates new ones', () => {
    const source = withHooks(), fresh = withHooks();
    source.teamData.findOrAllocateTeamType('old');
    restore(fresh, JSON.parse(JSON.stringify(encode(source))));
    expect(fresh.teamData.findOrAllocateTeamType('old')).toBe(fresh.teamData.teamTypes[0]);
    expect(fresh.teamData.findOrAllocateTeamType('new').id).toBe('new');
    expect(fresh.teamData.teamTypes.length).toBe(2);
});

test('fixture AC-3 typed views share only the restored backing store', () => {
    const source = fixture(), fresh = fixture();
    const buffer = new ArrayBuffer(32);
    source.world.samples = new Float64Array(buffer, 8, 2);
    source.world.samples.set([NaN, -0]);
    source.world.alias = new Float64Array(buffer);
    restore(fresh, JSON.parse(JSON.stringify(encode(source))));
    expect(fresh.world.samples.byteOffset).toBe(8);
    expect(fresh.world.samples).toStrictEqual(source.world.samples);
    fresh.world.alias[2] = 7;
    expect(fresh.world.samples[1]).toBe(7);
    expect(source.world.samples[1]).toBe(-0);
});

test('fixture resolves named loggers from the current process', () => {
    const source = fixture(), fresh = fixture();
    source.world.item.logger = AppLogger.get('move');
    source.world.other = AppLogger.get('snapshot-test');
    restore(fresh, JSON.parse(JSON.stringify(encode(source))));
    expect(fresh.world.item.logger).toBe(AppLogger.get('move'));
    expect(fresh.world.other).toBe(AppLogger.get('snapshot-test'));
});

test('fixture AC-7 replaces fresh Map and Set anchor contents in saved order', () => {
    const source = fixture(), fresh = fixture();
    source.events = new Map([[1, 2], [3, 4]]);
    source.bridges = new Set([1, 3]);
    const map = fresh.events = new Map([[3, 9], [5, 6]]);
    const set = fresh.bridges = new Set([3, 5]);
    source.map = { bridges: source.bridges };
    fresh.map = { bridges: set };
    restore(fresh, encode(source));
    expect(fresh.events).toBe(map);
    expect(fresh.map.bridges).toBe(set);
    expect([...map]).toEqual([[1, 2], [3, 4]]);
    expect([...set]).toEqual([1, 3]);
});

test('fixture preserves the native vectors of cloned quadtree bounds', () => {
    const source = fixture(), fresh = fixture();
    source.world.box = new Box2().clone();
    source.world.box.min.set(4, 7);
    restore(fresh, encode(source));
    expect(fresh.world.box.min.toArray()).toEqual([4, 7]);
    expect(fresh.world.box.min.constructor).toBe(source.world.box.min.constructor);
});

test('fixture gather move callback adds the retry delay to the restored task', () => {
    const source = fixture(), fresh = fixture();
    const task = source.world.task = Object.create(GatherOreTask.prototype);
    task.children = [new CallbackTask(() => task.children.push(new WaitMinutesTask(5 / 60)))];
    restore(fresh, JSON.parse(JSON.stringify(encode(source))));
    const children = fresh.world.task.children;
    children[0].onTick({ moveTrait: { lastMoveResult: MoveResult.Success } });
    expect(children.length).toBe(1);
    children[0].onTick({ moveTrait: { lastMoveResult: MoveResult.Fail } });
    expect(children[1]).toEqual(new WaitMinutesTask(5 / 60));
    expect(task.children.length).toBe(1);
});

test('fixture AC-2 retains path tie order, islands and pending invalidations', () => {
    const source = withHooks(), fresh = withHooks();
    const graph = new Graph<any>();
    const tile = source.world.tile = { id: 'a' };
    const a = graph.addNode('a', { tile, islandId: 3 });
    const b = graph.addNode('b', { tile: { id: 'b' }, islandId: 3 });
    const c = graph.addNode('a_bridge', { tile, onBridge: source.world.item });
    c.addLink(a);
    b.addLink(a);
    b.addLink(c);
    source.map.terrain.passabilityGraphs.set('road', { graph, allowOffMap: true });
    source.map.terrain.invalidatedTiles.set('road', new Set([tile]));
    restore(fresh, JSON.parse(JSON.stringify(encode(source))));
    const terrain = fresh.map.terrain;
    const entry = terrain.passabilityGraphs.get('road');
    expect(entry.allowOffMap).toBe(true);
    const restored = entry.graph.getNode('a');
    expect(restored.data.tile).toBe(fresh.world.tile);
    expect(restored.data.islandId).toBe(3);
    expect([...restored.neighbors].map(n => n.id)).toEqual(['a_bridge', 'b']);
    expect(entry.graph.getNode('a_bridge').data.onBridge).toBe(fresh.world.item);
    expect([...terrain.invalidatedTiles.get('road')]).toEqual([fresh.world.tile]);
});

test('fixture restores a guard exit with its area guard mission', () => {
    const source = fixture(), fresh = fixture();
    source.world.task = Object.create(classes.get('GuardExitTask')!.prototype);
    restore(fresh, encode(source));
    expect(fresh.world.task.getMission()).toBe(Mission.AreaGuard);
});

test('fixture refinery queue waits, reserved dock retries only on failure', () => {
    const source = fixture(), fresh = fixture();
    source.world.tasks = [undefined, 0].map(reservedDockNumber => {
        const task = Object.create(classes.get('ReturnOreTask')!.prototype);
        task.reservedDockNumber = reservedDockNumber;
        task.children = [new CallbackTask(() => {})];
        return task;
    });
    restore(fresh, encode(source));
    const unit = { moveTrait: { lastMoveResult: MoveResult.Success }, harvesterTrait: { status: -1 } };
    const [queue, dock] = fresh.world.tasks;
    queue.children[0].onTick(unit);
    expect(queue.children[1]).toEqual(new WaitMinutesTask(2 / 60));
    dock.children[0].onTick(unit);
    expect(dock.children.length).toBe(1);
    unit.moveTrait.lastMoveResult = MoveResult.Fail;
    dock.children[0].onTick(unit);
    expect(unit.harvesterTrait.status).toBe(HarvesterStatus.LookingForRefinery);
});

test('fixture sale completion unspawns and credits the restored building', () => {
    const source = fixture(), fresh = fixture();
    const group = new TaskGroup(new PackBuildingTask(source), new CallbackTask(() => {}));
    source.world.sale = group;
    const actions: string[] = [];
    fresh.unspawnObject = () => actions.push('unspawn');
    restore(fresh, encode(source));
    fresh.sellTrait = {
        computeRefundValue: () => 17,
        afterObjectUnspawned: (_: any, refund: number) => actions.push('refund ' + refund),
    };
    fresh.world.sale.children[1].onTick({ rules: {} });
    expect(actions).toEqual(['unspawn', 'refund 17']);
});

test('fixture loads late weapon and projectile rules before resolving paths', () => {
    const source = fixture(), fresh = fixture();
    for (const game of [source, fresh]) {
        for (const kind of ['Weapon', 'Projectile']) {
            const cache = game.rules['cached' + kind + 'Rules'] = new Map();
            game.rules['get' + kind] = (key: string) => {
                if (!cache.has(key)) cache.set(key, { key });
                return cache.get(key);
            };
        }
    }
    source.world.weapon = source.rules.getWeapon('late');
    source.world.projectile = source.rules.getProjectile('late');
    restore(fresh, JSON.parse(JSON.stringify(encode(source))));
    expect(fresh.world.weapon).toBe(fresh.rules.getWeapon('late'));
    expect(fresh.world.projectile).toBe(fresh.rules.getProjectile('late'));
});

test('fixture factory holds its unit until release', () => {
    const source = fixture(), fresh = fixture();
    const hold = source.world.hold = doorHoldTask();
    hold.building = { isSpawned: true };
    restore(fresh, encode(source));
    expect(fresh.world.hold.onTick()).toBe(false);
    fresh.world.hold.release();
    expect(fresh.world.hold.onTick()).toBe(true);
    expect(hold.isReleased()).toBe(false);
});
