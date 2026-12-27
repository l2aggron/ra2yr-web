import '@/game/GameFactory';
import { Game } from '../Game';
import { Traits } from '../Traits';
import { ProductionTrait } from '../trait/ProductionTrait';
import { BoxedVar } from '@/util/BoxedVar';
import { Rules } from '../rules/Rules';
import { IniFile } from '@/data/IniFile';
import { Vehicle } from '../gameobject/Vehicle';
import { Infantry } from '../gameobject/Infantry';
import { Projectile, ProjectileState } from '../gameobject/Projectile';
import { AirSpawnTrait } from '../gameobject/trait/AirSpawnTrait';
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
import { locateGameRes } from '@/test/support/headlessGame';
import { Prng } from '../Prng';
import { encode, restore, compress, decompress } from './index';
import { centre, MTNK, setup, tank, teamType } from '@/test/game/teamFakes';
import { ToggleDeploymentTask } from '../team/scriptTransport';
import { scriptActions } from '../team/scriptActions';
import { Techno } from '../gameobject/Techno';
import { TeamData } from '../team/TeamData';
import { WeaponTargeting } from '../WeaponTargeting';
import { EventDispatcher } from '@/util/event';
import { QuadTree } from '@/util/QuadTree';
import { restoreGraphs } from './hooks';
import { WaitForBuildUpTask } from '../gameobject/task/WaitForBuildUpTask';
import { DeployerTrait } from '../gameobject/trait/DeployerTrait';
import { PrismTrait, PrismStage } from '../gameobject/trait/PrismTrait';
import { NotifyTick } from '../gameobject/trait/interface/NotifyTick';
import { CheerOrder } from '../order/CheerOrder';
import { IniSection } from '@/data/IniSection';
import { ObjectType } from '@/engine/type/ObjectType';
import { ObjectRules } from '../rules/ObjectRules';
import { ObjectArt } from '../art/ObjectArt';
import { BuildStatus } from '../gameobject/Building';
import { DebrisRules } from '../rules/DebrisRules';
import { GasParticle } from '../gas/GasParticle';
import { TriggerMovieEvent } from '../event/TriggerScreenEvents';
import { EnterTransportTask } from '../gameobject/task/EnterTransportTask';
import { TaskStatus } from '../gameobject/task/system/TaskStatus';
import { ReturnOreTask } from '../gameobject/task/harvester/ReturnOreTask';
import { UnitOrderTrait } from '../gameobject/trait/UnitOrderTrait';
import { StanceType } from '../gameobject/infantry/StanceType';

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

test('AC-7: vehicle crush flag changes the hash and survives a snapshot', () => {
    const a = fixture(), b = fixture();
    const unit = a.world.unit = new Vehicle('BFRT', {} as any, {} as any);
    const before = unit.getFieldsHash();
    unit.crushFlag = true;
    expect(unit.getFieldsHash()).not.toBe(before);
    restore(b, encode(a));
    expect(b.world.unit.debugGetFields().crushFlag).toBe(true);
    expect(b.world.unit.getFieldsHash()).toBe(unit.getFieldsHash());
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

for (const kind of ['ref', 'path']) test('fixture late invalid ' + kind + ' leaves fresh game intact', () => {
    const fresh = fixture(), snapshot = encode(fixture());
    fresh.currentTick = 0;
    const hash = fresh.getHash(), world = fresh.world;
    fresh.dispose = () => {
        if (fresh.world !== world) throw Error('Lost fresh world');
        fresh.world.map.clear();
    };
    if (kind === 'ref') (snapshot.objects[snapshot.objects.length - 1].fields ??= {}).broken = ['ref', 999999];
    else snapshot.objects.slice().reverse().find(row => row.items)!.items![0] = ['path', 'missing'];
    expect(() => restore(fresh, snapshot)).toThrow(/Invalid snapshot value/);
    expect(fresh.getHash()).toBe(hash);
    fresh.dispose();
    expect(world.map.size).toBe(0);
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

test('fixture AC-12 line 14 saves the same return cell across a restore', () => {
    const source = fixture(), fresh = fixture();
    const { team, owner, game } = setup(teamType([MTNK(1)], { transportsReturnOnUnload: true }));
    const carrier = tank(owner, { x: centre(10), y: centre(10), passengers: 1 });
    team.addMember(carrier);
    scriptActions[14]?.(team, { action: 14, argument: 0 }, false);
    source.world.home = game.tileAt(10, 10);
    source.world.deploy = new ToggleDeploymentTask(source);
    source.world.carrier = Object.assign(Object.create(Techno.prototype), { transportReturnCell: carrier.transportReturnCell });
    restore(fresh, JSON.parse(JSON.stringify(encode(source))));
    expect(fresh.world.deploy).toBeInstanceOf(ToggleDeploymentTask);
    expect(fresh.world.carrier.transportReturnCell).toBe(fresh.world.home);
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
    task.unit = { moveTrait: { lastMoveResult: MoveResult.Success } };
    task.children = [action('RetryOreMove', task, task.unit)];
    restore(fresh, JSON.parse(JSON.stringify(encode(source))));
    const children = fresh.world.task.children;
    children[0].onTick(fresh.world.task.unit);
    expect(children.length).toBe(1);
    fresh.world.task.unit.moveTrait.lastMoveResult = MoveResult.Fail;
    children[0].onTick(fresh.world.task.unit);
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
    Object.defineProperty(fresh.map.terrain, 'nodeData', { value: () => ({}) });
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
        task.reservedDockNumber = 0; // A lost reservation can survive into the next queue.
        const unit = task.unit = { moveTrait: { lastMoveResult: MoveResult.Success }, harvesterTrait: { status: -1 } };
        task.children = [reservedDockNumber === undefined
            ? action('CheckRefineryQueue', task, unit, unit.harvesterTrait)
            : action('CheckRefineryDock', unit, unit.harvesterTrait)];
        return task;
    });
    restore(fresh, encode(source));
    const unit = fresh.world.tasks[1].unit;
    const [queue, dock] = fresh.world.tasks;
    queue.children[0].onTick(queue.unit);
    expect(queue.children[1]).toEqual(new WaitMinutesTask(2 / 60));
    dock.children[0].onTick(unit);
    expect(dock.children.length).toBe(1);
    unit.moveTrait.lastMoveResult = MoveResult.Fail;
    dock.children[0].onTick(unit);
    expect(unit.harvesterTrait.status).toBe(HarvesterStatus.LookingForRefinery);
});

test('fixture sale completion unspawns and credits the restored building', () => {
    const source = fixture(), fresh = fixture();
    const group = new TaskGroup(new PackBuildingTask(source), action('FinishSale', source, source.world.item, 17));
    source.world.sale = group;
    const actions: string[] = [];
    fresh.unspawnObject = () => actions.push('unspawn');
    restore(fresh, encode(source));
    fresh.sellTrait = {
        computeRefundValue: () => 99,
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
                if (!cache.has(key)) cache.set(key, { name: key });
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


test('fixture late Tesla Trooper and projectile share mixed-case warheads', () => {
    const a = fixture(), b = fixture();
    for (const game of [a, b]) {
        game.rules = Object.assign(Object.create(Rules.prototype), {
            ini: new IniFile('[Electric]\nVerses=100%\n[Airburst]\nVerses=75%'),
            warheadRules: new Map(),
        });
    }
    a.world.trooper = new Infantry('SHK', {}, {});
    a.world.trooper.armedTrait = { primaryWeapon: { warhead: a.rules.getWarhead('Electric') } };
    a.world.shot = new Projectile('AAHeatSeeker', {}, {}, {} as any);
    a.world.shot.fromWeapon = { warhead: a.rules.getWarhead('Airburst') };
    a.world.shot.velocity.set(1, 2, 3);
    restore(b, encode(a));
    expect([...b.rules.warheadRules.values()].map(w => w.name)).toEqual(['Electric', 'Airburst']);
    expect(b.world.shot.fromWeapon.warhead).toBe(b.rules.getWarhead('airburst'));
    expect(b.world.shot.state).toBe(ProjectileState.Travel);
    expect(b.world.shot.velocity.toArray()).toEqual([1, 2, 3]);
    expect(b.world.trooper.primaryWeapon.warhead).toBe(b.rules.getWarhead('electric'));
});

test('fixture missing art and private rules round trip by value', () => {
    const a = fixture(), b = fixture();
    const rule = new ObjectRules(ObjectType.Animation, new IniSection('missing'));
    a.world.private = [rule, new ObjectArt(ObjectType.Animation, rule, new IniSection('missing'))];
    restore(b, encode(a));
    expect(b.world.private[0]).toBeInstanceOf(ObjectRules);
    expect(b.world.private[1]).toBeInstanceOf(ObjectArt);
    expect(b.world.private[0]).not.toBe(rule);
});

test('fixture late Siege Chopper deploys using fresh shared art', () => {
    const a = fixture(), b = fixture();
    for (const game of [a, b]) {
        const art = new IniSection('SCHPDEPL');
        art.set('End', '8');
        game.art = { shared: {}, getAnimation: (name: string) => name === art.name && { art } };
    }
    const chopper = a.world.chopper = { art: a.art.shared, rules: { isSimpleDeployer: true, deployingAnim: 'SCHPDEPL' } };
    chopper.deployerTrait = new DeployerTrait(chopper);
    a.art.shared.deployingAnim = a.art.getAnimation('SCHPDEPL').art;
    restore(b, encode(a));
    const unit = b.world.chopper;
    unit.isVehicle = () => true;
    unit.isInfantry = () => false;
    unit.deployerTrait.toggleDeployed();
    expect(unit.art).toBe(b.art.shared);
    expect(unit.deployerTrait.transitionTicksRemaining).toBe(7);
});

test('fixture build-up completes on restored game', () => {
    const a = fixture(), b = fixture();
    a.world.build = new WaitForBuildUpTask(1, a);
    restore(b, encode(a));
    let result: any;
    b.world.build.children[1].onTick({ setBuildStatus: (...args: any[]) => result = args });
    expect(result[0]).toBe(BuildStatus.Ready);
    expect(result[1]).toBe(b);
});

test('fixture queued cheer order retains pointer', () => {
    const a = fixture(), b = fixture();
    a.world.queuedOrders = new Set([new CheerOrder()]);
    restore(b, encode(a));
    expect([...b.world.queuedOrders][0].getPointerType()).toBe(new CheerOrder().getPointerType());
});

test('fixture charging prism fires once after restore', () => {
    const a = fixture(), b = fixture();
    const trait = a.world.prism = new PrismTrait();
    trait.countdown = 1;
    trait.stage = PrismStage.Master;
    trait.bindCharge(a.world.item, a.world);
    restore(b, encode(a));
    let shots = 0;
    b.world.item.releaseChargedShot = (obj: any) => { expect(obj).toBe(b.world); shots++; };
    for (let i = 0; i < 2; i++) b.world.prism[NotifyTick.onTick](b.world, b);
    expect(shots).toBe(1);
});

test('fixture rejects forged view backing rows', () => {
    const a = fixture();
    a.world.view = new Uint8Array(1);
    const snapshot = encode(a);
    const view = snapshot.objects.find(row => row.buffer)!;
    for (const buffer of [42, ['ref', 0]]) {
        view.buffer = buffer as any;
        expect(() => restore(fixture(), snapshot)).toThrow(/buffer/i);
    }
});

test('fixture rejects inflated array length and index', () => {
    const a = fixture();
    a.world.list = [1];
    const snapshot = encode(a);
    const row = snapshot.objects.find(row => row.type === 'Array')!;
    row.length = 1000000;
    expect(() => restore(fixture(), snapshot)).toThrow(/array/i);
    row.length = 1;
    row.fields!['1000000'] = 1;
    expect(() => restore(fixture(), snapshot)).toThrow(/array/i);
});

for (const data of [[0, 0], [0, 0, -1, 0, 0], [0, 0, 1], [0, 0, 1, 1], [1, 0, 0]]) {
    test('fixture rejects invalid graph ' + data, () => {
        const entry = { data: new Int32Array(data), bridges: new Map() };
        const terrain = { passabilityGraphs: { tiles: [{ id: 'a' }], entries: [entry] } };
        expect(() => restoreGraphs(terrain as any)).toThrow(/graph/i);
    });
}

test('fixture rejects an out-of-range bridge index', () => {
    const entry = { data: new Int32Array([0, 0, 0]), bridges: new Map([[1, {}]]) };
    const terrain = { passabilityGraphs: { tiles: [{ id: 'a' }], entries: [entry] } };
    expect(() => restoreGraphs(terrain as any)).toThrow(/graph bridge/i);
});

test('fixture rejects excess gzip output before parsing', async () => {
    const bytes = await compress(encode(fixture()));
    await expect(decompress(bytes, 32)).rejects.toThrow(/limit/i);
});

test('fixture afterTick queued after the drain runs on the restored next tick', () => {
    const a = fixture(), b = fixture();
    a.afterTickCallbacks = [];
    a.world.player = { production: {}, buildings: [{ helipadTrait: {}, dockTrait: { numberOfDocks: 3 } }] };
    function tick(game: any, trigger: () => void) {
        Object.assign(game, {
            clearShroudedSelections() {}, afterTick: Game.prototype.afterTick, isCampaign: true, teams: [], updatableObjects: [],
            botManager: { update() {} }, traits: new Traits(), playerList: { getCombatants: () => [] },
            triggers: { update: trigger }, countdownTimer: { update() {} },
        });
        Game.prototype.update.call(game);
        for (const key of ['clearShroudedSelections', 'afterTick', 'botManager', 'playerList', 'triggers', 'countdownTimer']) delete game[key];
    }
    tick(a, () => (ProductionTrait.prototype as any).updateAircraftQueueMaxSize(a.world.player, a));
    restore(b, encode(a));
    expect(b.afterTickCallbacks[0]).toMatchObject({ kind: 'aircraft-queue-size', subjectId: -1 });
    const queue = { maxSize: 0 };
    b.world.player.getOwnedObjectsByType = () => [];
    b.world.player.production.getQueueForFactory = () => queue;
    tick(b, () => {});
    expect(queue.maxSize).toBe(3);
    expect(b.afterTickCallbacks).toHaveLength(0);
    expect(a.afterTickCallbacks).toHaveLength(1);
});

test('fixture UI boxes stay connected across restore', () => {
    const a = fixture(), b = fixture();
    for (const game of [a, b]) {
        game.traits = new Traits();
        const rules = { buildingRules: [], infantryRules: [], vehicleRules: [], aircraftRules: [] };
        game.traits.add(new ProductionTrait(rules, new BoxedVar(game === a)));
        game.botManager = { botDebugIndex: new BoxedVar(0) };
        game.speed = new BoxedVar(game === a ? 6 : 5);
        game.desiredSpeed = new BoxedVar(6);
        game.debugText = new BoxedVar('');
    }
    const { speed, desiredSpeed, debugText, botManager: { botDebugIndex } } = b;
    const cheat = b.traits.get(ProductionTrait).speedCheat;
    restore(b, encode(a));
    expect(b.traits.get(ProductionTrait).speedCheat).toBe(cheat);
    expect(cheat.value).toBe(false);
    expect(b.botManager.botDebugIndex).toBe(botDebugIndex);
    expect(b.speed).toBe(speed);
    expect(speed.value).toBe(6);
    expect(b.desiredSpeed).toBe(desiredSpeed);
    expect(b.debugText).toBe(debugText);
});

test('fixture stored actions have data or snapshot hooks', async () => {
    const violations: string[] = [];
    for await (const path of new Bun.Glob('**/*.ts').scan({ cwd: import.meta.dir + '/..' })) {
        if (path.endsWith('.test.ts')) continue;
        const source = await Bun.file(import.meta.dir + '/../' + path).text();
        if (/new\s+CallbackTask\s*\(/.test(source)) violations.push(path);
        for (const call of source.matchAll(/\.afterTick\s*\(\s*(?:new\s+(\w+))?/g)) {
            if (!call[1] || !classes.has(call[1])) violations.push(path + ' afterTick needs a registered action');
        }
        if (!/^(gameobject[/\\](task|trait)|trait|order)[/\\]/.test(path)) continue;
        // The fresh MapShroudTrait supplies its game and tile subscriptions.
        const state = path.endsWith('MapShroudTrait.ts')
            ? source.replace(/(?:this\.|private )(?:getCombatants|handleTileOccupationUpdate)\b.*/g, '')
            : source;
        const field = /^    (?:private |protected |public |readonly )*\w+\??\s*[:=]\s*(?:\(?\([^)]*\)|\w+)\s*=>/m;
        const assignment = /this\.\w+\s*=\s*(?:(?:\([^)]*\)|\w+)\s*=>|[\w.]+\.bind\(|function\b)/;
        const parameter = /(?:private|public|protected|readonly)\s+\w+\??:\s*\(?\([^)]*\)\s*=>/;
        if (field.test(state) || assignment.test(state) || parameter.test(state)) violations.push(path);
        for (const match of state.matchAll(/CallbackTask\.from\(\s*new\s+(\w+)/g)) {
            if (!classes.has(match[1])) violations.push(path + ' unregistered ' + match[1]);
        }
    }
    expect(violations).toEqual([]);
});


for (const ctor of [DebrisRules, GasParticle, TriggerMovieEvent, ObjectArt]) {
    test('fixture private ' + ctor.name, () => {
        const a = fixture(), b = fixture();
        a.world.item = Object.create(ctor.prototype);
        restore(b, encode(a));
        expect(b.world.item).toBeInstanceOf(ctor);
    });
}

test('fixture lazy land rules and debris art sections', () => {
    const a = fixture(), b = fixture();
    for (const game of [a, b]) {
        const cache = game.rules.landRules = new Map();
        game.rules.getLandRules = (key: number) => {
            if (!cache.has(key)) cache.set(key, {});
            return cache.get(key);
        };
        const sections = new Map();
        const ini = { sections, getOrCreateSection(name: string) {
            if (!sections.has(name)) sections.set(name, new IniSection(name));
            return sections.get(name);
        } };
        game.art = { ini, getIni: () => ini };
    }
    a.world.land = a.rules.getLandRules(3);
    a.world.debris = a.art.ini.getOrCreateSection('Late');
    restore(b, encode(a));
    expect(b.world.land).toBe(b.rules.getLandRules(3));
    expect(b.world.debris).toBe(b.art.ini.sections.get('Late'));
});

function action(name: string, ...args: any[]) {
    const Action: any = classes.get(name);
    return CallbackTask.from(new Action(...args));
}

test('fixture entering transport cancels when approach fails', () => {
    const a = fixture(), b = fixture();
    const task = a.world.enter = new EnterTransportTask(a, a.world.item);
    task.status = TaskStatus.Running;
    const unit = { moveTrait: { lastMoveResult: MoveResult.Fail } };
    task.children.push(action('CheckTransportApproach', task, unit));
    restore(b, encode(a));
    b.world.enter.children[0].onTick(unit);
    expect(b.world.enter.status).toBe(TaskStatus.Cancelling);
});

test('fixture missile in flight detonates once at arrival', () => {
    const a = fixture(), b = fixture();
    const missile = a.world.missile = {
        direction: 0, rules: {}, unitOrderTrait: { addTask: (task: any) => a.world.flight = task },
        missileSpawnTrait: { markInFlight: () => {} },
    };
    const launch = a.world.launch = {
        missile, warhead: {}, damage: 12, targetWorldPos: {}, targetTile: {}, lifts: true, takeoffPuffTicks: 5,
    };
    a.rules.general = { getMissileRules: () => ({ tiltFrames: 1, pauseFrames: 0, pitchFinal: 0 }) };
    const trait: any = new AirSpawnTrait();
    trait.spawns.push(missile);
    trait.missileLaunches.push(launch);
    trait[NotifyTick.onTick]({ rules: { spawnsNumber: 1 } }, a);
    delete (missile as any).unitOrderTrait;
    delete (missile as any).missileSpawnTrait;
    restore(b, encode(a));
    const calls: number[] = [];
    b.world.missile.dispose = () => {};
    b.unspawnObject = () => {};
    b.map = { getTileZone: () => 0 };
    b.world.launch.targetWorldPos.clone = () => ({ add: () => ({}) });
    b.world.launch.warhead.detonate = (_: any, damage: number) => calls.push(damage);
    b.world.flight.children[1].onTick(b.world.missile);
    expect(calls).toEqual([12]);
});


test('fixture chrono miner queues again after losing its reserved refinery', () => {
    const a = withHooks(), b = withHooks();
    const unit = a.world.miner = {
        rules: { teleporter: true },
        moveTrait: { lastMoveResult: MoveResult.Success },
        harvesterTrait: { status: HarvesterStatus.MovingToRefinery },
    };
    const task: any = a.world.returnOre = new ReturnOreTask(a);
    const rules = a.rules;
    a.rules = { general: { chronoHarvTooFarDistance: 50, harvesterTooFarDistance: 5 } };
    let released = false;
    task.reservedDockNumber = 0;
    task.target = { dockTrait: {
        hasReservedDockForUnit: () => true,
        unreserveDockForUnit: () => released = true,
    } };
    const next = { dockTrait: {
        getFirstAvailableDockNumber: () => undefined,
        getFirstEmptyDockNumber: () => undefined,
    } };
    const stub = {
        isValidTargetRefinery: () => false,
        findClosestReachableRefinery: () => next,
        findRefineryDockingTile: () => ({}),
        getIslandIdMap: () => ({}),
        findReachableQueueingTile: () => ({}),
    };
    Object.assign(task, stub);
    task.rangeHelper.tileDistance = () => 1;
    expect(task.onTick(unit)).toBe(false);
    a.rules = rules;
    expect(released).toBe(true);
    for (const key of Object.keys(stub)) delete task[key];
    delete task.rangeHelper.tileDistance;
    next.dockTrait = {} as any;
    restore(b, encode(a));
    const queue = b.world.returnOre;
    const [move, arrival] = queue.children.splice(0);
    expect(move.returnTask).toBe(queue);
    arrival.onTick(b.world.miner);
    expect(queue.children[0]).toEqual(new WaitMinutesTask(2 / 60));
});

test('fixture queued order resets guard after the five tick wait', () => {
    const a = fixture(), b = fixture();
    const unit = a.world.unit = { isSpawned: true, stance: StanceType.Guard, isInfantry: () => true };
    const trait: any = a.world.orders = new UnitOrderTrait(unit as any);
    const order = new CheerOrder().set(unit, undefined);
    trait.orders.push(order);
    trait.queuedOrders.add(order);
    trait[NotifyTick.onTick](unit, 0);
    delete (unit as any).isInfantry;
    const hash = trait.getHash();
    restore(b, encode(a));
    expect(b.world.orders.getHash()).toBe(hash);
    let resets = 0;
    b.world.unit.resetGuardModeToIdle = () => resets++;
    const [wait, reset] = b.world.orders.tasks;
    for (let i = 0; i < 4; i++) expect(wait.onTick()).toBe(false);
    expect(wait.onTick()).toBe(true);
    reset.onTick(b.world.unit);
    expect(resets).toBe(1);
});

for (const [type, field] of [['ObjectPosition', '_onPositionChange'], ['MapShroud', '_onChange']]) {
    test('fixture screen listener on ' + type + ' stays live only in the source', () => {
        const a = fixture(), b = fixture();
        a.owner = Object.create(classes.get(type)!.prototype);
        const event = a.owner[field] = new EventDispatcher();
        let calls = 0;
        event.subscribe(() => calls++);
        const hash = a.getHash();
        const snapshot = encode(a);
        expect(a.getHash()).toBe(hash);
        event.dispatch(a.owner);
        expect(calls).toBe(1);
        restore(b, snapshot);
        const restored = b.owner[field];
        expect(restored.listeners.size).toBe(0);
        restored.subscribe(() => calls++);
        restored.dispatch(b.owner);
        expect(calls).toBe(2);
    });
}

test('fixture screen and simulation subscriptions use the fresh anchors', () => {
    function setup() {
        const game = fixture();
        game.map = { mapBounds: {}, tileOccupation: {} };
        game.events = { dispatchersByType: new Map([['destroy', new EventDispatcher()]]) };
        game.desiredSpeed = new BoxedVar(6);
        game.traits = new Traits();
        const lighting = Object.create(classes.get('MapLightingTrait')!.prototype);
        const radiation = Object.create(classes.get('MapRadiationTrait')!.prototype);
        game.traits.add(lighting);
        game.traits.add(radiation);
        game.playerList = new Traits();
        game.constructionWorkers = new Map();
        const production = { queues: new Map(), _onQueueUpdate: new EventDispatcher() };
        game.playerList.add({ production });
        const screen = [
            game._onEnd = new EventDispatcher(), game._onResultFlagged = new EventDispatcher(),
            game.world._onObjectSpawned = new EventDispatcher(), game.world._onObjectRemoved = new EventDispatcher(),
            lighting._onChange = new EventDispatcher(), radiation._onChange = new EventDispatcher(),
            production._onQueueUpdate,
            game.desiredSpeed._onChange,
        ];
        game.map.mapBounds._onLocalResize = new EventDispatcher();
        game.map.tileOccupation._onChange = new EventDispatcher();
        game.events.dispatcher = new EventDispatcher();
        const mixed = () => [
            game.map.mapBounds._onLocalResize, game.map.tileOccupation._onChange,
            game.events.dispatcher, game.events.dispatchersByType.get('destroy'),
        ];
        const counts = mixed().map(() => 0);
        mixed().forEach((event, i) => event.subscribe(() => counts[i]++));
        return { game, events: () => [...screen, ...mixed()], counts };
    }
    const a = setup(), b = setup();
    let live = 0, fresh = 0;
    for (const event of a.events()) event.subscribe(() => live++);
    const hash = a.game.getHash();
    const snapshot = encode(a.game);
    expect(a.game.getHash()).toBe(hash);
    for (const event of a.events()) event.dispatch(a.game);
    expect(live).toBe(a.events().length);
    restore(b.game, snapshot);
    for (const event of b.events()) {
        event.subscribe(() => fresh++);
        event.dispatch(b.game);
    }
    expect(fresh).toBe(b.events().length);
    expect(live).toBe(a.events().length);
    expect(b.counts).toEqual([1, 1, 1, 1]);
});

test('fixture screen exclusions reject an unanchored simulation queue listener by path', () => {
    const game = fixture();
    game.queue = Object.create(classes.get('ProductionQueue')!.prototype);
    game.queue._onUpdate = new EventDispatcher();
    game.queue._onUpdate.subscribe(() => {});
    expect(() => encode(game)).toThrow('Unsupported function at game.queue._onUpdate.listeners.0');
});

test.skipIf(!locateGameRes().dir)('all01umd screen subscription preserves the campaign hash at tick 909', async () => {
    const { createHeadlessGame, loadHeadlessEngine, loadMapFile } = await import('@/test/support/headlessGame');
    const { createCampaignGameOpts } = await import('../gameopts/CampaignGameOpts');
    const name = 'all01umd.map';
    const engine = await loadHeadlessEngine(locateGameRes().dir!);
    const mapFile = loadMapFile(engine, name);
    const game = await createHeadlessGame({
        mapFile, gameOpts: createCampaignGameOpts(name, 6), gameId: '0', timestamp: 1000,
        localPlayerName: (mapFile as any).basic.player,
    });
    game.start();
    for (let i = game.currentTick; i < 909; i++) game.update();
    expect(game.currentTick).toBe(909);
    const position = [...game.updatableObjects].find(obj => obj.position?.onPositionChange).position;
    let calls = 0;
    position.onPositionChange.subscribe(() => calls++);
    const hash = game.getHash();
    expect(encode(game).hash).toBe(hash);
    expect(game.getHash()).toBe(hash);
    position._onPositionChange.dispatch(position, { tileChanged: false });
    expect(calls).toBe(1);
}, 120000);

import { captureCampaign, resumeCampaign } from './loadCampaign';
import { ActionQueue } from '../action/ActionQueue';

const campaignInput = {
    gameId: 'test', timestamp: 1000, speed: 4,
    entry: { scenario: 'all01umd.map', difficulty: 1 as const, speed: 6, carryOver: { globals: [3] } },
};

function pausedCampaign() {
    const game = fixture();
    const { speed, ...campaign } = campaignInput.entry;
    game.gameOpts = { gameSpeed: speed, campaign };
    game.speed = new BoxedVar(Number.EPSILON);
    game.desiredSpeed = new BoxedVar(Number.EPSILON);
    return game;
}

test('fixture campaign starts once before overlay and restores real speed', () => {
    const fresh = pausedCampaign();
    fresh.currentTick = 0;
    const starts: number[] = [];
    Object.defineProperty(fresh, 'start', { value: () => starts.push(fresh.currentTick) });
    resumeCampaign(fresh, { ...campaignInput, snapshot: encode(pausedCampaign()) });
    expect(starts).toEqual([0]);
    expect(fresh.currentTick).toBe(17);
    expect([fresh.speed.value, fresh.desiredSpeed.value]).toEqual([4, 4]);
});

test('fixture campaign rejects different restored globals', () => {
    const fresh = pausedCampaign();
    Object.defineProperty(fresh, 'start', { value() {} });
    const source = pausedCampaign();
    source.gameOpts.campaign = { ...source.gameOpts.campaign, carryOver: { globals: [4] } };
    expect(() => resumeCampaign(fresh, { ...campaignInput, snapshot: encode(source) })).toThrow(/campaign input/i);
});

for (const state of ['paused', 'pending pause', 'queued', 'blocked']) {
    test('fixture campaign save ' + state, () => {
        const game = pausedCampaign();
        const queue = new ActionQueue();
        if (state === 'queued') queue.push({} as any);
        if (state === 'pending pause' || state === 'blocked') game.speed.value = 4;
        const capture = () => captureCampaign(game, campaignInput, queue, () => {
            game.currentTick++;
            if (state !== 'blocked') game.speed.value = Number.EPSILON;
            queue.clear();
        });
        if (state === 'blocked') {
            expect(capture).toThrow(/pause/i);
            expect(game.currentTick).toBe(18);
            return;
        }
        const before = state === 'paused' ? game.getHash() : undefined;
        const { snapshot, ...input } = capture();
        expect(snapshot.tick).toBe(state === 'paused' ? 17 : 18);
        expect(input).toEqual(campaignInput);
        expect(snapshot.hash).toBe(before ?? game.getHash());
        expect(game.currentTick).toBe(snapshot.tick);
    });
}

async function campaignFactory() {
    const { createHeadlessGame, loadHeadlessEngine, loadMapFile } = await import('@/test/support/headlessGame');
    const { createCampaignGameOpts } = await import('../gameopts/CampaignGameOpts');
    const engine = await loadHeadlessEngine(locateGameRes().dir!);
    const { gameId, timestamp, entry: { scenario, speed, difficulty } } = campaignInput;
    return () => {
        const mapFile = loadMapFile(engine, scenario);
        return createHeadlessGame({
            gameId, timestamp, mapFile, gameOpts: createCampaignGameOpts(scenario, speed, difficulty),
            localPlayerName: (mapFile as any).basic.player,
        });
    };
}

for (const kind of ['ref', 'path']) {
    test.skipIf(!locateGameRes().dir)('all01umd rejects late ' + kind + ' before overlay', async () => {
        const make = await campaignFactory();
        const source = await make();
        source.start();
        source.update();
        const snapshot = encode(source);
        source.dispose();
        const fields = snapshot.objects[snapshot.objects.length - 1].fields ??= {};
        fields.broken = kind === 'ref' ? ['ref', 999999] : ['path', 'missing'];
        const fresh = await make();
        fresh.start();
        const hash = fresh.getHash();
        try {
            expect(() => restore(fresh, snapshot)).toThrow(/Invalid snapshot value/);
            expect(fresh.getHash()).toBe(hash);
        } finally {
            fresh.dispose();
        }
    }, 120000);
}

test.skipIf(!locateGameRes().dir)('all01umd campaign load continues for 600 ticks at speed 6', async () => {
    const make = await campaignFactory();
    const { gameId, timestamp, entry: { scenario, speed, difficulty } } = campaignInput;
    const source = await make();
    source.start();
    for (let i = 0; i < 909; i++) source.update();
    source.speed.value = source.desiredSpeed.value = Number.EPSILON;
    const save = captureCampaign(source, { gameId, timestamp, entry: { scenario, speed, difficulty }, speed: 4 },
        new ActionQueue(), () => { throw new Error('unexpected turn'); });
    source.speed.value = source.desiredSpeed.value = 4;
    for (let i = 0; i < 600; i++) source.update();
    const expected = source.getHash();
    source.dispose();
    const { writeSave, readHeader } = await import('@/gui/save/SaveFile');
    const { STATE_VERSION } = await import('./stateVersion');
    const bytes = await writeSave({ kind: 'snapshot', name: 'test', savedAt: 1, gameId, timestamp,
        entry: save.entry, tick: save.snapshot.tick, engineVersion: 'test', stateVersion: STATE_VERSION,
        dataDigest: '00000000' }, { snapshot: save.snapshot, ui: { speed: save.speed, timerMs: 0, camera: { x: 0, y: 0 }, zoom: 1, tab: 0, inputLocked: false } });
    const file = await readHeader(new Blob([bytes]));
    if (file.status !== 'ok') throw Error(file.status);
    const body = (await file.readBody())!;
    const fresh = await make();
    try {
        resumeCampaign(fresh, { ...file.header, snapshot: body.snapshot, speed: body.ui.speed });
        expect(fresh.currentTick).toBe(save.snapshot.tick);
        for (let i = 0; i < 600; i++) fresh.update();
        expect(fresh.getHash()).toBe(expected);
    } finally {
        fresh.dispose();
    }
}, 120000);

test('fixture campaign refuses an unexpected restored entry field', () => {
    const fresh = pausedCampaign();
    Object.defineProperty(fresh, 'start', { value() {} });
    const source = pausedCampaign();
    source.gameOpts.campaign.unexpected = true;
    expect(() => resumeCampaign(fresh, { ...campaignInput, snapshot: encode(source) })).toThrow(/campaign input/i);
});

test('fixture radiation AC-8 restores a fractional cell and running site timer', async () => {
    const a = fixture(), b = fixture();
    a.rules.radiation = { radLevelDelay: 4, radDurationMultiple: 1, radLevelMax: 500, radApplicationDelay: 100 };
    b.rules.radiation = { ...a.rules.radiation };
    const tile = a.world.tile = { rx: 2, ry: 2, z: 0, rampType: 0 };
    const map = a.world.terrain = { tiles: { getByMapCoords: () => tile }, tileOccupation: {} };
    const rad = a.world.rad = new (classes.get('MapRadiationTrait') as any)(map, a.rules);
    const { NotifyTick: MapTick } = await import('../trait/interface/NotifyTick');
    const tick = (game: any) => game.world.rad[MapTick.onTick](game);
    rad.createRadSite(tile, 11, 0);
    for (let i = 0; i < 5; i++) tick(a);
    delete a.world.terrain.tiles.getByMapCoords;
    restore(b, JSON.parse(JSON.stringify(encode(a))));
    expect(b.world.rad.debugGetState().radLevelByTile).toEqual([[2, 2, 5.5]]);
    for (const game of [a, b]) game.world.terrain.tiles.getByMapCoords = () => game.world.tile;
    for (let i = 0; i < 6; i++) {
        tick(a);

        tick(b);
        expect(b.world.rad.getHash()).toBe(rad.getHash());
    }
});

test.skipIf(!locateGameRes().dir)('all01umd radiation AC-8 restored game keeps equal hashes', async () => {
    const make = await campaignFactory();
    const source = await make();
    source.start();
    const rad = (source as any).mapRadiationTrait;
    const tile = source.map.tiles.getAll()[0];
    rad.createRadSite(tile, 500, 2);
    source.update();
    const snapshot = encode(source);
    const hashes = Array.from({ length: source.rules.radiation.radLevelDelay + 1 }, () => {
        source.update();
        return source.getHash();
    });
    source.dispose();
    const fresh = await make();
    fresh.start();
    try {
        restore(fresh, snapshot);
        for (const hash of hashes) {
            fresh.update();
            expect(fresh.getHash()).toBe(hash);
        }
    } finally {
        fresh.dispose();
    }
}, 120000);

test('fixture slave manager restores the crew and the chase', () => {
    const a = fixture(), b = fixture();
    const Manager: any = classes.get('SlaveMinerTrait');
    const Chase: any = classes.get('ReturnToMinerTask');
    expect(Chase).toBeDefined();
    const manager = a.world.manager = new Manager(1);
    const slave = a.world.slave = { id: 17, slaveOwnerMiner: { manager }, task: new Chase(a) };
    manager.slaves.add(slave);
    manager.respawnTimers.push(3);
    slave.task.targetTile = { rx: 7, ry: 9 };
    restore(b, encode(a));
    expect(b.world.manager.getHash()).toBe(manager.getHash());
    expect(b.world.manager.debugGetState().aboard).toBe(1);
    expect(b.world.manager.slaves.has(b.world.slave)).toBe(true);
    expect(b.world.slave.slaveOwnerMiner.manager).toBe(b.world.manager);
    expect(b.world.slave.task.getSimulationFields()).toEqual([7, 9]);
});
