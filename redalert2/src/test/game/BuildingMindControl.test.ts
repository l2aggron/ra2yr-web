import { describe, expect, test } from 'bun:test';
// AttackTrait sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TechnoRules, FactoryType } from '@/game/rules/TechnoRules';
import { WarheadRules } from '@/game/rules/WarheadRules';
import { Warhead } from '@/game/Warhead';
import { Projectile } from '@/game/gameobject/Projectile';
import { WeaponType } from '@/game/WeaponType';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { BuildStatus } from '@/game/gameobject/BuildStatus';
import { MindControllableTrait } from '@/game/gameobject/trait/MindControllableTrait';
import { MindControllerTrait } from '@/game/gameobject/trait/MindControllerTrait';
import { NotifyUnspawn } from '@/game/gameobject/trait/interface/NotifyUnspawn';
import { ProductionTrait } from '@/game/trait/ProductionTrait';
import { NotifyOwnerChange } from '@/game/trait/interface/NotifyOwnerChange';
import { ProductionQueue, QueueType } from '@/game/player/production/ProductionQueue';
import { LandType } from '@/game/type/LandType';

// Task yr-yuri-prime-building-control. Retail has no class gate on mind control:
// CaptureManagerClass::CanCapture 0x471C90 reads ImmuneToPsionics and never asks
// WhatAmI, and BuildingTypeClass::ConstructFull 0x45E4AC merely defaults the flag
// to yes for buildings. What keeps a Yuri clone and the Psychic Tower off
// structures is the warhead's Verses, checked by TechnoClass::GetFireError
// 0x6FC0B0 @0x6FCB53. Every ini excerpt below is verbatim from
// kflow/sources/gamemd-decompile/cache/rulesmd.ini.

// rulesmd.ini:27116 - [Controller] is 0 % against Wood, Steel and Concrete (the
// three building armours); [ControllerBuilding] is 100 % across all eleven.
// [Controller] is the warhead of [MindControl] (Yuri clone) and
// [MultipleMindControlTower] (Psychic Tower); [ControllerBuilding] is used by
// exactly one weapon, [SuperMindControl], on exactly one object, YURIPR.
const WARHEADS = `[Controller];Mind control warhead.  Will skip normal damage like EMP did
Verses=100%,100%,100%,100%,100%,100%,0%,0%,0%,100%,100%
MindControl=yes
AnimList=YURICNTL

[ControllerBuilding];Mind control warhead.  Will skip normal damage like EMP did
Verses=100%,100%,100%,100%,100%,100%,100%,100%,100%,100%,100%
MindControl=yes
AnimList=YURICNTL
`;

// rulesmd.ini:11649 - one of the 40 buildings retail opts out of the default
const GAPOWR = `[GAPOWR]
UIName=Name:GAPOWR
Name=Allied Power Plant
BuildCat=Power
Prerequisite=GACNST
Strength=750
Armor=wood
TechLevel=1
Adjacent=2
Sight=4
Cost=800
Points=40
Power=200
Capturable=true
Crewed=yes
ImmuneToPsionics=no ; defaults to yes for buildings, no for others
Drainable=yes
PoweredSpecial=yes
`;

// rulesmd.ini:11616 - the same opt-out, on a Construction Yard
const GACNST = `[GACNST]
UIName=Name:GACNST
Name=Allied Construction Yard
ConstructionYard=yes
Strength=1000
Armor=concrete
TechLevel=-1
Adjacent=2
Factory=BuildingType
UndeploysInto=AMCV
Sight=8
Cost=3000
Points=80
Power=0
Capturable=true
Crewed=yes
ImmuneToPsionics=no ; defaults to yes for buildings, no for others
`;

// rulesmd.ini:13678 - the Psychic Tower keeps the building default, so the one
// building that can control cannot itself be controlled
const YAPSYT = `[YAPSYT]
UIName=Name:YAPSYT
Name=Yuri Psychic Tower
BuildCat=Combat
Prerequisite=NAPSIS,YACNST
Primary=MultipleMindControlTower
TechLevel=7
Adjacent=2
Strength=455 ;750
Armor=steel
Sight=5
Points=30
Cost=1500
Power=-100
Powered=true
Capturable=false
Crewed=no
ImmuneToPsionics=yes ; defaults to yes for buildings, no for others
`;

// rulesmd.ini:8636 - a vehicle that opts IN to the immunity
const MIND = `[MIND]
UIName=Name:MasterMind
Name=Master Mind
Prerequisite=YAWEAP,YATECH
Primary=MultipleMindControlTank
Strength=500
Category=AFV
Armor=heavy
TechLevel=2
Sight=9
Speed=4
Cost=1750
ImmuneToPsionics=yes
SelfHealing=yes
Trainable=no
`;

function technoRules(type: ObjectType, ini: string, name: string): TechnoRules {
    return new TechnoRules(type, new IniFile(ini).getSection(name) as any, 0, {} as any);
}

function warhead(name: string): Warhead {
    return new Warhead(new WarheadRules(new IniFile(WARHEADS).getSection(name) as any));
}

const fakeTile = { rx: 0, ry: 0, z: 0, rampType: 0, landType: LandType.Clear, onBridgeLandType: undefined };

/**
 * A building stand-in carrying the traits ObjectFactory would attach for these
 * rules: MindControllableTrait exactly when the type is not ImmuneToPsionics.
 */
function fakeBuilding(rules: TechnoRules, owner: any, buildStatus = BuildStatus.Ready) {
    const building: any = {
        name: rules.name,
        rules,
        owner,
        buildStatus,
        limboData: undefined,
        isSpawned: true,
        isDisposed: false,
        isDestroyed: false,
        isCrashing: false,
        tile: fakeTile,
        healthTrait: { health: 100 },
        warpedOutTrait: { isInvulnerable: () => false, isActive: () => false },
        invulnerableTrait: { isActive: () => false },
        moveTrait: { reservedPathNodes: [] },
        crateBonuses: { armor: 1 },
        zone: ZoneType.Ground,
        onBridge: false,
        isTechno: () => true,
        isBuilding: () => true,
        isInfantry: () => false,
        isVehicle: () => false,
        isAircraft: () => false,
        isUnit: () => false,
        isOverlay: () => false,
        isTerrain: () => false,
        isSmudge: () => false,
    };
    if (!rules.immuneToPsionics) {
        building.mindControllableTrait = new MindControllableTrait(building);
    }
    return building;
}

function fakeController(owner: any) {
    const controller: any = { name: 'YURIPR', owner, isDestroyed: false, isVehicle: () => false };
    controller.mindControllerTrait = new MindControllerTrait(controller, 1, false);
    return controller;
}

/** A world stand-in whose changeObjectOwner really moves the object. */
function fakeWorld() {
    return {
        changeObjectOwner: (obj: any, newOwner: any) => { obj.owner = newOwner; },
        destroyObject: () => undefined,
        rules: { general: { prism: { type: 'GAPRIS' } } },
        map: { tileOccupation: { getBridgeOnTile: () => undefined }, tiles: {}, mapBounds: {} },
        alliances: { areAllied: () => false },
    };
}

/**
 * Fire a mind-control warhead at a target through the real
 * Projectile.detonate, so the retail CanCapture / GetFireError gate is what
 * decides, not the test.
 */
function fireAt(target: any, warheadName: 'Controller' | 'ControllerBuilding', controller: any, game: any) {
    const projectile: any = Object.create(Projectile.prototype);
    projectile.rules = { shrapnelCount: 0, shrapnelWeapon: undefined };
    projectile.fromObject = controller;
    projectile.fromPlayer = controller.owner;
    projectile.fromWeapon = {
        type: WeaponType.Primary,
        // Weapon.damage is the per-shot base the projectile reads (garrison multiplier site).
        get damage() { return this.rules.damage; },
        rules: { rof: 200, damage: 1, limboLaunch: false },
        warhead: warhead(warheadName),
    };
    projectile.baseDamageMultiplier = 1;
    projectile.veteranDamageMult = 1;
    projectile.position = { worldPosition: { x: 0, y: 0, z: 0 }, tileElevation: 0, tile: fakeTile };
    Object.defineProperty(projectile, 'tile', { get: () => fakeTile });
    Object.defineProperty(projectile, 'tileElevation', { get: () => 0 });
    projectile.collisionHelper = { computeDetonationZone: () => ZoneType.Ground };
    projectile.target = { obj: target, tile: fakeTile };
    projectile.detonate(game);
}

describe('AC-1: the building default is what gates the trait', () => {
    test('a building keeps ImmuneToPsionics=yes unless it opts out; units default to no', () => {
        expect(technoRules(ObjectType.Building, YAPSYT, 'YAPSYT').immuneToPsionics).toBe(true);
        expect(technoRules(ObjectType.Building, GAPOWR, 'GAPOWR').immuneToPsionics).toBe(false);
        expect(technoRules(ObjectType.Building, GACNST, 'GACNST').immuneToPsionics).toBe(false);
        expect(technoRules(ObjectType.Vehicle, MIND, 'MIND').immuneToPsionics).toBe(true);
    });
});

describe('AC-2/AC-3/AC-4: Verses decides who can take a structure', () => {
    test('AC-2: Yuri Prime\'s [ControllerBuilding] takes an ImmuneToPsionics=no building', () => {
        const game = fakeWorld();
        const yuri = { name: 'YuriCountry' };
        const allies = { name: 'Allies' };
        const controller = fakeController(yuri);
        const plant = fakeBuilding(technoRules(ObjectType.Building, GAPOWR, 'GAPOWR'), allies);
        fireAt(plant, 'ControllerBuilding', controller, game);
        expect(plant.owner).toBe(yuri);
        expect(plant.mindControllableTrait.isActive()).toBe(true);
        expect(controller.mindControllerTrait.getTargets()).toEqual([plant]);
    });

    test('AC-3: a Yuri clone\'s [Controller] is 0 % against every building armour and is refused', () => {
        const game = fakeWorld();
        const yuri = { name: 'YuriCountry' };
        const allies = { name: 'Allies' };
        // Wood (power plant) and Concrete (construction yard) - both zero.
        for (const [ini, name] of [[GAPOWR, 'GAPOWR'], [GACNST, 'GACNST']] as const) {
            const controller = fakeController(yuri);
            const building = fakeBuilding(technoRules(ObjectType.Building, ini, name), allies);
            expect(warhead('Controller').versesAgainst(building)).toBe(0);
            fireAt(building, 'Controller', controller, game);
            expect(building.owner).toBe(allies);
            expect(controller.mindControllerTrait.getTargets()).toHaveLength(0);
        }
    });

    test('AC-4: a building that keeps the default is refused even by [ControllerBuilding]', () => {
        const game = fakeWorld();
        const yuri = { name: 'YuriCountry' };
        const allies = { name: 'Allies' };
        const controller = fakeController(yuri);
        const tower = fakeBuilding(technoRules(ObjectType.Building, YAPSYT, 'YAPSYT'), allies);
        expect(tower.mindControllableTrait).toBeUndefined();
        fireAt(tower, 'ControllerBuilding', controller, game);
        expect(tower.owner).toBe(allies);
        expect(controller.mindControllerTrait.getTargets()).toHaveLength(0);
    });

    test('the Psychic Tower stays an ordinary controller: [Controller] still takes units', () => {
        const game = fakeWorld();
        const yuri = { name: 'YuriCountry' };
        const allies = { name: 'Allies' };
        const controller = fakeController(yuri);
        const tank = fakeBuilding(technoRules(ObjectType.Vehicle, '[HTNK]\nArmor=heavy\n', 'HTNK'), allies);
        tank.isBuilding = () => false;
        tank.isVehicle = () => true;
        tank.isUnit = () => true;
        expect(warhead('Controller').versesAgainst(tank)).toBe(1);
        fireAt(tank, 'Controller', controller, game);
        expect(tank.owner).toBe(yuri);
    });
});

describe('AC-6: retail CanCapture refuses a building that is going up or coming down', () => {
    test('a building in BuildUp or BuildDown is refused', () => {
        const game = fakeWorld();
        const yuri = { name: 'YuriCountry' };
        const allies = { name: 'Allies' };
        for (const status of [BuildStatus.BuildUp, BuildStatus.BuildDown]) {
            const controller = fakeController(yuri);
            const plant = fakeBuilding(technoRules(ObjectType.Building, GAPOWR, 'GAPOWR'), allies, status);
            fireAt(plant, 'ControllerBuilding', controller, game);
            expect(plant.owner).toBe(allies);
            expect(controller.mindControllerTrait.getTargets()).toHaveLength(0);
        }
    });

    test('a controller cannot take its own house\'s building, and an ally\'s IS takeable', () => {
        // Retail CanCapture tests the owning house only - there is no alliance
        // clause, which is why a Mastermind can steal from its own ally.
        const game = fakeWorld();
        const yuri = { name: 'YuriCountry' };
        const controller = fakeController(yuri);
        const own = fakeBuilding(technoRules(ObjectType.Building, GAPOWR, 'GAPOWR'), yuri);
        fireAt(own, 'ControllerBuilding', controller, game);
        expect(own.owner).toBe(yuri);
        expect(controller.mindControllerTrait.getTargets()).toHaveLength(0);

        const ally = { name: 'Russians' };
        const allyGame = { ...fakeWorld(), alliances: { areAllied: () => true } };
        const allyPlant = fakeBuilding(technoRules(ObjectType.Building, GAPOWR, 'GAPOWR'), ally);
        fireAt(allyPlant, 'ControllerBuilding', controller, allyGame);
        expect(allyPlant.owner).toBe(yuri);
    });
});

describe('AC-5: capturing a factory destroys its production queue', () => {
    function productionScenario() {
        const queue = new ProductionQueue(QueueType.Structures, 10, 10);
        const armory = new ProductionQueue(QueueType.Armory, 10, 10);
        const itemRules = { name: 'GAPILE', cost: 500, buildTimeMultiplier: 1, wall: false };
        queue.push(itemRules, 1, 500);
        queue.getAll()[0].creditsSpent = 300;
        const oldOwner: any = {
            name: 'Allies',
            credits: 0,
            production: {
                getPrimaryFactory: () => conYard,
                crownPrimaryFactoryHeir: () => undefined,
                getQueueTypeForFactory: () => QueueType.Structures,
                getQueue: (type: QueueType) => (type === QueueType.Structures ? queue : armory),
                getAllQueues: () => [queue, armory],
                isAvailableForProduction: () => true,
                decrementFactoryCount: () => undefined,
            },
        };
        const newOwner: any = {
            name: 'YuriCountry',
            credits: 0,
            production: {
                getPrimaryFactory: () => undefined,
                setPrimaryFactory: () => undefined,
                incrementFactoryCount: () => undefined,
                getAllQueues: () => [],
                isAvailableForProduction: () => true,
            },
        };
        const conYard = fakeBuilding(technoRules(ObjectType.Building, GACNST, 'GACNST'), newOwner);
        return { queue, itemRules, oldOwner, newOwner, conYard };
    }

    test('the item under construction is destroyed, not handed over, and the spend is refunded', () => {
        const { queue, oldOwner, newOwner, conYard } = productionScenario();
        expect(conYard.rules.factory).toBe(FactoryType.BuildingType);
        expect(queue.getAll()).toHaveLength(1);
        const trait = new ProductionTrait({ general: { buildSpeed: 1, padAircraft: [] }, buildingRules: new Map(), infantryRules: new Map(), vehicleRules: new Map(), aircraftRules: new Map() } as any, { value: false });
        trait[NotifyOwnerChange.onChange](conYard, oldOwner, { afterTick: (action: { run(): void }) => action.run() } as any);
        expect(queue.getAll()).toHaveLength(0);
        expect(oldOwner.credits).toBe(300);
        expect(newOwner.production.getAllQueues()).toHaveLength(0);
    });
});

describe('AC-7: releasing a controlled building returns it to its original owner', () => {
    test('the controller dying restores the building\'s house', () => {
        const game = fakeWorld();
        const yuri = { name: 'YuriCountry' };
        const allies = { name: 'Allies' };
        const controller = fakeController(yuri);
        const plant = fakeBuilding(technoRules(ObjectType.Building, GAPOWR, 'GAPOWR'), allies);
        fireAt(plant, 'ControllerBuilding', controller, game);
        expect(plant.owner).toBe(yuri);

        controller.mindControllerTrait[NotifyUnspawn.onUnspawn](controller, game);
        expect(plant.owner).toBe(allies);
        expect(plant.mindControllableTrait.isActive()).toBe(false);
        expect(controller.mindControllerTrait.getTargets()).toHaveLength(0);
    });
});
