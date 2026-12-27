import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { LocomotorType } from '@/game/type/LocomotorType';
import { Game } from '@/game/Game';
import { Weapon } from '@/game/Weapon';
import { WeaponTargeting } from '@/game/WeaponTargeting';
import { Projectile } from '@/game/gameobject/Projectile';
import { AttackMoveOrder } from '@/game/order/AttackMoveOrder';
import { GuardAreaOrder } from '@/game/order/GuardAreaOrder';
import { AttackOrder } from '@/game/order/AttackOrder';
import { DeployOrder } from '@/game/order/DeployOrder';
import { OccupyOrder } from '@/game/order/OccupyOrder';
import { TankBunkerTrait } from '@/game/gameobject/trait/TankBunkerTrait';
import { MindControllerTrait } from '@/game/gameobject/trait/MindControllerTrait';
import { MindControllableTrait } from '@/game/gameobject/trait/MindControllableTrait';
import { NotifyUnspawn } from '@/game/gameobject/trait/interface/NotifyUnspawn';
import { isHousePath } from '@/game/trigger/condition/DestroyCounterPath';
import { Player } from '@/game/Player';
import { AttackTrait, AttackState } from '@/game/gameobject/trait/AttackTrait';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { AttackTask } from '@/game/gameobject/task/AttackTask';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { NotifyOwnerChange } from '@/game/gameobject/trait/interface/NotifyOwnerChange';
import { registerKillCredit } from '@/game/gameobject/KillCredit';
import { NotifyTargetDestroy } from '@/game/trait/interface/NotifyTargetDestroy';
import { NotifyDestroy } from '@/game/gameobject/trait/interface/NotifyDestroy';
import { TemporalTrait } from '@/game/gameobject/trait/TemporalTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { DiskLaserTrait } from '@/game/trait/DiskLaserTrait';
import { Warhead } from '@/game/Warhead';

function fixture() {
    const original = { rofMultiplier: 2, firepowerMultiplier: 3 };
    const captor = { rofMultiplier: 1, firepowerMultiplier: 1 };
    const ally = {};
    const game: any = Object.assign(Object.create(Game.prototype), {
        alliances: {
            isAlliedWith: (a: any, b: any) => a === original && b === ally,
            areAllied: () => false,
            haveSharedIntel: (a: any) => a === original,
        },
        createObject: () => Object.create(Projectile.prototype),
        map: { getGroundObjectsOnTile: () => [] },
        mapShroudTrait: { getPlayerShroud: () => undefined },
        events: { dispatch() {} },
    });
    const target = (owner: any) => ({
        owner, rules: {}, tile: {}, healthTrait: {}, isTechno: () => true,
        isUnit: () => false, isBuilding: () => true, isOverlay: () => false,
    });
    const tank: any = { ...target(original), isBuilding: () => false, isVehicle: () => true,
        isInfantry: () => false, isUnit: () => true, rules: { locomotor: LocomotorType.Vehicle, bunkerable: true, turret: true, primary: '120mm' } };
    const bunker: any = { ...target(captor), isSpawned: true, rules: { bunker: true },
        isVehicle: () => false, isInfantry: () => false,
        attackTrait: { isDisabled: () => false, selectWeaponVersus: () => gun } };
    bunker.tankBunkerTrait = new TankBunkerTrait(bunker);
    bunker.tankBunkerTrait.unit = tank;
    const gun: any = Object.assign(Object.create(Weapon.prototype), {
        gameObject: bunker, effectSource: tank, rules: { rof: 65, damage: 90 }, warhead: { rules: {} },
    });
    const targeting = new WeaponTargeting(0, { isAntiGround: true } as any, gun.rules, gun.warhead.rules,
        tank, { prism: {} } as any, bunker);
    const canHit = (obj: any) => targeting.canTarget(obj, obj.tile, game, false, true);
    return { game, original, captor, ally, tank, bunker, gun, target, canHit };
}

test('small AC-1..3 and AC-9: capture keeps alliances and excludes the holder', () => {
    const { bunker, tank, original, captor, ally, target, canHit } = fixture();
    const candidates = [target(original), target(ally), target(captor), bunker];
    bunker.owner = original;
    expect(candidates.map(canHit)).toEqual([false, false, true, false]);
    bunker.owner = captor;
    expect(bunker.tankBunkerTrait.getUnit()).toBe(tank);
    expect(candidates.map(canHit)).toEqual([false, false, true, false]);
});

test('small AC-2: shared intel on a third house comes from the tank', () => {
    const { target, canHit } = fixture();
    expect(canHit({ ...target({}), cloakableTrait: { isCloaked: () => true } })).toBe(true);
});

test('small AC-4: house factors, launch, blast and experience use the tank', () => {
    const { game, bunker, gun, original } = fixture();
    const bullet = game.createProjectile('Cannon', bunker, gun, {}, false);
    expect([gun.rof, gun.houseFirepowerFactor(), bullet.fromPlayer === original,
        bullet.detonationHouse() === original, isHousePath({ player: original, obj: bunker, weapon: gun })])
        .toEqual([130, 3, true, true, false]);
});

test('small AC-5 and AC-6: only deploy survives the split', () => {
    const { game, bunker, target, original } = fixture();
    const allowed = () => [false, true].map(forceAttack => {
        const order: any = new AttackOrder(game, { forceAttack });
        order.sourceObject = bunker;
        order.target = { obj: target({}), tile: {} };
        order.rangeHelper.isInWeaponRange = () => true;
        return order.isValid() && order.isAllowed();
    });
    game.isValidTarget = () => true;
    const deploy: any = new DeployOrder(game, false);
    deploy.sourceObject = bunker;
    expect(deploy.isValid() && deploy.isAllowed()).toBe(true);
    expect(allowed()).toEqual([false, false]);
    bunker.owner = original;
    expect(allowed()).toEqual([true, true]);
});

function controlled() {
    const f = fixture();
    const { game, bunker, tank, captor } = f;
    bunker.tankBunkerTrait.unit = undefined;
    const controller: any = { owner: captor };
    controller.mindControllerTrait = new MindControllerTrait(controller);
    tank.mindControllableTrait = new MindControllableTrait(tank);
    game.changeObjectOwner = (obj: any, owner: any) => { obj.owner = owner; };
    controller.mindControllerTrait.control(tank, game);
    return { ...f, controller };
}

test('small AC-7: a controlled tank may enter until released on the foundation', () => {
    const { game, bunker, tank, controller } = controlled();
    const order: any = new OccupyOrder(game);
    order.sourceObject = tank;
    order.target = { obj: bunker };
    expect(order.isValid() && order.isAllowed()).toBe(true);
    const task = { isRunning: () => true };
    tank.isSpawned = true;
    tank.unitOrderTrait = { getCurrentTask: () => task };
    bunker.tankBunkerTrait.claim(tank, task);
    expect(bunker.tankBunkerTrait.entrant === tank).toBe(true);
    controller.mindControllerTrait.releaseAll(game);
    expect(bunker.tankBunkerTrait.entrant === undefined).toBe(true);
});

test('small AC-8: control survives parking until release, then targeting follows the restored owner', () => {
    const { game, bunker, tank, controller, captor, original, target, canHit } = controlled();
    tank.limboData = { inTankBunker: true };
    tank.mindControllableTrait[NotifyUnspawn.onUnspawn](tank, game);
    bunker.tankBunkerTrait.unit = tank;
    expect(tank.owner).toBe(captor);
    expect(canHit(target(captor))).toBe(false);
    controller.mindControllerTrait.releaseAll(game);
    expect(tank.owner).toBe(original);
    expect(canHit(target(captor))).toBe(true);
});

function linked() {
    const f = fixture();
    const { game, tank, bunker, original, captor, gun } = f;
    for (const house of [original, captor]) {
        Object.setPrototypeOf(house, Player.prototype);
        Object.assign(house, { objectsByType: new Map(), objectsById: new Map(),
            addUnitsKilled() {}, addUnitsLost() {}, setJustBuilt() {} });
    }
    Object.assign(game, {
        traits: { filter: () => [] }, updatableObjects: [],
        sellTrait: { computePurchaseValue: () => 0 },
        getCivilianPlayer: () => undefined, playerList: { getAll: () => [original, captor] },
    });
    tank.id = 1;
    tank.limboData = { bunker, inTankBunker: true };
    bunker.id = 2;
    bunker.resetGuardModeToIdle = () => {};
    bunker.attackTrait = new AttackTrait({}, {});
    bunker.armedTrait = { primaryWeapon: gun };
    bunker.unitOrderTrait = new UnitOrderTrait(bunker);
    bunker.onOwnerChange = () => bunker.unitOrderTrait[NotifyOwnerChange.onChange]();
    (original as any).addOwnedObject(tank);
    (original as any).addOwnedObject(bunker);
    return f;
}

test('small AC-1: capture cuts off FireUp and resets the passive scan', () => {
    const { game, bunker, tank, original, captor, gun } = linked();
    const task = new AttackTask(game, { obj: tank }, gun);
    task.status = TaskStatus.Running;
    bunker.unitOrderTrait.addTask(task);
    bunker.attackTrait.attackState = AttackState.FireUp;
    bunker.attackTrait.increasePassiveScanCooldown(30);
    game.changeObjectOwner(bunker, captor);
    expect(tank.owner === original).toBe(true);
    expect(bunker.attackTrait.debugGetState().passiveScanCooldownTicks).toBe(0);
    expect(bunker.attackTrait.isIdle()).toBe(true);
});

test('small AC-8: restoring a limbo member changes owned lists and restarts the bunker scan', () => {
    const { game, bunker, tank, original, captor } = linked();
    tank.onOwnerChange = () => {};
    tank.team = { liberateMember: () => { tank.team = undefined; } };
    bunker.attackTrait.increasePassiveScanCooldown(20);
    game.changeObjectOwner(tank, captor);
    expect((original as any).getOwnedObjects(true).includes(tank)).toBe(false);
    expect((captor as any).getOwnedObjects(true).includes(tank)).toBe(true);
    expect((captor as any).getOwnedObjects().includes(tank)).toBe(false);
    expect(tank.team === undefined).toBe(true);
    expect(bunker.attackTrait.debugGetState().passiveScanCooldownTicks).toBe(0);
});

test('small defeat of the tank house disarms the captured building', () => {
    const { game, bunker, tank, original, captor } = linked();
    game.changeObjectOwner(bunker, captor);
    tank.healthTrait.health = 100;
    tank.onDestroy = tank.dispose = () => {};
    game.removeAllPlayerAssets(original);
    expect(tank.isDestroyed).toBe(true);
    expect(bunker.tankBunkerTrait.isOccupied()).toBe(false);
    expect(bunker.armedTrait.primaryWeapon === undefined).toBe(true);
    expect(bunker.attackTrait.isDisabled()).toBe(true);
});

test('small AC-4: a replacement tank cannot inherit a shot in flight', () => {
    const { game, bunker, gun, original, tank, captor } = fixture();
    const bullet = game.createProjectile('Cannon', bunker, gun, {}, false);
    let scored: any;
    const traits = { filter: () => [{ [NotifyTargetDestroy.onDestroy]: (obj: any) => { scored = obj; } }] };
    tank.traits = traits;
    bunker.tankBunkerTrait.unit = { owner: captor, traits };
    registerKillCredit(bunker, {}, gun, game);
    expect([bullet.detonationHouse() === original, scored === tank]).toEqual([true, true]);
    bullet.expireOwner(tank);
    expect(bullet.detonationHouse()).toBeUndefined();
});

test('small AC-8: a parked victim that dies frees the controller slot', () => {
    const { tank, controller } = controlled();
    tank.limboData = { inTankBunker: true };
    tank.mindControllableTrait[NotifyDestroy.onDestroy](tank);
    expect(controller.mindControllerTrait.getTargets().length).toBe(0);
});

test('small AC-4: the victim records anger against the tank house', () => {
    const { game, bunker, original, target } = fixture();
    let enemy: any;
    const victim: any = target({ updateAnger: (_amount: number, house: any) => { enemy = house; } });
    victim.rules = { strength: 100, cost: 500 };
    const warhead: any = new Warhead({} as any);
    warhead.addHitAnger(victim, bunker, 10, game);
    expect(enemy === original).toBe(true);
});

test('small defeat of the building house unloads the surviving enemy tank', () => {
    const { game, bunker, tank, original, captor } = linked();
    game.changeObjectOwner(bunker, captor);
    game.rules = { combatDamage: {}, getWarhead: () => ({}) };
    game.map.tiles = { getByMapCoords: () => undefined };
    game.map.terrain = { getPassableSpeed: () => 0 };
    game.unspawnObject = () => {};
    game.unlimboObject = (obj: any) => { obj.isSpawned = true; obj.limboData = undefined; };
    bunker.getFoundationCenterSpot = () => undefined;
    bunker.onDestroy = () => bunker.tankBunkerTrait[NotifyDestroy.onDestroy](bunker, game);
    bunker.dispose = () => {};
    bunker.healthTrait = { health: 100, getHitPoints: () => 100, inflictDamage: () => game.destroyObject(bunker) };
    tank.position = {};
    tank.unitOrderTrait = new UnitOrderTrait(tank);
    game.removeAllPlayerAssets(captor);
    expect(bunker.isDestroyed && !!tank.isSpawned && !tank.isDestroyed && tank.owner === original).toBe(true);
});

test('small AC-4: a temporal erase scores for the tank house', () => {
    const { tank, gun, game, original, target, captor } = fixture();
    const victim: any = target(captor);
    const temporal: any = new TemporalTrait(victim);
    temporal.eraseTicks = 1;
    temporal.attackers.add(tank);
    tank.temporalTrait = { currentWeapon: gun };
    let player: any;
    game.destroyObject = (_obj: any, killer: any) => { player = killer.player; };
    temporal[NotifyTick.onTick](victim, game);
    expect(player === original).toBe(true);
});

test('small AC-4: a delayed disk laser hit uses the firing house', () => {
    const { bunker, gun, game, original } = fixture();
    game.map.tileOccupation = { getBridgeOverlayOnTile: () => undefined };
    const target = { tile: {}, getBridge: () => undefined, getWorldCoords: () => ({ clone: () => ({}) }) };
    let player: any;
    gun.warhead.detonate = (...args: any[]) => { player = args[8].player; };
    const laser: any = Object.create(DiskLaserTrait.prototype);
    laser.applyHit({ target, firer: bunker, weapon: gun, damage: 1 }, game);
    expect(player === original).toBe(true);
});

test('small AC-3: other guns still judge the bunker by its building owner', () => {
    const { bunker, game, target, original, captor } = fixture();
    const canHit = (owner: any) => {
        const gun = new WeaponTargeting(0, { isAntiGround: true } as any, { damage: 90 } as any,
            {} as any, target(owner) as any, { prism: {} } as any);
        return gun.canTarget(bunker, bunker.tile, game, false, true);
    };
    expect([canHit(original), canHit(captor)]).toEqual([true, false]);
});

test('small AC-2: retaliation follows the tank and excludes the bunker itself', () => {
    const { bunker, gun, game, target, original, captor } = fixture();
    bunker.rules.canRetaliate = true;
    bunker.primaryWeapon = gun;
    bunker.unitOrderTrait = new UnitOrderTrait(bunker);
    game.isValidTarget = () => true;
    game.rules = { missionControl: () => ({ retaliate: true }) };
    const attack: any = new AttackTrait({}, {});
    attack.selectWeaponVersus = () => gun;
    attack.canReachAttacker = () => true;
    const answer = (obj: any) => attack.shouldRetaliate(bunker, game, 1,
        Object.assign(obj, { isInfantry: () => false, isVehicle: () => false }), gun.warhead);
    expect([answer(target(original)), answer(target(captor)), answer(bunker)]).toEqual([false, true, false]);
});

test('small AC-5: guard area and attack move cannot aim the building', () => {
    const { bunker, game } = fixture();
    const orders = [new GuardAreaOrder(game, true), new AttackMoveOrder(game, game.map)];
    expect(orders.map(order => order.set(bunker, { tile: {} }).isValid())).toEqual([false, false]);
});
