import { describe, expect, test } from 'bun:test';
// Weapon sits in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { Weapon } from '@/game/Weapon';
import { WeaponType } from '@/game/WeaponType';
import { FlhCoords } from '@/game/art/FlhCoords';
import { Traits } from '@/game/Traits';
import { GarrisonTrait } from '@/game/gameobject/trait/GarrisonTrait';
import { TankBunkerTrait } from '@/game/gameobject/trait/TankBunkerTrait';
import { VeteranTrait } from '@/game/gameobject/trait/VeteranTrait';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';
import { registerKillCredit } from '@/game/gameobject/KillCredit';
import { Game } from '@/game/Game';
import { ObjectType } from '@/engine/type/ObjectType';

// Task yr-occupant-kill-credit: retail RegisterDestruction @0x702D40 gives a
// building's kill to Occupants[FiringOccupantIndex]; the index itself is
// advanced per shot in TechnoClass::Fire @0x6FF074.

const veteranRules: any = {
    veteranRatio: 1,
    veteranCap: VeteranLevel.Elite,
    veteranSpeed: 1,
    veteranArmor: 1,
    veteranCombat: 1,
    veteranROF: 1,
    veteranSight: 1,
};

/** Retail [CombatDamage] urban-combat block, rulesmd.ini:836-838. */
const occupyRules: any = {
    occupyDamageMultiplier: 1.2,
    occupyRofMultiplier: 1.2,
    occupyWeaponRange: 5,
};

const world: any = {
    rules: { general: { cloakDelay: 0 } },
    events: { dispatch: () => undefined },
    areFriendly: () => false,
    addObjectTrait: (obj: any, trait: any) => obj.traits.add(trait),
};

/** A Trainable techno with a live VeteranTrait, as ObjectFactory builds one. */
function trainable(name: string, cost: number = 100): any {
    const obj: any = {
        name,
        rules: { cost, veteranAbilities: new Set(), eliteAbilities: new Set() },
        traits: new Traits(),
        unitOrderTrait: { isIdle: () => false },
        isDestroyed: false,
        isTechno: () => true,
        isInfantry: () => true,
        isUnit: () => true,
        resetGuardModeToIdle: () => undefined,
        get veteranLevel(): VeteranLevel {
            return this.veteranTrait ? this.veteranTrait.veteranLevel : VeteranLevel.None;
        },
    };
    obj.veteranTrait = new VeteranTrait(obj, veteranRules);
    obj.traits.add(obj.veteranTrait);
    return obj;
}

/** Trainable=no by default for a building, so it carries no VeteranTrait. */
function building(): any {
    return {
        name: 'CAWA2A',
        rules: { cost: 500 },
        owner: { rofMultiplier: 1, firepowerMultiplier: 1 }, // a stock [Normal] house (SPEC-DIFF-5/6)
        traits: new Traits(),
        healthTrait: { health: 100 },
        veteranLevel: VeteranLevel.None,
        isBuilding: () => true,
    };
}

function victim(): any {
    return {
        name: 'victim',
        rules: { cost: 500, dontScore: false, insignificant: false },
        veteranLevel: VeteranLevel.None,
        isTechno: () => true,
    };
}

function garrison(occupants: any[]): any {
    const b = building();
    b.garrisonTrait = new GarrisonTrait(b, 0.25, 5, occupyRules);
    (b.garrisonTrait as any).units.push(...occupants);
    b.traits.add(b.garrisonTrait);
    return b;
}

describe('AC-1 a garrisoned building credits the occupant that fired', () => {
    test('the kill goes to the firing occupant, never to the building', () => {
        const [first, second] = [trainable('GI-1'), trainable('GI-2')];
        const b = garrison([first, second]);

        // Retail increments before the shot leaves, so the first shot is the
        // second occupant's.
        b.garrisonTrait.advanceFiringOccupant();
        registerKillCredit(b, victim(), undefined, world);

        expect(second.veteranLevel).toBe(VeteranLevel.Elite);
        expect(first.veteranLevel).toBe(VeteranLevel.None);
        expect(b.veteranLevel).toBe(VeteranLevel.None);
    });

    test('the occupants take turns, and the turn survives one of them leaving', () => {
        const [first, second] = [trainable('GI-1'), trainable('GI-2')];
        const b = garrison([first, second]);

        b.garrisonTrait.advanceFiringOccupant();
        expect(b.garrisonTrait.getFiringOccupant()).toBe(second);
        b.garrisonTrait.advanceFiringOccupant();
        expect(b.garrisonTrait.getFiringOccupant()).toBe(first);

        // The index must not be left pointing past the end of a shrinking list.
        (b.garrisonTrait as any).units.splice(0, 1);
        b.garrisonTrait.advanceFiringOccupant();
        expect(b.garrisonTrait.getFiringOccupant()).toBe(second);
    });

    test('firing the building weapon advances the occupant, retail TechnoClass::Fire @0x6FF074', () => {
        const [first, second] = [trainable('GI-1'), trainable('GI-2')];
        const b = garrison([first, second]);
        b.rules.distributedFire = false;
        b.rules.radialFireSegments = 0;
        b.position = { getMapPosition: () => ({}) };
        b.isUnit = () => false;
        b.isAircraft = () => false;

        const weaponRules: any = {
            name: 'OccupyWeapon', rof: 20, burst: 1, range: 5, minimumRange: 0,
            damage: 10, drainWeapon: false, spawner: false, limboLaunch: false,
            projectile: 'InvisibleLow',
        };
        const weapon = new Weapon(
            WeaponType.Primary, b, weaponRules,
            { rules: {} } as any, { name: 'InvisibleLow', inviso: true } as any,
            new FlhCoords(), {} as any,
        );
        // The shot is abandoned at the map-bounds check; the occupant hand-off
        // happens before that, as it does in retail.
        const engine: any = {
            createProjectile: () => ({ isAircraft: () => true }),
            map: { isWithinHardBounds: () => false },
            generateRandomInt: (min: number) => min,
        };

        expect(b.garrisonTrait.getFiringOccupant()).toBe(first);
        weapon.fire({} as any, engine);
        expect(b.garrisonTrait.getFiringOccupant()).toBe(second);
    });
});

describe('AC-2 a tank bunker credits the vehicle whose gun it borrowed', () => {
    test('the bunkered unit is promoted, the bunker is not', () => {
        const tank = trainable('HTNK');
        const b = building();
        b.name = 'YABNKR';
        b.tankBunkerTrait = new TankBunkerTrait(b);
        (b.tankBunkerTrait as any).unit = tank;
        b.traits.add(b.tankBunkerTrait);

        registerKillCredit(b, victim(), undefined, world);

        expect(tank.veteranLevel).toBe(VeteranLevel.Elite);
        expect(b.veteranLevel).toBe(VeteranLevel.None);
    });
});

describe('the plain cases are unchanged', () => {
    test('a kill by an armed building with no occupants and no bunker scores nobody', () => {
        const b = building();
        b.garrisonTrait = new GarrisonTrait(b, 0.25, 5, occupyRules);
        b.traits.add(b.garrisonTrait);
        const emptyBunker = building();
        emptyBunker.tankBunkerTrait = new TankBunkerTrait(emptyBunker);
        emptyBunker.traits.add(emptyBunker.tankBunkerTrait);

        expect(() => registerKillCredit(b, victim(), undefined, world)).not.toThrow();
        expect(() => registerKillCredit(emptyBunker, victim(), undefined, world)).not.toThrow();
        expect(b.veteranLevel).toBe(VeteranLevel.None);
        expect(emptyBunker.veteranLevel).toBe(VeteranLevel.None);
    });

    test('a unit still scores its own kills', () => {
        const tank = trainable('HTNK');
        registerKillCredit(tank, victim(), undefined, world);
        expect(tank.veteranLevel).toBe(VeteranLevel.Elite);
    });
});

describe('1.9g a sub-bullet from an occupied building credits the firing occupant', () => {
    // Retail: a shrapnel or airburst child carries the parent's Owner, here the building
    // (0x46A310 c:84823-84830), and RegisterDestruction 0x702D40 hands a building's kill to
    // Occupants[FiringOccupantIndex] (c:636215-636223). The port's sub-bullet blast names the
    // building as `destroyer` and leaves `obj` empty (Projectile.detonate); the real
    // Game.destroyObject runs here on that attacker info.
    test('AC-8 / AC-9 the occupant that fired gains the XP, the building gains none', () => {
        const [first, second] = [trainable('GI-1'), trainable('GI-2')];
        const americans: any = { name: 'Americans', score: 0, killed: 0, addUnitsKilled() { this.killed++; } };
        const russians: any = { name: 'Russians', lost: 0, addUnitsLost() { this.lost++; } };
        first.owner = second.owner = americans;
        const b = garrison([first, second]);
        b.owner = americans;
        b.garrisonTrait.advanceFiringOccupant();
        expect(b.garrisonTrait.getFiringOccupant()).toBe(second);
        // Cost 50 against an occupant of cost 100 at VeteranRatio 1: half a rank, no promotion.
        const target: any = {
            ...victim(),
            id: 7,
            type: ObjectType.Infantry,
            rules: { cost: 50, dontScore: false, insignificant: false },
            owner: russians,
            isDestroyed: false,
            isSpawned: true,
            healthTrait: { health: 100 },
            isBuilding: () => false,
            onDestroy: () => undefined,
            dispose: () => undefined,
        };
        const game: any = Object.create(Game.prototype);
        Object.assign(game, {
            updatableObjects: new Set(),
            sellTrait: { computePurchaseValue: (rules: any) => rules.cost },
            alliances: { areAllied: () => false },
            traits: { filter: () => [] },
            events: { dispatch: () => undefined },
            rules: world.rules,
            addObjectTrait: world.addObjectTrait,
            unspawnObject: (obj: any) => { obj.isSpawned = false; },
        });
        const weapon: any = { warhead: { rules: {} } };
        game.destroyObject(target, { player: americans, weapon, obj: undefined, destroyer: b });

        expect(target.isDestroyed).toBe(true);
        expect(second.veteranTrait.debugGetState()).toEqual({ veteranLevel: VeteranLevel.None, xp: 50, poisoned: false });
        expect(first.veteranTrait.debugGetState().xp).toBe(0);
        // AC-9 is a guard (green before the change): the building itself never gains XP.
        expect(b.veteranTrait).toBeUndefined();
        expect(b.veteranLevel).toBe(VeteranLevel.None);
        expect(americans.score).toBe(50);
        expect(americans.killed).toBe(1);
        expect(russians.lost).toBe(1);
    });
});
