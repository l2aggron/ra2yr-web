import { describe, expect, test } from 'bun:test';
// AttackTrait sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { Game } from '@/game/Game';
import { World } from '@/game/World';
import { Traits } from '@/game/Traits';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { SpeedType } from '@/game/type/SpeedType';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { HealthTrait } from '@/game/gameobject/trait/HealthTrait';
import { PoweredTrait } from '@/game/gameobject/trait/PoweredTrait';
import { PowerTrait } from '@/game/player/trait/PowerTrait';
import { AbsorbTrait } from '@/game/gameobject/trait/AbsorbTrait';
import { ObjectPosition } from '@/game/gameobject/ObjectPosition';
import { NotifyDestroy } from '@/game/gameobject/trait/interface/NotifyDestroy';
import { NotifyUnspawn } from '@/game/gameobject/trait/interface/NotifyUnspawn';
import { canAbsorb, AbsorbIntoBuildingTask } from '@/game/gameobject/task/AbsorbIntoBuildingTask';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';

// Task yr-bio-reactor-data-driven: the Bio Reactor runs off InfantryAbsorb /
// UnitAbsorb / ExtraPower / Passengers / SizeLimit, not off its section name,
// and retail's GetPowerOutput @0x44E7B0 truncates ONE product over the whole
// sum - the absorbed batteries scale with the building's health.

/**
 * Verbatim excerpts of `kflow/sources/gamemd-decompile/cache/rulesmd.ini`,
 * section headers unchanged, carrying only the lines these tests read.
 *
 * [YAPOWR] is the Bio Reactor (rulesmd 13115-13157), [GAPOWR] the Allied Power
 * Plant with no absorb key at all, [GAWEAP] a drain consumer (`Power=-25`),
 * [E1]/[E2] two ordinary infantry with no `Size` (default 1) and [DNOB] the
 * Animal Bront, an InfantryTypes entry carrying `Size=30` - the one stock
 * infantryman a `SizeLimit=15` refuses.
 *
 * [XXPOWR] is NOT retail: it is [YAPOWR]'s absorb keys under another section
 * name, which is the whole point of AC-1 - a renamed or cloned reactor must
 * behave identically, and it did not while the engine matched on "YAPOWR".
 */
const RULES = new IniFile(
    '[YAPOWR]\n' +
    'Name=Yuri Bio Reactor\n' +
    'Strength=700\n' +
    'Power=150\n' +
    'TogglePower=no\n' +
    'UnitAbsorb=no\n' +
    'InfantryAbsorb=yes\n' +
    ';CanBeOccupied=yes\n' +
    ';MaxNumberOccupants=5\n' +
    'PipScale=Passengers\n' +
    'Passengers=5\n' +
    'SizeLimit=15\n' +
    'ExtraPower=100\n' +
    'Drainable=yes\n' +
    '[XXPOWR]\n' +
    'Name=Cloned Bio Reactor\n' +
    'Strength=700\n' +
    'Power=150\n' +
    'UnitAbsorb=no\n' +
    'InfantryAbsorb=yes\n' +
    'Passengers=5\n' +
    'SizeLimit=15\n' +
    'ExtraPower=100\n' +
    'Drainable=yes\n' +
    '[GAPOWR]\n' +
    'Name=Allied Power Plant\n' +
    'Strength=750\n' +
    'Power=200\n' +
    'TogglePower=no\n' +
    'Drainable=yes\n' +
    '[GAWEAP]\n' +
    'Name=Allied War Factory\n' +
    'Strength=1000\n' +
    'Power=-25\n' +
    '[E1]\n' +
    'Name=GI\n' +
    'Strength=125\n' +
    'Occupier=yes ; I can Occupy UC buildings\n' +
    '[E2]\n' +
    'Name=Conscript\n' +
    'Strength=125\n' +
    'Occupier=yes ; I can Occupy UC buildings\n' +
    '[DNOB]\n' +
    'Name=Animal Bront\n' +
    'Strength=200\n' +
    'Size=30\n',
);

let nextRulesIndex = 0;

function rulesFor(section: string, type: ObjectType = ObjectType.Building): TechnoRules {
    return new TechnoRules(type, RULES.getSection(section), nextRulesIndex++, {});
}

function house(name: string) {
    return {
        name,
        isNeutral: false,
        powerTrait: undefined as any,
        addOwnedObject: () => {},
        removeOwnedObject: () => {},
        addUnitsLost: () => {},
    };
}

const noopWorld: any = {
    traits: { filter: () => [] },
    events: { dispatch: () => undefined },
};

/**
 * A reactor as PowerTrait sees it: rules, health and an AbsorbTrait holding N
 * passengers. `hitPoints` drives GetHealthRatio.
 */
function reactor(section: string, passengers: number, hitPoints?: number, extra: any = {}) {
    const rules = rulesFor(section);
    const building: any = {
        name: section,
        owner: undefined,
        isDestroyed: false,
        rules,
        isBuilding: () => true,
        isInfantry: () => false,
        isVehicle: () => false,
        ...extra,
    };
    building.healthTrait = new HealthTrait(rules.strength, building, 0.5, 0.25);
    if (hitPoints !== undefined) {
        building.healthTrait.setHitPoints(hitPoints);
    }
    building.absorbTrait = new AbsorbTrait(building);
    for (let i = 0; i < passengers; i++) {
        building.absorbTrait.store({ name: 'E1' });
    }
    return building;
}

/** The output a house ends up with for one freshly added building. */
function outputOf(building: any): number {
    const owner = house('Yuri');
    owner.powerTrait = new PowerTrait(owner);
    owner.powerTrait.updateFrom(building, 'add', noopWorld);
    return owner.powerTrait.debugGetState().power;
}

describe('AC-1: the Bio Reactor is data, not a name', () => {
    test('the verbatim [YAPOWR] keys parse', () => {
        const yapowr = rulesFor('YAPOWR');
        expect(yapowr.infantryAbsorb).toBe(true);
        expect(yapowr.unitAbsorb).toBe(false);
        expect(yapowr.extraPower).toBe(100);
        expect(yapowr.passengers).toBe(5);
        expect(yapowr.sizeLimit).toBe(15);
        expect(yapowr.power).toBe(150);
        expect(yapowr.drainable).toBe(true);
        // The two occupancy keys retail's rulesmd has commented out. The engine
        // used to force them on by name; nothing does now.
        expect(yapowr.canBeOccupied).toBe(false);
        expect(yapowr.maxNumberOccupants).toBe(0);
    });

    test('a plain power plant gets the defaults', () => {
        const gapowr = rulesFor('GAPOWR');
        expect(gapowr.infantryAbsorb).toBe(false);
        expect(gapowr.unitAbsorb).toBe(false);
        expect(gapowr.extraPower).toBe(0);
        expect(gapowr.passengers).toBe(0);
        expect(gapowr.sizeLimit).toBe(0);
        expect(gapowr.canBeOccupied).toBe(false);
    });

    test('a renamed reactor gets the same capacity and the same power', () => {
        const clone = rulesFor('XXPOWR');
        expect(clone.name).not.toBe('YAPOWR');
        expect(clone.infantryAbsorb).toBe(true);
        expect(clone.passengers).toBe(5);
        expect(clone.sizeLimit).toBe(15);
        expect(clone.extraPower).toBe(100);
        // Same shape, same output: 150 + 3 x 100 at full health.
        expect(outputOf(reactor('XXPOWR', 3))).toBe(450);
        expect(outputOf(reactor('YAPOWR', 3))).toBe(450);
        expect(canAbsorb(infantry('E1', house('Yuri')), reactor('XXPOWR', 0))).toBe(true);
    });
});

function infantry(section: string, owner: any, extra: any = {}) {
    const rules = rulesFor(section, ObjectType.Infantry);
    const unit: any = {
        name: section,
        owner,
        rules,
        isDestroyed: false,
        isBuilding: () => false,
        isInfantry: () => true,
        isVehicle: () => false,
        ...extra,
    };
    unit.healthTrait = unit.healthTrait ?? new HealthTrait(rules.strength, unit, 0.5, 0.25);
    return unit;
}

describe('AC-2: trunc(healthRatio x (Power + N x ExtraPower))', () => {
    test('at full health the bonus is a flat +ExtraPower per passenger', () => {
        // 700/700 strength, Power=150, ExtraPower=100.
        expect([0, 1, 2, 3, 4, 5].map(n => outputOf(reactor('YAPOWR', n))))
            .toEqual([150, 250, 350, 450, 550, 650]);
    });

    test('at half health the passengers are scaled too, not added on top', () => {
        // The old engine gave ceil(150 x 50/100) + 3 x 100 = 375 here.
        expect(outputOf(reactor('YAPOWR', 3, 350))).toBe(225);
        expect([0, 1, 2, 3, 4, 5].map(n => outputOf(reactor('YAPOWR', n, 350))))
            .toEqual([75, 125, 175, 225, 275, 325]);
    });

    test('the single product truncates, where the old engine rounded up', () => {
        // 231/700 = 33 %. Full sum 650 -> 214.5, and retail's _ftol truncates.
        expect(outputOf(reactor('YAPOWR', 5, 231))).toBe(214);
        // 350 -> 115.5 with two men aboard.
        expect(outputOf(reactor('YAPOWR', 2, 231))).toBe(115);
    });

    test('a plain power plant is unaffected by the absorb term', () => {
        expect(outputOf(reactor('GAPOWR', 0))).toBe(200);
        expect(outputOf(reactor('GAPOWR', 0, 375))).toBe(100);
    });

    test('taking a man aboard and letting him out moves the house total', () => {
        const owner = house('Yuri');
        owner.powerTrait = new PowerTrait(owner);
        const building = reactor('YAPOWR', 0);
        owner.powerTrait.updateFrom(building, 'add', noopWorld);
        expect(owner.powerTrait.debugGetState().power).toBe(150);

        building.absorbTrait.store({ name: 'E1' });
        owner.powerTrait.updateFrom(building, 'update', noopWorld);
        expect(owner.powerTrait.debugGetState().power).toBe(250);

        owner.powerTrait.updateFrom(building, 'remove', noopWorld);
        expect(owner.powerTrait.debugGetState().power).toBe(0);
    });
});

describe('AC-3: no power, no output and no drain', () => {
    test('a powered-down reactor produces nothing, and produces again when switched back on', () => {
        const owner = house('Yuri');
        owner.powerTrait = new PowerTrait(owner);
        const building = reactor('YAPOWR', 3);
        building.poweredTrait = new PoweredTrait(building);
        owner.powerTrait.updateFrom(building, 'add', noopWorld);
        expect(owner.powerTrait.debugGetState().power).toBe(450);

        building.poweredTrait.setTurnedOn(false);
        owner.powerTrait.updateFrom(building, 'update', noopWorld);
        expect(owner.powerTrait.debugGetState().power).toBe(0);

        building.poweredTrait.setTurnedOn(true);
        owner.powerTrait.updateFrom(building, 'update', noopWorld);
        expect(owner.powerTrait.debugGetState().power).toBe(450);
    });

    test('a powered-down consumer drains nothing either', () => {
        // GetPowerDrain @0x44E880 gates on the same HasPower the output does.
        const owner = house('Allies');
        owner.powerTrait = new PowerTrait(owner);
        const factory = reactor('GAWEAP', 0);
        factory.poweredTrait = new PoweredTrait(factory);
        owner.powerTrait.updateFrom(factory, 'add', noopWorld);
        expect(owner.powerTrait.debugGetState().drain).toBe(25);

        factory.poweredTrait.setTurnedOn(false);
        owner.powerTrait.updateFrom(factory, 'update', noopWorld);
        expect(owner.powerTrait.debugGetState().drain).toBe(0);

        factory.poweredTrait.setTurnedOn(true);
        owner.powerTrait.updateFrom(factory, 'update', noopWorld);
        expect(owner.powerTrait.debugGetState().drain).toBe(25);
    });

    test('the drain has no health scaling: a wrecked War Factory still drains 25', () => {
        const owner = house('Allies');
        owner.powerTrait = new PowerTrait(owner);
        owner.powerTrait.updateFrom(reactor('GAWEAP', 0, 100), 'add', noopWorld);
        expect(owner.powerTrait.debugGetState().drain).toBe(25);
    });
});

describe('AC-4: the entry gate', () => {
    const owner = house('Yuri');

    test('an ordinary friendly infantryman is taken aboard', () => {
        expect(canAbsorb(infantry('E1', owner), reactor('YAPOWR', 0))).toBe(true);
        expect(canAbsorb(infantry('E2', owner), reactor('YAPOWR', 4))).toBe(true);
    });

    test('a full reactor refuses: NumPassengers + 1 <= Passengers', () => {
        expect(canAbsorb(infantry('E1', owner), reactor('YAPOWR', 5))).toBe(false);
    });

    test('an oversized entrant refuses: Size <= SizeLimit', () => {
        const bront = infantry('DNOB', owner);
        expect(bront.rules.size).toBe(30);
        expect(rulesFor('YAPOWR').sizeLimit).toBe(15);
        expect(canAbsorb(bront, reactor('YAPOWR', 0))).toBe(false);
    });

    test('a building with neither absorb flag refuses everything', () => {
        const plant = reactor('GAPOWR', 0);
        plant.absorbTrait = undefined;
        expect(canAbsorb(infantry('E1', owner), plant)).toBe(false);
    });

    test('UnitAbsorb=no refuses a vehicle even though InfantryAbsorb=yes', () => {
        const tank = { ...infantry('E1', owner), isInfantry: () => false, isVehicle: () => true };
        expect(rulesFor('YAPOWR').unitAbsorb).toBe(false);
        expect(canAbsorb(tank, reactor('YAPOWR', 0))).toBe(false);
    });

    test('an unpowered reactor refuses new entrants', () => {
        const building = reactor('YAPOWR', 0);
        building.poweredTrait = new PoweredTrait(building);
        expect(canAbsorb(infantry('E1', owner), building)).toBe(true);
        building.poweredTrait.setTurnedOn(false);
        expect(canAbsorb(infantry('E1', owner), building)).toBe(false);
    });

    test('a mind-controller holding live slaves is refused', () => {
        const yuri = infantry('E1', owner, { mindControllerTrait: { isActive: () => true } });
        const idle = infantry('E1', owner, { mindControllerTrait: { isActive: () => false } });
        expect(canAbsorb(yuri, reactor('YAPOWR', 0))).toBe(false);
        expect(canAbsorb(idle, reactor('YAPOWR', 0))).toBe(true);
    });

    test('a destroyed reactor refuses', () => {
        const wreck = reactor('YAPOWR', 0);
        wreck.isDestroyed = true;
        expect(canAbsorb(infantry('E1', owner), wreck)).toBe(false);
    });
});

function fakeTile(rx: number, ry: number) {
    return { rx, ry, z: 0, rampType: 0 };
}

/**
 * Enough of the map/selection wiring for Game's spawn, limbo, unspawn and
 * destroy paths, with the reactor spawned so those run their real course.
 */
function scenario() {
    const tiles = {
        getByMapCoords: (rx: number, ry: number) => fakeTile(rx, ry),
        getPlaceholderTile: (rx: number, ry: number) => fakeTile(rx, ry),
    };
    const map: any = {
        tiles,
        mapBounds: { isWithinBounds: () => true },
        terrain: { getPassableSpeed: () => 1, findObstacles: () => [] },
        tileOccupation: {
            getBridgeOnTile: () => undefined,
            occupyTileRange: () => {},
            unoccupyTileRange: () => {},
        },
        tileOcclusion: { addOccluder: () => {}, removeOccluder: () => {} },
        technosByTile: { add: () => {}, remove: () => {} },
    };
    const unitSelection: any = {
        cleanupUnit: () => {},
        getOrCreateSelectionModel: () => ({ getControlGroupNumber: () => undefined }),
        addToSelection: () => {},
        addUnitsToGroup: () => {},
    };
    const world = new World();
    const game = new Game(
        world, map, { general: {} }, {}, undefined, 'test', 0,
        { gameSpeed: 3 }, undefined, [], unitSelection, undefined, 1, undefined, undefined,
    );

    const owner = house('Yuri');
    owner.powerTrait = new PowerTrait(owner);

    let nextId = 1;
    const makeMan = (section: string, hitPoints: number, veteranLevel: VeteranLevel) => {
        const rules = rulesFor(section, ObjectType.Infantry);
        const man: any = {
            id: nextId++, name: section, owner,
            isDestroyed: false, isSpawned: false,
            limboData: undefined,
            rules: { ...rules, speedType: SpeedType.Foot },
            art: { canHideThings: false },
            cachedTraits: { tick: [] },
            traits: new Traits(),
            position: new ObjectPosition(tiles as any, map.tileOccupation),
            veteranTrait: { getVeteranLevel: () => veteranLevel },
            isTechno: () => true, isBuilding: () => false,
            isInfantry: () => true, isVehicle: () => false,
            isProjectile: () => false, isDebris: () => false,
            onSpawn(this: any) { this.isSpawned = true; },
            onUnspawn(this: any) { this.isSpawned = false; },
            onDestroy: () => {},
            dispose: () => {},
            unitOrderTrait: { addTask: () => {} },
            get tile() { return this.position.tile; },
        };
        man.healthTrait = new HealthTrait(rules.strength, man, 0.5, 0.25);
        man.healthTrait.setHitPoints(hitPoints);
        man.position.tile = fakeTile(9, 9);
        game.spawnObject(man, fakeTile(9, 9));
        return man;
    };

    const rules = rulesFor('YAPOWR');
    const building: any = {
        id: 100, name: 'YAPOWR', owner,
        isDestroyed: false, isSpawned: false,
        rules,
        art: {
            foundation: { width: 2, height: 2 },
            foundationCenter: { x: 1, y: 1 },
            canHideThings: false,
        },
        cachedTraits: { tick: [] },
        traits: new Traits(),
        position: new ObjectPosition(tiles as any, map.tileOccupation),
        isTechno: () => true, isBuilding: () => true,
        isInfantry: () => false, isVehicle: () => false,
        isProjectile: () => false, isDebris: () => false,
        addTrait(this: any, trait: any) { this.traits.add(trait); },
        onSpawn(this: any) { this.isSpawned = true; },
        onUnspawn(this: any, data: any) {
            this.isSpawned = false;
            this.traits.filter(NotifyUnspawn).forEach((trait: any) => trait[NotifyUnspawn.onUnspawn](this, data));
        },
        onDestroy(this: any, data: any, type: any, reason: any) {
            this.traits.filter(NotifyDestroy).forEach((trait: any) => trait[NotifyDestroy.onDestroy](this, data, type, reason));
        },
        dispose: () => {},
        getFoundation() { return this.art.foundation; },
        get tile() { return this.position.tile; },
    };
    building.healthTrait = new HealthTrait(rules.strength, building, 0.5, 0.25);
    building.absorbTrait = new AbsorbTrait(building);
    building.traits.add(building.absorbTrait);
    game.spawnObject(building, fakeTile(4, 4));
    owner.powerTrait.updateFrom(building, 'add', game);

    return { game, world, owner, building, makeMan };
}

describe('AC-5: every ending hands the men back alive', () => {
    const cases: [string, (game: any, building: any) => void][] = [
        ['deployed', (game, building) => building.absorbTrait.release(game)],
        ['sold', (game, building) => game.unspawnObject(building)],
        ['destroyed', (game, building) => game.destroyObject(building, undefined, true)],
    ];

    for (const [label, ending] of cases) {
        test(`${label}: the absorbed man comes back with his owner, health and veterancy`, () => {
            const s = scenario();
            const man = s.makeMan('E2', 60, VeteranLevel.Elite);
            new AbsorbIntoBuildingTask(s.game, s.building).onEnter(man);

            expect(s.building.absorbTrait.getPassengerCount()).toBe(1);
            expect(man.isSpawned).toBe(false);
            expect(s.owner.powerTrait.debugGetState().power).toBe(250);

            ending(s.game, s.building);

            expect(s.building.absorbTrait.getPassengerCount()).toBe(0);
            expect(man.isDestroyed).toBe(false);
            expect(man.isSpawned).toBe(true);
            expect(man.limboData).toBeUndefined();
            expect(s.world.hasObjectId(man.id)).toBe(true);
            expect(man.owner).toBe(s.owner);
            expect(man.healthTrait.getHitPoints()).toBe(60);
            expect(man.veteranTrait.getVeteranLevel()).toBe(VeteranLevel.Elite);
        });
    }

    test('deploying an occupied reactor drops the house back to the base output', () => {
        const s = scenario();
        for (let i = 0; i < 5; i++) {
            new AbsorbIntoBuildingTask(s.game, s.building).onEnter(s.makeMan('E1', 125, VeteranLevel.None));
        }
        expect(s.owner.powerTrait.debugGetState().power).toBe(650);

        s.building.absorbTrait.release(s.game);
        expect(s.owner.powerTrait.debugGetState().power).toBe(150);
        expect(s.building.absorbTrait.getPassengerCount()).toBe(0);
    });

    test('a full reactor refuses a sixth man and accepts again once emptied', () => {
        const s = scenario();
        for (let i = 0; i < 5; i++) {
            new AbsorbIntoBuildingTask(s.game, s.building).onEnter(s.makeMan('E1', 125, VeteranLevel.None));
        }
        const sixth = s.makeMan('E1', 125, VeteranLevel.None);
        expect(canAbsorb(sixth, s.building)).toBe(false);

        s.building.absorbTrait.release(s.game);
        expect(canAbsorb(sixth, s.building)).toBe(true);
    });
});

// Task yr-drain-house-power-output: the blackout arm of HouseClass::UpdatePower
// @0x508C30 stays a check of its own, independent of the output/drain
// comparison the drain arm now drives.

describe('AC-7: a blackout forces Low whatever the output and drain are', () => {
    test('a comfortable power surplus still reads Low while blacked out', () => {
        const owner = house('Yuri');
        owner.powerTrait = new PowerTrait(owner);
        owner.powerTrait.updateFrom(reactor('GAPOWR', 0), 'add', noopWorld);
        expect(owner.powerTrait.isLowPower()).toBe(false);
        owner.powerTrait.setBlackoutFor(60, noopWorld);
        expect(owner.powerTrait.isLowPower()).toBe(true);
    });

    test('a house with no producers at all still reads Low while blacked out', () => {
        const owner = house('Allies');
        owner.powerTrait = new PowerTrait(owner);
        expect(owner.powerTrait.isLowPower()).toBe(false);
        owner.powerTrait.setBlackoutFor(60, noopWorld);
        expect(owner.powerTrait.isLowPower()).toBe(true);
    });
});

describe('AC-6: absorbed men are not garrison occupants', () => {
    test('the reactor gets an AbsorbTrait and no GarrisonTrait, and stays unarmed', () => {
        const s = scenario();
        new AbsorbIntoBuildingTask(s.game, s.building).onEnter(s.makeMan('E1', 125, VeteranLevel.None));

        expect(s.building.garrisonTrait).toBeUndefined();
        expect(s.building.armedTrait).toBeUndefined();
        expect(s.building.attackTrait).toBeUndefined();
        expect(s.building.absorbTrait.getPassengerCount()).toBe(1);
    });

    test('no section name survives in the rules parser', () => {
        // The engine used to read `this.name === "YAPOWR"`; nothing about a
        // building's identity may reach its occupancy or power any more.
        const yapowr = rulesFor('YAPOWR');
        const clone = rulesFor('XXPOWR');
        expect(yapowr.canBeOccupied).toBe(clone.canBeOccupied);
        expect(yapowr.maxNumberOccupants).toBe(clone.maxNumberOccupants);
        expect(yapowr.infantryAbsorb).toBe(clone.infantryAbsorb);
        expect(yapowr.extraPower).toBe(clone.extraPower);
    });
});
