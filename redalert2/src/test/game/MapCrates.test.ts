import { test, expect, mock } from "bun:test";
import { IniSection } from "@/data/IniSection";
import { CratePickupEvent } from "@/game/event/CratePickupEvent";
import { CrateRules } from "@/game/rules/CrateRules";
import { PowerupsRules } from "@/game/rules/PowerupsRules";
import { CrateGeneratorTrait } from "@/game/trait/CrateGeneratorTrait";
import { NotifyTick } from "@/game/trait/interface/NotifyTick";
import { MoveTask } from "@/game/gameobject/task/move/MoveTask";
import { MoveState } from "@/game/gameobject/trait/MoveTrait";
import { PowerupType as P } from "@/game/type/PowerupType";

import { Game } from "@/game/Game";
import { CreateCrateExecutor } from "@/game/trigger/executor/CreateCrateExecutor";

import { Building } from "@/game/gameobject/Building";
import { CrateBonuses } from "@/game/gameobject/unit/CrateBonuses";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { SpeedType } from "@/game/type/SpeedType";
import { Coords } from "@/game/Coords";
import { Weapon } from "@/game/Weapon";
import { Warhead } from "@/game/Warhead";

function setup(value: number, name = "CRATE", replace = false) {
    const trait = new CrateGeneratorTrait(replace);
    const crate = { value, name, isSpawned: true, rules: { crateTrigger: true }, tile: {}, dispose: mock(() => {}) };
    const owner = { credits: 0, cratesPickedUp: 0, country: { isPassive: () => false }, isCombatant: () => true };
    const unit = { owner, isDestroyed: false };
    const crateRules = new CrateRules().readIni(new IniSection("CrateRules").fromJson({
        CrateImg: "CRATE", WoodCrateImg: "CRATE", WaterCrateImg: "WCRATE",
        SilverCrate: "Reveal", WoodCrate: "Money", WaterCrate: "Darkness",
        SoloCrateMoney: "4321", CrateRegen: "1",
    }));
    const section = new IniSection("Powerups").fromJson({
        Reveal: "3,R,no", Gas: "1,G,yes", Darkness: "0,D,yes", Money: "2,M,yes,2000",
    });
    const game = {
        isCampaign: false,
        triggers: { raiseCratePickup: mock((_unit: unknown) => {}) },
        rules: { crateRules, powerups: new PowerupsRules().readIni(section.entries as Map<string, string>),
            getIni: () => ({ getSection: () => section }), getOverlayId: () => 1 },
        generateRandomInt: mock((_min: number, _max: number) => 1),
        generateRandom: mock(() => 0),
        events: { dispatch: mock((_event: CratePickupEvent) => {}) },
        mapShroudTrait: { revealMap: mock(() => {}), resetShroud: mock(() => {}) },
        map: { mapBounds: { isWithinBounds: () => true }, getGroundObjectsOnTile: () => [],
            terrain: { getPassableSpeed: () => 1 }, getTileZone: () => 0 },
        createObject: () => ({ ...crate, dispose: mock(() => {}) }),
        spawnObject: mock((_obj: unknown) => {}),
        unspawnObject: mock((_obj: unknown) => {}),
    };
    return { game, trait, crate, unit, owner, pickup: () => trait.pickupCrate(unit, crate, game) };
}

test("AC-1 removes the map crate before granting and records pickup", () => {
    const { game, crate, unit, owner, pickup } = setup(8);
    game.mapShroudTrait.revealMap.mockImplementation(() => {
        expect(game.unspawnObject).toHaveBeenCalledWith(crate);
        expect(crate.dispose).toHaveBeenCalledTimes(1);
    });
    expect(pickup()).toBe(P.Reveal);
    expect(game.mapShroudTrait.revealMap).toHaveBeenCalledTimes(1);
    expect(owner.cratesPickedUp).toBe(1);
    expect(game.events.dispatch).toHaveBeenCalledWith(new CratePickupEvent(
        expect.objectContaining({ type: P.Reveal }), owner, unit, crate.tile));
});

test("AC-2 fixed overlay numbers follow trigger order", () => {
    const expected = [P.Money, P.Unit, P.HealBase, P.Cloak, P.Explosion, P.Napalm, P.Money,
        P.Darkness, P.Reveal, P.Armor, P.Speed, P.Firepower, P.ICBM, undefined,
        P.Veteran, undefined, P.Gas, P.Tiberium, undefined];
    const { trait, crate, game } = setup(0);
    expect(expected.map((_, value) => trait.peekInsideCrate({ ...crate, value }, game))).toEqual(expected);
    expect(setup(6).pickup()).toBe(P.Money);
});

for (const value of [13, 15, 16, 18]) {
    test(`AC-2 unsupported number ${value} consumes the crate only`, () => {
        const { crate, pickup, game, owner } = setup(value);
        expect(pickup()).toBeUndefined();
        expect(crate.dispose).toHaveBeenCalledTimes(1);
        expect(owner.cratesPickedUp).toBe(0);
        expect(game.events.dispatch).not.toHaveBeenCalled();
        expect(game.triggers.raiseCratePickup).toHaveBeenCalledTimes(1);
    });
}

for (const [index, type] of [P.Money, P.Money, P.Reveal, P.Reveal, P.Reveal, undefined].entries()) {
    test(`AC-3 inclusive draw ${index + 1} uses retail order and all shares`, () => {
        const { game, trait, crate, pickup } = setup(index ? 255 : 19, "WCRATE");
        game.generateRandomInt.mockReturnValue(index + 1);
        expect(trait.peekInsideCrate(crate, game)).toBeUndefined();
        expect(game.generateRandomInt).not.toHaveBeenCalled();
        expect(pickup()).toBe(type);
        // A Money result draws once more, for its sum.
        expect(game.generateRandomInt).toHaveBeenCalledTimes(type === P.Money ? 2 : 1);
        expect(game.generateRandomInt.mock.calls[0]).toEqual([1, 6]);
        expect(crate.dispose).toHaveBeenCalledTimes(1);
    });
}

test("AC-4 wood overrides silver and the campaign sum is exact", () => {
    const { game, pickup, owner } = setup(0);
    game.isCampaign = true;
    expect(pickup()).toBe(P.Money);
    expect(owner.credits).toBe(4321);
    expect(game.generateRandom).not.toHaveBeenCalled();
});

test("AC-4 a numbered money crate pays the ordinary sum in a campaign", () => {
    const { game, pickup, owner } = setup(6);
    game.isCampaign = true;
    game.generateRandomInt.mockReturnValue(2450);
    expect(pickup()).toBe(P.Money);
    expect(owner.credits).toBe(2450);
    expect(game.generateRandomInt).toHaveBeenCalledTimes(1);
    expect(game.generateRandomInt).toHaveBeenCalledWith(2000, 2900);
});

test("AC-4 a money crate of trigger action 108 pays the campaign sum in a campaign only", () => {
    for (const campaign of [true, false]) {
        const { game, trait, unit, owner } = setup(0);
        game.isCampaign = campaign;
        game.generateRandomInt.mockReturnValue(2450);
        const slot = trait.spawnCrateAt({ rampType: 0 }, { type: P.Money, data: 2000, solo: true }, game);
        trait.pickupCrate(unit, slot, game);
        expect(owner.credits).toBe(campaign ? 4321 : 2450);
    }
});

test("AC-4 separate images select silver, wood and water, water wins ties", () => {
    for (const [image, type] of [["CRATE", P.Reveal], ["WOOD", P.Money], ["WCRATE", P.Darkness]] as const) {
        const { game, pickup, trait, crate } = setup(0, image);
        game.isCampaign = true;
        game.rules.crateRules.woodCrateImg = "WOOD";
        expect(trait.peekInsideCrate(crate, game)).toBe(type);
        expect(pickup()).toBe(type);
    }
    const { game, pickup } = setup(0);
    game.isCampaign = true;
    game.rules.crateRules.waterCrateImg = "CRATE";
    expect(pickup()).toBe(P.Darkness);
});

test("AC-5 passive house leaves a skirmish crate, campaign still consumes", () => {
    const { game, owner, pickup, crate } = setup(8);
    owner.country.isPassive = () => true;
    expect(pickup()).toBeUndefined();
    expect(game.unspawnObject).not.toHaveBeenCalled();
    expect(game.triggers.raiseCratePickup).not.toHaveBeenCalled();
    owner.isCombatant = () => false;
    game.isCampaign = true;
    expect(pickup()).toBeUndefined();
    expect(game.triggers.raiseCratePickup).toHaveBeenCalledTimes(1);
    expect(game.events.dispatch).not.toHaveBeenCalled();
    expect(crate.dispose).toHaveBeenCalledTimes(1);
    expect(owner.cratesPickedUp).toBe(0);
});

test("AC-6 map crate remains collectible after the slot expires", () => {
    const { game, trait, crate, pickup } = setup(8, "CRATE", true);
    trait.spawnCrateAtRandom = mock(() => true);
    const slot = trait.spawnCrateAt({ rampType: 0 }, { type: P.Darkness }, game);
    expect(trait.peekInsideCrate(slot, game)).toBe(P.Darkness);
    for (let i = 0; i < 450; i++) trait[NotifyTick.onTick](game);
    expect(slot.dispose).toHaveBeenCalledTimes(1);
    expect(crate.dispose).not.toHaveBeenCalled();
    expect(pickup()).toBe(P.Reveal);
});

for (const isCampaign of [false, true]) {
    test(`AC-7 initial overlays, campaign=${isCampaign}`, () => {
        const names = ["CRATE", "ROCK"];
        const spawned: string[] = [];
        const getOverlay = (name: string) => ({ crate: name === "CRATE" });
        const game = {
            isCampaign, rules: { getOverlayName: (id: number) => names[id], getOverlay },
            validateMapObjectRulesAndArt: () => true,
            createObject: (_: unknown, name: string) => ({
                name, rules: getOverlay(name), isBridge: () => false, isTiberium: () => false,
            }),
            map: { tiles: { getByMapCoords: () => ({}) },
                bridges: { findMapHighBridgeHeadTiles: () => [], findBridgeSpecsForHeadTiles: () => [] } },
            spawnObject: (obj: { name: string }) => spawned.push(obj.name),
        };
        Game.prototype.createInitialMapOverlays.call(game as any, [{ id: 0 }, { id: 1 }], false);
        expect(spawned).toEqual(isCampaign ? names : ["ROCK"]);
    });

    test(`replacement with crates enabled, campaign=${isCampaign}`, () => {
        const { game, trait, unit } = setup(8, "CRATE", true);
        game.isCampaign = isCampaign;
        const tile = { rampType: 0 };
        Object.assign(game.map, { tiles: { getMapSize: () => ({ width: 1, height: 1 }),
            getByMapCoords: () => tile, getAll: () => [tile] } });
        trait.init({ ...game, gameOpts: { humanPlayers: [] } });
        game.generateRandomInt.mockReturnValue(0);
        const slot = trait.spawnCrateAt(tile, { type: P.Reveal }, game);
        expect(trait.pickupCrate(unit, slot, game)).toBe(P.Reveal);
        expect(game.spawnObject).toHaveBeenCalledTimes(isCampaign ? 1 : 2);
    });
}

test("AC-8 death in the trigger leaves the crate and skips the draw", () => {
    const { game, pickup, unit, crate } = setup(255);
    game.triggers.raiseCratePickup.mockImplementation(() => { unit.isDestroyed = true; });
    expect(pickup()).toBeUndefined();
    expect(game.generateRandomInt).not.toHaveBeenCalled();
    expect(crate.dispose).not.toHaveBeenCalled();
    expect(game.unspawnObject).not.toHaveBeenCalled();
});

test("AC-8 CrateTrigger=no still grants the bonus", () => {
    const { game, pickup, crate } = setup(8);
    crate.rules.crateTrigger = false;
    expect(pickup()).toBe(P.Reveal);
    expect(game.triggers.raiseCratePickup).not.toHaveBeenCalled();
    expect(game.events.dispatch).toHaveBeenCalledTimes(1);
});

test("missing campaign keys use retail defaults", () => {
    const rules = new CrateRules().readIni(new IniSection("CrateRules"));
    expect([rules.soloCrateMoney, rules.silverCrate]).toEqual([2000, P.HealBase]);
});

test("AC-9 zero SoloCrateMoney draws the ordinary amount", () => {
    const { game, owner, pickup } = setup(0);
    game.isCampaign = true;
    game.rules.crateRules.soloCrateMoney = 0;
    game.generateRandomInt.mockReturnValue(2450);
    expect(pickup()).toBe(P.Money);
    expect(owner.credits).toBe(2450);
});

test("AC-4 action 108 number zero uses the campaign image in preview and pickup", () => {
    const { game, trait, unit } = setup(0);
    game.isCampaign = true;
    game.rules.crateRules.woodCrate = P.Reveal;
    Object.assign(game.map, { getTileAtWaypoint: () => ({ rampType: 0 }) });
    new CreateCrateExecutor({ params: [0, "0", 0, 0, 0, 0, "1"] }, { name: "T" })
        .execute({ ...game, crateGeneratorTrait: trait });
    const slot = game.spawnObject.mock.calls[0][0];
    expect([trait.peekInsideCrate(slot, game), trait.pickupCrate(unit, slot, game)])
        .toEqual([P.Reveal, P.Reveal]);
});

test("AC-8 a trigger that takes the crate leaves nothing for the outer pickup", () => {
    const { game, trait, crate, unit, owner, pickup } = setup(8);
    let nested = false;
    game.unspawnObject.mockImplementation(() => { crate.isSpawned = false; });
    game.triggers.raiseCratePickup.mockImplementation(() => {
        if (nested) return;
        nested = true;
        expect(trait.pickupCrate(unit, crate, game)).toBe(P.Reveal);
    });
    expect(pickup()).toBeUndefined();
    expect(game.unspawnObject).toHaveBeenCalledTimes(1);
    expect(owner.cratesPickedUp).toBe(1);
});

for (const [solo, credits] of [[true, 4321], [false, 450]] as const) {
    test(`AC-9 a campaign Unit crate with no unit pays ${solo ? "the solo sum" : "the draw over its own data"}`, () => {
        const { game, trait, unit, owner } = setup(0);
        game.isCampaign = true;
        Object.assign(trait, { grantUnitPowerup: () => false });
        game.generateRandomInt.mockReturnValue(450);
        expect(trait.grantPowerup(unit, { type: P.Unit, data: undefined }, {}, game, solo ? 4321 : undefined)).toBe(P.Money);
        expect(owner.credits).toBe(credits);
        if (!solo) expect(game.generateRandomInt).toHaveBeenCalledWith(0, 900);
    });
}

test("the solo mark of a slot is in the hash and the debug state", () => {
    const { trait, crate } = setup(0);
    const slot = { obj: crate, powerup: { type: P.Money, data: 2000, solo: false }, ticksLeft: 1 };
    Object.assign(trait, { crates: [slot] });
    const plain = trait.getHash();
    slot.powerup.solo = true;
    expect(trait.getHash()).not.toBe(plain);
    expect(trait.debugGetState().crates[0]).toMatchObject({ solo: true });
});

for (const type of [P.Armor, P.Firepower, P.Speed, P.Veteran]) {
    test(`campaign repeated ${P[type]} gives no money`, () => {
        const { trait, game, unit, owner } = setup(0);
        game.isCampaign = true;
        Object.assign(unit, { crateBonuses: { armor: 2, speed: 2, firepower: 2 },
            veteranTrait: { isMaxLevel: () => true } });
        expect(trait.grantPowerup(unit, { type }, {}, game)).toBeUndefined();
        expect(owner.credits).toBe(0);
    });
}

test("a campaign Unit crate skips FreeMCV and pays money if there is no unit", () => {
    const { game, trait, owner, unit } = setup(1);
    game.isCampaign = true;
    const owned = mock(() => []);
    Object.assign(owner, { buildings: [], getOwnedObjects: owned });
    Object.assign(game.rules.crateRules, { freeMCV: true });
    Object.assign(game.rules, { general: { baseUnit: [] }, ai: { buildPower: [], buildRefinery: [] },
        vehicleRules: new Map() });
    expect(trait.grantPowerup(unit, { type: P.Unit }, {}, game)).toBe(P.Money);
    expect(owned).not.toHaveBeenCalled();
});

for (const fate of ["destroyed", "teleported"]) {
    test(`AC-8 a picker ${fate} by event 49 on a Unit crate ends its move and reserves no cell`, () => {
        const node = { tile: { rx: 1, ry: 0 } };
        const crate = { isOverlay: () => true, isUnit: () => false, rules: { crate: true } };
        const occupySingleTile = mock(() => {});
        const unit: any = {
            isDestroyed: false, isInfantry: () => false, isVehicle: () => true, rules: {}, tile: { rx: 0, ry: 0 },
            moveTrait: { locomotor: {}, moveState: MoveState.PlanMove, currentWaypoint: node, reservedPathNodes: [],
                velocity: { length: () => 0 }, isDisabled: () => false },
        };
        const game: any = {
            map: { terrain: { getPassableSpeed: () => 1, findObstacles: () => [] }, isWithinBounds: () => true,
                getGroundObjectsOnTile: () => [crate], tileOccupation: { occupySingleTile } },
            crateGeneratorTrait: { peekInsideCrate: () => P.Unit, pickupCrate: () => {
                if (fate === "destroyed") unit.isDestroyed = true;
                else Object.assign(unit.moveTrait, { locomotor: undefined, moveState: MoveState.Idle });
            } },
        };
        const task = Object.assign(new MoveTask(game, node.tile as any, false), { path: [node] });
        // A teleport has emptied the order queue. True would tick the orphaned parent (a dock order) once more.
        expect(task.onTick(unit)).toBe(fate === "destroyed");
        expect(occupySingleTile).not.toHaveBeenCalled();
    });
}

test("AC-8 a crate that the trigger destroyed leaves its slot", () => {
    const { game, trait, crate, unit } = setup(8);
    Object.assign(trait, { crates: [{ obj: crate, powerup: { type: P.Reveal }, ticksLeft: 1 }] });
    game.triggers.raiseCratePickup.mockImplementation(() => { crate.isSpawned = false; });
    expect(trait.pickupCrate(unit, crate, game)).toBeUndefined();
    expect(trait.debugGetState().crates).toEqual([]);
});

test("a skirmish Unit crate with no unit draws over its own data too", () => {
    const { game, trait, unit } = setup(0);
    Object.assign(trait, { grantUnitPowerup: () => false });
    expect(trait.grantPowerup(unit, { type: P.Unit, data: undefined }, {}, game)).toBe(P.Money);
    expect(game.generateRandomInt).toHaveBeenCalledWith(0, 900);
});

test("a move without a locomotor ends", () => {
    const task = new MoveTask({ map: {} } as any, {} as any, false);
    expect(task.onTick({ moveTrait: { locomotor: undefined, moveState: MoveState.Idle, isDisabled: () => false } } as any)).toBe(true);
});

for (const [enabled, campaign] of [[false, false], [true, true]]) {
    test(`Retail AC-1 timer frozen enabled=${enabled} campaign=${campaign}`, () => {
        const { game, trait } = setup(0, "CRATE", enabled);
        game.isCampaign = campaign;
        trait.spawnCrateAt({ rampType: 0 }, { type: P.Money }, game);
        trait[NotifyTick.onTick](game);
        expect(trait.debugGetState().crates[0].ticksLeft).toBe(450);
    });
}

test("Retail AC-2 replace two expired slots above minimum", () => {
    const { game, trait } = setup(0, "CRATE", true);
    Object.assign(trait, { allTiles: [{ rampType: 0 }] });
    game.generateRandomInt.mockImplementation(min => min);
    for (let i = 0; i < 2; i++) trait.spawnCrateAt({ rampType: 0 }, { type: P.Money }, game);
    for (let i = 0; i < 450; i++) trait[NotifyTick.onTick](game);
    expect(game.unspawnObject).toHaveBeenCalledTimes(2);
    expect(game.spawnObject).toHaveBeenCalledTimes(4);
    expect(trait.debugGetState().crates.map(c => c.ticksLeft)).toEqual([450, 450]);
});

test("Retail AC-3 smudge alone permits placement", () => {
    const { game, trait } = setup(0);
    Object.assign(game.map, { getGroundObjectsOnTile: () => [{ isSmudge: () => true, isOverlay: () => false }] });
    expect(trait.canPlaceCrateOnTile(game, { rampType: 0 })).toBe(true);
    const start = { rx: 4, ry: 4 };
    Object.assign(game.map, { getTileAtWaypoint: () => start, getTileZone: () => ZoneType.Ground,
        tiles: { getByMapCoords: (rx: number, ry: number) => rx === 4 && ry === 4 ? start : undefined },
        terrain: { getPassableSpeed: () => 1 } });
    new CreateCrateExecutor({ params: [0, "0", 0, 0, 0, 0, "1"] }, { name: "T" })
        .execute({ ...game, crateGeneratorTrait: trait });
    expect(game.spawnObject).toHaveBeenCalledWith(expect.anything(), start);
});

for (const [zone, speed] of [[ZoneType.Ground, SpeedType.Track], [ZoneType.Water, SpeedType.Float]]) {
    test(`Retail AC-4 nearest free action 108 cell for speed ${speed}`, () => {
        const { game, trait } = setup(0);
        const start = { rx: 4, ry: 4, rampType: 0 };
        const next = { ...start, rx: 5 };
        Object.assign(game.map, {
            getTileAtWaypoint: () => start, getTileZone: () => zone,
            tiles: { getByMapCoords: (x: number, y: number) => x === 5 && y === 4 ? next : undefined },
            getGroundObjectsOnTile: (tile: unknown) => tile === start ? [{ isSmudge: () => false, isOverlay: () => false }] : [],
            terrain: { getPassableSpeed: (_tile: unknown, type: SpeedType) => Number(type === speed) },
        });
        new CreateCrateExecutor({ params: [0, "0", 0, 0, 0, 0, "1"] }, { name: "T" })
            .execute({ ...game, crateGeneratorTrait: trait });
        expect(game.spawnObject).toHaveBeenCalledWith(expect.anything(), next);
    });
}

function area() {
    const { game, trait, owner } = setup(0);
    const tile = { rx: 8, ry: 8, z: 0 };
    const objects: any[] = [];
    function add(dx: number, house = owner) {
        const obj: any = {
            id: objects.length, owner: house, isSpawned: true, zone: ZoneType.Ground,
            tile: { ...tile, rx: tile.rx + dx }, crateBonuses: new CrateBonuses(),
            isUnit: () => true, isBuilding: () => false, isAircraft: () => false,
            position: { worldPosition: Coords.tile3dToWorld(8.5 + dx, 8.5, 0) },
            armedTrait: { getWeapons: () => [{}] }, veteranTrait: { promote: mock(() => {}), isMaxLevel: () => false },
        };
        objects.push(obj);
        return obj;
    }
    const picker = add(0);
    Object.assign(game.rules.crateRules, { crateRadius: 3 });
    Object.assign(game.rules, { general: {}, buildingRules: new Map([["B", {}]]) });
    Object.assign(game, { addObjectTrait: mock(() => {}), art: { getObject: () => ({ foundation: { width: 5, height: 1 } }) } });
    Object.assign(game.map, {
        tileOccupation: { calculateTilesForGameObject: (t: unknown) => [t] },
        technosByTile: { queryRange: (box: any) => objects.filter(o => box.containsPoint({ x: o.tile.rx, y: o.tile.ry })).reverse() },
    });
    return { picker, owner, add, grant: (type: P) => trait.grantPowerup(picker, { type, data: 2 }, tile, game) };
}

for (const type of [P.Armor, P.Firepower, P.Speed, P.Veteran, P.Cloak]) {
    test(`Retail AC-5 ${P[type]} reaches enemy and friendly ground units`, () => {
        const { add, grant, owner, picker } = area();
        const targets = [add(2, { ...owner }), add(-2), picker];
        grant(type);
        for (const obj of targets) {
            if (type === P.Veteran) expect(obj.veteranTrait.promote).toHaveBeenCalledTimes(1);
            else if (type === P.Cloak) expect(obj.cloakableTrait).toBeDefined();
            else expect(obj.crateBonuses[P[type].toLowerCase()]).toBe(2);
        }
    });
}

test("Retail AC-5 foundation centre inside with corner outside", () => {
    const { add, grant } = area();
    const building = Object.assign(add(-4), {
        isBuilding: () => true, isUnit: () => false, getFoundationCenterOffset: () => ({ x: 640, y: 128 }),
    });
    grant(P.Armor);
    expect(building.crateBonuses.armor).toBe(2);
});

test("Retail AC-6 strict 3D radius, the distance cut to a whole lepton", () => {
    const { add, grant } = area();
    const edge = add(3);
    const high = add(0);
    high.position.worldPosition.y = 768;
    const chopped = add(0);
    chopped.position.worldPosition.y = 767.6;
    const inside = add(767 / 256);
    grant(P.Armor);
    expect([edge, high, chopped, inside].map(o => o.crateBonuses.armor)).toEqual([1, 1, 2, 2]);
});

test("Retail AC-8 airborne aircraft excluded", () => {
    const { add, grant } = area();
    const aircraft = Object.assign(add(1), { isAircraft: () => true, zone: ZoneType.Air });
    grant(P.Armor);
    expect(aircraft.crateBonuses.armor).toBe(1);
});

for (const type of [P.Speed, P.Firepower, P.Cloak]) {
    test(`Retail AC-9 AC-10 ineligible picker converts ${P[type]} to cash`, () => {
        const { picker, grant, owner } = area();
        Object.assign(picker, { isAircraft: () => true, armedTrait: undefined, cloakableTrait: {} });
        expect(grant(type)).toBe(P.Money);
        expect(owner.credits).toBe(1);
    });
}

test("Retail AC-7 building firepower", () => {
    const gameObject = new Building({ firepowerMultiplier: 1 }, {} as any, {});
    Object.assign(gameObject, { owner: { firepowerMultiplier: 1 }, crateBonuses: { firepower: 2 } });
    const weapon = Object.assign(Object.create(Weapon.prototype), { gameObject, rules: { damage: 41 } });
    expect(weapon.houseFirepowerFactor()).toBe(2);
});

test("Retail AC-7 building armor", () => {
    const target = new Building({}, {} as any, {});
    Object.assign(target, { crateBonuses: { armor: 2 }, invulnerableTrait: { isActive: () => false } });
    const warhead = new Warhead({ verses: new Map() } as any);
    expect(warhead.computeDamage(41, target as any, {} as any)).toBe(20);
});

test("Retail AC-11 building bonuses enter hash", () => {
    const building = new Building({}, {} as any, {});
    const before = building.getFieldsHash();
    Object.assign(building, { crateBonuses: { ...new CrateBonuses(), armor: 2 } });
    expect(building.getFieldsHash()).not.toBe(before);
});

test("Retail AC-4 overlay on the selected cell drops action 108", () => {
    const { game, trait } = setup(0);
    const start = { rx: 4, ry: 4 };
    Object.assign(game.map, {
        getTileAtWaypoint: () => start,
        tiles: { getByMapCoords: (rx: number, ry: number) => ({ rx, ry }) },
        getGroundObjectsOnTile: (tile: unknown) => tile === start ? [{ isSmudge: () => false, isOverlay: () => true }] : [],
    });
    new CreateCrateExecutor({ params: [0, "0", 0, 0, 0, 0, "1"] }, { name: "T" })
        .execute({ ...game, crateGeneratorTrait: trait });
    expect(game.spawnObject).not.toHaveBeenCalled();
});
