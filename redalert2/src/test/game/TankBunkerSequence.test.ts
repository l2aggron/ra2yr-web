import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { Engine } from '@/engine/Engine';
import { ObjectType } from '@/engine/type/ObjectType';
import type { MapFile } from '@/data/MapFile';
import { AiDifficulty, type GameOpts } from '@/game/gameopts/GameOpts';
import { NO_TEAM_ID } from '@/game/gameopts/constants';
import { Rules } from '@/game/rules/Rules';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { encode, restore } from '@/game/snapshot';

import { canEnterBunker, EnterBunkerTask } from '@/game/gameobject/task/EnterBunkerTask';
import { ScatterTask } from '@/game/gameobject/task/ScatterTask';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { TurnTask } from '@/game/gameobject/task/TurnTask';

import { AttackTask } from '@/game/gameobject/task/AttackTask';
import { ScatterPositionHelper } from '@/game/gameobject/unit/ScatterPositionHelper';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { EvacuateGarrison } from '@/game/order/DeployOrder';
import { GarrisonBuildingTask } from '@/game/gameobject/task/GarrisonBuildingTask';
import { MoveOrder } from '@/game/order/MoveOrder';
import { OccupyOrder } from '@/game/order/OccupyOrder';

const MAP_NAME = 'xeb5.map';
const SEED_GAME_ID = 'bunker-entry-test';
const SEED_TIMESTAMP = 1_765_670_400_000;
function skirmishOpts(): GameOpts {
    const rules = new Rules(Engine.rules!);
    const countries = rules.getMultiplayerCountries().map((country) => country.name);
    return {
        gameMode: 1, gameSpeed: 6, credits: 10000, unitCount: 0, shortGame: true, superWeapons: false,
        buildOffAlly: false, mcvRepacks: true, cratesAppear: false, destroyableBridges: true,
        multiEngineer: false, noDogEngiKills: false, mapName: MAP_NAME, mapTitle: MAP_NAME, mapDigest: '',
        mapSizeBytes: 0, maxSlots: 4, mapOfficial: true,
        humanPlayers: [{ name: 'Human', countryId: countries.indexOf('Americans'), colorId: 0, startPos: 0, teamId: NO_TEAM_ID }],
        aiPlayers: [{ difficulty: AiDifficulty.Brutal, countryId: countries.indexOf('Russians'), colorId: 1, startPos: 1, teamId: NO_TEAM_ID }, undefined, undefined],
    };
}

async function skirmishGame(mapFile: MapFile, seed = 0) {
    return createHeadlessGame({
        mapFile, gameOpts: skirmishOpts(), gameId: SEED_GAME_ID, timestamp: SEED_TIMESTAMP + seed, localPlayerName: 'Human',
    });
}

const res = locateGameRes();
const world = test.skipIf(!res.dir);

async function scene(seed = 0) {
    const map = loadMapFile(await loadHeadlessEngine(res.dir!), MAP_NAME);
    const game = await skirmishGame(map, seed);
    game.start();
    const human = game.getPlayerByName('Human');
    const ai = game.getAllPlayers().find((p: any) => p.isAi && !p.isNeutral);
    const start = map.waypoints[0];
    function spawn(type: ObjectType, name: string, owner: any, x: number, y: number) {
        const obj = game.createObject(type, name);
        obj.placeFinished?.();
        game.changeObjectOwner(obj, owner);
        game.spawnObject(obj, game.map.tiles.getByMapCoords(start.rx + x, start.ry + 6 + y));
        return obj;
    }
    return { game, human, ai, spawn };
}

for (const ac of [16, 17, 18]) {
    world(`AC-${ac} ${ac === 16 ? 'blocked unload kills the men' : ac === 17 ? 'sale uses the ring' : 'blocked sale uses the foundation'}`, async () => {
        const { game, human, spawn } = await scene();
        const bunker = spawn(ObjectType.Building, 'NABNKR', human, 0, 0);
        const men = [0, 1, 2].map(x => spawn(ObjectType.Infantry, 'E2', human, x, 3));
        for (const man of men) new GarrisonBuildingTask(game, bunker).onEnter(man);
        const { width, height } = bunker.art.foundation;
        const blocked = ac !== 17;
        if (blocked) {
            for (let x = -1; x <= width; x++) for (let y = -1; y <= height; y++) {
                if (x >= 0 && x < width && y >= 0 && y < height) continue;
                spawn(ObjectType.Building, 'NAWALL', human, x, y);
            }
        }
        if (ac === 16) {
            new EvacuateGarrison(game, bunker).run();
            expect(men.every(man => man.isDestroyed)).toBe(true);
        } else {
            const exit = game.map.tiles.getByMapCoords(bunker.tile.rx + width - Number(blocked), bunker.tile.ry + height - Number(blocked));
            game.sellTrait.sell(bunker);
            for (let tick = 0; bunker.isSpawned && tick < 250; tick++) {
                expect(bunker.garrisonTrait.units.length).toBe(3);
                expect(men.every(man => !man.isSpawned && man.limboData)).toBe(true);
                game.update();
            }
            expect(bunker.isSpawned).toBe(false);
            expect(men.every(man => man.isSpawned && !man.limboData && man.owner === human && man.tile === exit)).toBe(true);
        }
        expect(bunker.garrisonTrait.isOccupied()).toBe(false);
    });
}

async function setup(x = 0, y = 0, seed = 0) {
    const { game, human, ai, spawn } = await scene(seed);
    const bunker = spawn(ObjectType.Building, 'NATBNK', human, 0, 0);
    const tank = spawn(ObjectType.Vehicle, 'HTNK', human, x, y);
    tank.direction = 45;
    const task = new EnterBunkerTask(game, bunker);
    tank.unitOrderTrait.addTask(task);
    const trait = bunker.tankBunkerTrait;
    function until(condition: () => boolean) {
        for (let i = 0; i < 250; i++) {
            if (condition()) return game.currentTick;
            game.update();
        }
        throw new Error('Timed out at tick ' + game.currentTick);
    }
    return { game, tank, bunker, trait, task, ai, human, spawn, until };
}

world('AC-1 asks each bystander once, including enemies', async () => {
    const { game, human, ai, spawn } = await setup();
    const units = [spawn(ObjectType.Vehicle, 'MTNK', human, 1, 0), spawn(ObjectType.Vehicle, 'MTNK', ai, 0, 1)];
    const requests = units.map(() => new Set());
    for (let i = 0; i < 60; i++) {
        game.update();
        units.forEach((unit, index) => {
            for (const task of unit.unitOrderTrait.getTasks())
                if (task instanceof ScatterTask) requests[index].add(task);
        });
    }
    expect(requests.map(set => set.size)).toEqual([1, 1]);
});

for (let seed = 0; seed < 10; seed++) {
    world('AC-1 clears a tank and infantryman from the pad, seed ' + seed, async () => {
        const { game, bunker, human, spawn, trait, until, tank } = await setup(0, 0, seed);
        const units = [spawn(ObjectType.Vehicle, 'MTNK', human, 1, 0), spawn(ObjectType.Infantry, 'E1', human, 0, 1)];
        game.update();
        const pad = game.map.tileOccupation.calculateTilesForGameObject(bunker.tile, bunker);
        for (const unit of units) {
            const scatter = unit.unitOrderTrait.getTasks().find((task: any) => task instanceof ScatterTask);
            expect(scatter?.options?.excludedTiles).toEqual(pad);
        }
        until(() => trait.getUnit() === tank);
        for (const unit of units) expect(game.map.tileOccupation.isTileOccupiedBy(unit.tile, bunker)).toBe(false);
    });
}

world('AC-1 leaves a live move alone even when it ends on the pad', async () => {
    const { game, tank, bunker, human, spawn, trait, until } = await setup();
    const mover = spawn(ObjectType.Vehicle, 'MTNK', human, 1, 0);
    const dest = game.map.tiles.getByMapCoords(bunker.tile.rx + 1, bunker.tile.ry + 1);
    mover.unitOrderTrait.addTask(new MoveTask(game, dest, false, { ignoredBlockers: [bunker], closeEnoughTiles: 0 }));
    game.update();
    expect(mover.unitOrderTrait.getTasks().some((task: any) => task instanceof ScatterTask)).toBe(false);
    until(() => mover.tile === dest);
    for (let i = 0; i < 60; i++) game.update();
    expect(trait.entrant === tank && mover.tile === dest).toBe(true);
    game.unspawnObject(mover);
    until(() => trait.getUnit() === tank);
});

world('AC-1 interrupts a running enemy attack and resumes it off the pad', async () => {
    const { game, bunker, tank, ai, spawn, trait, until, task } = await setup();
    tank.unitOrderTrait.removeTask(task);
    const enemy = spawn(ObjectType.Vehicle, 'MTNK', ai, 1, 0);
    const attack = new AttackTask(game, game.createTarget(bunker, bunker.tile), enemy.primaryWeapon);
    enemy.unitOrderTrait.addTask(attack);
    until(() => attack.isRunning());
    tank.unitOrderTrait.cancelAllTasks();
    tank.unitOrderTrait.addTask(task);
    until(() => trait.entrant === tank);
    expect(attack.isRunning()).toBe(false);
    until(() => !game.map.tileOccupation.isTileOccupiedBy(enemy.tile, bunker));
    until(() => enemy.unitOrderTrait.getCurrentTask() instanceof AttackTask);
    until(() => trait.getUnit() === tank);
});

world('AC-2 a smudge does not hold the entrant', async () => {
    const { game, bunker, trait, tank, until } = await setup();
    const smudge = game.createObject(ObjectType.Smudge, 'CR1');
    game.spawnObject(smudge, bunker.tile);
    until(() => trait.getUnit() === tank);
    expect(game.map.getObjectsOnTile(bunker.tile).includes(smudge)).toBe(true);
});

world('AC-2 a hovering rocketeer does not hold the entrant', async () => {
    const { human, spawn, trait, tank, until } = await setup();
    const jet = spawn(ObjectType.Infantry, 'JUMPJET', human, 1, 0);
    jet.zone = ZoneType.Air;
    const tile = jet.tile;
    until(() => trait.getUnit() === tank);
    expect(jet.tile === tile && jet.zone === ZoneType.Air).toBe(true);
});

world('AC-2 an immobile object holds the tank until it leaves', async () => {
    const { game, tank, trait, human, spawn, until } = await setup();
    const blocker = spawn(ObjectType.Vehicle, 'MTNK', human, 1, 0);
    blocker.moveTrait.setDisabled(true);
    const start = tank.position.getMapPosition();
    for (let i = 0; i < 120; i++) game.update();
    expect(tank.position.getMapPosition()).toEqual(start);
    expect(tank.direction).toBe(45);
    game.unspawnObject(blocker);
    until(() => trait.isOccupied());
});

world('AC-3 turns to the centre before the drive', async () => {
    const { tank, task, bunker, until } = await setup();
    const start = tank.position.getMapPosition();
    until(() => task.children.some(child => child instanceof MoveTask));
    const move: any = task.children[0];
    expect(move.targetTile.rx).toBe(bunker.tile.rx + 1);
    expect(move.targetTile.ry).toBe(bunker.tile.ry + 1);
    expect(move.options?.targetOffset).toMatchObject({ x: 0, y: 0 });
    expect(move.options?.ignoredBlockers?.[0] === bunker).toBe(true);
    expect(tank.direction).toBe(225);
    expect(tank.position.getMapPosition()).toEqual(start);
});

world('AC-4 turns south at the centre before raising walls', async () => {
    const { tank, bunker, task, trait, until } = await setup(-3, 0);
    until(() => trait.entrant === tank);
    until(() => task.children.some(child => child instanceof MoveTask));
    until(() => task.children.some(child => child instanceof TurnTask));
    const centre = tank.position.getMapPosition();
    expect(centre).toEqual(bunker.position.getMapPosition());
    expect(trait.areWallsUp()).toBe(false);
    until(() => trait.areWallsUp());
    expect(tank.position.getMapPosition()).toEqual(centre);
    expect(tank.direction).toBe(180);
});

for (const allied of [false, true]) {
    world(`AC-19 drives through when ${allied ? "an ally's" : 'an own'} vehicle takes the centre`, async () => {
        const { game, tank, bunker, task, human, ai, spawn, trait, until } = await setup();
        if (allied) { game.alliances.makeAlly(human, ai); game.alliances.makeAlly(ai, human); }
        until(() => task.children.some(child => child instanceof MoveTask));
        const blocker = spawn(ObjectType.Vehicle, 'MTNK', allied ? ai : human, 1, 1);
        blocker.moveTrait.setDisabled(true);
        const other = await skirmishGame(loadMapFile(await loadHeadlessEngine(res.dir!), MAP_NAME));
        other.start();
        restore(other, encode(game));
        until(() => {
            if (trait.areWallsUp()) return true;
            other.update();
            return false;
        });
        for (const sim of [game, other]) {
            const pad = sim.getObjectById(bunker.id);
            const stored = pad.tankBunkerTrait.entrant;
            expect(stored?.id).toBe(tank.id);
            expect(stored.position.getMapPosition()).toEqual(pad.position.getMapPosition());
            expect(sim.getObjectById(blocker.id).tile === stored.tile).toBe(true);
            expect(pad.tankBunkerTrait.areWallsUp()).toBe(true);
        }
        until(() => trait.getUnit() === tank);
    });
}

for (let roll = 0; roll <= 2; roll++) {
    world(`AC-1 a vehicle flees by retail's roll ${roll} of 0-2 and never into a cell it cannot drive on`, async () => {
        const { game, bunker, human, spawn } = await setup();
        const unit = spawn(ObjectType.Vehicle, 'MTNK', human, 1, 0);
        const excludedTiles = game.map.tileOccupation.calculateTilesForGameObject(bunker.tile, bunker);
        const shore = new Set([[2, -1], [2, 0], [2, 1]].map(([x, y]) => game.map.tiles.getByMapCoords(bunker.tile.rx + x, bunker.tile.ry + y)));
        const terrain: any = game.map.terrain;
        const passable = terrain.getPassableSpeed;
        terrain.getPassableSpeed = function (tile: any, ...rest: any[]) { return shore.has(tile) ? 0 : passable.call(this, tile, ...rest); };
        const ranges: number[][] = [];
        const { x, z } = bunker.position.worldPosition;
        const found = new ScatterPositionHelper(game).findFleePosition(unit, { x, y: z },
            { generateRandomInt: (min: number, max: number) => { ranges.push([min, max]); return roll; } }, { excludedTiles });
        expect(ranges).toEqual([[0, 2]]);
        expect(found).toBeDefined();
        expect(shore.has(found!.tile) || excludedTiles.includes(found!.tile)).toBe(false);
    });
}

world('AC-1 a hovercraft is not asked to leave, and still holds the entrant', async () => {
    const { game, human, spawn, trait, tank, until } = await setup();
    const hover = spawn(ObjectType.Vehicle, 'ROBO', human, 1, 0);
    const tile = hover.tile;
    for (let i = 0; i < 60; i++) game.update();
    expect(hover.tile === tile && hover.unitOrderTrait.getTasks().length === 0).toBe(true);
    expect(trait.entrant === tank && !trait.areWallsUp()).toBe(true);
    game.unspawnObject(hover);
    until(() => trait.getUnit() === tank);
});

world('AC-5 a plain repeat click preserves the running entry and its clock', async () => {
    const { game, tank, bunker, task, trait, until } = await setup();
    const tick = until(() => trait.areWallsUp());
    tank.unitOrderTrait.addOrder(new OccupyOrder(game).set(tank, game.createTarget(bunker, bunker.tile)));
    expect(task.isRunning()).toBe(true);
    expect(until(() => trait.isOccupied()) - tick).toBe(15);
});

world('AC-5 polls on multiples of 15 ticks from the stop', async () => {
    const { game, task, trait, until } = await setup();
    game.update();
    const stop = game.currentTick;
    const steps = [TurnTask, MoveTask, TurnTask].map(type => until(() => task.children.some(child => child instanceof type)));
    steps.push(until(() => trait.areWallsUp()), until(() => trait.isOccupied()));
    expect(steps[0] - stop).toBe(15);
    for (const tick of steps) expect((tick - stop) % 15).toBe(0);
});

world('AC-6 walls rise 15 ticks before storage', async () => {
    const { tank, trait, until } = await setup();
    const initial = trait.getHash();
    const walls = until(() => trait.areWallsUp());
    expect(trait.getHash()).not.toBe(initial);
    expect(trait.debugGetState()).toMatchObject({ entrant: tank.id, wallsUp: true });
    expect(trait.isOccupied()).toBe(false);
    expect(tank.isSpawned).toBe(true);
    expect(until(() => trait.isOccupied()) - walls).toBe(15);
    expect(tank.unitOrderTrait.hasTasks()).toBe(false);
});

world('AC-7 only the entrant may continue, a second tank leaves', async () => {
    const { game, tank, bunker, trait, human, spawn, until } = await setup();
    game.update();
    const second = spawn(ObjectType.Vehicle, 'HTNK', human, 1, 0);
    expect(canEnterBunker(tank, bunker)).toBe(true);
    expect(canEnterBunker(second, bunker)).toBe(false);
    second.unitOrderTrait.addTask(new EnterBunkerTask(game, bunker));
    until(() => !game.map.tileOccupation.isTileOccupiedBy(second.tile, bunker));
    until(() => trait.isOccupied());
    expect(trait.getUnit() === tank).toBe(true);
});

for (const ending of ['order', 'tank death', 'bunker death', 'sale', 'capture', 'mid-turn order', 'mid-drive order']) {
    world('AC-8 releases the claim on ' + ending, async () => {
        const { game, tank, bunker, trait, ai, until } = await setup(0, 4);
        const taskTurning = () => tank.unitOrderTrait.getCurrentTask()?.children.some((child: any) => child instanceof TurnTask && child.isRunning());
        if (ending === 'mid-turn order') until(() => trait.entrant === tank && taskTurning());
        else if (ending === 'mid-drive order') until(() => trait.entrant === tank && tank.moveTrait.isMoving());
        else until(() => trait.areWallsUp());
        const dest = game.map.tiles.getByMapCoords(bunker.tile.rx - 3, bunker.tile.ry);
        switch (ending) {
            case 'tank death': game.destroyObject(tank); break;
            case 'bunker death': game.destroyObject(bunker); break;
            case 'sale': game.sellTrait.sell(bunker, true); break;
            case 'capture': game.changeObjectOwner(bunker, ai); break;
            case 'mid-drive order':
                tank.unitOrderTrait.addOrder(new MoveOrder(game, game.map, game.getUnitSelection()).set(tank, game.createTarget(undefined, dest)));
                break;
            default:
                tank.unitOrderTrait.cancelAllTasks();
                tank.unitOrderTrait.addTask(new MoveTask(game, dest, false));
        }
        expect(trait.entrant === undefined).toBe(true);
        expect(trait.areWallsUp()).toBe(false);
        if (ending.endsWith('order')) until(() => tank.tile === dest);
        for (let i = 0; i < 35; i++) game.update();
        expect(trait.isOccupied()).toBe(false);
    });
}

world('AC-9 restoring mid-turn preserves the store tick', async () => {
    const { game, tank, bunker, trait, until } = await setup();
    until(() => tank.direction !== 45 && tank.direction !== 225);
    const snapshot = encode(game);
    const other = await skirmishGame(loadMapFile(await loadHeadlessEngine(res.dir!), MAP_NAME));
    other.start();
    restore(other, snapshot);
    const copy = other.getObjectById(bunker.id).tankBunkerTrait;
    expect(copy.entrant === other.getObjectById(tank.id)).toBe(true);
    until(() => {
        expect(copy.isOccupied()).toBe(trait.isOccupied());
        if (trait.isOccupied()) return true;
        other.update();
        return false;
    });
    expect(other.currentTick).toBe(game.currentTick);
});
