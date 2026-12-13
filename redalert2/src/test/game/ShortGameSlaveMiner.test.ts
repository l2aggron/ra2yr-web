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

// Task yr-short-game-slave-miner (yr-port 5.5cf), SPEC-END-2, SPEC-END-15.
// Retail HouseClass::AddTracking 0x4FF700 does not count, in Short Game, a
// building type whose UndeploysInto unit has ResourceGatherer=yes (YAREFN ->
// SMIN) or a 1x1 building with UndeploysInto (BuildingTypeClass::IsVehicle
// 0x465D40). These tests drive the real updateDefeatedPlayers.

const PLAYABLE = new Country({
    id: 'Americans', side: 'GDI', name: 'Americans', multiplay: true, multiplayPassive: false,
    veteranAircraft: [], veteranInfantry: [], veteranUnits: [], getCountry: () => undefined as any,
});

/** Unit rules by name, as the stubbed rule set serves them. */
const UNITS: Record<string, { resourceGatherer: boolean }> = {
    SMIN: { resourceGatherer: true },
    AMCV: { resourceGatherer: false },
    TESTVEH: { resourceGatherer: false },
};

function building(name: string, undeploysInto: string, foundation: string): any {
    const [width, height] = foundation.split('x').map(Number);
    return {
        id: name,
        name,
        type: ObjectType.Building,
        rules: { insignificant: false, undeploysInto },
        art: { foundation: { width, height } },
        limboData: undefined,
        isDestroyed: false,
        isBuilding: () => true,
    };
}

const YAREFN = () => building('YAREFN', 'SMIN', '4x3');
const ONE_BY_ONE = () => building('TESTBLD', 'TESTVEH', '1x1');
const GACNST = () => building('GACNST', 'AMCV', '4x3');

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
    game.playerList = playerList;
    game.alliances = alliances;
    game.status = GameStatus.Started;
    game._onEnd = new EventDispatcher();
    game._onResultFlagged = new EventDispatcher();
    game.gameOpts = { shortGame, humanPlayers: [], aiPlayers: [{}, {}] };
    game.rules = {
        general: { baseUnit: ['AMCV', 'SMCV'] },
        // With Short Game off a YAREFN counts as BuildRefinery[2] (SPEC-END-16).
        ai: { buildRefineries: ['NAREFN', 'GAREFN', 'YAREFN'] },
        hasObject: (name: string, type: ObjectType) => type === ObjectType.Vehicle && name in UNITS,
        getObject: (name: string, type: ObjectType) => (type === ObjectType.Vehicle ? UNITS[name] : undefined),
    };
    game.events = { dispatch: () => undefined };
    game.stalemateDetectTrait = undefined;
    game.mapShroudTrait = { getPlayerShroud: () => undefined };
    // removeAllPlayerAssets is not under test; the stub keeps the assets in place.
    game.removeAllPlayerAssets = () => undefined;
    return { game, red, blue };
}

/** Red owns `objects` only; returns whether one check defeats Red. */
function defeatedWith(shortGame: boolean, objects: any[]): boolean {
    const { game, red } = makeGame(shortGame);
    objects.forEach(obj => red.addOwnedObject(obj));
    game.updateDefeatedPlayers([red]);
    return red.defeated;
}

describe('Short Game building rule (SPEC-END-15)', () => {
    test('AC-1: Short Game on, only a YAREFN-like building: defeated', () => {
        expect(defeatedWith(true, [YAREFN()])).toBe(true);
    });

    test('AC-2: Short Game on, only a 1x1 building with UndeploysInto: defeated', () => {
        expect(defeatedWith(true, [ONE_BY_ONE()])).toBe(true);
    });

    test('AC-3: Short Game on, a Construction Yard keeps the owner alive', () => {
        expect(defeatedWith(true, [GACNST()])).toBe(false);
    });

    test('AC-4: Short Game off, a YAREFN keeps the owner alive', () => {
        expect(defeatedWith(false, [YAREFN()])).toBe(false);
    });

    test('a YAREFN beside a power plant still keeps the owner alive in Short Game', () => {
        expect(defeatedWith(true, [YAREFN(), building('GAPOWR', '', '2x2')])).toBe(false);
    });
});
