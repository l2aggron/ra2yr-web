import '@/game/gameobject/trait/HarvesterTrait';
import { expect, spyOn, test } from 'bun:test';
import { ObjectType } from '@/engine/type/ObjectType';
import { RadialTileFinder } from '@/game/map/tileFinder/RadialTileFinder';
import { Game } from '@/game/Game';
import { Techno } from '@/game/gameobject/Techno';
import { Team, canBeRecruited } from '@/game/team/Team';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { LandType } from '@/game/type/LandType';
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
    const unit: any = { id: 0, owner: house, position: position(10), tile: tile(10), isSpawned: true,
        isInfantry: () => !vehicle, isVehicle: () => vehicle, rules: {}, recruitableA: true,
        moveTrait: { isDisabled: () => false }, armedTrait: { computeGuardScanRange: () => 10 },
        unitOrderTrait: { addTask: (t: any) => tasks.push(t), addTaskNext: (t: any) => tasks.unshift(t),
            addTasks: (...orders: any[]) => tasks.push(...orders), getTasks: () => tasks, isIdle: () => !tasks.length } };
    const factory: any = new FactoryTrait(vehicle ? FactoryType.UnitType : FactoryType.InfantryType);
    const rally = { tile: tile(15) };
    factory.computeInternalRallyPoint = () => tile(11);
    factory.computeExitCoords = () => tile(10);
    factory.computeWarFactoryDefaultRallyCoords = () => tile(12);
    factory.usesDoorMission = () => false;
    const building = { owner: house, tile: tile(10), rules: { weaponsFactory: vehicle, factory: factory.type },
        // No foundation exits in this fixture. Use the fixed radial exit above.
        getFoundation: () => ({ width: 1, height: 1 }), art: { art: { getString: () => '0x0' } },
        factoryTrait: factory, warpedOutTrait: { isActive: () => false },
        rallyTrait: { getRallyPoint: () => rally.tile, findRallyPointforUnit: () => tile(11), findValidRallyPoint: (_b: any, t: any) => t,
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
        rules: { general: { slaveMinerLongScan: 48, slaveMinerShortScan: 5 }, missionControl: (m: Mission) => ({ rate: 0.1, recruitable: m === Mission.AreaGuard }) } };
    game.map.mapBounds = { isWithinBounds: () => true };
    game.map.terrain.isImpassableFoundationCell = () => false;
    game.map.tileOccupation.isTileOccupiedBy = (t: any, b: any) => b === building && t.rx <= 11;
    if (vehicle) game.map.terrain.getIslandIdMap = () => ({ get: (t: any) => t.rx <= 11 ? undefined : 1 });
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
        const f = fixture(id >= 17 && id <= 20);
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
    Object.assign(b, { owner: house, isBuilding: () => true, isTechno: () => true, onOwnerChange() {} });
    Game.prototype.changeObjectOwner.call(game, b, next, next);
    expect([hp.base(house).tile.rx, hp.base(next).tile.rx]).toEqual([10,30]);
});
for (const leaveRubble of [false, true]) {
    check(3, 'destroy building leaveRubble=' + leaveRubble, ({ add, game, hp, house }) => {
        const b = add(30);
        hp.recalculate(house);
        expect(hp.base(house).tile.rx).toBe(20);
        house.removeOwnedObject = (obj: any) => house.buildings.delete(obj);
        Object.assign(b, { owner: house, art: {}, rules: { leaveRubble, insignificant: true },
            isTechno: () => true, isBuilding: () => true, isProjectile: () => false, isDebris: () => false,
            onDestroy() {}, onUnspawn() {}, dispose() {} });
        Object.assign(game, { expireBulletOwners() {}, unitSelection: { cleanupUnit() {} },
            updatableObjects: new Set(), world: { removeObject() {} },
            unspawnObject: Game.prototype.unspawnObject, doUnspawnObject: (Game.prototype as any).doUnspawnObject });
        game.map.technosByTile = { remove() {} };
        game.map.terrain.invalidateTiles = () => {};
        Object.assign(game.map.tileOccupation, { calculateTilesForGameObject: () => [], unoccupyTileRange() {} });
        Game.prototype.destroyObject.call(game, b);
        expect(hp.base(house).tile.rx).toBe(10);
    });
}
check(4, 'radius from override', ({ action, add, hp, house }) => {
    action(137);
    add(30);
    hp.recalculate(house);
    expect(hp.base(house).radius).toBe(11 * 256);
});
check(7, 'fractional offsets cross both cell edges', ({ game, deliver, unit }) => {
    game.generateRandomInt = (_: number, hi: number) => hi === 255 ? 224 : 182;
    deliver();
    expect(unit.guardArea.tile).toEqual(tile(9, 19));
});
check(14, 'stagger retries by Area Guard rate', ({ game, deliver, unit, tasks, hp }) => {
    deliver();
    tasks.length = 0;
    unit.id = 2;
    unit.position = position(40);
    const attempts = [];
    for (game.currentTick = 0; game.currentTick < 190; game.currentTick++) {
        hp.returnToPost(unit);
        if (tasks.length) attempts.push(game.currentTick);
        tasks.length = 0;
    }
    expect(attempts).toEqual([91, 184]);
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
        return { get: (t: any) => t.rx === 10 ? undefined : t.rx <= 11 ? 1 : 2 };
    };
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
function atGate(f: ReturnType<typeof fixture>, run: (exit: any) => void, finished = false) {
    f.deliver();
    const exit = f.tasks[0];
    expect(exit).toBeInstanceOf(ExitFactoryTask);
    exit.status = TaskStatus.Running;
    f.unit.tile = tile(11);
    f.unit.moveTrait.moveState = MoveState.ReachedNextWaypoint;
    const move = spyOn(MoveTask.prototype, 'onTick').mockReturnValue(finished);
    try {
        run(exit);
    } finally {
        move.mockRestore();
    }
}
for (const kind of ['harvester', 'weeder']) {
    check(17, kind, f => {
        f.unit.rules[kind] = true;
        atGate(f, exit => {
            exit.onTick(f.unit);
            f.unit.tile = tile(12);
            exit.onTick(f.unit);
            expect(exit.isCancelling()).toBe(true);
            expect(f.calls).toHaveLength(0);
        });
    });
}
check(18, 'air move has no pending gate', ({ deliver, unit }) => {
    unit.rules.consideredAircraft = true;
    deliver();
    expect(!!unit.awaitingHouseExit).toBe(false);
});
check(18, 'a failed exit ends and keeps the gate for the next one', f => {
    f.rally.tile = tile(11);
    atGate(f, exit => {
        expect(exit.onTick(f.unit)).toBe(true);
        expect(f.unit.awaitingHouseExit).toBe(true);
        expect(f.calls).toHaveLength(0);
    }, true);
    atGate(f, exit => {
        exit.onTick(f.unit);
        f.unit.tile = tile(12);
        exit.onTick(f.unit);
        expect(f.unit.guardArea.housePost).toBe(true);
    });
});
check(18, 'no Track zone keeps rally off the footprint', f => {
    f.game.map.terrain.getIslandIdMap = () => ({ get: () => undefined });
    atGate(f, exit => {
        exit.onTick(f.unit);
        f.unit.tile = tile(12);
        exit.onTick(f.unit);
        expect(f.unit.awaitingHouseExit).toBe(false);
        expect(exit.targetTile).toBe(f.rally.tile);
        expect(exit.isCancelling()).toBe(false);
    });
});
check(18, 'exit task replaces rally when clear', f => {
    atGate(f, exit => {
        exit.onTick(f.unit);
        expect(exit.targetTile).toBe(f.rally.tile);
        expect(f.calls).toHaveLength(0);
        f.unit.tile = tile(13);
        exit.onTick(f.unit);
        expect(f.unit.guardArea.housePost).toBe(true);
        expect(exit.targetTile.rx).toBe(12);
        exit.onTick(f.unit);
        expect(f.calls).toHaveLength(2);
    });
});
check(19, 'slave miner orders move beside ore at exit', f => {
    const { unit, game, tasks } = f;
    const miner = new SlaveMinerTrait();
    unit.rules = { enslaves: 'SLAV', deploysInto: 'YAREFN' };
    unit.traits = { get: () => miner };
    unit.getFoundation = () => ({ width: 1, height: 1 });
    game.map.tiles.getByMapCoords = (x: number, y: number) => ({
        ...tile(x, y), landType: x === 28 && y === 20 ? LandType.Tiberium : LandType.Clear });
    game.getConstructionWorker = () => ({ canPlaceAt: (_: string, t: any) => t.rx === 27 && t.ry === 20 });
    atGate(f, exit => {
        exit.onTick(unit);
        expect(tasks).toHaveLength(1);
        unit.tile = tile(12);
        exit.onTick(unit);
        expect(tasks[1]).toBeInstanceOf(MoveTask);
        expect(tasks[1].targetTile.rx).toBe(27);
        expect(exit.isCancelling()).toBe(true);
        expect(f.calls).toHaveLength(0);
    });
});
check(20, 'normal production keeps rally', ({ deliver, calls, tasks, rally, unit }) => {
    deliver(true);
    expect(!!unit.awaitingHouseExit).toBe(false);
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
    expect(game.houseProduction!.base(house).radius).toBeGreaterThan(512);
}, 120000);

for (const [factoryName, vehicle, ac] of [['NAWEAP', 'HTNK', 18], ['YAWEAP', 'SMIN', 19]] as const) {
    test(`3.4b-3 AC-${ac} all04dmd ${vehicle} exits ${factoryName}`, async () => {
        const name = 'all04dmd.map';
        const { dir } = locateGameRes();
        const mapFile = loadMapFile(await loadHeadlessEngine(dir!), name);
        // Keep the same foundation, ramp and nearby ore for both deliveries.
        const site = mapFile.structures.find(b => b.owner === 'YuriCountry' && b.name === 'YAWEAP')!;
        site.name = factoryName;
        const game = await createHeadlessGame({ mapFile, gameOpts: createCampaignGameOpts(name, 6),
            gameId: 'house-exit', timestamp: 1765670400000, localPlayerName: mapFile.basic.player });
        game.start();
        const house = game.getPlayerByName('YuriCountry');
        const factory: any = [...house.buildings].find((b: any) => b.name === factoryName &&
            b.tile.rx === site.rx && b.tile.ry === site.ry)!;
        const rules = game.rules.getObject(vehicle, ObjectType.Vehicle);
        expect(factory.factoryTrait!.deliver(factory, { rules }, game, true)).toBe('placed');
        const unit: any = house.getOwnedObjects().find((u: any) => u.name === vehicle && u.awaitingHouseExit)!;
        expect(unit).toBeDefined();
        for (let i = 0; i < 600 && unit.awaitingHouseExit; i++) game.update();
        expect(unit.awaitingHouseExit).toBe(false);
        expect(game.map.tileOccupation.isTileOccupiedBy(unit.tile, factory)).toBe(false);
        if (vehicle === 'HTNK') {
            expect(unit.guardArea?.housePost).toBe(true);
            const post = unit.guardArea!.tile;
            expect(unit.tile === post).toBe(false);
            for (let i = 0; i < 1800 && unit.tile !== post; i++) game.update();
            expect(unit.tile === post).toBe(true);
        } else {
            // Inspect the queue on the first clear tick, before any idle timer can expire.
            const move: any = unit.unitOrderTrait.getTasks().find((task: any) =>
                task instanceof MoveTask && !(task instanceof ExitFactoryTask));
            expect(move).toBeDefined();
            const ore = new RadialTileFinder(game.map.tiles, game.map.mapBounds, move.targetTile,
                unit.getFoundation(), 1, game.rules.general.slaveMinerShortScan,
                tile => tile.landType === LandType.Tiberium).getNextTile();
            expect(ore).toBeDefined();
        }
    }, 120000);
}
