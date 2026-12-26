import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { Engine } from '@/engine/Engine';
import { ObjectType } from '@/engine/type/ObjectType';
import type { MapFile } from '@/data/MapFile';
import { AiDifficulty, type GameOpts } from '@/game/gameopts/GameOpts';
import { NO_TEAM_ID } from '@/game/gameopts/constants';
import { Rules } from '@/game/rules/Rules';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { AttackState } from '@/game/gameobject/trait/AttackTrait';
import { encode, restore } from '@/game/snapshot';
import { FacingUtil } from '@/game/gameobject/unit/FacingUtil';
import { Vector2 } from '@/game/math/Vector2';

const MAP_NAME = 'xeb5.map';
const SEED_GAME_ID = 'bunker-turret-test';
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

async function fight(name = 'HTNK', elite = false, dx = 4, dy = 0) {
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
    const tank = spawn(ObjectType.Vehicle, name, human, -2, 0);
    tank.turretTrait.facing = tank.turretTrait.desiredFacing = tank.direction = 225;
    if (elite) tank.veteranTrait.promote(2, game);
    game.limboObject(tank, { keepRendered: true, inTankBunker: true });
    bunker.tankBunkerTrait.store(tank, game);
    const target = spawn(ObjectType.Building, 'GAPOWR', ai, dx, dy);
    const delta = game.createTarget(target, target.tile).getWorldCoords().clone().sub(bunker.position.worldPosition);
    const bearing = FacingUtil.fromMapCoords(new Vector2(delta.x, delta.z));
    const task = bunker.attackTrait.createAttackTask(game, target, target.tile, bunker.primaryWeapon, {});
    bunker.unitOrderTrait.addTask(task);
    const shots: any[] = [];
    const observe = (gun: any) => {
        const fire = gun.fire.bind(gun);
        gun.fire = (...args: any[]) => {
            shots.push({ facing: tank.turretTrait.facing, own: tank.primaryWeapon.getFlhOffset(), name: gun.name });
            return fire(...args);
        };
    };
    if (bunker.primaryWeapon) observe(bunker.primaryWeapon);
    function shoot() {
        for (let i = 0; i < 150 && !shots.length; i++) game.update();
        expect(shots.length).toBeGreaterThan(0);
        return shots[0];
    }
    return { game, tank, bunker, target, task, bearing, shots, shoot, observe };
}

world('AC-1 turns by ROT each tick without turning the building', async () => {
    const { game, tank, bunker, bearing, shoot } = await fight();
    const direction = bunker.direction;
    const turret = tank.turretTrait;
    for (let i = 0; i < 50 && turret.facing !== bearing; i++) {
        const before = turret.facing;
        const aiming = turret.desiredFacing === bearing;
        game.update();
        if (aiming || turret.facing !== before)
            expect(turret.facing).toBe(FacingUtil.tick(before, bearing, tank.rules.rot).facing);
    }
    expect(turret.facing).toBe(bearing);
    shoot();
    expect(bunker.direction).toBe(direction);
});

for (const [x, y] of [[4, 0], [-4, 0], [0, 4]]) {
    world(`AC-2 faces the target at fire (${x}, ${y})`, async () => {
        const { shoot, bearing } = await fight('HTNK', false, x, y);
        expect(Math.abs((shoot().facing - bearing + 540) % 360 - 180)).toBeLessThan(11.25);
    });
}

world('AC-3 holds aim for 100 ticks after losing the target', async () => {
    const { game, tank, target, shoot, bearing } = await fight();
    shoot();
    game.unspawnObject(target);
    for (let i = 0; i < 100; i++) game.update();
    expect(tank.turretTrait.facing).toBe(bearing);
});

world('AC-4 starts the shot at the tank muzzle', async () => {
    const { game, bunker, shoot } = await fight();
    const spawn = game.spawnObject.bind(game);
    let offset: any;
    game.spawnObject = (obj: any, ...args: any[]) => {
        if (obj.fromWeapon === bunker.primaryWeapon) {
            offset = obj.position.worldPosition.clone().sub(bunker.position.worldPosition);
        }
        return spawn(obj, ...args);
    };
    const shot = shoot();
    expect(offset.distanceTo(shot.own)).toBeLessThan(1e-6);
});

for (const [name, elite] of [['HTNK', false], ['HTNK', true], ['FV', false]] as const) {
    world(`AC-5 fires a copy of the current ${name} weapon elite=${elite}`, async () => {
        const { tank, bunker, shoot } = await fight(name, elite);
        expect(bunker.primaryWeapon?.name).toBe(tank.primaryWeapon.name);
        expect(bunker.primaryWeapon.flh).toEqual(tank.primaryWeapon.flh);
        expect(bunker.primaryWeapon.gameObject === bunker).toBe(true);
        expect(tank.primaryWeapon.gameObject === tank).toBe(true);
        expect(shoot().name).toBe(tank.primaryWeapon.name);
    });
}

world('AC-6 promotion keeps the cooldown and attack order', async () => {
    const { game, tank, bunker, task, shoot, shots, observe } = await fight();
    shoot();
    const cooldown = bunker.primaryWeapon.getCooldownTicks();
    expect(cooldown).toBeGreaterThan(1);
    tank.veteranTrait.promote(2, game);
    game.update();
    expect(bunker.primaryWeapon.name).toBe(tank.primaryWeapon.name);
    expect(bunker.primaryWeapon.getCooldownTicks()).toBe(cooldown - 1);
    expect(bunker.unitOrderTrait.getTasks().includes(task)).toBe(true);
    shots.length = 0;
    observe(bunker.primaryWeapon);
    expect(shoot().name).toBe(tank.primaryWeapon.name);
});

world('AC-8 release restores idle return to the hull', async () => {
    const { game, tank, bunker, target, shoot } = await fight();
    shoot();
    game.unspawnObject(target);
    for (let i = 0; i < 100; i++) game.update();
    expect(tank.turretTrait.facing).not.toBe(tank.direction);
    bunker.tankBunkerTrait.release(game);
    for (let i = 0; i < 150; i++) game.update();
    expect(tank.turretTrait.facing).toBe(tank.direction);
});

world('AC-6 promotion during FireUp cannot fire the stale gun', async () => {
    const { game, tank, bunker, shoot, observe } = await fight();
    // Give this bunker a wind-up so that the two ticks straddle promotion.
    Object.defineProperty(bunker, 'art', { value: Object.create(bunker.art, { fireUp: { value: 3 } }) });
    for (let i = 0; i < 50 && bunker.attackTrait.attackState !== AttackState.FireUp; i++) game.update();
    expect(bunker.attackTrait.attackState).toBe(AttackState.FireUp);
    tank.veteranTrait.promote(2, game);
    game.update();
    observe(bunker.primaryWeapon);
    expect(shoot().name).toBe(tank.primaryWeapon.name);
});

world('AC-1 restored mid-turn fight follows the same ticks through the next shot', async () => {
    const { game, bunker, tank, bearing } = await fight();
    // The fire observer is test instrumentation, outside the simulation state.
    delete bunker.primaryWeapon.fire;
    for (let i = 0; i < 30 && tank.turretTrait.facing === 225; i++) game.update();
    expect(tank.turretTrait.facing).toBeGreaterThan(225);
    expect(tank.turretTrait.facing).toBeLessThan(bearing);
    const snapshot = encode(game);
    const other = await skirmishGame(loadMapFile(await loadHeadlessEngine(res.dir!), MAP_NAME));
    other.start();
    restore(other, snapshot);
    for (let i = 0; i < 80; i++) {
        game.update();
        other.update();
        expect(other.getHash(), 'tick ' + game.currentTick).toBe(game.getHash());
    }
    expect(bunker.lastFireTick).toBeGreaterThan(snapshot.tick);
});
