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

async function skirmishGame(mapFile: MapFile) {
    return createHeadlessGame({
        mapFile, gameOpts: skirmishOpts(), gameId: SEED_GAME_ID, timestamp: SEED_TIMESTAMP, localPlayerName: 'Human',
    });
}

const res = locateGameRes();
const world = test.skipIf(!res.dir);

async function setup(x = 0, y = 0) {
    const map = loadMapFile(await loadHeadlessEngine(res.dir!), MAP_NAME);
    const game = await skirmishGame(map);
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
    const walls = until(() => trait.areWallsUp());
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

for (const ending of ['order', 'tank death', 'bunker death', 'sale', 'capture', 'mid-turn order']) {
    world('AC-8 releases the claim on ' + ending, async () => {
        const { game, tank, bunker, trait, ai, until } = await setup(0, 4);
        const taskTurning = () => tank.unitOrderTrait.getCurrentTask()?.children.some((child: any) => child instanceof TurnTask && child.isRunning());
        if (ending === 'mid-turn order') until(() => trait.entrant === tank && taskTurning());
        else until(() => trait.areWallsUp());
        const dest = game.map.tiles.getByMapCoords(bunker.tile.rx - 3, bunker.tile.ry);
        switch (ending) {
            case 'tank death': game.destroyObject(tank); break;
            case 'bunker death': game.destroyObject(bunker); break;
            case 'sale': game.sellTrait.sell(bunker, true); break;
            case 'capture': game.changeObjectOwner(bunker, ai); break;
            default:
                tank.unitOrderTrait.cancelAllTasks();
                tank.unitOrderTrait.addTask(new MoveTask(game, dest, false));
        }
        expect(trait.entrant).toBeUndefined();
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
