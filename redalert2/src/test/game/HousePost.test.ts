import '@/game/gameobject/trait/HarvesterTrait';
import { expect, spyOn, test } from 'bun:test';
import { Game } from '@/game/Game';
import { Techno } from '@/game/gameobject/Techno';
import { Team, canBeRecruited } from '@/game/team/Team';
import { Mission } from '@/game/type/Mission';
import { SpeedType } from '@/game/type/SpeedType';
import { FactoryType } from '@/game/rules/TechnoRules';
import { MoveState } from '@/game/gameobject/trait/MoveTrait';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { ExitFactoryTask } from '@/game/gameobject/task/move/ExitFactoryTask';
import { FactoryTrait } from '@/game/gameobject/trait/FactoryTrait';
import { SlaveMinerTrait } from '@/game/gameobject/trait/SlaveMinerTrait';
import { TriggerExecutorFactory } from '@/game/trigger/TriggerExecutorFactory';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { Replay } from '@/network/gamestate/Replay';
import { ReplayTurnManager } from '@/network/gamestate/ReplayTurnManager';
import { HouseProduction } from '@/game/house/HouseProduction';

const tile = (rx: number, ry = 20) => ({ rx, ry, z: 0 });
const position = (rx: number) => ({ getMapPosition: () => ({ x: rx * 256 + 128, y: 5248 }) });
function fixture(vehicle = false) {
    const buildings = new Set<any>();
    const house: any = { isAi: true, buildings, addUnitsBuilt() {} };
    const calls: number[][] = [], tasks: any[] = [];
    const unit: any = { owner: house, position: position(10), tile: tile(10), isSpawned: true,
        isInfantry: () => !vehicle, isVehicle: () => vehicle, rules: {}, recruitableA: true,
        moveTrait: { isDisabled: () => false }, armedTrait: { computeGuardScanRange: () => 10 },
        unitOrderTrait: { addTask: (t: any) => tasks.push(t), addTaskNext: (t: any) => tasks.unshift(t),
            getTasks: () => tasks, isIdle: () => !tasks.length } };
    const factory: any = new FactoryTrait(vehicle ? FactoryType.UnitType : FactoryType.InfantryType);
    const rally = { tile: tile(15) };
    factory.computeInternalRallyPoint = () => tile(11);
    factory.computeExitCoords = () => tile(10);
    factory.pollDoorMission = () => {};
    const building = { owner: house, tile: tile(10), rules: { weaponsFactory: vehicle },
        factoryTrait: factory, warpedOutTrait: { isActive: () => false },
        rallyTrait: { getRallyPoint: () => rally.tile, findRallyPointforUnit: () => tile(11),
            findRallyNodeForUnit: () => rally } };
    const game: any = { isCampaign: true, currentTick: 0, getAllPlayers: () => [house],
        generateRandomInt: (lo: number, hi: number) => { calls.push([lo, hi]); return hi === 255 ? 64 : 512; },
        sellTrait: { computePurchaseValue: (r: any) => r.cost },
        map: { tiles: { getMapSize: () => ({ width: 80, height: 80 }), getByMapCoords: tile },
            getTileAtWaypoint: (id: number) => id === 7 ? tile(31) : undefined,
            tileOccupation: { getObjectsOnTileByLayer: () => [], getBridgeOnTile: () => undefined },
            getGroundObjectsOnTile: () => [], isWithinBounds: (t: any) => t.rx <= 60,
            clampWithinBounds: () => tile(60), terrain: { getPassableSpeed: () => 1,
                getIslandIdMap: () => ({ get: () => 1 }) } },
        createUnitForPlayer: () => unit, spawnObject() {}, traits: { filter: () => [] }, events: { dispatch() {} },
        rules: { general: { slaveMinerLongScan: 48 }, missionControl: (m: Mission) => ({ recruitable: m === Mission.AreaGuard }) } };
    const hp: any = game.houseProduction = new HouseProduction(game);
    function add(rx: number, cost = 0) {
        const b = { position: position(rx), rules: { cost }, healthTrait: { getHitPoints: () => 10 }, isSpawned: true };
        buildings.add(b);
        return b;
    }
    function deliver(player = false) {
        const item = { rules: unit.rules, isComplete: true, retryAt: 0 };
        if (player) factory.deliver(building, item, game);
        else {
            hp.items.set(building, item);
            hp.updateBuilding(building);
        }
    }
    function action(type: number) {
        const exec: any = new TriggerExecutorFactory().create({ type, params: [0,0,0,0,0,0,7] }, {});
        exec.execute(game, [], { house });
    }
    function hash() { const out: number[] = []; hp.pushHash(out); return out; }
    return { game, hp, house, unit, calls, tasks, add, deliver, action, hash, rally };
}
const check = (id: number, name: string, run: (f: ReturnType<typeof fixture>) => void) =>
    test('3.4b-3 AC-' + id + ' fixture ' + name, () => {
        const f = fixture(id >= 17 && id <= 19);
        f.add(10);
        f.hp.recalculate(f.house);
        run(f);
    });
check(1, 'weighted mean', ({ add, hp, house }) => {
    add(30, 2999);
    add(50).isSpawned = false;
    hp.recalculate(house);
    expect(hp.base(house).tile.rx).toBe(25);
});
check(2, 'unweighted numerator', ({ add, hp, house }) => {
    expect(hp.base(house).radius).toBe(512);
    add(30, 2999);
    hp.recalculate(house);
    expect(hp.base(house).radius).toBe(1280);
});
check(3, 'capture updates both caches', ({ add, hp, house, game }) => {
    const b = add(30);
    hp.recalculate(house);
    expect(hp.base(house).tile.rx).toBe(20);
    house.removeOwnedObject = (obj: any) => house.buildings.delete(obj);
    const next = { buildings: new Set<any>(), addOwnedObject(obj: any) {
        obj.owner = next;
        this.buildings.add(obj);
    } };
    Object.assign(b, { owner: house, isBuilding: () => true, onOwnerChange() {} });
    Game.prototype.changeObjectOwner.call(game, b, next, next);
    expect([hp.base(house).tile.rx, hp.base(next).tile.rx]).toEqual([10,30]);
});
check(4, 'waypoint override affects hash', ({ action, hash, hp, house }) => {
    const before = hash();
    action(137);
    expect(hp.base(house).tile.rx).toBe(31);
    expect(hash()).not.toEqual(before);
});
check(4, 'save replay rebuilds the override and post', original => {
    function scenario(f: ReturnType<typeof fixture>) {
        f.game.speed = { value: 6 };
        f.game.desiredSpeed = { onChange: { subscribe() {}, unsubscribe() {} } };
        f.game.update = () => {
            if (f.game.currentTick === 0) f.action(137);
            if (f.game.currentTick === 1) f.deliver();
            f.game.currentTick++;
        };
    }
    scenario(original);
    original.game.update();
    original.game.update();
    const save = new Replay();
    save.finish(original.game.currentTick);
    const copy = fixture();
    copy.add(10);
    copy.hp.recalculate(copy.house);
    scenario(copy);
    const turns = new ReplayTurnManager(copy.game, save, undefined);
    turns.init();
    for (let i = 0; i < save.finishedTick; i++) turns.doGameTurn(0);
    turns.dispose();
    expect(copy.hp.base(copy.house).tile.rx).toBe(31);
    expect(copy.unit.guardArea.tile.rx).toBe(33);
    expect(copy.hash()).toEqual(original.hash());
    expect(fields(copy.unit)).toEqual(fields(original.unit));
});
check(5, 'clear restores cache', ({ action, hp, house }) => {
    action(137);
    action(138);
    expect(hp.base(house).tile.rx).toBe(10);
});
check(6, 'distance bounds', ({ deliver, calls, hp, house, add }) => {
    deliver();
    expect(calls[0]).toEqual([0,768]);
    add(50);
    hp.recalculate(house);
    hp.postFor({ owner: house, tile: tile(10) });
    expect(calls[2]).toEqual([0,2048]);
});
check(7, 'angle second', ({ deliver, calls }) => { deliver(); expect(calls[1]).toEqual([0,255]); });
check(8, 'armed infantry', ({ deliver, calls }) => { deliver(); expect(calls).toHaveLength(2); });
check(9, 'clamp', ({ game, deliver, unit }) => {
    game.map.isWithinBounds = (t: any) => t.rx <= 11;
    game.map.clampWithinBounds = () => tile(8);
    deliver();
    expect(unit.guardArea.tile.rx).toBe(8);
});
check(10, 'Track zone', ({ game, deliver, unit }) => {
    game.map.terrain.getIslandIdMap = (speed: number) => {
        expect(speed).toBe(SpeedType.Track);
        return { get: (t: any) => t.rx <= 11 ? 1 : 2 };
    };
    deliver();
    expect(unit.guardArea.tile.rx).toBe(11);
});
check(10, 'blocked spawn uses Track zone of exit', ({ game, deliver, unit }) => {
    game.map.terrain.getIslandIdMap = () => ({ get: (t: any) => t.rx === 10 ? undefined : t.rx <= 11 ? 1 : 2 });
    deliver();
    expect(unit.guardArea.tile.rx).toBe(11);
});
check(11, 'Area Guard', ({ deliver, unit }) => { deliver(); expect(unit.guardMode).toBe(true); });
function fields(unit: any) {
    const out: number[] = [];
    Techno.prototype.getHashFields.call(unit, out);
    return { out, debug: Techno.prototype.debugGetFields.call(unit) };
}
check(11, 'persistent flag affects hash and debug', ({ deliver, unit }) => {
    deliver();
    const post = fields(unit);
    delete unit.guardArea.housePost;
    const ordinary = fields(unit);
    expect(post.out).not.toEqual(ordinary.out);
    expect(post.debug).not.toEqual(ordinary.debug);
});
check(18, 'pending gate affects hash and debug', ({ deliver, unit }) => {
    deliver();
    const pending = fields(unit);
    delete unit.awaitingHouseExit;
    const ordinary = fields(unit);
    expect(pending.out).not.toEqual(ordinary.out);
    expect(pending.debug).not.toEqual(ordinary.debug);
});
check(12, 'walk even within stray', ({ deliver, tasks, unit }) => {
    delete unit.armedTrait;
    deliver();
    expect(tasks[0].rallyPoint.tile).toEqual(tile(12));
});
check(13, 'stray inclusive', ({ deliver, unit, tasks, hp }) => {
    deliver();
    tasks.length = 0;
    unit.position = position(23);
    hp.returnToPost(unit);
    expect(tasks).toHaveLength(0);
});
check(14, 'outside stray', ({ deliver, unit, tasks, hp }) => {
    deliver();
    tasks.length = 0;
    unit.position = position(23.01);
    hp.returnToPost(unit);
    expect(tasks[0].targetTile).toBe(unit.guardArea.tile);
    expect(unit.guardArea.tile.rx).toBe(12);
});
check(14, 'target order keeps priority', ({ deliver, unit, tasks, hp }) => {
    deliver();
    unit.position = position(40);
    tasks.splice(0, tasks.length, { getMission: () => Mission.Attack });
    hp.returnToPost(unit);
    expect(tasks).toHaveLength(1);
});
check(15, 'recruitable while walking', ({ deliver, unit, house, game }) => {
    deliver();
    expect(canBeRecruited(unit, house, game)).toBe(true);
});
check(16, 'team clears post', ({ deliver, unit }) => {
    deliver();
    expect(unit.guardArea).toBeDefined();
    const team = Object.assign(Object.create(Team.prototype), { validate: () => ({ ok: true, entry: 0 }),
        type: { teamGroup: () => 0 }, counts: [0], members: [], zone: tile(1) });
    team.addMember(unit);
    expect(unit.guardArea).toBeUndefined();
});
check(17, 'harvester', ({ deliver, calls, unit, hp }) => {
    unit.rules.harvester = true;
    deliver();
    hp.clearGate(unit);
    expect(calls).toHaveLength(0);
});
check(18, 'vehicle at gate', ({ deliver, calls, unit, hp }) => {
    deliver();
    expect(calls).toHaveLength(0);
    hp.clearGate(unit);
    expect(unit.guardArea.tile.rx).toBe(12);
    expect(calls).toHaveLength(2);
});
check(18, 'exit task replaces rally when clear', ({ game, deliver, unit, rally, calls }) => {
    deliver();
    const exit: any = new ExitFactoryTask(game, {}, tile(11), rally);
    unit.moveTrait.moveState = MoveState.ReachedNextWaypoint;
    game.map.terrain.isImpassableFoundationCell = () => false;
    const move = spyOn(MoveTask.prototype, 'onTick').mockReturnValue(false);
    try {
        exit.onTick(unit);
        expect(exit.targetTile.rx).toBe(12);
        expect(calls).toHaveLength(2);
        exit.onTick(unit);
        expect(calls).toHaveLength(2);
    } finally {
        move.mockRestore();
    }
});
check(19, 'slave miner scans at gate', ({ deliver, calls, unit, hp }) => {
    const miner: any = new SlaveMinerTrait();
    let scanned = 0;
    miner.findOre = (_g: any, _u: any, _t: any, range: number) => { scanned = range; };
    unit.rules = { enslaves: 'SLAV', deploysInto: 'YAREFN' };
    unit.traits = { get: () => miner };
    deliver();
    hp.clearGate(unit);
    expect(scanned).toBe(48);
    expect(calls).toHaveLength(0);
});
check(19, 'slave miner makes no post draws', ({ deliver, unit, hp, calls }) => {
    unit.rules = { enslaves: 'SLAV', deploysInto: 'YAREFN' };
    unit.traits = { get: () => ({ scanAtExit() {} }) };
    deliver();
    hp.clearGate(unit);
    expect(calls).toHaveLength(0);
});
check(20, 'normal production keeps rally', ({ deliver, calls, tasks, rally }) => {
    deliver(true);
    expect(tasks[0].rallyPoint).toBe(rally);
    expect(calls).toHaveLength(0);
});

test('3.4b-3 AC-3 sov06lmd campaign bases', async () => {
    const name = 'sov06lmd.map';
    const { dir } = locateGameRes();
    const mapFile = loadMapFile(await loadHeadlessEngine(dir!), name);
    const game = await createHeadlessGame({ mapFile, gameOpts: createCampaignGameOpts(name, 6),
        gameId: 'house-post', timestamp: 1765670400000, localPlayerName: mapFile.basic.player });
    game.start();
    const house = game.getPlayerByName('Americans');
    expect(game.houseProduction!.base(house).radius).toBeGreaterThanOrEqual(512);
}, 120000);
