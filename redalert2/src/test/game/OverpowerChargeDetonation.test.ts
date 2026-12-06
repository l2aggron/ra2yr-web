import { describe, expect, test } from 'bun:test';
// Projectile sits in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { Projectile } from '@/game/gameobject/Projectile';
import { WeaponType } from '@/game/WeaponType';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';

// Task yr-allied-overpower-charge. Retail BulletClass::Detonate 0x4690B0
// (gamemd.exe.c:84068-84081): an ElectricAssault bullet from an infantry shooter
// at a building charges it, with no owner test. Real: Projectile.detonate.
// Faked: the world, the warhead, the shooter and the building.

const RED: any = { name: 'red' };
const ALLY: any = { name: 'ally' };

function shooter(kind: 'infantry' | 'vehicle', owner: any): any {
    return {
        name: kind, owner, isDestroyed: false,
        isInfantry: () => kind === 'infantry',
        isUnit: () => true,
        isVehicle: () => kind === 'vehicle',
        isBuilding: () => false,
    };
}

function coil(owner: any, charged: any[]): any {
    return {
        name: 'TESLA', owner, isDestroyed: false,
        isBuilding: () => true, isUnit: () => false, isTechno: () => true, isInfantry: () => false,
        overpoweredTrait: { chargeFrom: (c: any) => charged.push(c) },
    };
}

const TILE: any = { rx: 0, ry: 0 };

/** Detonates an ElectricAssault shot of `from` at `target`. */
function detonate(from: any, target: any): void {
    const game: any = {
        rules: { general: { prism: { type: 'GAPRIS' } }, combatDamage: {} },
        events: { dispatch: () => undefined },
        destroyObject: () => undefined,
    };
    const projectile: any = Object.create(Projectile.prototype);
    projectile.rules = { shrapnelCount: 0, shrapnelWeapon: undefined };
    projectile.fromObject = from;
    projectile.fromPlayer = from.owner;
    projectile.fromWeapon = {
        type: WeaponType.Secondary,
        damage: 0,
        rules: { limboLaunch: false },
        warhead: { rules: { electricAssault: true, animList: [] }, canDamage: () => true },
    };
    projectile.baseDamageMultiplier = 1;
    projectile.veteranDamageMult = 1;
    projectile.position = { tileElevation: 0, tile: TILE };
    Object.defineProperty(projectile, 'tile', { get: () => TILE });
    Object.defineProperty(projectile, 'tileElevation', { get: () => 0 });
    projectile.collisionHelper = { computeDetonationZone: () => ZoneType.Ground };
    projectile.target = { obj: target, tile: TILE };
    projectile.detonate(game);
}

describe('AC-6: an allied infantry ElectricAssault shot charges the building', () => {
    test('AC-6 a Tesla Trooper of another owner is counted as a charger', () => {
        const charged: any[] = [];
        const trooper = shooter('infantry', ALLY);
        detonate(trooper, coil(RED, charged));
        expect(charged).toEqual([trooper]);
    });
    test('AC-6 the owner own Tesla Trooper still charges', () => {
        const charged: any[] = [];
        const trooper = shooter('infantry', RED);
        detonate(trooper, coil(RED, charged));
        expect(charged).toEqual([trooper]);
    });
});

describe('AC-7: a non-infantry shooter is not counted', () => {
    test('AC-7 a vehicle firing an ElectricAssault shot does not charge', () => {
        const charged: any[] = [];
        detonate(shooter('vehicle', RED), coil(RED, charged));
        detonate(shooter('vehicle', ALLY), coil(RED, charged));
        expect(charged).toEqual([]);
    });
});
