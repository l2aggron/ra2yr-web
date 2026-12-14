import { describe, expect, test } from 'bun:test';
// Game sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { Game, GameStatus } from '@/game/Game';
import { Alliances, AllianceStatus } from '@/game/Alliances';
import { Country } from '@/game/Country';
import { Player } from '@/game/Player';
import { PlayerList } from '@/game/PlayerList';
import { Traits } from '@/game/Traits';
import { SideType } from '@/game/SideType';
import { ObjectType } from '@/engine/type/ObjectType';
import { EventDispatcher } from '@/util/event';
import { IniFile } from '@/data/IniFile';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { GameObject } from '@/game/gameobject/GameObject';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';
import { VeteranTrait } from '@/game/gameobject/trait/VeteranTrait';
import { HealthTrait } from '@/game/gameobject/trait/HealthTrait';
import { InvulnerableTrait } from '@/game/gameobject/trait/InvulnerableTrait';
import { SellTrait } from '@/game/trait/SellTrait';

// Task house-path-score (yr-port 1.9j), SPEC-END-13 rows 43, 44, 46 and SPEC-VET-24. Retail
// RegisterKill(House) 0x703230 (c:636361-636428), reached from ReceiveDamage 0x5F5390
// (c:418993-419000) when the source house is not the destroyer techno's owner, scores the victim
// cost and counts the Loss with no DontScore gate, counts no Kill for a DontScore type and runs no
// experience chain. RegisterDestruction 0x702D40 (techno path) wraps all of it in `if (!DontScore)`.
// The tests drive the real destroyObject on the stand-in objects of ScoreValue.test.ts.

const RULES_INI = `
[MTNK]
Name=Grizzly Battle Tank
Strength=300
Armor=heavy
TechLevel=2
Cost=700
Points=25
Size=3

[V3ROCKET]
Name=V3 Rocket Launcher
Strength=100
Armor=light
TechLevel=10
DontScore=yes
Points=30
Cost=800
Size=3

[GAWALL]
Name=Allied Wall
Strength=300
Armor=concrete
TechLevel=1
Wall=yes
Insignificant=yes
Cost=100
Points=5
`;
const INI = new IniFile(RULES_INI);
const TYPES: Record<string, ObjectType> = {
    MTNK: ObjectType.Vehicle, V3ROCKET: ObjectType.Vehicle, GAWALL: ObjectType.Building,
};
const technoRules = (name: string) => new TechnoRules(TYPES[name], INI.getSection(name) as any, 0, {} as any);

const PLAYABLE = new Country({
    id: 'Americans', side: SideType.GDI, name: 'Americans', multiplay: true, multiplayPassive: false,
    veteranAircraft: [], veteranInfantry: [], veteranUnits: [], getCountry: () => undefined as any,
} as any);
const TILE: any = { rx: 10, ry: 10, z: 0 };

class Stand extends GameObject {
    isTechno() { return true; }
    isBuilding() { return this.type === ObjectType.Building; }
    isInfantry() { return false; }
    isVehicle() { return this.type === ObjectType.Vehicle; }
    isAircraft() { return false; }
    isUnit() { return !this.isBuilding(); }
    getFoundation() { return this.art.foundation; }
    get veteranLevel() { return (this as any).veteranTrait?.veteranLevel ?? VeteranLevel.None; }
}

function newPlayer(name: string, id: number): Player {
    const player = new Player(name, PLAYABLE, id);
    player.isAi = true;
    player.powerTrait = { getBlackoutDuration: () => 0, power: 0, drain: 0 } as any;
    return player;
}

function makeGame() {
    const playerList = new PlayerList();
    const alliances = new Alliances(playerList);
    const red = newPlayer('Red', 0);
    const blue = newPlayer('Blue', 1);
    for (const player of [red, blue]) {
        playerList.addPlayer(player);
    }
    const game: any = Object.create(Game.prototype);
    game.updatableObjects = new Set();
    game.playerList = playerList;
    game.alliances = alliances;
    game.status = GameStatus.Started;
    game._onEnd = new EventDispatcher();
    game._onResultFlagged = new EventDispatcher();
    game.currentTick = 0;
    game.traits = new Traits();
    game.events = { dispatch: () => undefined };
    game.unitSelection = { removeFromSelection: () => undefined, removeUnitsFromGroup: () => undefined };
    game.world = { removeObject: () => undefined };
    game.rules = { general: {} };
    game.map = { getTileZone: () => ZoneType.Ground };
    game.generateRandomInt = (min: number) => min;
    game.sellTrait = new SellTrait(game, { refundPercent: 0.5 });
    game.doSpawnObject = (obj: any, tile: any) => {
        obj.position.tile = tile;
        obj.onSpawn(game);
    };
    game.doUnspawnObject = (obj: any) => obj.onUnspawn(game);
    return { game, red, blue };
}

let nextId = 1;
function spawn(game: any, name: string, owner: Player): any {
    const rules: any = technoRules(name);
    const obj: any = new Stand(TYPES[name], name, rules, { foundation: { width: 1, height: 1 } });
    obj.id = nextId++;
    obj.position = { tile: TILE, tileElevation: 0, subCell: 0, worldPosition: { x: 0, y: 0, z: 0 } };
    obj.zone = ZoneType.Ground;
    obj.purchaseValue = rules.cost;
    obj.healthTrait = new HealthTrait(rules.strength, obj, 0.5, 0.25);
    obj.addTrait(obj.healthTrait);
    obj.invulnerableTrait = new InvulnerableTrait();
    obj.addTrait(obj.invulnerableTrait);
    game.changeObjectOwner(obj, owner);
    game.spawnObject(obj, TILE);
    return obj;
}

/** A Grizzly with a real VeteranTrait: promotion needs 700 x 3 = 2100 xp, so one 700-cost kill adds 700. */
function spawnShooter(game: any, owner: Player): any {
    const shooter = spawn(game, 'MTNK', owner);
    shooter.veteranTrait = new VeteranTrait(shooter, {
        veteranRatio: 3, veteranCap: VeteranLevel.Elite, veteranSpeed: 1, veteranArmor: 1,
        veteranCombat: 1, veteranROF: 1, veteranSight: 1,
    } as any);
    shooter.addTrait(shooter.veteranTrait);
    return shooter;
}
const xpOf = (techno: any) => techno.veteranTrait.debugGetState().xp;

/** The house path: a source house and no destroyer techno (retail RegisterKill(House)). */
const killHouse = (game: any, victim: any, player: Player) => game.destroyObject(victim, { player });

describe('house path: RegisterKill(House) 0x703230 has no DontScore gate (SPEC-END-13)', () => {
    test('AC-1: a DontScore enemy victim gives its cost for its owner', () => {
        const { game, red, blue } = makeGame();
        const rocket = spawn(game, 'V3ROCKET', blue);
        expect(rocket.rules.dontScore).toBe(true);
        killHouse(game, rocket, red);
        expect(red.score).toBe(800);
    });

    test('AC-2: a DontScore allied victim gives 0', () => {
        const { game, red } = makeGame();
        const green = newPlayer('Green', 3);
        game.playerList.addPlayer(green);
        game.alliances.setAlliance(red, green, AllianceStatus.Formed);
        killHouse(game, spawn(game, 'V3ROCKET', green), red);
        expect(red.score).toBe(0);
    });

    test('AC-4 / AC-5: a DontScore victim counts a Loss and no Kill', () => {
        const { game, red, blue } = makeGame();
        killHouse(game, spawn(game, 'V3ROCKET', blue), red);
        expect(blue.getUnitsLost()).toBe(1);
        expect(red.getUnitsKilled()).toBe(0);
    });

    test('AC-6: an Insignificant building counts no Loss', () => {
        const { game, red, blue } = makeGame();
        const wall = spawn(game, 'GAWALL', blue);
        expect(wall.rules.insignificant).toBe(true);
        killHouse(game, wall, red);
        expect(blue.getUnitsLost()).toBe(0);
        expect(red.getUnitsKilled()).toBe(0);
    });

    test('a normal victim on the house path keeps its Kill and Loss', () => {
        const { game, red, blue } = makeGame();
        killHouse(game, spawn(game, 'MTNK', blue), red);
        expect(red.score).toBe(700);
        expect(red.getUnitsKilled()).toBe(1);
        expect(blue.getUnitsLost()).toBe(1);
    });
});

describe('house path runs no experience chain (SPEC-VET-24)', () => {
    test('AC-10: control, an obj owned by the attacker player gains the kill xp', () => {
        const { game, red, blue } = makeGame();
        const shooter = spawnShooter(game, red);
        game.destroyObject(spawn(game, 'MTNK', blue), { player: red, obj: shooter });
        expect(xpOf(shooter)).toBe(700);
    });

    test('AC-8: an obj owned by a house other than the attacker player gains no xp', () => {
        const { game, red, blue } = makeGame();
        const shooter = spawnShooter(game, blue);
        // The shot was fired for red; blue owns the shooter now (parasite, temporal, sonic).
        // The victim is red's: an enemy of the blue shooter, so the techno path would give 700 xp.
        game.destroyObject(spawn(game, 'MTNK', red), { player: red, obj: shooter });
        expect(xpOf(shooter)).toBe(0);
    });

    test('AC-9: a destroyer owned by a house other than the attacker player gains no xp', () => {
        const { game, red, blue } = makeGame();
        const shooter = spawnShooter(game, blue);
        game.destroyObject(spawn(game, 'MTNK', red), { player: red, destroyer: shooter });
        expect(xpOf(shooter)).toBe(0);
    });

    test('a destroyer owned by the attacker player still gains xp', () => {
        const { game, red, blue } = makeGame();
        const shooter = spawnShooter(game, red);
        game.destroyObject(spawn(game, 'MTNK', blue), { player: red, destroyer: shooter });
        expect(xpOf(shooter)).toBe(700);
    });
});
