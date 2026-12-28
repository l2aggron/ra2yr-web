import { MagnetizedTrait } from '@/game/gameobject/trait/MagnetizedTrait';
import { expect, test } from 'bun:test';
import '@/game/gameobject/trait/HarvesterTrait';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { ChronoLocomotor } from '@/game/gameobject/locomotor/ChronoLocomotor';
import { Vector2 } from '@/game/math/Vector2';
import { IronCurtainEffect } from '@/game/superweapon/IronCurtainEffect';
import { ChronoSphereEffect } from '@/game/superweapon/ChronoSphereEffect';
import { AirSpawnTrait } from '@/game/gameobject/trait/AirSpawnTrait';
import { TemporalTrait } from '@/game/gameobject/trait/TemporalTrait';
import { NotifySpawn } from '@/game/gameobject/trait/interface/NotifySpawn';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';

function hop(distance: number, chronoTrigger = true, harvester = false) {
    const general = { chronoTrigger, chronoMinimumDelay: 16, chronoDistanceFactor: 48, chronoRangeMinimum: 0 };
    const calls: number[] = [];
    const unit = { name: harvester ? 'CMIN' : 'CLEG', rules: { harvester },
        position: { getMapPosition: () => new Vector2() },
        warpedOutTrait: { setTimed: (ticks: number) => calls.push(ticks) } };
    new ChronoLocomotor({ rules: { general } } as any).tick(unit as any, new Vector2(distance, 0), 1, false);
    return calls;
}

test('AC-1 integer quotient with a floor', () => {
    // The distance is chopped (RoundToInt under the x87 chop mode): 1007.8 is 1007, so 20.
    expect([256, 1000, 1007.8].map(d => hop(d))).toEqual([[16], [20], [20]]);
});
test('AC-2 trigger off still sets the minimum', () => expect(hop(1500, false)).toEqual([16]));
test('AC-3 Chrono Miner sends no warp notification', () => expect(hop(1500, true, true)).toEqual([]));

const tile = { rx: 5, ry: 5 };
const owner = { name: 'launcher' };
function unit(subCell?: number, active = false) {
    const u: any = {
        tile, tileElevation: 0, onBridge: false, isSpawned: true, position: { subCell, desiredSubCell: subCell },
        isUnit: () => true, isInfantry: () => subCell !== undefined, isTechno: () => true,
        isOverlay: () => false, isBuilding: () => false, isAircraft: () => false, isTerrain: () => false,
        isVehicle: () => subCell === undefined, owner: { updateAnger() {} },
        rules: { strength: 100, organic: true, armor: 1 }, crateBonuses: { armor: 1 },
        invulnerableTrait: { isActive: () => active }, onAttack() {},
        healthTrait: { health: 80, getHitPoints() { return this.health; },
            inflictDamage(n: number) { u.hit = n; this.health = Math.max(0, this.health - n); } },
        unitOrderTrait: { hasTasks: () => true },
        moveTrait: { teleportUnitToTile() { u.moved = true; } },
        warpedOutTrait: { setActive() { u.unfrozen = true; } },
    };
    return u;
}

function arena(objects: any[], verses = 0) {
    const game: any = {
        traits: { get: () => ({ addSuperweaponActivatedEvent() {} }), filter: () => [] }, events: { dispatch() {} },
        rules: { general: { padAircraft: [] }, combatDamage: { c4Warhead: 'Super' },
            getWarhead: (name: string) => { expect(name).toBe('Super'); return { infDeath: 4, verses: new Map([[1, verses]]) }; } },
        map: { tiles: { getByMapCoords: (x: number, y: number) => x === 5 && y === 5 ? tile : undefined },
            mapBounds: { isWithinBounds: () => true }, terrain: { getPassableSpeed: () => 1 },
            tileOccupation: { getBridgeOnTile: () => undefined }, getGroundObjectsOnTile: () => objects },
        destroyObject(o: any, source: any) { o.killer = source?.player ?? 'nobody'; o.isSpawned = false; },
    };
    return game;
}

test('AC-4 Curtain C4 ignores infantry defenses and applies Verses to organics', () => {
    const man = unit(1), dolphin = unit(), squid = unit();
    dolphin.crateBonuses.armor = 2;
    new IronCurtainEffect({}, owner as any, tile).onStart(arena([man, dolphin, squid], 1));
    expect([man.hit, man.infDeathType, man.killer]).toEqual([100, 4, owner]);
    expect([dolphin.hit, dolphin.killer, squid.hit, squid.killer]).toEqual([50, undefined, 100, owner]);
    const immune = unit();
    new IronCurtainEffect({}, owner as any, tile).onStart(arena([immune]));
    expect(immune.killer).toBeUndefined();
});

function arrive(d: any, ...others: any[]) {
    const effect: any = new ChronoSphereEffect({}, owner, tile, tile);
    effect.objectsToTeleport = [{ obj: d, destTile: tile }];
    effect.onTick(arena([d, ...others]));
}

test('AC-5 arrival hits vehicle and infantry with C4 through zero Verses', () => {
    const d = unit(), car = unit(), man = unit(2);
    arrive(d, car, man);
    // Retail names neither an attacker nor a house, so nobody is credited or angered.
    expect([car.hit, man.hit, man.infDeathType, car.killer, man.killer]).toEqual([100, 100, 4, 'nobody', 'nobody']);
    expect(d.killer).toBeUndefined();
    expect(d.moved).toBe(true);
});
test('AC-6 curtain kills the arriver before teleport and thaw', () => {
    const d = unit(1), shield = unit(2, true);
    arrive(d, shield);
    expect([d.killer, d.infDeathType, shield.killer, d.moved, d.unfrozen]).toEqual(['nobody', 4, undefined, undefined, undefined]);
});
test('AC-6 a curtained building kills the arriver instead of a move to a free cell', () => {
    const d = unit(), shield = unit(undefined, true);
    Object.assign(shield, { isUnit: () => false, isBuilding: () => true, isVehicle: () => false });
    arrive(d, shield);
    expect([d.killer, shield.killer, d.moved, d.unfrozen]).toEqual(['nobody', undefined, undefined, undefined]);
});
test('AC-6 the occupants after a curtained one are still hit', () => {
    const d = unit(), car = unit();
    arrive(d, unit(undefined, true), car);
    expect([d.killer, d.hit, car.killer]).toEqual(['nobody', 100, 'nobody']);
});
test('AC-7 infantry collide only on the arrival sub-cell', () => {
    const same = unit(1), other = unit(2);
    arrive(unit(1), same, other);
    expect(same.killer).toBe('nobody');
    expect(other.killer).toBeUndefined();
});

function carrier(curtained = false) {
    const air = new AirSpawnTrait(), planes: any[] = [];
    const world: any = {
        rules: { getObject: () => ({}) }, events: { dispatch() {} },
        createUnitForPlayer() {
            const plane: any = { rules: {}, ammo: 1, spawnLinkTrait: { setParent() {} },
                armedTrait: { deathWeapon: {} }, owner: { removeOwnedObject() { plane.removed = true; } },
                dispose() { plane.disposed = true; }, crashableTrait: { crash() { plane.crashed = true; } } };
            planes.push(plane);
            return plane;
        },
        destroyObject() { throw new Error('Unexpected death weapon or destroy event'); },
    };
    const target: any = { airSpawnTrait: air, rules: { spawnsNumber: 2, spawnRegenRate: 90 },
        isVehicle: () => false, invulnerableTrait: { isActive: () => curtained },
        warpedOutTrait: { setActive() {}, expire() {} }, traits: { find() {} },
        healthTrait: { maxHitPoints: 100 }, unitOrderTrait: { getCurrentTask() {} },
        mindControllerTrait: { releaseAll() { target.deckAtRelease = air.availableSpawns; } } };
    target.temporalTrait = new TemporalTrait(target);
    air[NotifySpawn.onSpawn](target, world);
    const gun = new TemporalTrait({} as any);
    const fire = () => gun.updateTarget(target, {}, world);
    return { target, planes, world, air, gun, fire };
}

test('AC-8 docked aircraft vanish silently and flying aircraft crash', () => {
    const { target, planes, air, world, fire } = carrier();
    air.prepareLaunch(target, {}, world).isSpawned = true;
    fire();
    expect([planes[0].crashed, planes[1].removed, planes[1].disposed, target.deckAtRelease]).toEqual([true, true, true, 0]);
});
test('AC-9 a surviving carrier refills on its first live tick', () => {
    const { target, planes, air, world, gun, fire } = carrier();
    fire();
    fire();
    gun.releaseCurrentTarget(world);
    air[NotifyTick.onTick](target, world);
    expect([planes.length, air.availableSpawns]).toEqual([4, 2]);
});
test('AC-9 an aircraft lost before the shot keeps its own regeneration timer', () => {
    const { target, planes, air, world, gun, fire } = carrier();
    planes[0].isDestroyed = true;
    (air as any).storage.shift();
    air[NotifyTick.onTick](target, world);
    fire();
    gun.releaseCurrentTarget(world);
    air[NotifyTick.onTick](target, world);
    expect(air.availableSpawns).toBe(1);
    for (let i = 0; i < 88; i++) air[NotifyTick.onTick](target, world);
    expect(air.availableSpawns).toBe(2);
});
test('AC-9 an aircraft shot down but still falling is a lost one, and keeps its killer', () => {
    const { target, planes, air, world, gun, fire } = carrier();
    Object.assign(air.prepareLaunch(target, {}, world), { isSpawned: true, isCrashing: true });
    fire();
    expect(planes[0].crashed).toBeUndefined();
    gun.releaseCurrentTarget(world);
    air[NotifyTick.onTick](target, world);
    expect(air.availableSpawns).toBe(1);
});
test('AC-10 a refused shot still clears the deck before mind control', () => {
    const { target, fire, gun } = carrier(true);
    fire();
    expect(target.deckAtRelease).toBe(0);
    expect(gun.getTarget()).toBeUndefined();
});

test('AC-8 a launched aircraft crashes even before lift-off, a missile on the rack vanishes', () => {
    const { target, air, world, fire } = carrier(true);
    const plane = air.prepareLaunch(target, {}, world);
    const missile = air.prepareLaunch(target, {}, world);
    Object.assign(plane, { isSpawned: true, zone: ZoneType.Ground });
    Object.assign(missile, { isSpawned: true, rules: { missileSpawn: true } });
    (air as any).missileLaunches.push({ missile });
    const gone: any[] = [];
    world.unspawnObject = (obj: any) => gone.push(obj);
    fire();
    expect(gone).toEqual([missile]);
    expect([plane.disposed, plane.crashed, missile.disposed, air.isLaunchingMissiles()]).toEqual([undefined, true, true, false]);
});

test('Magnetron AC-7/8 crashes aircraft once and refills during the lift', () => {
    const { target, planes, air, world } = carrier();
    air.prepareLaunch(target, {}, world).isSpawned = true;
    const lift = target.magnetizedTrait = new MagnetizedTrait();
    lift.refresh(target, world, {});
    expect(planes[0].crashed).toBe(true);
    expect(planes[1].disposed).toBe(true);
    air[NotifyTick.onTick](target, world);
    expect(air.availableSpawns).toBe(2);
    lift.refresh(target, world, {});
    expect(air.availableSpawns).toBe(2);
});

test('Magnetron AC-9 a lifted carrier cannot launch', () => {
    const { target, air, world } = carrier();
    target.magnetizedTrait = new MagnetizedTrait();
    target.magnetizedTrait.refresh(target, world, {});
    air[NotifyTick.onTick](target, world);
    expect(air.prepareLaunch(target, {}, world)).toBeUndefined();
    expect(air.availableSpawns).toBe(2);
});
