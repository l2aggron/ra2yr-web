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
import { IniFile } from '@/data/IniFile';
import { AudioVisualRules } from '@/game/rules/AudioVisualRules';

// Task yr-savour-delay-end-wait (yr-port 5.5ck), SPEC-END-22. Retail
// Flag_To_Win 0x4FC9E0 flags the result and sets a timer to
// RoundToInt(SavourDelay x 900) frames (c:213650-213720). The match goes on,
// and HouseClass::Update leaves the match when the timer runs out
// (c:210205-210265). In the LAN and Internet modes the end frame is rounded up
// to a multiple of 10 (c:213662-213696). These tests drive the real
// Game.update and checkGameEndConditions; only the collaborators are stubs.

const PLAYABLE = new Country({
    id: 'Americans', side: 'GDI', name: 'Americans', multiplay: true, multiplayPassive: false,
    veteranAircraft: [], veteranInfantry: [], veteranUnits: [], getCountry: () => undefined as any,
});

let nextId = 0;
function building(name: string): any {
    return {
        id: `obj${nextId++}`,
        name,
        type: ObjectType.Building,
        rules: { insignificant: false },
        limboData: undefined,
        isDestroyed: false,
        isBuilding: () => true,
    };
}

/**
 * A started Game with two AI combatants, Red and Blue. Red loses its only
 * building inside an object update on the tick `killAt` (the flag tick F).
 * The listeners attach to the dispatchers directly, so the file loads on a
 * Game with no `onResultFlagged` getter.
 */
function makeGame(opts: { savourDelay?: number; isNetworkGame?: boolean; killAt: number }) {
    const playerList = new PlayerList();
    const alliances = new Alliances(playerList);
    const red = new Player('Red', PLAYABLE, 0);
    const blue = new Player('Blue', PLAYABLE, 1);
    red.isAi = true;
    blue.isAi = true;
    playerList.addPlayer(red);
    playerList.addPlayer(blue);
    const redHq = building('GAPOWR');
    red.addOwnedObject(redHq);
    blue.addOwnedObject(building('NAPOWR'));
    const game: any = Object.create(Game.prototype);
    game.teams = [];
    game.playerList = playerList;
    game.alliances = alliances;
    game.status = GameStatus.Started;
    game.botManager = { update: () => undefined };
    game.updatableObjects = new Set();
    game.traits = { filter: () => [] };
    game.localPlayer = undefined;
    game.unitSelection = { getSelectedUnits: () => [] };
    game.afterTickCallbacks = [];
    game.triggers = { update: () => undefined };
    game.countdownTimer = { update: () => undefined };
    game.currentTick = 0;
    game.currentTime = 0;
    game._onEnd = new EventDispatcher();
    game._onResultFlagged = new EventDispatcher();
    game.isNetworkGame = !!opts.isNetworkGame;
    game.gameOpts = { shortGame: false, humanPlayers: [], aiPlayers: [{}, {}] };
    game.rules = { general: { baseUnit: ['AMCV', 'SMCV'] }, audioVisual: { savourDelay: opts.savourDelay ?? 0.1 } };
    game.events = { dispatch: () => undefined };
    game.stalemateDetectTrait = undefined;
    game.mapShroudTrait = { getPlayerShroud: () => undefined };
    // end() draws the score-screen bonus of each house that is not defeated (5.5cx).
    game.generateRandomInt = (min: number) => min;

    const flags: number[] = [];
    const ends: number[] = [];
    game._onResultFlagged.subscribe(() => { flags.push(game.currentTick); });
    game._onEnd.subscribe(() => { ends.push(game.currentTick); });
    let objectUpdates = 0;
    game.updatableObjects.add({
        isSpawned: true,
        update: (g: any) => {
            objectUpdates++;
            if (g.currentTick === opts.killAt) {
                red.removeOwnedObject(redHq);
            }
        },
    });
    let checks = 0;
    const check = game.checkGameEndConditions;
    game.checkGameEndConditions = function (this: any) {
        checks++;
        return check.call(this);
    };
    /** One turn as SoloPlayTurnManager runs it: no update once the game has Ended. */
    const turn = () => {
        if (game.status !== GameStatus.Ended) {
            game.update();
        }
    };
    /** Runs turns until the game has run the update of tick `tick`. */
    const runThrough = (tick: number) => {
        while (game.currentTick <= tick) {
            const before = game.currentTick;
            turn();
            if (game.currentTick === before) {
                break;
            }
        }
    };
    return {
        game, red, flags, ends, turn, runThrough,
        objectUpdates: () => objectUpdates, checks: () => checks,
    };
}

const F = 13;

describe('SPEC-END-22: the result is flagged first, the match ends SavourDelay x 900 ticks later', () => {
    test('AC-1: onResultFlagged fires once within the tick the end condition first holds', () => {
        const env = makeGame({ killAt: F });
        env.runThrough(F - 1);
        expect(env.flags).toEqual([]);
        env.runThrough(F);
        expect(env.red.defeated).toBe(true);
        expect(env.flags).toEqual([F]);
        expect(env.game.resultFlagTick).toBe(F);
    });

    for (const [savourDelay, ticks] of [[0.1, 90], [0.05, 45], [0.0111, 10]] as const) {
        test(`AC-2: onEnd fires within tick F + round(${savourDelay} x 900) = F + ${ticks}`, () => {
            const env = makeGame({ killAt: F, savourDelay });
            env.runThrough(F + ticks + 20);
            expect(env.flags).toEqual([F]);
            expect(env.ends).toEqual([F + ticks]);
            expect(env.game.savourEndTick).toBe(F + ticks);
            expect(env.game.status).toBe(GameStatus.Ended);
        });
    }

    test('AC-3: the status is not Ended after the update of tick F + 89', () => {
        const env = makeGame({ killAt: F });
        env.runThrough(F + 89);
        expect(env.game.currentTick).toBe(F + 90);
        expect(env.game.status).toBe(GameStatus.Started);
        expect(env.ends).toEqual([]);
        env.turn();
        expect(env.game.status).toBe(GameStatus.Ended);
        expect(env.ends).toEqual([F + 90]);
    });

    test('AC-4: the objects update on every tick of the savour', () => {
        const env = makeGame({ killAt: F });
        env.runThrough(F);
        const atFlag = env.objectUpdates();
        expect(atFlag).toBe(F + 1);
        env.runThrough(F + 200);
        // Ticks F + 1 .. F + 90 run their objects; the end comes after them.
        expect(env.objectUpdates() - atFlag).toBe(90);
        expect(env.ends).toEqual([F + 90]);
    });

    test('AC-5: onResultFlagged fires once while the end condition holds on every tick of the savour', () => {
        const env = makeGame({ killAt: F });
        env.runThrough(F);
        const checksAtFlag = env.checks();
        env.runThrough(F + 89);
        // The defeat check keeps running (retail AcceptDefeat for the other houses).
        expect(env.checks() - checksAtFlag).toBe(89);
        expect(env.red.defeated).toBe(true);
        expect(env.flags).toEqual([F]);
        env.runThrough(F + 200);
        expect(env.flags).toEqual([F]);
        expect(env.ends).toEqual([F + 90]);
    });

    test('AC-6: WHERE isNetworkGame is on, onEnd fires on the first multiple of 10 at or after F + 90', () => {
        const rounded = makeGame({ killAt: 13, isNetworkGame: true });
        rounded.runThrough(300);
        expect(rounded.flags).toEqual([13]);
        expect(rounded.ends).toEqual([110]);
        const even = makeGame({ killAt: 20, isNetworkGame: true });
        even.runThrough(300);
        expect(even.ends).toEqual([110]);
        const plain = makeGame({ killAt: 13, isNetworkGame: false });
        plain.runThrough(300);
        expect(plain.ends).toEqual([103]);
    });
});

describe('AC-7: the rules read SavourDelay from [AudioVisual]', () => {
    test('the key is read as a fraction of a minute', () => {
        const ini = new IniFile('[AudioVisual]\nSavourDelay=.25\n');
        const rules = new AudioVisualRules().readIni(ini.getSection('AudioVisual'));
        expect(rules.savourDelay).toBe(0.25);
    });

    test('a missing key gives the stock rulesmd.ini value 0.1', () => {
        const ini = new IniFile('[AudioVisual]\nMessageDuration=10\n');
        const rules = new AudioVisualRules().readIni(ini.getSection('AudioVisual'));
        expect(rules.savourDelay).toBe(0.1);
    });
});
