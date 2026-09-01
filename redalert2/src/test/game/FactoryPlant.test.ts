import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { BuildCat, FactoryType, TechnoRules } from '@/game/rules/TechnoRules';
import { SellTrait } from '@/game/trait/SellTrait';
import { ProductionTrait } from '@/game/trait/ProductionTrait';
import { ProductionQueue, QueueStatus, QueueType } from '@/game/player/production/ProductionQueue';
import { UpdateQueueAction, UpdateType } from '@/game/action/UpdateQueueAction';

// Task yr-industrial-plant: retail YR [NAINDP] FactoryPlant=yes multiplies the
// owner's purchase prices per category; several plants stack multiplicatively
// (HouseClass::CalculateCostMultipliers). Build time keeps following Cost.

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
    test('AC-2: one plant → round(Cost × 0.75) for vehicles', () => {
        expect(sellTrait.computePurchaseValue(rhino, playerWith(plant()))).toBe(675);
        // half-up rounding: 1750 × 0.75 = 1312.5 → 1313
        expect(sellTrait.computePurchaseValue({ type: ObjectType.Vehicle, cost: 1750 }, playerWith(plant()))).toBe(1313);
    });
    test('AC-3: two plants stack multiplicatively', () => {
        expect(sellTrait.computePurchaseValue(rhino, playerWith(plant(), plant()))).toBe(506); // 506.25
    });
    test('AC-4: categories with bonus 1 are unchanged; defenses follow DefensesCostBonus', () => {
        const player = playerWith(plant());
        expect(sellTrait.computePurchaseValue({ type: ObjectType.Infantry, cost: 200 }, player)).toBe(200);
        expect(sellTrait.computePurchaseValue({ type: ObjectType.Aircraft, cost: 1200 }, player)).toBe(1200);
        expect(sellTrait.computePurchaseValue({ type: ObjectType.Building, cost: 800, buildCat: BuildCat.Power }, player)).toBe(800);
        expect(sellTrait.computePurchaseValue({ type: ObjectType.Building, cost: 1000, buildCat: BuildCat.Combat }, player)).toBe(1000);
        const defensePlant = { rules: { ...plant().rules, defensesCostBonus: 0.5, buildingsCostBonus: 0.9 } };
        expect(sellTrait.computePurchaseValue({ type: ObjectType.Building, cost: 1000, buildCat: BuildCat.Combat }, playerWith(defensePlant))).toBe(500);
        expect(sellTrait.computePurchaseValue({ type: ObjectType.Building, cost: 1000, buildCat: BuildCat.Tech }, playerWith(defensePlant))).toBe(900);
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
