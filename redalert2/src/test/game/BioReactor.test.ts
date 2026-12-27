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
import { C4ChargeTrait } from '@/game/gameobject/trait/C4ChargeTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { NotifyTargetDestroy } from '@/game/trait/interface/NotifyTargetDestroy';
import { AbsorbTrait } from '@/game/gameobject/trait/AbsorbTrait';
import { ObjectPosition } from '@/game/gameobject/ObjectPosition';
import { NotifyDestroy } from '@/game/gameobject/trait/interface/NotifyDestroy';
import { NotifyUnspawn } from '@/game/gameobject/trait/interface/NotifyUnspawn';
import { canAbsorb, AbsorbIntoBuildingTask } from '@/game/gameobject/task/AbsorbIntoBuildingTask';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';
import { VeteranTrait } from '@/game/gameobject/trait/VeteranTrait';
import { BuildStatus } from '@/game/gameobject/BuildStatus';
import { Building } from '@/game/gameobject/Building';
import { TurnOnOffBuildingExecutor } from '@/game/trigger/executor/TurnOnOffBuildingExecutor';
import { OccupyOrder } from '@/game/order/OccupyOrder';
import { PointerType } from '@/engine/type/PointerType';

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
 *
 * [NAPOWR] (Tesla Reactor) and [CAPOWR] (Tech Power Plant, NeedsEngineer=yes)
 * are verbatim. [XXBATT] (Power=0) and [XXSINK] (Power=-150) are NOT retail:
 * absorbers whose own Power term is not positive, for AC-9 - retail tests the
 * whole sum, passengers included, against 0 (@0x44E7B0:34).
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
    '[NAPOWR]\n' +
    'Name=Soviet Tesla Reactor\n' +
    'Strength=750\n' +
    'Power=150\n' +
    'TogglePower=no\n' +
    '[CAPOWR]\n' +
    'Name=Tech Power Plant\n' +
    'Strength=800\n' +
    'Capturable=yes\n' +
    'NeedsEngineer=yes\n' +
    'Power=200\n' +
    '[XXBATT]\n' +
    'Name=Zero-Power Battery\n' +
    'Strength=700\n' +
    'Power=0\n' +
    'InfantryAbsorb=yes\n' +
    'Passengers=5\n' +
    'SizeLimit=15\n' +
    'ExtraPower=100\n' +
    '[XXSINK]\n' +
    'Name=Consuming Battery\n' +
    'Strength=700\n' +
    'Power=-150\n' +
    'InfantryAbsorb=yes\n' +
    'Passengers=5\n' +
    'SizeLimit=15\n' +
    'ExtraPower=100\n' +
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

/**
 * A house as the code under test reads it. `getOwnedObjects` mirrors
 * `Player.getOwnedObjects` (Player.ts:94): limboed objects stay owned and are
 * listed only with `includeLimbo`.
 */
function house(name: string, isNeutral: boolean = false) {
    const owned = new Set<any>();
    const self = {
        name,
        isNeutral,
        isAi: true,
        defeated: false,
        isObserver: false,
        powerTrait: undefined as any,
        owned,
        addOwnedObject: (obj: any) => { owned.add(obj); obj.owner = self; },
        removeOwnedObject: (obj: any) => { owned.delete(obj); },
        getOwnedObjects: (includeLimbo: boolean = false) =>
            [...owned].filter((obj: any) => includeLimbo || !obj.limboData),
        hasOwnedObject: (predicate: (obj: any) => boolean, includeLimbo: boolean = false, type?: any) =>
            [...owned].some((obj: any) => (type === undefined || obj.type === type) && (includeLimbo || !obj.limboData) && predicate(obj)),
        addUnitsLost: () => {},
        addUnitsKilled: () => {},
        isCombatant: () => !isNeutral,
    };
    return self;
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

// Retail @0x44E7B0:35-36 multiplies the health RATIO (@0x5F5C60:11,
// Strength / Type->Strength) by the sum and chops it (_ftol @0x7C5F00). The
// match runs the x87 under control word 0xE7F (53-bit, rounding toward zero,
// [[hypothesis-fpu-chop-mode]]), so the division lands below an inexact ratio
// and the product stays below an exact integer: these points, whose exact
// products are integers, come out one lower than round-to-nearest gives.
describe('AC-8: trunc((hp / maxHp) x sum) under x87 chop', () => {
    test('a 700-HP Bio Reactor at 18 hp with two men gives 8: 18/700 x 350 is 9 exactly, chop lands below', () => {
        expect(outputOf(reactor('YAPOWR', 2, 18))).toBe(8);
        expect(outputOf(reactor('YAPOWR', 2, 34))).toBe(16);
    });

    test('a plain Tesla Reactor at 125/750 hp gives 24: 1/6 x 150 is 25 exactly, chop lands below', () => {
        // No absorb term is involved: the formula is the shared one of every
        // power plant.
        expect(outputOf(reactor('NAPOWR', 0, 125))).toBe(24);
    });
});

describe('AC-9: the zero test is on the whole sum, passengers included', () => {
    test('Power=0 with ExtraPower=100 and two men aboard outputs 200', () => {
        expect(outputOf(reactor('XXBATT', 0))).toBe(0);
        expect(outputOf(reactor('XXBATT', 2))).toBe(200);
    });

    test('a negative Power term is offset by the passengers, and drains in full', () => {
        const owner = house('Yuri');
        owner.powerTrait = new PowerTrait(owner);
        const sink = reactor('XXSINK', 1);
        owner.powerTrait.updateFrom(sink, 'add', noopWorld);
        // -150 + 100 = -50: no output. GetPowerDrain @0x44E880 has no absorb term.
        expect(owner.powerTrait.debugGetState()).toMatchObject({ power: 0, drain: 150 });
        sink.absorbTrait.store({ name: 'E1' });
        owner.powerTrait.updateFrom(sink, 'update', noopWorld);
        // -150 + 200 = 50 > 0: the sum is output, the drain is unchanged.
        expect(owner.powerTrait.debugGetState()).toMatchObject({ power: 50, drain: 150 });
    });

    test('a man entering a Power=0 absorber moves the house total', () => {
        const owner = house('Yuri');
        owner.powerTrait = new PowerTrait(owner);
        const battery = reactor('XXBATT', 0);
        battery.owner = owner;
        owner.powerTrait.updateFrom(battery, 'add', noopWorld);
        const game: any = {
            ...noopWorld,
            limboObject: (obj: any, data: any) => { obj.limboData = data; },
            getUnitSelection: () => ({
                getOrCreateSelectionModel: () => ({ getControlGroupNumber: () => undefined }),
            }),
        };
        new AbsorbIntoBuildingTask(game, battery).onEnter(infantry('E1', owner));
        expect(owner.powerTrait.debugGetState().power).toBe(100);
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

describe('AC-10: the door re-checks what the order checked once', () => {
    const owner = house('Yuri');
    const enemy = house('Allies');
    /** Game.areFriendly (Game.ts:145) with no alliance between the two houses. */
    const game: any = { areFriendly: (a: any, b: any) => a.owner === b.owner };
    const door = (building: any) => new AbsorbIntoBuildingTask(game, building);

    test('a warped-out reactor refuses', () => {
        let warped = false;
        const building = reactor('YAPOWR', 0, undefined, {
            owner, warpedOutTrait: { isActive: () => warped },
        });
        expect(door(building).isAllowed(infantry('E1', owner))).toBe(true);
        warped = true;
        expect(() => door(building).isAllowed(infantry('E1', owner))).not.toThrow();
        expect(door(building).isAllowed(infantry('E1', owner))).toBe(false);
        expect(canAbsorb(infantry('E1', owner), building)).toBe(false);
    });

    test('a reactor that is no longer friendly refuses', () => {
        // The order was issued while the two were allied; the reactor has
        // since changed hands (or the alliance broke) while the man walked.
        const building = reactor('YAPOWR', 0, undefined, { owner });
        expect(door(building).isAllowed(infantry('E1', owner))).toBe(true);
        building.owner = enemy;
        expect(() => door(building).isAllowed(infantry('E1', owner))).not.toThrow();
        expect(door(building).isAllowed(infantry('E1', owner))).toBe(false);
    });

    test('a reactor being sold or still under construction refuses', () => {
        // Retail @0x43C2D0:184-191: Mission_Construction (0x12) and
        // Mission_Selling (0x13) both answer negative.
        const building = reactor('YAPOWR', 0, undefined, { owner, buildStatus: BuildStatus.Ready });
        expect(door(building).isAllowed(infantry('E1', owner))).toBe(true);
        building.buildStatus = BuildStatus.BuildDown;
        expect(() => door(building).isAllowed(infantry('E1', owner))).not.toThrow();
        expect(door(building).isAllowed(infantry('E1', owner))).toBe(false);
        building.buildStatus = BuildStatus.BuildUp;
        expect(door(building).isAllowed(infantry('E1', owner))).toBe(false);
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
        isWithinBounds: () => true,
        terrain: { getPassableSpeed: () => 1, findObstacles: () => [] },
        tileOccupation: {
            getBridgeOnTile: () => undefined,
            occupyTileRange: () => {},
            unoccupyTileRange: () => {},
            // Every man stands at the reactor's door (EnterBuildingTask.onTick).
            isTileOccupiedBy: () => true,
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

    // The reactor's owner, an ally of his whose men can be absorbed, and the
    // civilian house a defeated house's passengers pass to.
    const owner = house('Yuri');
    owner.powerTrait = new PowerTrait(owner);
    const ally = house('Yuri-ally');
    ally.powerTrait = new PowerTrait(ally);
    const civilian = house('Civilian', true);
    const alliances: any = {
        areAllied: (a: any, b: any) =>
            (a === owner && b === ally) || (a === ally && b === owner),
        getHostilePlayers: () => [],
    };
    // getAll: the defeat walk reads the objects of every house.
    const playerList: any = { getCivilian: () => civilian, getAll: () => [owner, ally, civilian] };

    const world = new World();
    const game = new Game(
        world, map, { general: {} }, {}, undefined, 'test', 0,
        { gameSpeed: 3 }, undefined, playerList, unitSelection, alliances, 1, undefined, undefined,
    );
    // changeObjectOwner scores the object's purchase value for the new owner (5.5cx); init() is not run.
    (game as any).sellTrait = { computePurchaseValue: (rules: any) => rules.cost ?? 0 };

    let nextId = 1;
    const makeMan = (section: string, hitPoints: number, veteranLevel: VeteranLevel, manOwner: any = owner) => {
        const rules = rulesFor(section, ObjectType.Infantry);
        const man: any = {
            id: nextId++, name: section, owner: undefined, type: ObjectType.Infantry,
            isDestroyed: false, isSpawned: false,
            limboData: undefined,
            rules: { ...rules, speedType: SpeedType.Foot },
            art: { canHideThings: false },
            cachedTraits: { tick: [] },
            traits: new Traits(),
            position: new ObjectPosition(tiles as any, map.tileOccupation),
            moveTrait: { isDisabled: () => false },
            isTechno: () => true, isBuilding: () => false,
            isInfantry: () => true, isVehicle: () => false,
            isProjectile: () => false, isDebris: () => false,
            onSpawn(this: any) { this.isSpawned = true; },
            onUnspawn(this: any) { this.isSpawned = false; },
            onDestroy: () => {},
            onOwnerChange: () => {},
            dispose: () => {},
            unitOrderTrait: { addTask: () => {}, getTasks: () => [], clearOrders: () => {}, cancelAllTasks: () => {} },
            get tile() { return this.position.tile; },
        };
        manOwner.addOwnedObject(man);
        // A live VeteranTrait as ObjectFactory builds one. The rules excerpt
        // carries no Cost, so the threshold is 1 XP and N XP promote N ranks.
        man.veteranTrait = new VeteranTrait(man, veteranRules);
        man.traits.add(man.veteranTrait);
        man.veteranTrait.setRelativeXP(veteranLevel);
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
        buildStatus: BuildStatus.Ready,
        warpedOut: false,
        warpedOutTrait: { isActive: () => building.warpedOut },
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

    return { game, world, owner, ally, civilian, building, makeMan };
}

const veteranRules: any = {
    veteranRatio: 3,
    veteranCap: VeteranLevel.Elite,
    veteranSpeed: 1,
    veteranArmor: 1,
    veteranCombat: 1,
    veteranROF: 1,
    veteranSight: 1,
};

describe('SPEC-BIOR-39: C4 on a loaded reactor', () => {
    function chargedReactor() {
        const s = scenario();
        const men = [s.owner, s.ally].map(owner => {
            const man = s.makeMan('E2', 60, VeteranLevel.None, owner);
            new AbsorbIntoBuildingTask(s.game, s.building).onEnter(man);
            return man;
        });
        const player = house('Allies');
        const attacker = { player, obj: { owner: player, traits: new Traits() } };
        const charge = new C4ChargeTrait();
        charge.setCharge(1, attacker);
        function detonate(protectedByCurtain = false) {
            s.building.invulnerableTrait = { isActive: () => protectedByCurtain };
            charge[NotifyTick.onTick](s.building, s.game);
            expect(charge.hasCharge()).toBe(false);
        }
        return { ...s, men, attacker, detonate };
    }

    test('AC-1: C4 kills all passengers without putting them on the map', () => {
        const s = chargedReactor();
        for (const man of s.men) man.onSpawn = () => { throw new Error('Passenger escaped'); };
        s.detonate();
        expect(s.building.isDestroyed).toBe(true);
        expect(s.building.absorbTrait.getPassengerCount()).toBe(0);
        for (const man of s.men) {
            expect(man.isDestroyed).toBe(true);
            expect(s.world.hasObjectId(man.id)).toBe(false);
        }
    });

    test('AC-2: the planter receives the same credit as for an ordinary infantry kill', () => {
        const s = chargedReactor();
        const victims: number[] = [];
        s.attacker.obj.traits.add({
            [NotifyTargetDestroy.onDestroy](_killer: any, victim: any) {
                if (victim.isInfantry()) victims.push(victim.id);
            },
        });
        const ordinary = s.makeMan('E2', 60, VeteranLevel.None);
        s.game.destroyObject(ordinary, s.attacker);
        expect(victims).toEqual([ordinary.id]);
        s.detonate();
        expect(victims).toEqual([ordinary.id, ...s.men.map(man => man.id)]);
    });

    test('AC-1: a passenger whose own bomb finishes the reactor does not break the tick', () => {
        const s = chargedReactor();
        // Crazy Ivan's bomb on a passenger goes off as he dies, on a foundation cell.
        s.men[0].onDestroy = () => s.game.destroyObject(s.building, s.attacker, true);
        expect(() => s.detonate()).not.toThrow();
        expect([s.building, ...s.men].map(o => o.isDestroyed)).toEqual([true, true, true]);
    });

    test('AC-5: the Iron Curtain leaves the passengers inside when C4 expires', () => {
        const s = chargedReactor();
        s.detonate(true);
        expect(s.building.isDestroyed).toBe(false);
        expect(s.building.absorbTrait.units).toEqual(s.men);
        for (const man of s.men) {
            expect(man.isDestroyed).toBe(false);
            expect(man.isSpawned).toBe(false);
        }
    });
});

describe('AC-5: deploy, sale and ordinary destruction release the men alive', () => {
    const cases: [string, (game: any, building: any) => void][] = [
        ['deployed', (game, building) => building.absorbTrait.release(game)],
        ['AC-4 sold', (game, building) => game.unspawnObject(building)],
        ['AC-3 destroyed by ordinary damage', (game, building) => game.destroyObject(building)],
    ];

    for (const [label, ending] of cases) {
        test(`${label}: the absorbed man comes back with his owner, health and veterancy`, () => {
            const s = scenario();
            // An allied man, not the reactor owner's own, and a real Elite
            // rank: a release that reset either would be visible.
            const man = s.makeMan('E2', 60, VeteranLevel.Elite, s.ally);
            expect(man.owner).not.toBe(s.building.owner);
            expect(man.veteranTrait.isElite()).toBe(true);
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
            expect(man.owner).toBe(s.ally);
            expect(man.healthTrait.getHitPoints()).toBe(60);
            expect(man.veteranTrait.isElite()).toBe(true);
            expect(man.veteranTrait.veteranLevel).toBe(VeteranLevel.Elite);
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
    test('the real Building factory gives [YAPOWR] an AbsorbTrait and no GarrisonTrait', () => {
        const s = scenario();
        // The game rules a GarrisonTrait would be built from, so a factory that
        // still made the reactor a garrison would return one, not throw.
        const gameRules = { audioVisual: { conditionRed: 0.25 }, combatDamage: {} };
        const building: any = Building.factory('YAPOWR', rulesFor('YAPOWR'), gameRules, {}, undefined, undefined);
        building.owner = s.owner;
        building.healthTrait = new HealthTrait(building.rules.strength, building, 0.5, 0.25);
        s.owner.powerTrait.updateFrom(building, 'add', s.game);

        expect(building.absorbTrait).toBeInstanceOf(AbsorbTrait);
        expect(building.traits.find(AbsorbTrait)).toBe(building.absorbTrait);
        expect(building.garrisonTrait).toBeUndefined();

        new AbsorbIntoBuildingTask(s.game, building).onEnter(s.makeMan('E1', 125, VeteranLevel.None));

        expect(building.absorbTrait.getPassengerCount()).toBe(1);
        // The occupant count every engine reader takes (AttackTrait.ts:586,
        // GameApi.ts:256), and the occupy weapon it would arm.
        expect(building.garrisonTrait?.units.length ?? 0).toBe(0);
        expect(building.armedTrait).toBeUndefined();
        expect(building.attackTrait).toBeUndefined();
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

describe('AC-10: a reactor warped out while the man walks to it', () => {
    test('the man is refused at the door and the house power is not touched', () => {
        const s = scenario();
        const man = s.makeMan('E1', 125, VeteranLevel.None);
        const task = new AbsorbIntoBuildingTask(s.game, s.building);
        // Chrono-warped: the world PowerTrait takes the reactor out of the
        // tally (trait/PowerTrait.ts NotifyWarpChange).
        s.building.warpedOut = true;
        s.owner.powerTrait.updateFrom(s.building, 'remove', s.game);
        expect(s.owner.powerTrait.tracks(s.building)).toBe(false);

        expect(() => task.onTick(man)).not.toThrow();
        expect(man.limboData).toBeUndefined();
        expect(s.building.absorbTrait.getPassengerCount()).toBe(0);
        expect(s.owner.powerTrait.debugGetState().power).toBe(0);
    });

    test('the same walk into a reactor that is still there takes the man in', () => {
        const s = scenario();
        const man = s.makeMan('E1', 125, VeteranLevel.None);
        new AbsorbIntoBuildingTask(s.game, s.building).onTick(man);
        expect(man.limboData).toBeDefined();
        expect(s.owner.powerTrait.debugGetState().power).toBe(250);
    });
});

describe('AC-11: a trigger toggles only a building whose power the house tracks', () => {
    const gameRules = { audioVisual: { conditionRed: 0.25 }, combatDamage: {} };
    /** A real Building with a PoweredTrait: [CAPOWR] gets one off NeedsEngineer=yes. */
    function plant(owner: any, warped: boolean = false) {
        const building: any = Building.factory('CAPOWR', rulesFor('CAPOWR'), gameRules, {}, undefined, undefined);
        building.owner = owner;
        building.healthTrait = new HealthTrait(building.rules.strength, building, 0.5, 0.25);
        building.warpedOutTrait = { isActive: () => warped };
        expect(building.poweredTrait).toBeInstanceOf(PoweredTrait);
        return building;
    }
    const off = new TurnOnOffBuildingExecutor({}, {}, false);
    const on = new TurnOnOffBuildingExecutor({}, {}, true);

    test('a neutral capturable power plant is toggled without a throw', () => {
        // trait/PowerTrait.ts isCapturablePower: never added to its house.
        const neutral = house('Neutral', true);
        neutral.powerTrait = new PowerTrait(neutral);
        const building = plant(neutral);
        expect(() => off.execute(noopWorld, [building])).not.toThrow();
        expect(building.poweredTrait.isTurnedOn()).toBe(false);
        expect(neutral.powerTrait.debugGetState().power).toBe(0);
    });

    test('a warped-out power plant is toggled without a throw', () => {
        const owner = house('Yuri');
        owner.powerTrait = new PowerTrait(owner);
        const building = plant(owner, true);
        expect(() => off.execute(noopWorld, [building])).not.toThrow();
        expect(() => on.execute(noopWorld, [building])).not.toThrow();
        expect(owner.powerTrait.debugGetState().power).toBe(0);
    });

    test('a tracked power plant still moves the house totals', () => {
        const owner = house('Yuri');
        owner.powerTrait = new PowerTrait(owner);
        const building = plant(owner);
        owner.powerTrait.updateFrom(building, 'add', noopWorld);
        expect(owner.powerTrait.debugGetState().power).toBe(200);
        off.execute(noopWorld, [building]);
        expect(owner.powerTrait.debugGetState().power).toBe(0);
        on.execute(noopWorld, [building]);
        expect(owner.powerTrait.debugGetState().power).toBe(200);
    });
});

describe('AC-12: an absorbed man is a passenger to the defeat check', () => {
    test('a house whose only asset sits in an allied reactor is defeated, and the man passes to the civilians', () => {
        const s = scenario();
        const man = s.makeMan('E1', 125, VeteranLevel.None, s.ally);
        // The game lists a building in its owner's set. The scenario only
        // sets the owner field, and the defeat walk finds the reactor that
        // holds the man through the sets.
        s.owner.addOwnedObject(s.building);
        new AbsorbIntoBuildingTask(s.game, s.building).onEnter(man);
        expect(s.ally.getOwnedObjects(true)).toEqual([man]);

        s.game.updateDefeatedPlayers([s.ally]);

        expect(s.ally.defeated).toBe(true);
        expect(man.isDestroyed).toBe(false);
        expect(man.owner).toBe(s.civilian);
        expect(s.civilian.getOwnedObjects(true)).toEqual([man]);
        // Still aboard, and still paying the reactor owner's ExtraPower once.
        expect(s.building.absorbTrait.getPassengerCount()).toBe(1);
        expect(s.owner.powerTrait.debugGetState().power).toBe(250);

        // He comes out in the civilian colours (wiki § Trivia).
        s.building.absorbTrait.release(s.game);
        expect(man.isSpawned).toBe(true);
        expect(man.owner).toBe(s.civilian);
        expect(s.owner.powerTrait.debugGetState().power).toBe(150);
    });
});

// The enter cursor: WorldInteraction.update (WorldInteraction.ts:173) shows
// DefaultActionHandler.getPointerType (:267), which picks the order only when
// `isValid()` holds (:216) and then reads `getPointerType(false)` off it, with
// `isAllowed()` choosing Occupy over NoOccupy. A target for which no order
// is valid shows the move/default cursor, never the enter cursor.
describe('the enter cursor over a Bio Reactor', () => {
    /** What the player sees over `building` for `unit`: the order's own verdict. */
    function cursorOver(s: ReturnType<typeof scenario>, unit: any, building: any = s.building) {
        const order = new OccupyOrder(s.game).set(unit, { obj: building }) as OccupyOrder;
        return { valid: order.isValid(), pointer: order.getPointerType(false) };
    }

    test('a GI of the reactor owner sees the enter cursor', () => {
        const s = scenario();
        const gi = Object.assign(s.makeMan('E1', 125, VeteranLevel.None), { isUnit: () => true });
        expect(cursorOver(s, gi)).toEqual({ valid: true, pointer: PointerType.Occupy });
    });

    test('a GI of an ally sees the enter cursor', () => {
        const s = scenario();
        const gi = Object.assign(s.makeMan('E1', 125, VeteranLevel.None, s.ally), { isUnit: () => true });
        expect(cursorOver(s, gi)).toEqual({ valid: true, pointer: PointerType.Occupy });
    });

    test('a tank gets no enter order: UnitAbsorb=no', () => {
        const s = scenario();
        const tank = Object.assign(s.makeMan('E1', 125, VeteranLevel.None), {
            isUnit: () => true, isInfantry: () => false, isVehicle: () => true,
        });
        tank.rules = { ...tank.rules, naval: false, locomotor: 'Drive' };
        expect(cursorOver(s, tank).valid).toBe(false);
    });

    test('a GI of an enemy gets no enter order', () => {
        const s = scenario();
        const enemy = house('Enemy');
        const gi = Object.assign(s.makeMan('E1', 125, VeteranLevel.None, enemy), { isUnit: () => true });
        expect(cursorOver(s, gi).valid).toBe(false);
    });

    test('a full reactor shows the refusing cursor to a GI', () => {
        const s = scenario();
        for (let i = 0; i < 5; i++) {
            new AbsorbIntoBuildingTask(s.game, s.building).onEnter(s.makeMan('E1', 125, VeteranLevel.None));
        }
        const gi = Object.assign(s.makeMan('E1', 125, VeteranLevel.None), { isUnit: () => true });
        expect(cursorOver(s, gi)).toEqual({ valid: true, pointer: PointerType.NoOccupy });
    });

    test('an unpowered reactor shows the refusing cursor to a GI', () => {
        const s = scenario();
        s.building.poweredTrait = { isTurnedOn: () => false };
        const gi = Object.assign(s.makeMan('E1', 125, VeteranLevel.None), { isUnit: () => true });
        expect(cursorOver(s, gi)).toEqual({ valid: true, pointer: PointerType.NoOccupy });
    });
});
