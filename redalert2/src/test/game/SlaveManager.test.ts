import { expect, test } from 'bun:test';
import '@/game/GameFactory';
import { ObjectType } from '@/engine/type/ObjectType';
import { BuildStatus } from '@/game/gameobject/BuildStatus';
import { SlaveMinerTrait } from '@/game/gameobject/trait/SlaveMinerTrait';
import { HarvesterTrait } from '@/game/gameobject/trait/HarvesterTrait';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { NotifyBuildStatus } from '@/game/gameobject/trait/interface/NotifyBuildStatus';
import { NotifyDestroy } from '@/game/gameobject/trait/interface/NotifyDestroy';
import { NotifyOwnerChange } from '@/game/gameobject/trait/interface/NotifyOwnerChange';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { NotifySell } from '@/game/gameobject/trait/interface/NotifySell';
import { MorphIntoTask } from '@/game/gameobject/task/morph/MorphIntoTask';
import { ReturnOreTask } from '@/game/gameobject/task/harvester/ReturnOreTask';
import { GatherOreTask } from '@/game/gameobject/task/harvester/GatherOreTask';
import { TaskRunner } from '@/game/gameobject/task/system/TaskRunner';
import { canTakeOrders } from '@/game/gameobject/unit/isEnslaved';
import { GameApi } from '@/game/api/GameApi';

function fixture() {
    const owner = { removeOwnedObject() {}, credits: 0, score: 0, buildings: [], isCombatant: () => true };
    const civilian = { name: 'Civilian' };
    const events: any[] = [], spawned: any[] = [];
    const tile = (rx: number, ry = 0) => ({ rx, ry, z: 0 });
    const rules = { enslaves: 'SLAV', slavesNumber: 2, slaveRegenRate: 3 };
    function miner(mobile: boolean) {
        const manager = new SlaveMinerTrait(2);
        return {
            manager, slaveMinerTrait: manager, owner, rules, tile: tile(5),
            isVehicle: () => mobile, isBuilding: () => !mobile,
            getFoundation: () => ({ width: 1, height: 1 }),
            art: { foundationCenter: { x: 0, y: 0 } }, healthTrait: { health: 10 },
            isSpawned: true, dispose() {}, buildStatus: BuildStatus.Ready,
            unitOrderTrait: new UnitOrderTrait({} as any),
        };
    }
    const game: any = {
        currentTick: 1, blocked: false, refused: false,
        rules: { general: { approachTargetResetMultiplier: 1.5, purifierBonus: 0, slaveMinerSlaveScan: 3 },
            audioVisual: { slavesFreeSound: 'free' }, hasObject: () => true,
            getObject: () => ({ slaved: true }), getTiberium: () => ({ value: 25 }) },
        map: { tiles: { getByMapCoords: tile }, mapBounds: { isWithinBounds: () => true },
            terrain: { getPassableSpeed: () => game.blocked ? 0 : 1, findObstacles: () => [],
                getIslandIdMap: () => ({ get: (t: any) => (game.split && t.rx >= 7 ? 2 : 1) }) } },
        getCivilianPlayer: () => civilian,
        events: { dispatch: (e: any) => events.push(e) },
        getWorld: () => ({ getAllObjects: () => [] }),
        changeObjectOwner: (obj: any, to: any) => { obj.owner = to; },
        getUnitSelection: () => ({ isSelected: () => false,
            getOrCreateSelectionModel: () => ({ getControlGroupNumber: () => undefined }) }),
        getConstructionWorker: () => ({ canPlaceAt: () => !game.refused, placeAt: () => [Object.assign(miner(false), { startBuildup() {} })] }),
        unspawnObject(obj: any) { obj.isSpawned = false; },
        createUnitForPlayer(r: any) {
            if (r.type === ObjectType.Vehicle) return miner(true);
            const s: any = { owner, rules: r, id: spawned.length, isInfantry: () => true,
                harvesterTrait: new HarvesterTrait(4), resetGuardModeToIdle() {}, dispose() {} };
            s.unitOrderTrait = new UnitOrderTrait(s);
            return s;
        },
        spawnObject(s: any, cell: any) {
            s.isSpawned = true;
            s.tile = cell;
            if (s.rules.slaved) spawned.push(s);
        },
    };
    function morph(m: any) {
        const task: any = new MorphIntoTask(game);
        task.morphInto = { type: m.isVehicle() ? ObjectType.Building : ObjectType.Vehicle };
        task.onTick(m);
        return m.replacedBy;
    }
    const ready = (m: any) => m.manager[NotifyBuildStatus.onStatusChange](BuildStatus.BuildUp, m, game);
    const tick = (m: any) => m.manager[NotifyTick.onTick](m, game);
    return { owner, civilian, events, spawned, miner, morph, ready, tick, tile, game };
}

test('AC-1/2/7 each vehicle retains its own crew through refusal and reverse deployment', () => {
    const { game, miner, morph, ready, spawned } = fixture();
    const a = miner(false), b = miner(false);
    ready(a);
    ready(b);
    const unspawn = game.unspawnObject;
    game.unspawnObject = (m: any) => {
        unspawn(m);
        expect(spawned.some(canTakeOrders)).toBe(false);
    };
    const first = morph(a), second = morph(b);
    expect(spawned[0].slaveOwnerMiner === first).toBe(true);
    expect(spawned.some(canTakeOrders)).toBe(false);
    game.refused = true;
    expect(morph(first)).toBeUndefined();
    expect(first.manager.debugGetState().slaves).toEqual([0, 1]);
    game.refused = false;
    const d = morph(second), c = morph(first);
    ready(d);
    ready(c);
    expect(spawned).toHaveLength(4);
    expect(spawned.map(s => s.slaveOwnerMiner === c)).toEqual([true, true, false, false]);
});

test('AC-3/4/5 chase ignores the vehicle, re-aims past 1.5, pays and boards', () => {
    const { game, miner, morph, ready, spawned, owner, tile } = fixture();
    const a = miner(false);
    ready(a);
    const s = spawned[0];
    s.harvesterTrait.ore = 3;
    const v = morph(a);
    const task = s.unitOrderTrait.getCurrentTask();
    expect(task?.constructor.name).toBe('ReturnToMinerTask');
    task.onTick(s);
    const walk = task.children[0];
    expect(walk.options.ignoredBlockers[0] === v).toBe(true);
    const before = s.unitOrderTrait.getHash();
    v.tile = tile(6, 1);
    task.onTick(s);
    expect(walk.targetTile.rx).toBe(5);
    v.tile = tile(7);
    task.onTick(s);
    expect(walk.targetTile.rx).toBe(7);
    expect(s.unitOrderTrait.getHash()).not.toBe(before);
    s.tile = v.tile;
    task.onTick(s);
    expect(owner.credits).toBe(0);
    task.children.length = 0;
    task.onTick(s);
    expect([owner.credits, owner.score, s.isSpawned, v.manager.debugGetState().aboard]).toEqual([75, 15, false, 1]);
    const b = morph(v);
    ready(b);
    expect(spawned).toHaveLength(2);
    game.currentTick = 10;
    b.manager[NotifyTick.onTick](b, game);
    expect(spawned).toHaveLength(3);
});

test('AC-3 a slave cut off from its vehicle polls every 10 ticks and starts no walk', () => {
    const { game, miner, morph, ready, spawned, tile } = fixture();
    const a = miner(false);
    ready(a);
    const s = spawned[0];
    s.harvesterTrait.ore = 3;
    const v = morph(a);
    const task = s.unitOrderTrait.getCurrentTask();
    v.tile = tile(9);
    game.split = true;
    const runner = new TaskRunner();
    runner.startTask(task, s);
    runner.tickTask(task, s);
    expect(task.children.map((c: any) => c.constructor.name)).toEqual(['WaitTicksTask']);
    game.split = false;
    let ticks = 0;
    while (task.children[0]?.constructor.name === 'WaitTicksTask' && ticks < 20) {
        ticks++;
        runner.tickTask(task, s);
    }
    expect(ticks).toBe(10);
    expect(task.children.map((c: any) => c.constructor.name)).toEqual(['MoveTask']);
    // The walk ended elsewhere: a pause comes before the next search.
    task.children.length = 0;
    task.onTick(s);
    expect(task.children.map((c: any) => c.constructor.name)).toEqual(['WaitTicksTask']);
});

test('AC-6 a slave that changed house leaves its master for good', () => {
    const { miner, morph, ready, tick, spawned, civilian } = fixture();
    const a = miner(false);
    ready(a);
    const v = morph(a);
    spawned[0].owner = civilian;
    tick(v);
    expect(spawned[0].slaveOwnerMiner).toBeUndefined();
    expect(v.manager.debugGetState().slaves).toEqual([1]);
});

test('AC-9 the slaves of a defeated house join Civilian when the sweep reaches their miner', () => {
    const { game, miner, ready, spawned, civilian, owner } = fixture();
    const a = miner(false);
    ready(a);
    (owner as any).defeated = true;
    a.manager[NotifyDestroy.onDestroy](a, game, undefined);
    expect(spawned.map(s => s.owner === civilian)).toEqual([true, true]);
});

test('AC-4 empty slave on bare ground follows, then returns to the building', () => {
    const { miner, morph, ready, spawned } = fixture();
    const a = miner(false);
    ready(a);
    const v = morph(a);
    const s = spawned[0], order = s.unitOrderTrait;
    const gather = order.getCurrentTask();
    expect(gather).toBeInstanceOf(GatherOreTask);
    gather.onStart(s);
    gather.onTick(s);
    expect(order.getTasks()[1].constructor.name).toBe('ReturnToMinerTask');
    morph(v);
    expect(order.getCurrentTask().constructor.name).toBe('ReturnOreTask');
});

test('AC-5/6/12 blocked exits and deaths across 1000 ticks', () => {
    const { game, miner, morph, ready, tick, spawned } = fixture();
    let m: any = miner(true);
    expect(m.manager.debugGetState().aboard).toBe(2);
    m = morph(m);
    game.blocked = true;
    ready(m);
    game.blocked = false;
    for (let i = 1; i <= 1000; i++) {
        game.currentTick = i;
        if (i % 20 === 11) {
            spawned.find(s => !s.isDestroyed).isDestroyed = true;
            m = morph(m);
        }
        if (i % 20 === 19) {
            m = morph(m);
            ready(m);
        }
        tick(m);
        const state = m.manager.debugGetState();
        const live = spawned.filter(s => !s.isDestroyed).length;
        expect(live + state.aboard + state.respawnTimers.length).toBe(2);
        if (i < 10) expect(live).toBe(0);
        if (i === 10) expect(live).toBe(2);
        if (i % 20 === 14) expect(state.aboard).toBe(1);
    }
});

for (const sale of [true, false]) test('AC-8/9/11 mobile capture then ' + (sale ? 'sale' : 'destruction'), () => {
    const { game, miner, morph, ready, spawned, events, civilian, owner } = fixture();
    const a = miner(false);
    ready(a);
    const v = morph(a);
    v.owner = { ...owner };
    v.manager[NotifyOwnerChange.onChange](v, owner, game);
    expect(spawned.every(s => s.owner === v.owner)).toBe(true);
    if (sale) v.manager[NotifySell.onSell](v, game);
    else v.manager[NotifyDestroy.onDestroy](v, game, { player: owner });
    expect(spawned.every(s => s.owner === (sale ? civilian : owner) && canTakeOrders(s) && s.unitOrderTrait.isIdle())).toBe(true);
    expect(events.filter(e => e.soundId === 'free')).toHaveLength(1);
});

test('AC-10 free infantry cannot re-arm, gather explicitly or count as a bot harvester', () => {
    const { game, owner, spawned, miner, ready } = fixture();
    ready(miner(false));
    const s = spawned[0];
    s.rules.harvester = true;
    game.getPlayerByName = () => ({ getOwnedObjects: () => [s] });
    const api = Object.assign(Object.create(GameApi.prototype), { game });
    const count = () => api.getVisibleUnits('yuri', 'self', (r: any) => r.harvester).length;
    expect(count()).toBe(1);
    s.slaveOwnerMiner = undefined;
    (owner.buildings as any[]).push({ rules: { refinery: true } });
    for (let i = 0; i < 500; i++) s.harvesterTrait[NotifyTick.onTick](s, game);
    expect([count(), s.unitOrderTrait.isIdle()]).toEqual([0, true]);
    const task = new GatherOreTask(game, s.tile, true);
    task.onStart(s);
    expect(task.onTick(s)).toBe(true);
    expect(s.harvesterTrait.debugGetState().status).toBe(0);
});

test('AC-7 a temporarily warped master cannot be replaced by another refinery', () => {
    const { game, miner, ready, spawned } = fixture();
    const m = miner(false);
    ready(m);
    const s = spawned[0];
    Object.assign(m, { dockTrait: {}, warpedOutTrait: { isActive: () => true } });
    game.areFriendly = () => true;
    const task = new ReturnOreTask(game);
    task.onStart(s);
    expect(task.onTick(s)).toBe(true);
    expect(task.children).toHaveLength(0);
});
