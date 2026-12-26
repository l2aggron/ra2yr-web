import { describe, expect, test } from 'bun:test';
// Weapon sits in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { Game } from '@/game/Game';
import { World } from '@/game/World';
import { Traits } from '@/game/Traits';
import { IniFile } from '@/data/IniFile';
import { Coords } from '@/game/Coords';
import { ObjectPosition } from '@/game/gameobject/ObjectPosition';
import { ObjectType } from '@/engine/type/ObjectType';
import { SpeedType } from '@/game/type/SpeedType';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { NotifyDestroy } from '@/game/gameobject/trait/interface/NotifyDestroy';
import { NotifyUnspawn } from '@/game/gameobject/trait/interface/NotifyUnspawn';
import { canEnterBunker, EnterBunkerTask } from '@/game/gameobject/task/EnterBunkerTask';
import { TankBunkerTrait } from '@/game/gameobject/trait/TankBunkerTrait';
import { Building } from '@/game/gameobject/Building';

// Task yr-tank-bunker-entry-gate. Retail runs five checks before a vehicle may
// dig in (gate @0x70FB50, the only reader of Bunkerable in the exe) and then
// searches the owning house's bunkers alone; every ending except the tank's own
// death hands the tank back alive.

/**
 * Verbatim excerpts of `kflow/sources/gamemd-decompile/cache/rulesmd.ini` -
 * only the lines the gate reads, section headers unchanged. [HTNK] is the
 * Rhino (the accepted case), [AMCV] the Allied MCV (Bunkerable=no), [TNKD] the
 * Tank Destroyer (turretless), [ROBO] the Robot Tank (SpeedType=Hover), and
 * [E1]/[ORCA]/[GAPOWR] carry no Bunkerable key at all.
 */
const RULES = new IniFile(
    '[HTNK]\n' +
    'Primary=120mm\n' +
    'Turret=yes\n' +
    'Crusher=yes\n' +
    '[AMCV]\n' +
    'DeploysInto=GACNST\n' +
    'Crusher=yes\n' +
    'Bunkerable=no; Units default to yes, others default to no\n' +
    '[TNKD]\n' +
    'Primary=SABOT\n' +
    'Turret=no\n' +
    'Crusher=yes\n' +
    '[ROBO]\n' +
    'Primary=Robogun\n' +
    'Turret=yes\n' +
    'Crusher=yes\n' +
    'SpeedType=Hover\n' +
    '[E1]\n' +
    'Primary=M60\n' +
    'Secondary=Para\n' +
    '[ORCA]\n' +
    'Primary=Maverick\n' +
    '[GAPOWR]\n' +
    'Power=200\n' +
    'Cost=800\n',
);

let nextRulesIndex = 0;

function rulesFor(section: string, type: ObjectType = ObjectType.Vehicle): TechnoRules {
    return new TechnoRules(type, RULES.getSection(section), nextRulesIndex++, {});
}

function house(name: string) {
    return { name, isNeutral: false, removeOwnedObject: () => {}, addUnitsLost: () => {} };
}

/** A bare bunker - enough for the gate, which only reads owner and occupancy. */
function bunker(owner: any) {
    const building: any = { name: 'NATBNK', owner, isDestroyed: false, rules: { bunker: true } };
    building.tankBunkerTrait = new TankBunkerTrait(building);
    return building;
}

describe('AC-3: Bunkerable defaults per type', () => {
    test('a vehicle defaults to yes, infantry / aircraft / buildings to no', () => {
        expect(rulesFor('HTNK').bunkerable).toBe(true);
        expect(rulesFor('E1', ObjectType.Infantry).bunkerable).toBe(false);
        expect(rulesFor('ORCA', ObjectType.Aircraft).bunkerable).toBe(false);
        expect(rulesFor('GAPOWR', ObjectType.Building).bunkerable).toBe(false);
    });

    test('AC-1: an explicit Bunkerable=no on a vehicle wins over the default', () => {
        expect(rulesFor('AMCV').bunkerable).toBe(false);
    });
});

describe('AC-1 / AC-2: the five retail entry conditions', () => {
    const owner = house('Yuri');

    const vehicle = (section: string, extra: any = {}) =>
        ({ name: section, owner, rules: rulesFor(section), ...extra });

    test('an ordinary friendly tank may dig in', () => {
        const rhino = vehicle('HTNK');
        expect(rhino.rules.speedType).not.toBe(SpeedType.Hover);
        expect(canEnterBunker(rhino, bunker(owner))).toBe(true);
    });

    test('AC-1: Bunkerable=no refuses the order (Allied MCV)', () => {
        expect(canEnterBunker(vehicle('AMCV'), bunker(owner))).toBe(false);
    });

    test('AC-2: a turretless vehicle is refused (Tank Destroyer)', () => {
        const tankDestroyer = vehicle('TNKD');
        expect(tankDestroyer.rules.bunkerable).toBe(true);
        expect(tankDestroyer.rules.turret).toBe(false);
        expect(canEnterBunker(tankDestroyer, bunker(owner))).toBe(false);
    });

    test('AC-2: an unarmed vehicle is refused', () => {
        // No stock vehicle isolates this check - every unarmed one is already
        // turretless or Bunkerable=no - so disarm a Rhino the way a mod would.
        const disarmed = { name: 'HTNK', owner, rules: { ...rulesFor('HTNK'), primary: '' } };
        expect(disarmed.rules.bunkerable).toBe(true);
        expect(disarmed.rules.turret).toBe(true);
        expect(canEnterBunker(disarmed, bunker(owner))).toBe(false);
    });

    test('AC-2: SpeedType=Hover is refused (Robot Tank)', () => {
        const robotTank = vehicle('ROBO');
        expect(robotTank.rules.speedType).toBe(SpeedType.Hover);
        expect(robotTank.rules.bunkerable).toBe(true);
        expect(robotTank.rules.turret).toBe(true);
        expect(canEnterBunker(robotTank, bunker(owner))).toBe(false);
    });

    test('AC-2: a Terror Drone riding the tank refuses it', () => {
        const infested = vehicle('HTNK', { parasiteableTrait: { isInfested: () => true } });
        const clean = vehicle('HTNK', { parasiteableTrait: { isInfested: () => false } });
        expect(canEnterBunker(infested, bunker(owner))).toBe(false);
        expect(canEnterBunker(clean, bunker(owner))).toBe(true);
    });

    test('a destroyed bunker refuses', () => {
        const wreck = bunker(owner);
        wreck.isDestroyed = true;
        expect(canEnterBunker(vehicle('HTNK'), wreck)).toBe(false);
    });
});

describe('AC-6: only the owning house owns a candidate bunker', () => {
    // Retail searches Owner->Bunkers (HouseClass+0xC8) alone, so neither an
    // enemy's nor an ally's bunker is ever reachable. This engine has no
    // nearest-bunker search - entry is a targeted order - so the same rule
    // shows up as the gate refusing anything but the vehicle's own house.
    const mine = house('Yuri');
    const ally = house('Russians');
    const enemy = house('Americans');
    const rhino = (owner: any) => ({ name: 'HTNK', owner, rules: rulesFor('HTNK') });

    test('own bunker accepted, an allied and an enemy one refused', () => {
        expect(canEnterBunker(rhino(mine), bunker(mine))).toBe(true);
        expect(canEnterBunker(rhino(mine), bunker(ally))).toBe(false);
        expect(canEnterBunker(rhino(mine), bunker(enemy))).toBe(false);
    });
});

function fakeTile(rx: number, ry: number) {
    return { rx, ry, z: 0, rampType: 0 };
}

/**
 * Enough of the map/selection wiring for Game's spawn, limbo and destroy paths,
 * with the bunker itself spawned so `Game.destroyObject` runs its real course.
 * `passable: false` walls the bunker in on every side (AC-5).
 */
function scenario({ passable = true }: { passable?: boolean } = {}) {
    const tiles = {
        getByMapCoords: (rx: number, ry: number) => fakeTile(rx, ry),
        getPlaceholderTile: (rx: number, ry: number) => fakeTile(rx, ry),
    };
    const map: any = {
        tiles,
        mapBounds: { isWithinBounds: () => true },
        isWithinBounds: () => true,
        terrain: { getPassableSpeed: () => (passable ? 1 : 0), findObstacles: () => [] },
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
    const unit: any = {
        id: 1, name: 'HTNK', owner,
        isDestroyed: false, isSpawned: false,
        limboData: undefined,
        rules: { primary: undefined, secondary: undefined, speedType: SpeedType.Track },
        art: { canHideThings: false },
        cachedTraits: { tick: [] },
        traits: new Traits(),
        position: new ObjectPosition(tiles as any, map.tileOccupation),
        isTechno: () => true, isBuilding: () => false,
        isProjectile: () => false, isDebris: () => false,
        onSpawn(this: any) { this.isSpawned = true; },
        onUnspawn(this: any) { this.isSpawned = false; },
        onDestroy: () => {},
        dispose: () => {},
        moveTrait: { lastTargetOffset: undefined as any, isDisabled: () => false },
        unitOrderTrait: { addTask: () => {} },
        get tile() { return this.position.tile; },
    };
    unit.position.tile = fakeTile(9, 9);
    game.spawnObject(unit, fakeTile(9, 9));

    const building: any = {
        id: 2, name: 'NATBNK', owner,
        isDestroyed: false, isSpawned: false,
        rules: { bunker: true, leaveRubble: false },
        art: {
            foundation: { width: 2, height: 2 },
            foundationCenter: { x: 1, y: 1 },
            canHideThings: false,
        },
        cachedTraits: { tick: [] },
        traits: new Traits(),
        position: new ObjectPosition(tiles as any, map.tileOccupation),
        isTechno: () => true, isBuilding: () => true,
        isProjectile: () => false, isDebris: () => false,
        addTrait(this: any, trait: any) { this.traits.add(trait); },
        onSpawn(this: any) { this.isSpawned = true; },
        // GameObject.onUnspawn / onDestroy verbatim: the trait notifications are
        // the seams Game.destroyObject drives.
        onUnspawn(this: any, data: any) {
            this.isSpawned = false;
            this.traits.filter(NotifyUnspawn).forEach((trait: any) => trait[NotifyUnspawn.onUnspawn](this, data));
        },
        onDestroy(this: any, data: any, type: any, reason: any) {
            this.traits.filter(NotifyDestroy).forEach((trait: any) => trait[NotifyDestroy.onDestroy](this, data, type, reason));
        },
        dispose: () => {},
        getFoundation() { return this.art.foundation; },
        // The real building's own coordinate maths, so the fake cannot drift
        // from BuildingClass::GetCoords @0x447AC0.
        getFoundationCenterOffset: Building.prototype.getFoundationCenterOffset,
        getFoundationCenterSpot: Building.prototype.getFoundationCenterSpot,
        get tile() { return this.position.tile; },
    };
    building.tankBunkerTrait = new TankBunkerTrait(building);
    building.traits.add(building.tankBunkerTrait);
    game.spawnObject(building, fakeTile(4, 4));

    return { game, world, unit, building };
}

describe('AC-4 / AC-5: every ending hands the tank back alive', () => {
    test('AC-4: destroying an occupied bunker releases the tank alive and on the map', () => {
        const { game, world, unit, building } = scenario();
        new EnterBunkerTask(game, building).onEnter(unit);
        expect(building.tankBunkerTrait.isOccupied()).toBe(true);

        // `silent` - the fourth argument the trait used to read as "destroy the
        // occupant too". Retail's ReceiveDamage @0x4424EA calls UnloadBunker.
        game.destroyObject(building, undefined, true);

        expect(building.isDestroyed).toBe(true);
        expect(building.tankBunkerTrait.isOccupied()).toBe(false);
        expect(unit.isDestroyed).toBe(false);
        expect(unit.isSpawned).toBe(true);
        expect(unit.limboData).toBeUndefined();
        expect(world.hasObjectId(unit.id)).toBe(true);
    });

    test('an occupied bunker refuses a second tank, a released one accepts again', () => {
        const { game, unit, building } = scenario();
        const second = { name: 'HTNK', owner: building.owner, rules: rulesFor('HTNK') };

        new EnterBunkerTask(game, building).onEnter(unit);
        expect(canEnterBunker(second, building)).toBe(false);

        building.tankBunkerTrait.release(game);
        expect(canEnterBunker(second, building)).toBe(true);
    });

    test('AC-5: a bunker walled in on every side still releases the tank alive', () => {
        const { game, world, unit, building } = scenario({ passable: false });
        new EnterBunkerTask(game, building).onEnter(unit);

        building.tankBunkerTrait.release(game);

        expect(unit.isDestroyed).toBe(false);
        expect(unit.isSpawned).toBe(true);
        expect(world.hasObjectId(unit.id)).toBe(true);
        // Retail's UnloadBunker force-tracks it onto the building's own coords
        // (the foundation centre) rather than looking for a passable cell, so a
        // walled-in bunker still puts its tank back on its own footprint.
        const spot = building.tankBunkerTrait.getParkingSpot(game);
        expect(unit.tile.rx).toBe(spot.tile.rx);
        expect(unit.tile.ry).toBe(spot.tile.ry);
        expect(unit.tile.rx).toBe(building.tile.rx + 1);
        expect(unit.tile.ry).toBe(building.tile.ry + 1);
    });
});
