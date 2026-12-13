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
import { AllianceStatus } from '@/game/Alliances';
import { AbsorbTrait } from '@/game/gameobject/trait/AbsorbTrait';
import { Rules } from '@/game/rules/Rules';

// Task yr-score-kills-losses-retail (yr-port 5.5cy), SPEC-END-13, interaction
// rows 43 and 44. Retail Record_The_Kill 0x702D40 and SetOwningHouse 0x7014A0
// decide the Kills and Losses columns. The tests drive the real destroyObject,
// changeObjectOwner and Player counters on the stand-in objects of the
// DefeatDestroyAll test.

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

[V3ROCKET]
Name=V3 Rocket Launcher
Strength=100
Armor=light
TechLevel=10
DontScore=yes
Points=30
Cost=800
Size=3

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
    MTNK: ObjectType.Vehicle, V3ROCKET: ObjectType.Vehicle, BFRT: ObjectType.Vehicle, ORCA: ObjectType.Aircraft,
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
    game.playerList = playerList;
    game.alliances = alliances;
    game.status = GameStatus.Started;
    game._onEnd = new EventDispatcher();
    game._onResultFlagged = new EventDispatcher();
    game.gameOpts = { shortGame: options.shortGame ?? true, humanPlayers: [], aiPlayers: [{}, {}] };
    game.currentTick = 0;
    game.traits = new Traits();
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

const kill = (game: any, victim: any, killerPlayer?: Player) =>
    game.destroyObject(victim, killerPlayer ? { player: killerPlayer } : undefined);

describe('Kills and Losses follow retail (SPEC-END-13)', () => {
    test('AC-1: a kill counts for an enemy, an allied and a civilian victim', () => {
        const { game, red, blue, civilian } = makeGame();
        const green = new Player('Green', PLAYABLE, 3);
        green.isAi = true;
        game.playerList.addPlayer(green);
        game.alliances.setAlliance(red, green, AllianceStatus.Formed);
        kill(game, spawn(game, 'MTNK', blue), red);
        expect(red.getUnitsKilled()).toBe(1);
        kill(game, spawn(game, 'MTNK', green), red);
        expect(red.getUnitsKilled()).toBe(2);
        kill(game, spawn(game, 'E1', civilian), red);
        expect(red.getUnitsKilled()).toBe(3);
        expect(red.getUnitsKilled(ObjectType.Infantry)).toBe(1);
    });

    test('AC-2: a DontScore type changes neither Kills nor Losses', () => {
        const { game, red, blue } = makeGame();
        const rocket = spawn(game, 'V3ROCKET', blue);
        expect(rocket.rules.dontScore).toBe(true);
        kill(game, rocket, red);
        expect(red.getUnitsKilled()).toBe(0);
        expect(blue.getUnitsLost()).toBe(0);
    });

    test('AC-3: an Insignificant building changes neither Kills nor Losses, a normal building counts', () => {
        const { game, red, blue } = makeGame();
        const wall = spawn(game, 'GAWALL', blue);
        expect(wall.rules.insignificant).toBe(true);
        kill(game, wall, red);
        expect(red.getUnitsKilled()).toBe(0);
        expect(blue.getUnitsLost()).toBe(0);
        kill(game, spawn(game, 'GAPOWR', blue), red);
        expect(red.getUnitsKilled(ObjectType.Building)).toBe(1);
        expect(blue.getUnitsLost(ObjectType.Building)).toBe(1);
    });

    test('AC-4: the present owner takes the Loss, with or without a killer', () => {
        const { game, red, blue } = makeGame();
        kill(game, spawn(game, 'MTNK', red));
        expect(red.getUnitsLost()).toBe(1);
        expect(red.getUnitsKilled()).toBe(0);
        // Mind control: the unit belongs to blue now, red is the original owner.
        const tank = spawn(game, 'MTNK', red);
        const clone = yuri(game, blue);
        tank.mindControllableTrait.controlBy(clone, game);
        expect(tank.owner).toBe(blue);
        kill(game, tank, red);
        expect(blue.getUnitsLost()).toBe(1);
        expect(red.getUnitsLost()).toBe(1);
    });

    test('AC-5: a new owner gains a Kill, a DontScore type gives none', () => {
        const { game, red, blue } = makeGame();
        const plant = spawn(game, 'GAPOWR', red);
        game.changeObjectOwner(plant, blue);
        expect(blue.getUnitsKilled(ObjectType.Building)).toBe(1);
        expect(red.getUnitsKilled()).toBe(0);
        game.changeObjectOwner(plant, blue);
        expect(blue.getUnitsKilled()).toBe(1);
        // Mind control goes through the same owner change.
        const tank = spawn(game, 'MTNK', red);
        tank.mindControllableTrait.controlBy(yuri(game, blue), game);
        expect(blue.getUnitsKilled(ObjectType.Vehicle)).toBe(1);
        game.changeObjectOwner(spawn(game, 'V3ROCKET', red), blue);
        expect(blue.getUnitsKilled(ObjectType.Vehicle)).toBe(1);
    });

    test('AC-6: the first owner at creation leaves Kills at 0', () => {
        const { game, red } = makeGame();
        game.createUnitForPlayer(technoRules('MTNK'), red);
        spawn(game, 'E1', red);
        expect(red.getUnitsKilled()).toBe(0);
        expect(red.getUnitsLost()).toBe(0);
    });

    test('AC-7: the score of a kill of an enemy stays points of the victim', () => {
        const { game, red, blue, civilian } = makeGame();
        kill(game, spawn(game, 'MTNK', blue), red);
        expect(red.score).toBe(25);
        // An allied victim gives no score, though it counts as a Kill.
        const green = new Player('Green', PLAYABLE, 3);
        green.isAi = true;
        game.playerList.addPlayer(green);
        game.alliances.setAlliance(red, green, AllianceStatus.Formed);
        kill(game, spawn(game, 'MTNK', green), red);
        expect(red.score).toBe(25);
        // A civilian victim: the combatant gate of the old score line holds.
        kill(game, spawn(game, 'E1', civilian), red);
        expect(red.score).toBe(25);
        expect(red.getUnitsKilled()).toBe(3);
    });
});
