import { describe, expect, test } from 'bun:test';
// Building/ObjectFactory sit in an import cycle (MoveTask <-> harvester tasks);
// loading HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { ObjectFactory } from '@/game/gameobject/ObjectFactory';
import { PowerTrait as HousePowerTrait } from '@/game/player/trait/PowerTrait';
import { PowerTrait as WorldPowerTrait } from '@/game/trait/PowerTrait';
import { NotifySpawn } from '@/game/trait/interface/NotifySpawn';
import { NotifyUnspawn } from '@/game/trait/interface/NotifyUnspawn';
import { Traits } from '@/game/Traits';

// Task yr-power-output-spawn-drift. The stub claimed a fresh plant produced 500
// against a house tally of 400. It does not: a new building stands at its full
// Type->Strength (retail BuildingClass ctor @0x442C40:19-21; Unlimbo
// @0x440580:527-528 flags a recount) and counts its full Power at once, and the
// house tally then follows every hit-point change through HealthTrait ->
// world PowerTrait -> house PowerTrait. The tally and the nominal Power agree
// only at full health, which is what the live scenario had mixed up.
// Retail output @0x44E7B0 is _ftol(Strength / Type->Strength x Power).

const RULES = new IniFile(
    '[GAPOWR]\n' +
    'Name=Allied Power Plant\n' +
    'Strength=750\n' +
    'Power=200\n' +
    'TogglePower=no\n',
);

let nextRulesIndex = 0;

function house(name: string) {
    const self: any = { name, isNeutral: false, powerTrait: undefined };
    self.powerTrait = new HousePowerTrait(self);
    return self;
}

function scene() {
    const gameRules = { audioVisual: { conditionYellow: 0.5, conditionRed: 0.25 }, combatDamage: {}, general: {} };
    const rulesIni: any = {
        ...gameRules,
        getObject: (name: string, type: ObjectType) =>
            new TechnoRules(type, RULES.getSection(name), nextRulesIndex++, {}),
    };
    const artIni: any = {
        getObject: () => ({ foundation: { width: 4, height: 3 }, foundationCenter: undefined }),
    };
    const factory = new ObjectFactory(undefined, undefined, undefined, { value: 1 });
    // The world traits the engine registers (GameFactory), so the chain under
    // test is the real one and not a stub of it.
    const worldPower = new WorldPowerTrait();
    const world: any = {
        traits: new Traits(),
        events: { dispatch: () => undefined },
        currentTick: 0,
    };
    world.traits.add(worldPower);
    const owner = house('allies');
    const make = () => {
        const plant: any = factory.create(ObjectType.Building, 'GAPOWR', rulesIni, artIni);
        plant.owner = owner;
        plant.warpedOutTrait = { isActive: () => false };
        return plant;
    };
    // The spawn and unspawn arms Game.spawnObject / unspawnObject run.
    const spawn = (plant: any) => worldPower[NotifySpawn.onSpawn](plant, world);
    const unspawn = (plant: any) => worldPower[NotifyUnspawn.onUnspawn](plant, world);
    const tally = () => owner.powerTrait.debugGetState().power;
    const hit = (plant: any, hitPoints: number) => plant.healthTrait.applyHitPoints(hitPoints, world);
    return { make, spawn, unspawn, tally, hit, world };
}


describe('the house power tally follows a plant from spawn to unspawn', () => {
    test('a fresh GAPOWR stands at 750 of 750 hit points', () => {
        const s = scene();
        const plant = s.make();
        expect(plant.rules.strength).toBe(750);
        expect(plant.healthTrait.getHitPoints()).toBe(750);
        expect(plant.healthTrait.getMaxHitPoints()).toBe(750);
    });

    test('a fresh GAPOWR adds its full Power on spawn', () => {
        const s = scene();
        expect(s.tally()).toBe(0);
        s.spawn(s.make());
        expect(s.tally()).toBe(200);
    });

    test('the tally follows damage and heal through the world trait', () => {
        const s = scene();
        const a = s.make();
        const b = s.make();
        s.spawn(a);
        s.spawn(b);
        expect(s.tally()).toBe(400);

        s.hit(a, 435);
        expect(s.tally()).toBe(115 + 200);
        s.hit(b, 1);
        expect(s.tally()).toBe(115 + 0);
        s.hit(a, 750);
        expect(s.tally()).toBe(200 + 0);
        s.hit(b, 0);
        expect(s.tally()).toBe(200);
        // healToFull is the path the live scenario takes.
        a.healthTrait.applyHitPoints(100, s.world);
        a.healthTrait.healToFull(a, s.world);
        b.healthTrait.healToFull(b, s.world);
        expect(s.tally()).toBe(400);
    });

    test('unspawn removes the current output, not the nominal Power', () => {
        const s = scene();
        const a = s.make();
        const b = s.make();
        s.spawn(a);
        s.spawn(b);
        s.hit(a, 300);
        expect(s.tally()).toBe(79 + 200);
        s.unspawn(a);
        expect(s.tally()).toBe(200);
        s.unspawn(b);
        expect(s.tally()).toBe(0);
    });

    test('300 of 750 hit points count 79 under chop, not 80', () => {
        // Retail: Strength / Type->Strength (0x5F5C60) and the product with
        // Power (0x44E7B0) both round toward zero on the x87 (control word
        // 0xE7F), so 0.4 lands one ulp low and 200 x it truncates to 79.
        // Round-to-nearest gives 80.
        const s = scene();
        const a = s.make();
        s.spawn(a);
        s.hit(a, 300);
        expect(s.tally()).toBe(79);
    });
});
