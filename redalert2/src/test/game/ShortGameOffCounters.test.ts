import { describe, expect, test } from 'bun:test';
// Game sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { Game, GameStatus } from '@/game/Game';
import { Alliances } from '@/game/Alliances';
import { Country } from '@/game/Country';
import { Player } from '@/game/Player';
import { PlayerList } from '@/game/PlayerList';
import { ObjectType } from '@/engine/type/ObjectType';
import { EventDispatcher } from '@/util/event';
import { IniSection } from '@/data/IniSection';
import { ObjectRules } from '@/game/rules/ObjectRules';
import { AiRules } from '@/game/rules/AiRules';
import { GarrisonBuildingTask } from '@/game/gameobject/task/GarrisonBuildingTask';
import { AbsorbIntoBuildingTask } from '@/game/gameobject/task/AbsorbIntoBuildingTask';
import { EnterBunkerTask } from '@/game/gameobject/task/EnterBunkerTask';

// Task yr-short-game-off-active-counters (yr-port 5.5cg), SPEC-END-3,
// SPEC-END-16, SPEC-END-17. With Short Game off, retail HouseClass::Update
// 0x4F8440 keeps a house alive while this sum is not 0 (c:210601-210610):
// OwnedBuildings, the Active unit, infantry and aircraft totals, and the Active
// count of [AI] BuildRefinery[2]. The Active counters change on Unlimbo and
// Limbo and test DontScore, not Insignificant (the unit gain skips the test:
// game-end fork 3, the port drops a DontScore vehicle). These tests drive the real
// updateDefeatedPlayers, the real Player and the real limbo calls of the
// garrison, Bio Reactor and Tank Bunker entries.

const PLAYABLE = new Country({
    id: 'Americans', side: 'GDI', name: 'Americans', multiplay: true, multiplayPassive: false,
    veteranAircraft: [], veteranInfantry: [], veteranUnits: [], getCountry: () => undefined as any,
});

/** Unit rules by name, as the stubbed rule set serves them to countsAsShortGameBuilding. */
const UNITS: Record<string, { resourceGatherer: boolean }> = {
    SMIN: { resourceGatherer: true },
    AMCV: { resourceGatherer: false },
};

/** Real ObjectRules from ini keys, plus the fields that subclasses add. */
function rulesFor(type: ObjectType, name: string, keys: Record<string, string> = {}, extra: Record<string, any> = {}): any {
    return Object.assign(new ObjectRules(type, new IniSection(name).fromJson(keys)), extra);
}

let nextId = 0;
function techno(type: ObjectType, name: string, keys: Record<string, string> = {}, extra: Record<string, any> = {}): any {
    return {
        id: nextId++,
        name,
        type,
        rules: rulesFor(type, name, keys, extra),
        art: { foundation: { width: 4, height: 3 } },
        limboData: undefined,
        isDestroyed: false,
        isTechno: () => true,
        isBuilding: () => type === ObjectType.Building,
    };
}

const infantry = (name: string, keys: Record<string, string> = {}) => techno(ObjectType.Infantry, name, keys);
const vehicle = (name: string, keys: Record<string, string> = {}) => techno(ObjectType.Vehicle, name, keys);
const aircraft = (name: string, keys: Record<string, string> = {}) => techno(ObjectType.Aircraft, name, keys);
const building = (name: string, keys: Record<string, string> = {}, undeploysInto = '') =>
    techno(ObjectType.Building, name, keys, { undeploysInto });

function makeGame(shortGame: boolean) {
    const playerList = new PlayerList();
    const alliances = new Alliances(playerList);
    const red = new Player('Red', PLAYABLE, 0);
    const blue = new Player('Blue', PLAYABLE, 1);
    red.isAi = true;
    blue.isAi = true;
    playerList.addPlayer(red);
    playerList.addPlayer(blue);
    const game: any = Object.create(Game.prototype);
    // Game.destroyObject and Game.limboObject walk it for bullets whose owner leaves (1.9h); none fly here.
    game.updatableObjects = new Set();
    game.playerList = playerList;
    game.alliances = alliances;
    game.status = GameStatus.Started;
    game._onEnd = new EventDispatcher();
    game._onResultFlagged = new EventDispatcher();
    game.gameOpts = { shortGame, humanPlayers: [], aiPlayers: [{}, {}] };
    game.rules = {
        general: { baseUnit: ['AMCV', 'SMCV', 'PCV'] },
        // The stock list, rulesmd.ini:3068, through the real reader.
        ai: new AiRules().readIni(new IniSection('AI').fromJson({ BuildRefinery: 'NAREFN,GAREFN,YAREFN' })),
        hasObject: (name: string, type: ObjectType) => type === ObjectType.Vehicle && name in UNITS,
        getObject: (name: string, type: ObjectType) => (type === ObjectType.Vehicle ? UNITS[name] : undefined),
    };
    game.events = { dispatch: () => undefined };
    game.stalemateDetectTrait = undefined;
    game.mapShroudTrait = { getPlayerShroud: () => undefined };
    // removeAllPlayerAssets is not under test; the stub keeps the assets in place.
    game.removeAllPlayerAssets = () => undefined;
    // The real Game.limboObject stores the limboData as it is given; only the
    // unspawn from the map registries is stubbed.
    game.doUnspawnObject = () => undefined;
    game.unitSelection = { getOrCreateSelectionModel: () => ({ getControlGroupNumber: () => undefined }) };
    return { game, red, blue };
}

/** Red owns `objects`, after `setup` ran on the game; returns whether one check defeats Red. */
function defeatedWith(shortGame: boolean, objects: any[], setup: (game: any, blue: Player) => void = () => undefined): boolean {
    const { game, red, blue } = makeGame(shortGame);
    objects.forEach(obj => red.addOwnedObject(obj));
    setup(game, blue);
    game.updateDefeatedPlayers([red]);
    return red.defeated;
}

/** A task with its constructor skipped: onEnter reads `game` and `target` only. */
function task<T>(proto: T, game: any, target: any): T {
    const t: any = Object.create(proto as any);
    t.game = game;
    t.target = target;
    return t;
}

describe('Short Game off: the Active counters (SPEC-END-3, SPEC-END-16)', () => {
    test('a lone infantryman on the map keeps its owner alive (the harness guard)', () => {
        expect(defeatedWith(false, [infantry('E1')])).toBe(false);
    });

    test('AC-1: only infantry inside a garrisoned building: defeated', () => {
        const gi = infantry('E1');
        const defeated = defeatedWith(false, [gi], (game, blue) => {
            const target: any = building('CAAPT01', { Insignificant: 'yes' });
            blue.addOwnedObject(target);
            target.garrisonTrait = { units: [], updateOccupantWeapons: () => undefined };
            task(GarrisonBuildingTask.prototype, game, target).onEnter(gi);
            expect(target.garrisonTrait.units).toEqual([gi]);
        });
        expect(gi.limboData).toBeDefined();
        expect(defeated).toBe(true);
    });

    test('AC-2: only infantry inside a Bio Reactor: defeated', () => {
        const gi = infantry('E1');
        const stored: any[] = [];
        const defeated = defeatedWith(false, [gi], (game, blue) => {
            const reactor: any = building('YAPOWR');
            blue.addOwnedObject(reactor);
            reactor.absorbTrait = { store: (unit: any) => stored.push(unit) };
            task(AbsorbIntoBuildingTask.prototype, game, reactor).onEnter(gi);
        });
        expect(stored).toEqual([gi]);
        expect(defeated).toBe(true);
    });

    test('AC-3: only a vehicle inside a Tank Bunker: not defeated', () => {
        const tank = vehicle('HTNK');
        const stored: any[] = [];
        const defeated = defeatedWith(false, [tank], (game, blue) => {
            const bunker: any = building('NATBNK');
            blue.addOwnedObject(bunker);
            bunker.tankBunkerTrait = { store: (unit: any) => stored.push(unit) };
            task(EnterBunkerTask.prototype, game, bunker).onEnter(tank);
        });
        expect(stored).toEqual([tank]);
        // In the port's limbo, as EnterBunkerTask leaves it; retail never limbos it.
        expect(tank.limboData).toBeDefined();
        expect(defeated).toBe(false);
    });

    test('AC-4: only an Insignificant unit on the map: not defeated', () => {
        expect(defeatedWith(false, [infantry('CIV1', { Insignificant: 'yes' })])).toBe(false);
        expect(defeatedWith(false, [vehicle('TRUCKA', { Insignificant: 'yes' })])).toBe(false);
    });

    test('AC-5: only DontScore units on the map: defeated', () => {
        expect(defeatedWith(false, [infantry('SLAV', { DontScore: 'yes' })])).toBe(true);
        expect(defeatedWith(false, [aircraft('V3ROCKET', { DontScore: 'yes' })])).toBe(true);
        expect(defeatedWith(false, [infantry('SLAV', { DontScore: 'yes' }), aircraft('DMISL', { DontScore: 'yes' })])).toBe(true);
        // Port rule for the retail unit-gain bug (game-end fork 3): a DontScore vehicle does not count.
        expect(defeatedWith(false, [vehicle('HTNK', { DontScore: 'yes' })])).toBe(true);
        // The guard: the same types without the key count.
        expect(defeatedWith(false, [aircraft('ORCA')])).toBe(false);
        expect(defeatedWith(false, [vehicle('HTNK')])).toBe(false);
    });

    test('AC-6: only a YAREFN on the map: not defeated', () => {
        expect(defeatedWith(false, [building('YAREFN', {}, 'SMIN')])).toBe(false);
        // ActiveBuildingTypes skips DontScore on gain and loss (c:218381, c:218262).
        expect(defeatedWith(false, [building('YAREFN', { DontScore: 'yes' }, 'SMIN')])).toBe(true);
    });

    test('BuildRefinery[2] counts on the map only: a YAREFN in limbo does not keep its owner', () => {
        const refinery = building('YAREFN', {}, 'SMIN');
        refinery.limboData = { selected: false };
        expect(defeatedWith(false, [refinery])).toBe(true);
    });

    test('a building that Short Game counts keeps its owner alive in limbo', () => {
        const power = building('GAPOWR');
        power.limboData = { selected: false };
        expect(defeatedWith(false, [power])).toBe(false);
    });

    test('AC-7: only a unit inside a transport: defeated', () => {
        const gi = infantry('E1');
        gi.limboData = { selected: false, controlGroup: undefined, inTransport: true };
        expect(defeatedWith(false, [gi])).toBe(true);
    });

    test('an Insignificant building does not count with Short Game off', () => {
        expect(defeatedWith(false, [building('GAWALL', { Insignificant: 'yes' })])).toBe(true);
    });
});

describe('Short Game on: DontScore is never counted (SPEC-END-17)', () => {
    test('AC-8: only a DontScore building: defeated', () => {
        expect(defeatedWith(true, [building('GAPOWR', { DontScore: 'yes' })])).toBe(true);
        // The guard: the same building without the key counts.
        expect(defeatedWith(true, [building('GAPOWR')])).toBe(false);
    });

    test('AC-8: only a DontScore BaseUnit: defeated', () => {
        expect(defeatedWith(true, [vehicle('AMCV', { DontScore: 'yes' })])).toBe(true);
        expect(defeatedWith(true, [vehicle('AMCV')])).toBe(false);
    });

    test('SPEC-END-17 also holds with Short Game off for a building', () => {
        expect(defeatedWith(false, [building('GAPOWR', { DontScore: 'yes' })])).toBe(true);
    });
});
