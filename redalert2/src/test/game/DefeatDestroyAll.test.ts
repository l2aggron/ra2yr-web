import { describe, expect, spyOn, test } from 'bun:test';
// Game sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { Game, GameStatus } from '@/game/Game';
import { Alliances } from '@/game/Alliances';
import { Country } from '@/game/Country';
import { Player } from '@/game/Player';
import { PlayerList } from '@/game/PlayerList';
import { Traits } from '@/game/Traits';
import { RadarTrait } from '@/game/trait/RadarTrait';
import { SideType } from '@/game/SideType';
import { Warhead } from '@/game/Warhead';
import { ObjectType } from '@/engine/type/ObjectType';
import { EventDispatcher } from '@/util/event';
import { IniFile } from '@/data/IniFile';
import { IniSection } from '@/data/IniSection';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { WarheadRules } from '@/game/rules/WarheadRules';
import { AiRules } from '@/game/rules/AiRules';
import { EventType } from '@/game/event/EventType';
import { GameObject } from '@/game/gameobject/GameObject';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { HealthTrait } from '@/game/gameobject/trait/HealthTrait';
import { InvulnerableTrait } from '@/game/gameobject/trait/InvulnerableTrait';
import { MindControllableTrait } from '@/game/gameobject/trait/MindControllableTrait';
import { MindControllerTrait } from '@/game/gameobject/trait/MindControllerTrait';
import { TransportTrait } from '@/game/gameobject/trait/TransportTrait';
import { GarrisonTrait } from '@/game/gameobject/trait/GarrisonTrait';
import { CrewedTrait } from '@/game/gameobject/trait/CrewedTrait';
import { CrashableTrait } from '@/game/gameobject/trait/CrashableTrait';
import { WallTrait } from '@/game/gameobject/trait/WallTrait';
import { GarrisonBuildingTask } from '@/game/gameobject/task/GarrisonBuildingTask';
import { SellTrait } from '@/game/trait/SellTrait';
import { SlaveMinerTrait } from '@/game/gameobject/trait/SlaveMinerTrait';
import { AbsorbTrait } from '@/game/gameobject/trait/AbsorbTrait';
import { Rules } from '@/game/rules/Rules';

// Task yr-defeat-destroy-all-original-owner (yr-port 5.5ci), SPEC-END-19,
// SPEC-END-20, SPEC-END-21. Retail HouseClass::DestroyAll 0x4FC6D0
// (asm:449234-449319) walks TechnoClass::Array and gives each techno whose
// original owner is the defeated house a lethal ReceiveDamage: its Health,
// [CombatDamage] C4Warhead, no attacker, IgnoreDefenses, PreventPassengerEscape.
// These tests drive the real removeAllPlayerAssets and updateDefeatedPlayers,
// the real destroyObject, changeObjectOwner and limbo calls, the real Player,
// and the real health, Iron Curtain, mind control, transport, garrison, crew
// and crash traits. The objects are GameObject stand-ins that carry those
// traits. The map and the object factory are stubs.

/** Verbatim excerpts of kflow/sources/gamemd-decompile/cache/rulesmd.ini. */
const RULES_INI = `
[E1]
Name=GI
Occupier=yes ; I can Occupy UC buildings
Strength=125
Armor=none
TechLevel=1
Cost=200
Points=10
ImmuneToPsionics=no
Size=1

[YURI] ;Bender of spoons!
Name=Yuri Clone
Strength=100
Armor=none
TechLevel=10
Cost=800
Points=5
ImmuneToPsionics=yes
Size=1

[MTNK]
Name=Grizzly Battle Tank
Strength=300
Armor=heavy
TechLevel=2
Cost=700
Points=25
Size=3

[BFRT]
Name=Battle Fortress
Strength=600
Armor=heavy
TechLevel=10
Passengers=5
SizeLimit=2;1 ;gs like half track and Blackhawk.  Terror Drones and Brutes are allowed in.
Cost=2000
Points=50
Size=6

[ORCA]
Name=Intruder
Strength=150
Armor=light
TechLevel=3
Cost=1200
Points=20
Crewed=yes
ImmuneToPsionics=yes

[GAPOWR]
Name=Allied Power Plant
Strength=750
Armor=wood
TechLevel=1
Cost=800
Points=40
Capturable=true
Crewed=yes

[YAPOWR]
Name=Yuri Bio Reactor
Strength=700
Armor=wood
TechLevel=1
Cost=600
Points=40
Crewed=yes
InfantryAbsorb=yes
Passengers=5
SizeLimit=15
ExtraPower=100

[CAOILD]
Name=Tech Oil Derrick
TechLevel=-1
Strength=1000
Insignificant=yes
Points=5
Armor=steel
Capturable=yes
NeedsEngineer=yes

[GAWALL]
Name=Allied Wall
Strength=300
Armor=concrete
TechLevel=1
Wall=yes
Insignificant=yes
Cost=100 ; part of TSHACK, feel free to change, I'm just taking out of code gs
Points=5

[CACHIG04]
Name=Chicago Associates Center
TechLevel=-1
Strength=1000
Insignificant=yes
Points=5
Armor=concrete
CanBeOccupied=yes
MaxNumberOccupants=10

[Super] ; this is used when something in the code needs to do "absolute damage"
Verses=100%,100%,100%,100%,100%,100%,100%,100%,100%,100%,100%
Tiberium=yes
ProneDamage=100%
Sparky=no
InfDeath=2
PenetratesBunker=yes;If shot at a bunkered tank, no means the bunker gets the damage, yes means the unit does
AnimList=XGRYSML1,XGRYSML2,EXPLOSML,XGRYMED1,XGRYMED2,EXPLOMED,EXPLOLRG,TWLT070
`;
const INI = new IniFile(RULES_INI);

// Stock rulesmd.ini has no [General] ReturnStructures key and no Returnable
// key, so in stock play a tech building was never Returnable. The old branch
// of removeAllPlayerAssets (Returnable and NeedsEngineer -> the civilian
// house) ran only for rules that set one of them. This fixture sets the
// [General] default, so the Oil Derrick takes that old branch.
const GENERAL_RULES: any = { returnStructures: true };

const TYPES: Record<string, ObjectType> = {
    E1: ObjectType.Infantry, YURI: ObjectType.Infantry,
    MTNK: ObjectType.Vehicle, BFRT: ObjectType.Vehicle, ORCA: ObjectType.Aircraft,
    GAPOWR: ObjectType.Building, YAPOWR: ObjectType.Building, CAOILD: ObjectType.Building, GAWALL: ObjectType.Building, CACHIG04: ObjectType.Building,
};

function technoRules(name: string): TechnoRules {
    return new TechnoRules(TYPES[name], INI.getSection(name) as any, 0, GENERAL_RULES);
}

/** [General] AlliedCrew=E1 needs Americans to be a GDI house (CrewedTrait reads the side). */
const PLAYABLE = new Country({
    id: 'Americans', side: SideType.GDI, name: 'Americans', multiplay: true, multiplayPassive: false,
    veteranAircraft: [], veteranInfantry: [], veteranUnits: [], getCountry: () => undefined as any,
} as any);
const CIVILIAN = new Country({
    id: 'Neutral', side: SideType.Civilian, name: 'Neutral', multiplay: false, multiplayPassive: true,
    veteranAircraft: [], veteranInfantry: [], veteranUnits: [], getCountry: () => undefined as any,
} as any);

const TILE: any = { rx: 10, ry: 10, z: 0 };

/** A techno stand-in on the real GameObject base: real Traits, real trait notifications. */
class Stand extends GameObject {
    isTechno() { return true; }
    isBuilding() { return this.type === ObjectType.Building; }
    isInfantry() { return this.type === ObjectType.Infantry; }
    isVehicle() { return this.type === ObjectType.Vehicle; }
    isAircraft() { return this.type === ObjectType.Aircraft; }
    isUnit() { return !this.isBuilding(); }
    getFoundation() { return this.art.foundation; }
}

function makeGame(options: { civilian?: boolean; shortGame?: boolean } = {}) {
    const playerList = new PlayerList();
    const alliances = new Alliances(playerList);
    const red = new Player('Red', PLAYABLE, 0);
    const blue = new Player('Blue', PLAYABLE, 1);
    const civilian = new Player('Civilian', CIVILIAN, 2);
    for (const player of [red, blue, civilian]) {
        player.isAi = true;
        // decideCaptureFate reads the controller's house power.
        player.powerTrait = { getBlackoutDuration: () => 0, power: 0, drain: 0 };
    }
    playerList.addPlayer(red);
    playerList.addPlayer(blue);
    if (options.civilian ?? true) {
        playerList.addPlayer(civilian);
    }
    const events: any[] = [];
    const created: any[] = [];
    const game: any = Object.create(Game.prototype);
    // Game.destroyObject and Game.limboObject walk it for bullets whose owner leaves (1.9h); none fly here.
    game.updatableObjects = new Set();
    game.playerList = playerList;
    game.alliances = alliances;
    game.status = GameStatus.Started;
    game._onEnd = new EventDispatcher();
    game._onResultFlagged = new EventDispatcher();
    game.gameOpts = { shortGame: options.shortGame ?? true, humanPlayers: [], aiPlayers: [{}, {}] };
    game.currentTick = 0;
    game.traits = new Traits();
    // The real GameFactory registers it; evacuating a garrison raises a radar event through it (1.8n).
    game.traits.add(new RadarTrait());
    game.events = { dispatch: (event: any) => events.push(event) };
    game.stalemateDetectTrait = undefined;
    game.mapShroudTrait = { getPlayerShroud: () => undefined };
    game.unitSelection = {
        addToSelection: () => undefined,
        addUnitsToGroup: () => undefined,
        getOrCreateSelectionModel: () => ({ getControlGroupNumber: () => undefined }),
    };
    game.world = { removeObject: () => undefined };
    game.map = {
        tiles: {
            getByMapCoords: (rx: number, ry: number) => ({ rx, ry, z: 0 }),
            getInRectangle: (tile: any) => [tile],
        },
        mapBounds: { isWithinBounds: () => true },
        isWithinBounds: () => true,
        terrain: { getPassableSpeed: () => 1, findObstacles: () => [] },
        getTileZone: () => ZoneType.Ground,
    };
    game.rules = {
        general: {
            baseUnit: ['AMCV', 'SMCV', 'PCV'],
            // rulesmd.ini:48, :49, :212, :213, :216.
            crew: { alliedSurvivorDivisor: 500, sovietSurvivorDivisor: 250, alliedCrew: 'E1', sovietCrew: 'E2' },
            engineer: 'ENGINEER',
            // One fate table for every state of the capturing house: entry 5, do nothing.
            aiCaptureLowMoneyMark: 0,
            aiCaptureWoundedMark: 0,
            aiCaptureNormal: [0, 0, 0, 0, 100],
        },
        ai: new AiRules().readIni(new IniSection('AI').fromJson({ BuildRefinery: 'NAREFN,GAREFN,YAREFN' })),
        // rulesmd.ini:818.
        combatDamage: { c4Warhead: 'Super' },
        getWarhead: (name: string) => new WarheadRules(INI.getSection(name) as any),
        getObject: (name: string) => technoRules(name),
        hasObject: () => false,
    };
    game.generateRandomInt = (min: number) => min;
    // rulesmd.ini:25 RefundPercent=50%. An AI house gets the full purchase value.
    game.sellTrait = new SellTrait(game, { refundPercent: 0.5 });
    // The map registries are stubbed; the object's own spawn and unspawn
    // notifications run, as Game.doSpawnObject and doUnspawnObject run them.
    game.doSpawnObject = (obj: any, tile: any) => {
        obj.position.tile = tile;
        obj.onSpawn(game);
    };
    game.doUnspawnObject = (obj: any) => obj.onUnspawn(game);
    // The object factory is stubbed. Game.createUnitForPlayer also gives the unit to the player.
    game.createUnitForPlayer = (rules: any, player: Player) => {
        const unit = build(game, rules.name);
        game.changeObjectOwner(unit, player);
        created.push(unit);
        return unit;
    };
    return { game, red, blue, civilian, events, created };
}

let nextId = 1;
/** A stand-in with the traits ObjectFactory attaches to every techno of its rules. */
function build(game: any, name: string): any {
    const rules: any = technoRules(name);
    const obj: any = new Stand(TYPES[name], name, rules, { foundation: { width: 1, height: 1 } });
    obj.id = nextId++;
    obj.position = { tile: TILE, tileElevation: 0, subCell: 0, worldPosition: { x: 0, y: 0, z: 0 } };
    obj.zone = ZoneType.Ground;
    obj.onBridge = false;
    obj.purchaseValue = rules.cost;
    obj.unitOrderTrait = { addTask: () => undefined };
    obj.moveTrait = { isMoving: () => false };
    // conditionYellow and conditionRed: rulesmd.ini [AudioVisual] 50% and 25%.
    obj.healthTrait = new HealthTrait(rules.strength, obj, 0.5, 0.25);
    obj.addTrait(obj.healthTrait);
    obj.invulnerableTrait = new InvulnerableTrait();
    obj.addTrait(obj.invulnerableTrait);
    if (!rules.immuneToPsionics) {
        obj.mindControllableTrait = new MindControllableTrait(obj);
        obj.addTrait(obj.mindControllableTrait);
    }
    if (rules.crewed) {
        obj.addTrait(new CrewedTrait());
    }
    // Building.ts gives an absorber no transport trait; Vehicle.ts gives a transport one.
    if (rules.infantryAbsorb) {
        obj.absorbTrait = new AbsorbTrait(obj);
        obj.addTrait(obj.absorbTrait);
    }
    else if (rules.passengers) {
        obj.transportTrait = new TransportTrait(obj);
        obj.addTrait(obj.transportTrait);
    }
    if (rules.canBeOccupied) {
        // [CombatDamage] occupy values are not read by these tests: nothing fires.
        obj.garrisonTrait = new GarrisonTrait(obj, 0.25, rules.maxNumberOccupants,
            { occupyDamageMultiplier: 1, occupyRofMultiplier: 1, occupyWeaponRange: 5 });
        obj.addTrait(obj.garrisonTrait);
    }
    if (rules.wall) {
        // Kept off the trait list: its spawn hook joins wall pieces on a real map.
        obj.wallTrait = new WallTrait();
    }
    return obj;
}

/** A new object of `owner`, spawned on the map. */
function spawn(game: any, name: string, owner: Player): any {
    const obj = build(game, name);
    game.changeObjectOwner(obj, owner);
    game.spawnObject(obj, TILE);
    return obj;
}

/** Puts `unit` into `transport` as EnterTransportTask does (EnterTransportTask.ts:148-158). */
function board(game: any, unit: any, transport: any): void {
    game.limboObject(unit, { selected: false, controlGroup: undefined, inTransport: true });
    transport.transportTrait.units.push(unit);
}

/** Puts `man` into the Bio Reactor `reactor` as AbsorbIntoBuildingTask.onEnter does (AbsorbIntoBuildingTask.ts:72-84). */
function absorb(game: any, man: any, reactor: any): void {
    game.limboObject(man, { selected: false, controlGroup: undefined, inTransport: true });
    reactor.absorbTrait.store(man);
}

/** A Yuri Clone of `owner`: one capture node (MindControllerTrait, maxCapacity 1). */
function yuri(game: any, owner: Player): any {
    const clone = spawn(game, 'YURI', owner);
    clone.mindControllerTrait = new MindControllerTrait(clone, 1, false);
    clone.addTrait(clone.mindControllerTrait);
    return clone;
}

const destroyed = (events: any[]) => events.filter(e => e.type === EventType.ObjectDestroy).map(e => e.target);

describe('a defeated house loses every techno it originally owned (SPEC-END-19)', () => {
    test('AC-1: infantry, a vehicle, a building and a captured tech building are all destroyed', () => {
        const { game, red, blue, civilian } = makeGame();
        const gi = spawn(game, 'E1', red);
        const tank = spawn(game, 'MTNK', red);
        const plant = spawn(game, 'GAPOWR', red);
        // Captured earlier: an engineer capture only changes the owner (retail 0x519630).
        const derrick = spawn(game, 'CAOILD', red);
        expect(derrick.rules.returnable && derrick.rules.needsEngineer).toBe(true);
        const enemyTank = spawn(game, 'MTNK', blue);

        game.removeAllPlayerAssets(red);

        for (const obj of [gi, tank, plant, derrick]) {
            expect(obj.isDestroyed).toBe(true);
        }
        expect(red.getOwnedObjects(true)).toEqual([]);
        expect(civilian.getOwnedObjects(true)).toEqual([]);
        expect(enemyTank.isDestroyed).toBe(false);
        expect(blue.getOwnedObjects(true)).toEqual([enemyTank]);
    });

    test('AC-1: updateDefeatedPlayers runs the walk for a house with no Short Game asset', () => {
        const { game, red, blue, events } = makeGame({ shortGame: true });
        const gi = spawn(game, 'E1', red);
        const tank = spawn(game, 'MTNK', red);
        const enemyPlant = spawn(game, 'GAPOWR', blue);

        game.updateDefeatedPlayers([red, blue]);

        expect(red.defeated).toBe(true);
        expect(blue.defeated).toBe(false);
        expect(gi.isDestroyed).toBe(true);
        expect(tank.isDestroyed).toBe(true);
        expect(enemyPlant.isDestroyed).toBe(false);
        // The order of updateDefeatedPlayers: the assets go before the event.
        const types = events.map(e => e.type);
        expect(types.lastIndexOf(EventType.ObjectDestroy)).toBeLessThan(types.indexOf(EventType.PlayerDefeated));
    });

    // The house owned infantry before its miner, as with a lobby's starting units.
    test('the walk runs in creation order: a slave older than its miner dies, a younger one joins Civilian', () => {
        const { game, red, civilian } = makeGame();
        const slave = () => {
            const s = spawn(game, 'E1', red);
            s.unitOrderTrait = { addTask: () => undefined, stopSlaveWork: () => undefined };
            return s;
        };
        const older = slave();
        const miner = spawn(game, 'GAPOWR', red);
        const younger = slave();
        const manager: any = new SlaveMinerTrait(2);
        manager.slaves.add(older).add(younger);
        miner.addTrait(manager);

        game.removeAllPlayerAssets(red);

        expect([older.isDestroyed, miner.isDestroyed, younger.isDestroyed]).toEqual([true, true, false]);
        expect(younger.owner === civilian).toBe(true);
    });

    test('AC-2: a passenger dies with the transport of its house', () => {
        const { game, red } = makeGame();
        const fortress = spawn(game, 'BFRT', red);
        const gi = spawn(game, 'E1', red);
        board(game, gi, fortress);
        expect(gi.limboData).toBeDefined();

        game.removeAllPlayerAssets(red);

        expect(fortress.isDestroyed).toBe(true);
        expect(gi.isDestroyed).toBe(true);
        expect(red.getOwnedObjects(true)).toEqual([]);
    });

    test('AC-2: a passenger inside a transport that lives is destroyed there and leaves its list', () => {
        const { game, red, blue, civilian } = makeGame();
        // An allied house may board (EnterTransportTask.isAllowed: areFriendly).
        const fortress = spawn(game, 'BFRT', blue);
        const gi = spawn(game, 'E1', red);
        const ownPassenger = spawn(game, 'E1', blue);
        board(game, gi, fortress);
        board(game, ownPassenger, fortress);

        game.removeAllPlayerAssets(red);

        expect(gi.isDestroyed).toBe(true);
        expect(fortress.isDestroyed).toBe(false);
        expect(fortress.transportTrait.units).toEqual([ownPassenger]);
        expect(ownPassenger.isDestroyed).toBe(false);
        expect(red.getOwnedObjects(true)).toEqual([]);
        expect(civilian.getOwnedObjects(true)).toEqual([]);
    });

    test('AC-2: a garrison occupant is unloaded and destroyed, with the building its house took', () => {
        const { game, red, civilian, events } = makeGame();
        const center = spawn(game, 'CACHIG04', civilian);
        const gi = spawn(game, 'E1', red);
        const enter: any = Object.create(GarrisonBuildingTask.prototype);
        enter.game = game;
        enter.target = center;
        enter.onEnter(gi);
        expect(gi.limboData).toBeDefined();
        expect(center.owner).toBe(red);
        events.length = 0;

        game.removeAllPlayerAssets(red);

        expect(gi.isDestroyed).toBe(true);
        // Retail (d): the occupied building belongs to the house and takes the hit.
        expect(center.isDestroyed).toBe(true);
        // Retail BuildingClass::ReceiveDamage unloads the garrison (c:57935):
        // the occupant leaves, then the same walk kills him on the map.
        const types = events.map(e => e.type);
        expect(types).toContain(EventType.BuildingEvacuate);
        expect(destroyed(events)).toEqual([center, gi]);
        expect(red.getOwnedObjects(true)).toEqual([]);
    });

    test('AC-3: an object under the Iron Curtain is destroyed', () => {
        const { game, red } = makeGame();
        const tank = spawn(game, 'MTNK', red);
        tank.invulnerableTrait.setActiveFor(750, game.currentTick);
        expect(tank.invulnerableTrait.isActive()).toBe(true);
        // Control: the same warhead through the defences does nothing to it.
        const c4 = new Warhead(game.rules.getWarhead('Super'));
        expect(c4.computeDamage(tank.healthTrait.getHitPoints(), tank, game)).toBe(0);

        game.removeAllPlayerAssets(red);

        expect(tank.isDestroyed).toBe(true);
    });

    test('AC-4: the kill is a lethal hit: full damage with no attacker, the C4 warhead death, the crew of a building', () => {
        const { game, red, events, created } = makeGame();
        const plant = spawn(game, 'GAPOWR', red);
        const gi = spawn(game, 'E1', red);

        game.removeAllPlayerAssets(red);

        const hits = events.filter(e => e.type === EventType.InflictDamage);
        const plantHit = hits.find(e => e.target === plant);
        expect(plantHit.damageHitPoints).toBe(750);
        expect(plantHit.attacker).toBeUndefined();
        expect(plantHit.currentHealth).toBe(0);
        expect(hits.find(e => e.target === gi).damageHitPoints).toBe(125);
        // [Super] InfDeath=2, set by the warhead's death branch.
        expect(gi.infDeathType).toBe(2);
        // Crewed=yes, purchase value 800 over AlliedSurvivorDivisor 500: one GI leaves the plant.
        expect(created.map(unit => unit.name)).toEqual(['E1']);
        // No attack notification: retail raises it only for a hit with an attacker (c:57954-57963).
        expect(events.some(e => e.type === EventType.ObjectAttacked)).toBe(false);
    });

    test('AC-5: a crew survivor that the defeat creates dies in the same defeat', () => {
        const { game, red, created } = makeGame();
        spawn(game, 'GAPOWR', red);

        game.removeAllPlayerAssets(red);

        expect(created.length).toBe(1);
        const survivor = created[0];
        expect(survivor.isDestroyed).toBe(true);
        expect(red.getOwnedObjects(true)).toEqual([]);
    });

    test('a vehicle leaves no crew: PreventPassengerEscape', () => {
        const { game, red, created } = makeGame();
        const tank = spawn(game, 'MTNK', red);
        // The port gives a crew to a vehicle with Crewed=yes; stock MTNK has none.
        tank.addTrait(new CrewedTrait());

        game.removeAllPlayerAssets(red);

        expect(tank.isDestroyed).toBe(true);
        expect(created).toEqual([]);
    });

    test('an aircraft in the air is sent down, and the walk ends', () => {
        const { game, red } = makeGame();
        const intruder = spawn(game, 'ORCA', red);
        intruder.zone = ZoneType.Air;
        intruder.crashableTrait = new CrashableTrait(intruder);
        intruder.addTrait(intruder.crashableTrait);

        game.removeAllPlayerAssets(red);

        expect(intruder.isCrashing).toBe(true);
        expect(intruder.healthTrait.getHitPoints()).toBe(0);
        expect(intruder.isDestroyed).toBe(false);
    });
});

describe('mind control at the defeat (SPEC-END-20, SPEC-END-21)', () => {
    test('AC-6: a captive of the defeated house lives and goes back to its owner', () => {
        const { game, red, blue } = makeGame();
        const clone = yuri(game, red);
        const captive = spawn(game, 'MTNK', blue);
        clone.mindControllerTrait.control(captive, game);
        expect(captive.owner).toBe(red);

        game.removeAllPlayerAssets(red);

        expect(clone.isDestroyed).toBe(true);
        expect(captive.isDestroyed).toBe(false);
        expect(captive.healthTrait.getHitPoints()).toBe(300);
        expect(captive.owner).toBe(blue);
        expect(captive.mindControllableTrait.isActive()).toBe(false);
        expect(red.getOwnedObjects(true)).toEqual([]);
    });

    test('AC-7: a unit of the defeated house that an enemy controller holds stays alive', () => {
        const { game, red, blue, civilian } = makeGame({ shortGame: true });
        spawn(game, 'GAPOWR', blue);
        const clone = yuri(game, blue);
        const held = spawn(game, 'MTNK', red);
        clone.mindControllerTrait.control(held, game);
        expect(held.owner).toBe(blue);

        // Red owns nothing now: the real defeat check takes it.
        game.updateDefeatedPlayers([red, blue]);

        expect(red.defeated).toBe(true);
        expect(blue.defeated).toBe(false);
        expect(held.isDestroyed).toBe(false);
        expect(held.owner).toBe(blue);
        expect(held.mindControllableTrait.getController()).toBe(clone);
        // Retail 0x472330: the capture record names the civilian house.
        expect(held.mindControllableTrait.getOriginalOwner()).toBe(civilian);
    });

    test('AC-8: a later release gives that unit to the civilian house', () => {
        const { game, red, blue, civilian } = makeGame({ shortGame: true });
        spawn(game, 'GAPOWR', blue);
        const clone = yuri(game, blue);
        const held = spawn(game, 'MTNK', red);
        clone.mindControllerTrait.control(held, game);
        game.updateDefeatedPlayers([red, blue]);

        // The controller dies: MindControllerTrait frees what it holds.
        game.destroyObject(clone, undefined);

        expect(held.isDestroyed).toBe(false);
        expect(held.owner).toBe(civilian);
        expect(held.mindControllableTrait.isActive()).toBe(false);
        expect(red.getOwnedObjects(true)).toEqual([]);
    });

    test('AC-7: with no civilian house the held unit is destroyed', () => {
        const { game, red, blue } = makeGame({ civilian: false });
        const clone = yuri(game, blue);
        const held = spawn(game, 'MTNK', red);
        clone.mindControllerTrait.control(held, game);

        game.removeAllPlayerAssets(red);

        expect(held.isDestroyed).toBe(true);
        expect(clone.isDestroyed).toBe(false);
        expect(clone.mindControllerTrait.getTargets()).toEqual([]);
    });

    test('a permanent capture has no capture record: the unit follows its present owner', () => {
        const { game, red, blue } = makeGame();
        // The Psychic Dominator: the owner changes and no record stays (PsyDom::Fire 0x53B080).
        const taken = spawn(game, 'MTNK', blue);
        game.changeObjectOwner(taken, red);
        taken.mindControllableTrait.makePermanent();
        const lost = spawn(game, 'MTNK', red);
        game.changeObjectOwner(lost, blue);
        lost.mindControllableTrait.makePermanent();

        game.removeAllPlayerAssets(red);

        expect(taken.isDestroyed).toBe(true);
        expect(lost.isDestroyed).toBe(false);
        expect(lost.owner).toBe(blue);
    });
});

describe('walls keep the port rule (game-end fork 2)', () => {
    test('AC-9: a wall of the defeated house goes to the civilian house', () => {
        const { game, red, civilian } = makeGame();
        const wall = spawn(game, 'GAWALL', red);
        spawn(game, 'E1', red);

        game.removeAllPlayerAssets(red);

        expect(wall.isDestroyed).toBe(false);
        expect(wall.healthTrait.getHitPoints()).toBe(300);
        expect(wall.owner).toBe(civilian);
        expect(red.getOwnedObjects(true)).toEqual([]);
    });
});

describe('a Bio Reactor of the defeated house kills what it holds (game-end fork 6)', () => {
    // Retail: the death 0x4415F0 sets building+0x6E0 under IgnoreDefenses
    // (asm:117746-117750). EjectCrew 0x442D90 then kills each absorbed object
    // and tests no owner (c:58286-58300).
    test('a man of a living house inside the reactor dies with it, and no man comes out', () => {
        const { game, red, blue, civilian } = makeGame();
        const reactor = spawn(game, 'YAPOWR', red);
        // An allied house may enter (AbsorbIntoBuildingTask.isAllowed: areFriendly).
        const blueMan = spawn(game, 'E1', blue);
        const redMan = spawn(game, 'E1', red);
        absorb(game, blueMan, reactor);
        absorb(game, redMan, reactor);
        const released: any[] = [];
        const unlimbo = game.unlimboObject.bind(game);
        game.unlimboObject = (obj: any, tile: any) => {
            released.push(obj);
            unlimbo(obj, tile);
        };

        game.removeAllPlayerAssets(red);

        expect(reactor.isDestroyed).toBe(true);
        expect(blueMan.isDestroyed).toBe(true);
        expect(redMan.isDestroyed).toBe(true);
        expect(released).toEqual([]);
        expect(blue.getOwnedObjects(true)).toEqual([]);
        expect(civilian.getOwnedObjects(true)).toEqual([]);
        expect(red.getOwnedObjects(true)).toEqual([]);
    });
});

describe('a rule set with no C4 warhead', () => {
    test('the defeat logs, destroys the objects silently and still sends PlayerDefeated', () => {
        const { game, red, blue, events } = makeGame({ shortGame: true });
        spawn(game, 'GAPOWR', blue);
        const gi = spawn(game, 'E1', red);
        const tank = spawn(game, 'MTNK', red);
        // A mod without [CombatDamage] C4Warhead: CombatDamageRules keeps '',
        // and the real Rules.getWarhead throws on the unknown section.
        const noWarheads = { warheadRules: new Map(), ini: new IniFile('') };
        game.rules.combatDamage = { c4Warhead: '' };
        game.rules.getWarhead = (name: string) => Rules.prototype.getWarhead.call(noWarheads, name);
        const errors = spyOn(console, 'error').mockImplementation(() => undefined);
        try {
            game.updateDefeatedPlayers([red, blue]);
            expect(errors.mock.calls.some(call => String(call[0]).startsWith('[Game] removeAllPlayerAssets'))).toBe(true);
        }
        finally {
            errors.mockRestore();
        }

        expect(red.defeated).toBe(true);
        expect(gi.isDestroyed).toBe(true);
        expect(tank.isDestroyed).toBe(true);
        expect(events.some(e => e.type === EventType.PlayerDefeated)).toBe(true);
        // The silent destroy: no hit event.
        expect(events.some(e => e.type === EventType.InflictDamage)).toBe(false);
    });
});
