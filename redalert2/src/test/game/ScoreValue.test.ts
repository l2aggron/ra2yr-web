import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
// Game sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import { HarvesterTrait, HarvesterStatus } from '@/game/gameobject/trait/HarvesterTrait';
import { ReturnOreTask } from '@/game/gameobject/task/harvester/ReturnOreTask';
import { Game, GameStatus } from '@/game/Game';
import { Alliances, AllianceStatus } from '@/game/Alliances';
import { Country } from '@/game/Country';
import { Player } from '@/game/Player';
import { PlayerList } from '@/game/PlayerList';
import { Prng } from '@/game/Prng';
import { Traits } from '@/game/Traits';
import { SideType } from '@/game/SideType';
import { ObjectType } from '@/engine/type/ObjectType';
import { EventDispatcher } from '@/util/event';
import { IniFile } from '@/data/IniFile';
import { Strings } from '@/data/Strings';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { GameObject } from '@/game/gameobject/GameObject';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';
import { HealthTrait } from '@/game/gameobject/trait/HealthTrait';
import { InvulnerableTrait } from '@/game/gameobject/trait/InvulnerableTrait';
import { MindControllableTrait } from '@/game/gameobject/trait/MindControllableTrait';
import { MindControllerTrait } from '@/game/gameobject/trait/MindControllerTrait';
import { SellTrait } from '@/game/trait/SellTrait';
import { buildScoreView } from '@/gui/screen/mainMenu/score/ScoreTable';

// Task yr-score-value-retail (yr-port 5.5cx), SPEC-END-13, interaction rows 46
// and 47. Retail Record_The_Kill 0x702D40 (c:636133-636225), SetOwningHouse
// 0x7014A0 (c:635191-635192), HouseClass::GiveTiberium 0x4F9610 (c:210974-210982)
// and MPScore 0x5C98A0 (c:381243-381249) decide the Score column. The tests
// drive the real destroyObject, changeObjectOwner, end, ReturnOreTask and
// buildScoreView on the stand-in objects of ScoreKillsLosses.test.ts.

/**
 * Excerpts of kflow/sources/gamemd-decompile/cache/rulesmd.ini. Every Points=
 * differs from its Cost=, so a score that reads Points= shows. TESTPLANT is a
 * modded NAINDP (stock BuildingsCostBonus=1) that discounts its own type.
 */
const RULES_INI = `
[E1]
Name=GI
Strength=125
Armor=none
TechLevel=1
Cost=200
Points=10
Size=1

[YURI]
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

[GAPOWR]
Name=Allied Power Plant
Strength=750
Armor=wood
TechLevel=1
Cost=800
Points=40
Capturable=true

[V3ROCKET]
Name=V3 Rocket Launcher
Strength=100
Armor=light
TechLevel=10
DontScore=yes
Points=30
Cost=800
Size=3

[NAINDP]
Name=Soviet Industrial Plant
BuildCat=Resource
Strength=1000
Points=30
Armor=wood
Cost=2500
FactoryPlant=yes
InfantryCostBonus=1
UnitsCostBonus=0.75
AircraftCostBonus=1
BuildingsCostBonus=1
DefensesCostBonus=1

[TESTPLANT]
Name=Test plant, a modded NAINDP
BuildCat=Resource
Strength=1000
Points=30
Armor=wood
Cost=2500
Capturable=true
FactoryPlant=yes
UnitsCostBonus=0.75
BuildingsCostBonus=0.5
`;
const INI = new IniFile(RULES_INI);

const TYPES: Record<string, ObjectType> = {
    E1: ObjectType.Infantry, YURI: ObjectType.Infantry,
    MTNK: ObjectType.Vehicle, V3ROCKET: ObjectType.Vehicle,
    GAPOWR: ObjectType.Building, NAINDP: ObjectType.Building, TESTPLANT: ObjectType.Building,
};

function technoRules(name: string): TechnoRules {
    return new TechnoRules(TYPES[name], INI.getSection(name) as any, 0, {} as any);
}

const PLAYABLE = new Country({
    id: 'Americans', side: SideType.GDI, name: 'Americans', multiplay: true, multiplayPassive: false,
    veteranAircraft: [], veteranInfantry: [], veteranUnits: [], getCountry: () => undefined as any,
} as any);
const CIVILIAN = new Country({
    id: 'Neutral', side: SideType.Civilian, name: 'Neutral', multiplay: false, multiplayPassive: true,
    veteranAircraft: [], veteranInfantry: [], veteranUnits: [], getCountry: () => undefined as any,
} as any);

const TILE: any = { rx: 10, ry: 10, z: 0 };

/** A techno stand-in on the real GameObject base, with the Techno veteranLevel getter. */
class Stand extends GameObject {
    veteranTrait?: { veteranLevel: VeteranLevel };
    isTechno() { return true; }
    isBuilding() { return this.type === ObjectType.Building; }
    isInfantry() { return this.type === ObjectType.Infantry; }
    isVehicle() { return this.type === ObjectType.Vehicle; }
    isAircraft() { return this.type === ObjectType.Aircraft; }
    isUnit() { return !this.isBuilding(); }
    getFoundation() { return this.art.foundation; }
    get veteranLevel() { return this.veteranTrait?.veteranLevel ?? VeteranLevel.None; }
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
    const civilian = new Player('Civilian', CIVILIAN, 2);
    for (const player of [red, blue, civilian]) {
        playerList.addPlayer(player);
    }
    const game: any = Object.create(Game.prototype);
    // Game.destroyObject and Game.limboObject walk it for bullets whose owner leaves (1.9h); none fly here.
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
    // decideCaptureFate (mind control): one fate table for every state, entry 5, do nothing.
    game.rules = { general: { aiCaptureLowMoneyMark: 0, aiCaptureWoundedMark: 0, aiCaptureNormal: [0, 0, 0, 0, 100] } };
    game.map = { getTileZone: () => ZoneType.Ground };
    game.generateRandomInt = (min: number) => min;
    // rulesmd.ini:25 RefundPercent=50%; the score reads the purchase value, not the refund.
    game.sellTrait = new SellTrait(game, { refundPercent: 0.5 });
    game.doSpawnObject = (obj: any, tile: any) => {
        obj.position.tile = tile;
        obj.onSpawn(game);
    };
    game.doUnspawnObject = (obj: any) => obj.onUnspawn(game);
    return { game, red, blue, civilian };
}

let nextId = 1;
function build(name: string, veteranLevel?: VeteranLevel): any {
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
    if (!rules.immuneToPsionics && !obj.isBuilding()) {
        obj.mindControllableTrait = new MindControllableTrait(obj);
        obj.addTrait(obj.mindControllableTrait);
    }
    if (veteranLevel !== undefined) {
        obj.veteranTrait = { veteranLevel };
    }
    return obj;
}

function spawn(game: any, name: string, owner: Player, veteranLevel?: VeteranLevel): any {
    const obj = build(name, veteranLevel);
    game.changeObjectOwner(obj, owner);
    game.spawnObject(obj, TILE);
    return obj;
}

const kill = (game: any, victim: any, killerPlayer?: Player) =>
    game.destroyObject(victim, killerPlayer ? { player: killerPlayer } : undefined);

function addAlly(game: any, of: Player, name: string, id: number): Player {
    const ally = newPlayer(name, id);
    game.playerList.addPlayer(ally);
    game.alliances.setAlliance(of, ally, AllianceStatus.Formed);
    return ally;
}

describe('a kill scores the victim cost (SPEC-END-13, row 46)', () => {
    test('AC-1: an enemy victim gives its cost for its owner, a civilian victim too', () => {
        const { game, red, blue, civilian } = makeGame();
        kill(game, spawn(game, 'MTNK', blue), red);
        expect(red.score).toBe(700);
        // No combatant test: the civilian house is not a combatant.
        expect(civilian.isCombatant()).toBe(false);
        kill(game, spawn(game, 'E1', civilian), red);
        expect(red.score).toBe(900);
    });

    test('AC-1: the cost is the victim owner\'s, with its factory plant discount', () => {
        const { game, red, blue } = makeGame();
        spawn(game, 'NAINDP', blue);
        // NAINDP UnitsCostBonus=0.75: floor(700 x 0.75) = 525.
        kill(game, spawn(game, 'MTNK', blue), red);
        expect(red.score).toBe(525);
    });

    test('AC-1: no original-owner test; a mind-controlled victim scores against its present owner', () => {
        const { game, red, blue } = makeGame();
        const tank = spawn(game, 'MTNK', red);
        const clone = spawn(game, 'YURI', blue);
        clone.mindControllerTrait = new MindControllerTrait(clone, 1, false);
        clone.addTrait(clone.mindControllerTrait);
        tank.mindControllableTrait.controlBy(clone, game);
        expect(tank.owner).toBe(blue);
        const before = red.score;
        kill(game, tank, red);
        expect(red.score - before).toBe(700);
    });

    test('AC-2: a veteran victim gives twice its cost, an elite victim three times', () => {
        const { game, red, blue } = makeGame();
        kill(game, spawn(game, 'MTNK', blue, VeteranLevel.Veteran), red);
        expect(red.score).toBe(1400);
        kill(game, spawn(game, 'MTNK', blue, VeteranLevel.Elite), red);
        expect(red.score).toBe(1400 + 2100);
        kill(game, spawn(game, 'MTNK', blue, VeteranLevel.None), red);
        expect(red.score).toBe(1400 + 2100 + 700);
    });

    test('AC-3: an own victim, an allied victim and a DontScore victim give 0', () => {
        const { game, red, blue } = makeGame();
        kill(game, spawn(game, 'MTNK', red, VeteranLevel.Elite), red);
        expect(red.score).toBe(0);
        const green = addAlly(game, red, 'Green', 3);
        kill(game, spawn(game, 'MTNK', green, VeteranLevel.Veteran), red);
        expect(red.score).toBe(0);
        const rocket = spawn(game, 'V3ROCKET', blue);
        expect(rocket.rules.dontScore).toBe(true);
        // A red killer techno takes the techno path RegisterDestruction 0x702D40 (house-path-score, 1.9j);
        // a bare `{ player }` is the house path, which scores a DontScore victim.
        game.destroyObject(rocket, { player: red, obj: spawn(game, 'MTNK', red) });
        expect(red.score).toBe(0);
        // No killer: nobody scores.
        kill(game, spawn(game, 'MTNK', blue));
        expect(red.score + blue.score).toBe(0);
    });

    test('AC-4: Points= is not read', () => {
        const { game, red, blue } = makeGame();
        const plant = spawn(game, 'GAPOWR', blue);
        expect(plant.rules.points).toBe(40);
        kill(game, plant, red);
        expect(red.score).toBe(800);
    });
});

describe('an owner change scores the object cost (SPEC-END-13, row 46)', () => {
    test('AC-5: the new owner gains the cost for the old owner, with no DontScore or alliance test', () => {
        const { game, red, blue } = makeGame();
        const plant = spawn(game, 'GAPOWR', red);
        game.changeObjectOwner(plant, blue);
        expect(blue.score).toBe(800);
        expect(red.score).toBe(0);
        // The same owner again: no change, no score.
        game.changeObjectOwner(plant, blue);
        expect(blue.score).toBe(800);
        game.changeObjectOwner(spawn(game, 'V3ROCKET', red), blue);
        expect(blue.score).toBe(1600);
        const green = addAlly(game, red, 'Green', 3);
        game.changeObjectOwner(spawn(game, 'MTNK', red), green);
        expect(green.score).toBe(700);
    });

    test('AC-5: the old owner\'s factory plants discount the value, the captured plant included', () => {
        const { game, red, blue } = makeGame();
        spawn(game, 'NAINDP', red);
        // A vehicle under red's NAINDP: floor(700 x 0.75); blue owns no plant.
        game.changeObjectOwner(spawn(game, 'MTNK', red), blue);
        expect(blue.score).toBe(525);
        // The captured plant still counts for red when its value is read:
        // floor(2500 x 0.5) = 1250, not the 2500 it costs once red lost it.
        const testPlant = spawn(game, 'TESTPLANT', red);
        game.changeObjectOwner(testPlant, blue);
        expect(blue.score).toBe(525 + 1250);
    });

    test('AC-5: the first owner at creation gains nothing', () => {
        const { game, red } = makeGame();
        spawn(game, 'MTNK', red);
        expect(red.score).toBe(0);
    });
});

describe('ore at a refinery scores 5 per bale (SPEC-END-13, row 46)', () => {
    const purifier = { rules: { orePurifier: true } };
    function unloadSetup(owner: any, infantry: boolean, ore: number, gems: number) {
        const refinery: any = { owner, isSpawned: true, warpedOutTrait: { isActive: () => false }, dockTrait: {} };
        const game: any = {
            // rulesmd.ini PurifierBonus=.25; the values are the stock ore 25 and gems 50.
            rules: {
                general: { purifierBonus: 0.25, harvesterDumpRate: 0.016, aiVirtualPurifiers: [0, 0, 0] },
                getTiberium: (type: number) => ({ value: type === 0 ? 25 : 50 }),
            },
            map: { tileOccupation: {} },
            areFriendly: () => true,
        };
        const harvesterTrait: any = new HarvesterTrait(40);
        harvesterTrait.ore = ore;
        harvesterTrait.gems = gems;
        harvesterTrait.status = HarvesterStatus.Unloading;
        const unit: any = { harvesterTrait, unitOrderTrait: { getTasks: () => [] }, isInfantry: () => infantry };
        const task: any = new ReturnOreTask(game, refinery);
        task.target = refinery;
        return { task, harvesterTrait, unit };
    }
    const house = (purifiers: number) => ({ isAi: false, credits: 0, score: 0, buildings: Array(purifiers).fill(purifier) });

    test('AC-6: a vehicle dump adds trunc(amount x 5) for the load and trunc(bonus x 5) for the bonus call', () => {
        const owner = house(5);
        const { task, harvesterTrait } = unloadSetup(owner, false, 13, 3);
        // Ore: 13 bales -> 65; bonus fround(5 x .25 x 13) = 16.25 -> trunc(81.25) = 81.
        expect((ReturnOreTask as any).dumpOneOreType(task.game, owner, harvesterTrait)).toBe(true);
        expect(owner.score).toBe(65 + 81);
        // Gems: 3 bales -> 15; bonus 3.75 -> trunc(18.75) = 18.
        expect((ReturnOreTask as any).dumpOneOreType(task.game, owner, harvesterTrait)).toBe(true);
        expect(owner.score).toBe(65 + 81 + 15 + 18);
    });

    test('AC-6: with no purifier only the load scores', () => {
        const owner = house(0);
        const { task, harvesterTrait } = unloadSetup(owner, false, 13, 0);
        (ReturnOreTask as any).dumpOneOreType(task.game, owner, harvesterTrait);
        expect(owner.score).toBe(65);
    });

    test('AC-7: a slave adds trunc(amount x 5) per tiberium type and trunc(bonus x 5) per bonus call', () => {
        const owner = house(2);
        const { task, harvesterTrait } = unloadSetup(owner, true, 3, 3);
        // Per type: 15 + trunc(fround(2 x .25 x 3) x 5 = 7.5) = 22, twice: 44 (one sum truncated would give 45).
        ReturnOreTask.payInOneStep(task.game, owner, harvesterTrait);
        expect(owner.score).toBe(44);
        expect(harvesterTrait.ore + harvesterTrait.gems).toBe(0);
    });

    test('5.5da AC-1: the purifier bonus of a slave is truncated per ore type, not per purifier', () => {
        const owner = house(5);
        const { task, harvesterTrait } = unloadSetup(owner, true, 1, 1);
        // Ore: 25 + trunc(25 x 1.25 = 31.25); gems: 50 + trunc(50 x 1.25 = 62.5).
        ReturnOreTask.payInOneStep(task.game, owner, harvesterTrait);
        expect(owner.credits).toBe(25 + 31 + 50 + 62);
    });

    test('AC-7: a slave with one tiberium type and no purifier scores the load only', () => {
        const owner = house(0);
        const { task, harvesterTrait } = unloadSetup(owner, true, 0, 4);
        ReturnOreTask.payInOneStep(task.game, owner, harvesterTrait);
        expect(owner.score).toBe(20);
    });
});

describe('the final score of the dialog (SPEC-END-13, row 47)', () => {
    function endSetup() {
        const { game, red, blue } = makeGame();
        const green = newPlayer('Green', 3);
        game.playerList.addPlayer(green);
        const watcher = new Player('Watcher', undefined as any, 4);
        game.playerList.addPlayer(watcher);
        const draws: [number, number][] = [];
        const answers = [70, 0, 0];
        game.generateRandomInt = (min: number, max: number) => {
            draws.push([min, max]);
            return answers[draws.length - 1];
        };
        return { game, red, blue, green, watcher, draws };
    }

    test('AC-8: a house that is not defeated gets S + floor(S/2) + Random(floor(S/2), S), in list order', () => {
        const { game, red, blue, green, draws } = endSetup();
        red.score = 101;
        blue.score = 7;
        blue.defeated = true;
        green.score = -5;
        game.end();
        // Red: 101 + 50 + Random(50, 101) = 70. Green: clamped to 0, no draw
        // (Random_Range 0x65C7E0, c:502919). Blue is defeated and draws nothing.
        expect(draws).toEqual([[50, 101]]);
        expect(red.finalScore).toBe(101 + 50 + 70);
        expect(blue.finalScore).toBe(7);
        expect(green.finalScore).toBe(0);
        // The live score stays as it was.
        expect(red.score).toBe(101);
    });

    test('AC-8: the final score is set once, and only on the screen players', () => {
        const { game, red, watcher, draws } = endSetup();
        red.score = 10;
        game.end();
        game.end();
        // One draw for Red; Blue and Green have S = 0 and draw nothing; the second end() draws nothing.
        expect(draws).toEqual([[5, 10]]);
        expect(red.finalScore).toBe(10 + 5 + 70);
        expect(watcher.finalScore).toBeUndefined();
        expect(game.getCivilianPlayer().finalScore).toBeUndefined();
    });

    test('AC-8: a player with S = 0 spends no draw, so the next player takes the first draw', () => {
        const { game, red, blue } = makeGame();
        const seeded = new Prng(4242);
        game.generateRandomInt = (min: number, max: number) => seeded.generateRandomInt(min, max);
        red.score = 0;
        blue.score = 400;
        game.end();
        const replay = new Prng(4242);
        expect(red.finalScore).toBe(0);
        expect(blue.finalScore).toBe(400 + 200 + replay.generateRandomInt(200, 400));
    });

    test('AC-8: finalizeScores computes once: a second call keeps the values and draws nothing', () => {
        const { game, red, blue, draws } = endSetup();
        red.score = 10;
        game.finalizeScores();
        expect(draws).toEqual([[5, 10]]);
        expect(red.finalScore).toBe(10 + 5 + 70);
        red.score = 500;
        blue.score = 300;
        game.finalizeScores();
        game.end();
        expect(draws).toEqual([[5, 10]]);
        expect(red.finalScore).toBe(10 + 5 + 70);
        expect(blue.finalScore).toBe(0);
    });

    test('AC-8: the quit path of the game screen sets the final score before it opens the score screen', () => {
        // GameScreen has no unit seam (it needs the whole client); the source order is the check.
        const src = readFileSync(join(import.meta.dir, '../../gui/screen/game/GameScreen.ts'), 'utf8');
        const quit = src.slice(src.indexOf('const leaveGame = async'), src.indexOf('menu.onObserve.subscribe'));
        const finalize = quit.indexOf('game.finalizeScores();');
        expect(finalize).toBeGreaterThan(-1);
        expect(finalize).toBeLessThan(quit.indexOf('MainMenuScreenType.Score'));
    });

    test('AC-8: on a seeded game random the draws follow the player order', () => {
        const { game, red, blue } = makeGame();
        const seeded = new Prng(4242);
        game.generateRandomInt = (min: number, max: number) => seeded.generateRandomInt(min, max);
        red.score = 1000;
        blue.score = 400;
        game.end();
        const replay = new Prng(4242);
        expect(red.finalScore).toBe(1000 + 500 + replay.generateRandomInt(500, 1000));
        expect(blue.finalScore).toBe(400 + 200 + replay.generateRandomInt(200, 400));
    });
});

describe('the score screen reads the final score (SPEC-END-13)', () => {
    const strings = new Strings({ TXT_GAME: 'Game: %d', TXT_TIME_FORMAT_HOURS: '%02d:%02d:%02d', TXT_COMPUTER: 'Computer' });
    const fake = (name: string, score: number, finalScore: number): any => ({
        name, isAi: false, isObserver: false, defeated: false, score, finalScore, color: '#112233',
        getUnitsKilled: () => 0, getUnitsLost: () => 0, getScoredBuilt: () => 0,
    });

    test('AC-9: the rows show and sort by finalScore, not the live score', () => {
        const a = fake('A', 900, 900);
        const b = fake('B', 600, 1200);
        const game: any = { currentTime: 0, speed: { value: 1 }, getNonNeutralPlayers: () => [a, b] };
        const view = buildScoreView({ game, localPlayer: a, strings });
        expect(view.rows.map((r) => r.key)).toEqual(['B', 'A']);
        expect(view.rows.map((r) => r.score)).toEqual([1200, 900]);
    });
});
