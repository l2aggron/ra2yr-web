import { describe, expect, test } from 'bun:test';
// Game/FactoryTrait sit in an import cycle (MoveTask <-> harvester tasks);
// loading HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { BuildCat, FactoryType, TechnoRules } from '@/game/rules/TechnoRules';
import { SellTrait } from '@/game/trait/SellTrait';
import { ProductionTrait } from '@/game/trait/ProductionTrait';
import { ProductionQueue, QueueStatus, QueueType } from '@/game/player/production/ProductionQueue';
import { UpdateQueueAction, UpdateType } from '@/game/action/UpdateQueueAction';
import { Game } from '@/game/Game';
import { FactoryTrait } from '@/game/gameobject/trait/FactoryTrait';
import { DockTrait } from '@/game/gameobject/trait/DockTrait';
import { GameApi } from '@/game/api/GameApi';

// Task yr-industrial-plant: retail YR [NAINDP] FactoryPlant=yes multiplies the
// owner's purchase prices per category; several plants stack multiplicatively
// (HouseClass::CalculateCostMultipliers). Build time keeps following Cost.
// Task yr-factory-plant-retail-rounding: the product is truncated, not rounded
// half up (TechnoTypeClass::GetCost -> _ftol), the refund basis is fixed when
// the item is queued, and an unpowered plant keeps discounting.

const NAINDP_INI = `[NAINDP]
Cost=2500
BuildCat=Resource
FactoryPlant=yes
InfantryCostBonus=1
UnitsCostBonus=0.75
AircraftCostBonus=1
BuildingsCostBonus=1
DefensesCostBonus=1
`;

function plant(unitsCostBonus = 0.75) {
    return { rules: { factoryPlant: true, infantryCostBonus: 1, unitsCostBonus, aircraftCostBonus: 1, buildingsCostBonus: 1, defensesCostBonus: 1 } };
}
function playerWith(...buildings: any[]) {
    return { getOwnedObjectsByType: (type: ObjectType) => (type === ObjectType.Building ? buildings : []) };
}
const rhino = { type: ObjectType.Vehicle, cost: 900, name: 'HTNK', buildLimit: Number.POSITIVE_INFINITY, buildTimeMultiplier: 1, wall: false };
const sellTrait = new SellTrait(undefined, {});

describe('FactoryPlant rules (AC-1)', () => {
    test('parses the plant flag and the five bonuses, default 1', () => {
        const ini = new IniFile(NAINDP_INI);
        const rules = new TechnoRules(ObjectType.Building, ini.getSection('NAINDP'), 0, {});
        expect(rules.factoryPlant).toBe(true);
        expect(rules.unitsCostBonus).toBe(0.75);
        expect(rules.infantryCostBonus).toBe(1);
        expect(rules.aircraftCostBonus).toBe(1);
        expect(rules.buildingsCostBonus).toBe(1);
        expect(rules.defensesCostBonus).toBe(1);
        const plain = new TechnoRules(ObjectType.Building, new IniFile('[GAPOWR]\nCost=800\n').getSection('GAPOWR'), 1, {});
        expect(plain.factoryPlant).toBe(false);
        expect(plain.unitsCostBonus).toBe(1);
    });
});

describe('SellTrait.computePurchaseValue', () => {
    test('AC-7: no plant → Cost for every category', () => {
        const player = playerWith({ rules: { factoryPlant: false } });
        expect(sellTrait.computePurchaseValue(rhino, player)).toBe(900);
        expect(sellTrait.computePurchaseValue({ type: ObjectType.Infantry, cost: 100 }, player)).toBe(100);
        expect(sellTrait.computePurchaseValue({ type: ObjectType.Building, cost: 800, buildCat: BuildCat.Power }, player)).toBe(800);
        expect(sellTrait.computePurchaseValue(rhino, undefined)).toBe(900);
    });
    test('AC-2: one plant → trunc(Cost × 0.75) for vehicles', () => {
        expect(sellTrait.computePurchaseValue(rhino, playerWith(plant()))).toBe(675);
        // retail truncates: 1750 × 0.75 = 1312.5 → 1312 (_ftol, control word 0xE7F)
        expect(sellTrait.computePurchaseValue({ type: ObjectType.Vehicle, cost: 1750 }, playerWith(plant()))).toBe(1312);
    });
    test('AC-3: two plants stack multiplicatively', () => {
        expect(sellTrait.computePurchaseValue(rhino, playerWith(plant(), plant()))).toBe(506); // 506.25
    });
    test('round4 AC-1: the product runs in float32 order, then truncates', () => {
        // Retail stores the running product back into a float32 field per plant
        // (HouseClass +0x5390..), so two 0.64 plants land just under 0.4096 and
        // 2500 truncates to 1023, where a double product would give exactly 1024.
        expect(sellTrait.computePurchaseValue({ type: ObjectType.Vehicle, cost: 2500 }, playerWith(plant(0.64), plant(0.64)))).toBe(1023);
        expect(Math.floor(2500 * (0.64 * 0.64))).toBe(1024);
    });
    test('round4 AC-3: an unpowered or offline plant still discounts', () => {
        // Retail recomputes the multipliers only in BuildingClass::Unlimbo and
        // HouseClass::UnRegister — power never enters.
        const offlinePlant = { ...plant(), poweredOffTrait: { isActive: () => true }, powerTrait: { isLowPower: () => true } };
        expect(sellTrait.computePurchaseValue(rhino, playerWith(offlinePlant))).toBe(675);
    });
    test('AC-4: categories with bonus 1 are unchanged; defenses follow DefensesCostBonus', () => {
        const player = playerWith(plant());
        expect(sellTrait.computePurchaseValue({ type: ObjectType.Infantry, cost: 200 }, player)).toBe(200);
        expect(sellTrait.computePurchaseValue({ type: ObjectType.Aircraft, cost: 1200 }, player)).toBe(1200);
        expect(sellTrait.computePurchaseValue({ type: ObjectType.Building, cost: 800, buildCat: BuildCat.Power }, player)).toBe(800);
        expect(sellTrait.computePurchaseValue({ type: ObjectType.Building, cost: 1000, buildCat: BuildCat.Combat }, player)).toBe(1000);
        const defensePlant = { rules: { ...plant().rules, defensesCostBonus: 0.5, buildingsCostBonus: 0.9 } };
        expect(sellTrait.computePurchaseValue({ type: ObjectType.Building, cost: 1000, buildCat: BuildCat.Combat }, playerWith(defensePlant))).toBe(500);
        // 0.9 is not exact in float32 (0.899999976...), so retail's truncation
        // shaves a credit off a round 1000: 899, not 900.
        expect(sellTrait.computePurchaseValue({ type: ObjectType.Building, cost: 1000, buildCat: BuildCat.Tech }, playerWith(defensePlant))).toBe(899);
    });
});

describe('UpdateQueueAction (AC-5)', () => {
    test('queues the discounted price, not Cost', () => {
        const queue = new ProductionQueue(QueueType.Vehicles, 10, 10);
        const player: any = {
            ...playerWith(plant()),
            getLimitedUnitsBuilt: () => 0,
            production: { getQueue: () => queue, isAvailableForProduction: () => true },
        };
        const action = new UpdateQueueAction({ sellTrait } as any);
        action.player = player;
        Object.assign(action, { queueType: QueueType.Vehicles, updateType: UpdateType.Add, item: rhino, quantity: 1 });
        action.process();
        expect(queue.getFirst()!.creditsEach).toBe(675);
        expect(queue.getFirst()!.rules).toBe(rhino);
    });
});

describe('ProductionTrait build time (AC-6)', () => {
    function runToReady(creditsEach: number) {
        const rules = {
            general: { buildSpeed: 0.7, multipleFactory: 1, wallBuildSpeedCoefficient: 1 },
            buildingRules: new Map(), infantryRules: new Map(), vehicleRules: new Map(), aircraftRules: new Map(),
        };
        const trait = new ProductionTrait(rules, { value: false });
        const queue = new ProductionQueue(QueueType.Vehicles, 10, 10);
        queue.push(rhino, 1, creditsEach);
        const player = {
            credits: 100000,
            production: { getFactoryTypeForQueueType: () => FactoryType.UnitType, getFactoryCount: () => 1, buildSpeedModifier: 1 },
        };
        const gameState = { events: { dispatch: () => undefined } };
        let ticks = 0;
        while (queue.status !== QueueStatus.Ready && ticks < 100000) {
            (trait as any).tickQueue(queue, player, gameState);
            ticks++;
        }
        return { ticks, spent: 100000 - player.credits };
    }
    test('a discounted item takes as long as the full-price one and pays only the discount', () => {
        const full = runToReady(900);
        const discounted = runToReady(675);
        expect(full.spent).toBe(900);
        expect(discounted.spent).toBe(675);
        expect(discounted.ticks).toBe(full.ticks);
        expect(full.ticks).toBeGreaterThan(54);
    });
});

describe('refund basis fixed at queue time (round4 AC-2)', () => {
    function fakeGame() {
        const game: any = Object.create(Game.prototype);
        game.objectFactory = { create: (type: ObjectType, name: string) => ({ type, name, rules: rhino }) };
        game.changeObjectOwner = () => undefined;
        game.sellTrait = sellTrait;
        return game;
    }
    test('createUnitForPlayer honours the queued price over the current one', () => {
        const game = fakeGame();
        // no override: the price the owner would pay right now
        expect(game.createUnitForPlayer(rhino, playerWith(plant())).purchaseValue).toBe(675);
        // queued at 675, plant destroyed before delivery: still 675
        expect(game.createUnitForPlayer(rhino, playerWith(), 675).purchaseValue).toBe(675);
        // queued at full price, plant built before delivery: still 900
        expect(game.createUnitForPlayer(rhino, playerWith(plant()), 900).purchaseValue).toBe(900);
    });
    test('the factory hands the queue item price to the spawned unit', () => {
        const passed: any[] = [];
        const dock = {
            getFirstAvailableDockNumber: () => 0,
            getDockOffset: () => ({ x: 0, y: 0, z: 0 }),
            dockUnitAt: () => undefined,
        };
        const unit: any = {
            rules: rhino,
            isAircraft: () => false,
            isInfantry: () => false,
            position: { tile: {}, moveToLeptons: () => undefined, moveByLeptons3: () => undefined },
        };
        const world: any = {
            createUnitForPlayer: (rules: any, owner: any, purchaseValue?: number) => {
                passed.push(purchaseValue);
                return unit;
            },
            spawnObject: () => undefined,
            traits: { filter: () => [] },
            events: { dispatch: () => undefined },
        };
        const building: any = {
            owner: { canProduceVeteran: () => false },
            position: { getMapPosition: () => ({}) },
            traits: { find: (trait: any) => (trait === DockTrait ? dock : undefined) },
        };
        const factory = new FactoryTrait(FactoryType.AircraftType);
        const queue = new ProductionQueue(QueueType.Aircrafts, 10, 10);
        queue.push(rhino, 1, 675);
        expect(factory.produceAircraftAt(building, queue.getFirst(), world)).toBe(true);
        expect(passed).toEqual([675]);
    });
});

describe('the AI budget sees the discounted price', () => {
    test('GameApi.getPurchaseValue applies the owner plants', () => {
        const player = playerWith(plant());
        const api: any = Object.create(GameApi.prototype);
        api.game = { getPlayerByName: (name: string) => (name === 'yuri' ? player : undefined), sellTrait };
        expect(api.getPurchaseValue('yuri', rhino)).toBe(675);
        expect(() => api.getPurchaseValue('nobody', rhino)).toThrow();
    });
});
