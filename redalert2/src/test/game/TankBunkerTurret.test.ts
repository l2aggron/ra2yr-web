import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { OccupyOrder } from '@/game/order/OccupyOrder';
import { DeployOrder } from '@/game/order/DeployOrder';
import { Engine } from '@/engine/Engine';
import { ObjectType } from '@/engine/type/ObjectType';
import type { MapFile } from '@/data/MapFile';
import { AiDifficulty, type GameOpts } from '@/game/gameopts/GameOpts';
import { NO_TEAM_ID } from '@/game/gameopts/constants';
import { Rules } from '@/game/rules/Rules';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { AttackState } from '@/game/gameobject/trait/AttackTrait';
import { encode, restore } from '@/game/snapshot';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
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

async function fight(name = 'HTNK', elite = false, dx = 4, dy = 0, mode?: number) {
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
    tank.direction = 225;
    if (tank.turretTrait) tank.turretTrait.facing = tank.turretTrait.desiredFacing = 225;
    if (elite) tank.veteranTrait.promote(2, game);
    if (name === 'FV' && mode !== undefined) tank.armedTrait.selectSpecialWeapon(mode);
    game.limboObject(tank, { keepRendered: true, inTankBunker: true });
    bunker.tankBunkerTrait.store(tank, game);
    const target = mode === undefined ? spawn(ObjectType.Building, 'GAPOWR', ai, dx, dy)
        : [8, 10, 15].includes(mode) ? spawn(ObjectType.Infantry, 'CIVA', ai, dx, dy)
        : spawn(ObjectType.Vehicle, 'MTNK', mode === 1 ? human : ai, dx, dy);
    if (mode === 1) target.healthTrait.health = 40;
    const delta = game.createTarget(target, target.tile).getWorldCoords().clone().sub(bunker.position.worldPosition);
    const bearing = FacingUtil.fromMapCoords(new Vector2(delta.x, delta.z));
    const task = bunker.attackTrait.createAttackTask(game, target, target.tile, bunker.primaryWeapon, {});
    bunker.unitOrderTrait.addTask(task);
    const shots: any[] = [];
    const observe = (gun: any) => {
        const fire = gun.fire.bind(gun);
        gun.fire = (...args: any[]) => {
            shots.push({ facing: tank.turretTrait?.facing, own: tank.primaryWeapon.getFlhOffset(), name: gun.name });
            return fire(...args);
        };
    };
    if (bunker.primaryWeapon) observe(bunker.primaryWeapon);
    function shoot() {
        for (let i = 0; i < 150 && !shots.length; i++) game.update();
        expect(shots.length).toBeGreaterThan(0);
        return shots[0];
    }
    return { game, tank, bunker, target, task, bearing, shots, shoot, observe, spawn };
}

world('captured bunker scans for the tank and fires after losing its order', async () => {
    const { game, tank, bunker, target, task, shoot } = await fight('HTNK', false, 4, 0, 0);
    game.changeObjectOwner(bunker, target.owner);
    expect(bunker.unitOrderTrait.getTasks().includes(task)).toBe(false);
    expect(tank.owner !== bunker.owner).toBe(true);
    const gun = bunker.primaryWeapon;
    // Only this candidate competes for the shot, regardless of nearby starting units.
    bunker.attackTrait.scanTechnosAround = () => [target];
    const check = () => [
        gun.targeting.canTarget(target, target.tile, game),
        bunker.attackTrait.scanForTarget(bunker, gun, game).target === target,
    ];
    const hostile = check();
    shoot();
    // The captor's units answer the tank inside their own bunker.
    const answers = () => target.attackTrait.shouldRetaliate(target, game, 1, bunker, gun.warhead);
    expect(target.primaryWeapon.targeting.canTarget(bunker, bunker.tile, game, false, true)).toBe(true);
    expect(answers()).toBe(true);
    game.changeObjectOwner(target, tank.owner);
    expect([hostile, check()]).toEqual([[true, true], [false, false]]);
});

world('captured bunker admits a controlled tank and keeps it after release', async () => {
    const { game, bunker, target, spawn } = await fight('HTNK', false, 4, 0, 0);
    const original = target.owner;
    bunker.tankBunkerTrait.release(game);
    const clone = spawn(ObjectType.Infantry, 'YURI', bunker.owner, -3, 2);
    clone.mindControllerTrait.control(target, game);
    const order = new OccupyOrder(game).set(target, game.createTarget(bunker, bunker.tile));
    expect(order.isValid() && order.isAllowed()).toBe(true);
    game.limboObject(target, { keepRendered: true, inTankBunker: true });
    bunker.tankBunkerTrait.store(target, game);
    expect(target.owner === bunker.owner && target.mindControllableTrait.isActive()).toBe(true);
    clone.mindControllerTrait.releaseAll(game);
    expect(original.getOwnedObjects(true).includes(target)).toBe(true);
    expect(bunker.owner.getOwnedObjects(true).includes(target)).toBe(false);
    expect(bunker.tankBunkerTrait.getUnit() === target && target.owner === original).toBe(true);
    bunker.attackTrait.scanTechnosAround = () => [bunker, clone];
    expect(bunker.attackTrait.scanForTarget(bunker, bunker.primaryWeapon, game).target === clone).toBe(true);
});

world('captured bunker deploy releases the original tank', async () => {
    const { game, tank, bunker, target } = await fight();
    const owner = tank.owner;
    game.changeObjectOwner(bunker, target.owner);
    const order = new DeployOrder(game, false);
    order.sourceObject = bunker;
    bunker.unitOrderTrait.addOrder(order);
    for (let i = 0; i < 10 && !tank.isSpawned; i++) game.update();
    expect(tank.isSpawned && !tank.isDestroyed && tank.owner === owner).toBe(true);
});

for (const loser of ['tank', 'building']) {
    world('captured bunker defeat of ' + loser, async () => {
        const { game, tank, bunker, target } = await fight();
        const owner = tank.owner;
        game.changeObjectOwner(bunker, target.owner);
        game.removeAllPlayerAssets(loser === 'tank' ? owner : bunker.owner);
        if (loser === 'tank') {
            expect(tank.isDestroyed && !bunker.isDestroyed).toBe(true);
            expect(bunker.tankBunkerTrait.isOccupied()).toBe(false);
            expect(bunker.primaryWeapon === undefined).toBe(true);
        } else {
            expect(bunker.isDestroyed && tank.isSpawned && !tank.isDestroyed && tank.owner === owner).toBe(true);
        }
    });
}

world('warping the bunker releases FV Weapon11 immediately', async () => {
    const { game, tank, bunker, target } = await fight('FV', false, 2, 0, 10);
    for (let i = 0; i < 60 && !target.warpedOutTrait.isActive(); i++) game.update();
    expect(tank.temporalTrait.getTarget() === target).toBe(true);
    bunker.warpedOutTrait.setActive(true, true, game);
    expect(target.warpedOutTrait.isActive()).toBe(false);
    expect(tank.temporalTrait.getTarget()).toBeUndefined();
    for (let i = 0; i < 200; i++) game.update();
    expect(target.isDestroyed).toBe(false);
});

world('FV AirRangeBonus extends both bunker scan and weapon range', async () => {
    const { game, tank, bunker, target, spawn } = await fight('FV');
    const plane = spawn(ObjectType.Aircraft, 'ORCA', target.owner, 20, 0);
    game.changeObjectOwner(target, tank.owner);
    plane.zone = ZoneType.Air;
    const gun = bunker.primaryWeapon;
    const scan = () => bunker.attackTrait.scanForTarget(bunker, gun, game).target === plane;
    tank.rules.airRangeBonus = 0;
    expect(scan()).toBe(false);
    tank.rules.airRangeBonus = 12;
    expect(scan()).toBe(true);
    gun.rangeBonus = 0;
    expect(scan()).toBe(false);
});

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
    const before = tank.turretTrait.facing;
    bunker.tankBunkerTrait.release(game);
    expect(tank.turretTrait.facing).toBe(before);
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

world('AC-8 preserves aim and the last shot through release', async () => {
    const { game, tank, bunker, target, shoot } = await fight();
    shoot();
    game.unspawnObject(target);
    for (let i = 0; i < 5; i++) game.update();
    const fired = bunker.lastFireTick;
    const turret = tank.turretTrait;
    const { facing, desiredFacing } = turret;
    bunker.tankBunkerTrait.release(game);
    expect(tank.lastFireTick).toBe(fired);
    expect(turret.desiredFacing).toBe(desiredFacing);
    while (game.currentTick < fired + 41) {
        game.update();
        expect(turret.facing).toBe(facing);
    }
    for (let i = 0; i < 100 && turret.facing === facing; i++) game.update();
    expect(turret.facing).not.toBe(facing);
    expect(turret.facing).toBe(FacingUtil.tick(facing, turret.desiredFacing, tank.rules.rot).facing);
});

world('AC-6 keeps a burst across promotion', async () => {
    const { game, tank, bunker, shoot } = await fight('FV');
    shoot();
    const old = bunker.primaryWeapon.debugGetState();
    expect(old.burstsLeft).toBeGreaterThan(0);
    tank.veteranTrait.promote(2, game);
    game.update();
    expect(bunker.primaryWeapon.debugGetState().burstsLeft).toBe(old.burstsLeft);
});

world('AC-6 caps a longer burst and retains the second shot index', async () => {
    const { game, tank, bunker, shoot, shots } = await fight('FV');
    const gun = bunker.primaryWeapon;
    // Extend only this copy so replacement restores the stock two-shot burst.
    gun.rules = Object.create(gun.rules, { burst: { value: 6 } });
    shoot();
    shots.length = 0;
    shoot();
    expect(gun.debugGetState().burstIndex).toBe(1);
    tank.primaryWeapon.flh = tank.primaryWeapon.flh.clone();
    tank.primaryWeapon.flh.lateral++;
    game.update();
    const state = bunker.primaryWeapon.debugGetState();
    expect(state.burstIndex).toBe(1);
    expect(state.burstsLeft).toBe(1);
});

world('AC-6 refreshes FLH alone', async () => {
    const { game, bunker, tank } = await fight();
    tank.primaryWeapon.flh = tank.primaryWeapon.flh.clone();
    tank.primaryWeapon.flh.forward++;
    game.update();
    expect(bunker.primaryWeapon.flh).toEqual(tank.primaryWeapon.flh);
});

world('YTNK fires from the bunker', async () => {
    const { tank, bunker, shoot } = await fight('YTNK');
    shoot();
    expect(tank.lastFireTick).toBe(bunker.lastFireTick);
});

for (let mode = 0; mode < 17; mode++) {
    world('FV Weapon' + (mode + 1), async () => {
        const { game, bunker, tank, target, shots } = await fight('FV', false, 2, 0, mode);
        const hp = target.healthTrait.getHitPoints();
        const gun = tank.primaryWeapon;
        expect(gun.name).toBe(tank.rules.getWeaponAtIndex(mode));
        // The shot must work independently of the building's own eraser.
        if (gun.warhead.rules.temporal) delete bunker.temporalTrait;
        for (let i = 0; i < 200; i++) game.update();
        if (gun.rules.suicide) {
            expect(tank.isDestroyed).toBe(true);
            // The link is gone before the blast, so the bunker takes it as any building:
            // 150 % against steel in each of its four cells, more than its 1000 points.
            expect(bunker.isDestroyed).toBe(true);
            expect(game.getWorld().getAllObjects().some((o: any) => o === tank)).toBe(false);
        }
        else {
            expect(shots.length).toBeGreaterThan(0);
            expect(tank.lastFireTick).toBe(bunker.lastFireTick);
        }
        if (gun.warhead.rules.mindControl) expect(target.owner === tank.owner).toBe(true);
        else if (gun.warhead.rules.temporal) expect(target.isDestroyed).toBe(true);
        else if (mode === 1) expect(target.healthTrait.getHitPoints()).toBeGreaterThan(hp);
        else expect(target.isDestroyed || target.healthTrait.getHitPoints() < hp, gun.name + ' shots ' + shots.length).toBe(true);
    });
}

for (const death of [false, true]) {
    for (const capture of [false, true]) {
        world('bunker link cleanup capture=' + capture + ' death=' + death, async () => {
            // Force-store MIND to exercise an actual Controller warhead. Stock
            // CRMindControl uses PsiPulse and the entry gate rejects MIND.
            const { game, tank, target, bunker } = capture
                ? await fight('MIND', false, 2, 0, 0)
                : await fight('FV', false, 2, 0, 10);
            const linked = () => capture ? target.owner === tank.owner : target.warpedOutTrait.isActive();
            for (let i = 0; i < 60 && !linked(); i++) game.update();
            expect(linked()).toBe(true);
            if (!capture) expect(tank.temporalTrait.getTarget() === target).toBe(true);
            if (death) game.destroyObject(tank);
            else bunker.tankBunkerTrait.release(game);
            expect(linked()).toBe(false);
            expect(bunker.tankBunkerTrait.isOccupied()).toBe(false);
        });
    }
}
