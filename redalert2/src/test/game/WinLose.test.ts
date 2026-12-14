// yr-port row 1.5 win-lose, AC-1..AC-12 and AC-16: trigger actions 1 (Winner) and 2 (Loser).
// Retail action code 0x6DD8B0, case 1 c:609875-609880, case 2 c:609881-609888: the raw action value
// (TAction+144, params[1]) is compared with the HouseType of the local house
// (HouseClass_Player->Type+0xB8). Case 1: equal -> Flag_To_Win (c:609887), else Flag_To_Lose
// (LABEL_60, c:610395-610396). Case 2 the other way round. No branch on GameMode, and the value is
// never resolved through the action house (0x6E45E0), so 8997, -1 and 4475+ never match.
// Flag_To_Win 0x4FC9E0 acts only while IsWinner, IsGameOver and IsLoser are clear (c:213651);
// Flag_To_Lose 0x4FCBD0 clears IsWinner (c:213762) and acts while IsGameOver and IsLoser are clear,
// restarting the savour timer (c:213769-213812).
// Spec: kflow/specs/houses-scenario.md SPEC-HSCN-29, -30, -33, -34, -65..-67.
// The games below drive the real Game.update with a real TriggerManager; a trigger fires on the
// tick its global variable is set (event 27, GlobalIsSet), so the flag tick is exact.
import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Game, GameStatus } from '@/game/Game';
import { Alliances } from '@/game/Alliances';
import { Country } from '@/game/Country';
import { Player } from '@/game/Player';
import { PlayerList } from '@/game/PlayerList';
import { ObjectType } from '@/engine/type/ObjectType';
import { EventDispatcher } from '@/util/event';
import { IniFile } from '@/data/IniFile';
import { AudioVisualRules } from '@/game/rules/AudioVisualRules';
import { TriggerReader } from '@/data/map/trigger/TriggerReader';
import { TriggerEventType } from '@/data/map/trigger/TriggerEventType';
import { TriggerManager } from '@/game/trigger/TriggerManager';
import { loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { Engine } from '@/engine/Engine';
import { Rules } from '@/game/rules/Rules';
import { GameFactory } from '@/game/GameFactory';
import { mergeMapIni } from '@/game/MapHouses';

/** Trigger action types of 0x6DD8B0 (literal on purpose: the enum gains them with this task). */
const WINNER = 1;
const LOSER = 2;

const reader = new TriggerReader();
const COUNTRY_NAMES = ['Americans', 'Alliance', 'Russians'];

/** A country whose `id` is its HouseType index, as Rules.readCountries builds it. */
function country(index: number): Country {
    return new Country({
        id: index as any, side: index === 2 ? 'Nod' : 'GDI', name: COUNTRY_NAMES[index],
        multiplay: true, multiplayPassive: false,
        veteranAircraft: [], veteranInfantry: [], veteranUnits: [],
        firepowerMult: 1, rofMult: 1, getCountry: () => undefined as any,
    });
}

let nextId = 0;
function building(name: string): any {
    return {
        id: `obj${nextId++}`, name, type: ObjectType.Building, rules: { insignificant: false },
        limboData: undefined, isDestroyed: false, isBuilding: () => true,
    };
}

/** One event line through the real reader. */
function mapEvent(type: number, value: number): any {
    const section = new IniFile(`[Events]\nTRIG=1,${type},0,${value}\n`).getSection('Events') as any;
    return (reader as any).readEvents(section).events.get('TRIG')[0];
}

/** One action line through the real reader; params[1] carries `value`. */
function mapAction(type: number, value: number): any {
    const section = new IniFile(`[Actions]\nTRIG=1,${type},0,${value},0,0,0,0,A\n`).getSection('Actions') as any;
    return (reader as any).readActions(section).actions.get('TRIG')[0];
}

interface Fire {
    /** The tick whose update fires the trigger. */
    at: number;
    type: number;
    value: number;
}

interface GameSpec {
    campaign: boolean;
    /** HouseType index of the local player; null for a lobby observer. */
    local: number | null;
    /** An AI house of the local player's HouseType, ahead of it in house order. */
    sameTypeAhead?: boolean;
    /** The local player owns nothing. */
    localWithoutAssets?: boolean;
    /** The tick whose object update takes the last asset of this house away (the defeat path). */
    stripAssetsAt?: { house: 'local' | 'enemy'; at: number };
    fires: Fire[];
}

/**
 * A started Game over the stubs of SavourDelay.test.ts, stock SavourDelay (0.1, read from an
 * [AudioVisual] with no key), and a real TriggerManager holding one trigger per `fires` entry.
 * Trigger i waits on global variable i; an object update sets it on tick `at`, and the trigger
 * update of that same tick runs the action.
 */
function makeGame(spec: GameSpec) {
    const playerList = new PlayerList();
    const alliances = new Alliances(playerList);
    const enemy = new Player('Enemy', country(2), 1);
    enemy.isAi = true;
    const enemyAsset = building('NAPOWR');
    enemy.addOwnedObject(enemyAsset);
    let ahead: Player | undefined;
    if (spec.sameTypeAhead && spec.local !== null) {
        ahead = new Player('Ahead', country(spec.local), 2);
        ahead.isAi = true;
        ahead.addOwnedObject(building('GAPOWR'));
        playerList.addPlayer(ahead);
    }
    const local = spec.local === null ? new Player('Observer') : new Player('Local', country(spec.local), 0);
    const localAsset = building('GAPOWR');
    if (spec.local !== null) {
        local.isAi = false;
        if (!spec.localWithoutAssets) {
            local.addOwnedObject(localAsset);
        }
        playerList.addPlayer(local);
    }
    else {
        // Under an observer two AI houses fight, so the defeat check decides nothing.
        const other = new Player('Other', country(1), 0);
        other.isAi = true;
        other.addOwnedObject(building('GAPOWR'));
        playerList.addPlayer(other);
    }
    playerList.addPlayer(enemy);

    const triggers = spec.fires.map((fire, i) => ({
        id: `T${i}`, houseName: 'Americans', name: `T${i}`, disabled: false,
        difficulties: { easy: true, medium: true, hard: true },
        events: [mapEvent(TriggerEventType.GlobalIsSet, i)],
        actions: [mapAction(fire.type, fire.value)],
        tag: { id: `T${i}-tag`, repeatType: 0, triggerId: `T${i}` },
    }));

    const game: any = Object.create(Game.prototype);
    game.teams = [];
    game.playerList = playerList;
    game.alliances = alliances;
    game.status = GameStatus.Started;
    game.botManager = { update: () => undefined };
    game.updatableObjects = new Set();
    game.traits = { filter: () => [] };
    game.localPlayer = local;
    game.unitSelection = { getSelectedUnits: () => [] };
    game.afterTickCallbacks = [];
    game.countdownTimer = { update: () => undefined, isExpired: () => false, stopIfExpired: () => undefined };
    game.currentTick = 0;
    game.currentTime = 0;
    game._onEnd = new EventDispatcher();
    game._onResultFlagged = new EventDispatcher();
    game.isNetworkGame = false;
    game.isCampaign = spec.campaign;
    game.gameOpts = spec.campaign
        ? { campaign: { scenario: 'test.map', difficulty: 1 }, humanPlayers: [], aiPlayers: [] }
        : { shortGame: false, humanPlayers: spec.local === null ? [] : [{ countryId: spec.local }], aiPlayers: [{}, {}] };
    game.rules = {
        general: { baseUnit: ['AMCV', 'SMCV'] },
        audioVisual: new AudioVisualRules().readIni(new IniFile('[AudioVisual]\nMessageDuration=10\n').getSection('AudioVisual')),
        globalVariableNames: [],
        getCountryNames: () => COUNTRY_NAMES,
        findCountryByName: (text: string) => COUNTRY_NAMES.find((n) => n.toLowerCase() === text.toLowerCase()),
    };
    game.map = { getCellTags: () => [], getVariables: () => [], getTriggers: () => triggers, getTags: () => triggers.map((t) => t.tag) };
    game.world = { getAllObjects: () => [] };
    game.events = { dispatch: () => undefined, subscribe: () => ({ dispose: () => undefined }) };
    game.stalemateDetectTrait = undefined;
    game.mapShroudTrait = { getPlayerShroud: () => undefined };
    game.generateRandomInt = (min: number) => min;
    const manager = new TriggerManager();
    game.triggers = manager;
    manager.init(game);

    const flags: Array<{ tick: number; result: unknown }> = [];
    const ends: number[] = [];
    game._onResultFlagged.subscribe(() => { flags.push({ tick: game.currentTick, result: game.localResult }); });
    game._onEnd.subscribe(() => { ends.push(game.currentTick); });
    game.updatableObjects.add({
        isSpawned: true,
        update: (g: any) => {
            spec.fires.forEach((fire, i) => {
                if (g.currentTick === fire.at) {
                    manager.toggleGlobalVariable(i as any, true);
                }
            });
            const strip = spec.stripAssetsAt;
            if (strip && g.currentTick === strip.at) {
                if (strip.house === 'enemy') {
                    enemy.removeOwnedObject(enemyAsset);
                }
                else {
                    local.removeOwnedObject(localAsset);
                }
            }
        },
    });
    /** Runs turns until the game has run the update of tick `tick`; no update once Ended. */
    const runThrough = (tick: number) => {
        while (game.currentTick <= tick && game.status !== GameStatus.Ended) {
            game.update();
        }
    };
    return { game, local, ahead, flags, ends, runThrough };
}

const F = 13;
const STOCK_SAVOUR_TICKS = 90; // RoundToInt(0.1 x 900)

let warn: ReturnType<typeof spyOn>;
beforeEach(() => {
    warn = spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
    warn.mockRestore();
});

describe('action 1 (Winner) compares the raw value with the local HouseType', () => {
    test('AC-1 an equal value flags a win on the tick the action runs', () => {
        const env = makeGame({ campaign: true, local: 0, fires: [{ at: F, type: WINNER, value: 0 }] });
        env.runThrough(F - 1);
        expect(env.game.resultFlagTick).toBeUndefined();
        env.runThrough(F);
        expect(env.game.localResult).toBe('win');
        expect(env.game.resultFlagTick).toBe(F);
        expect(env.flags).toEqual([{ tick: F, result: 'win' }]);
    });

    test('AC-1 an equal value wins when another house of that HouseType comes first (no actionHouse lookup)', () => {
        const env = makeGame({ campaign: true, local: 0, sameTypeAhead: true, fires: [{ at: F, type: WINNER, value: 0 }] });
        env.runThrough(F);
        expect(env.game.getAllPlayers()[0]).toBe(env.ahead);
        expect(env.game.localResult).toBe('win');
    });

    for (const value of [2, 1]) {
        test(`AC-2 value ${value} (not the local HouseType ${value === 1 ? ', no house of that type' : ''}) flags a loss`, () => {
            const env = makeGame({ campaign: true, local: 0, fires: [{ at: F, type: WINNER, value }] });
            env.runThrough(F);
            expect(env.game.localResult).toBe('lose');
            expect(env.game.resultFlagTick).toBe(F);
        });
    }

    for (const value of [8997, -1]) {
        test(`AC-5 value ${value} never matches and flags a loss`, () => {
            const env = makeGame({ campaign: true, local: 0, fires: [{ at: F, type: WINNER, value }] });
            env.runThrough(F);
            expect(env.game.localResult).toBe('lose');
            expect(env.game.resultFlagTick).toBe(F);
        });
    }
});

describe('action 2 (Loser) is action 1 the other way round', () => {
    test('AC-3 an equal value flags a loss', () => {
        const env = makeGame({ campaign: true, local: 2, fires: [{ at: F, type: LOSER, value: 2 }] });
        env.runThrough(F);
        expect(env.game.localResult).toBe('lose');
        expect(env.game.resultFlagTick).toBe(F);
    });

    test('AC-3 an equal value loses when another house of that HouseType comes first', () => {
        const env = makeGame({ campaign: true, local: 0, sameTypeAhead: true, fires: [{ at: F, type: LOSER, value: 0 }] });
        env.runThrough(F);
        expect(env.game.localResult).toBe('lose');
    });

    test('AC-4 any other value flags a win', () => {
        const env = makeGame({ campaign: true, local: 2, fires: [{ at: F, type: LOSER, value: 0 }] });
        env.runThrough(F);
        expect(env.game.localResult).toBe('win');
        expect(env.game.resultFlagTick).toBe(F);
    });
});

describe('AC-6 a campaign ends SavourDelay x 900 ticks after the flag', () => {
    for (const [name, type, value] of [['Winner', WINNER, 0], ['Loser', LOSER, 0]] as const) {
        test(`AC-6 ${name} at tick F: Started after the update of F + 89, Ended at F + 90`, () => {
            const env = makeGame({ campaign: true, local: 0, fires: [{ at: F, type, value }] });
            env.runThrough(F + STOCK_SAVOUR_TICKS - 1);
            expect(env.game.currentTick).toBe(F + STOCK_SAVOUR_TICKS);
            expect(env.game.status).toBe(GameStatus.Started);
            expect(env.ends).toEqual([]);
            env.runThrough(F + STOCK_SAVOUR_TICKS + 50);
            expect(env.game.savourEndTick).toBe(F + STOCK_SAVOUR_TICKS);
            expect(env.ends).toEqual([F + STOCK_SAVOUR_TICKS]);
            expect(env.game.status).toBe(GameStatus.Ended);
        });
    }
});

describe('a second flag (Flag_To_Win c:213651, Flag_To_Lose c:213762-213812)', () => {
    test('AC-7 a win flag after a win changes neither the result nor the end tick', () => {
        const env = makeGame({ campaign: true, local: 0, fires: [{ at: F, type: WINNER, value: 0 }, { at: F + 10, type: LOSER, value: 2 }] });
        env.runThrough(F + 10);
        expect(env.game.localResult).toBe('win');
        expect(env.game.resultFlagTick).toBe(F);
        expect(env.game.savourEndTick).toBe(F + STOCK_SAVOUR_TICKS);
        expect(env.flags).toEqual([{ tick: F, result: 'win' }]);
    });

    test('AC-7 a win flag after a loss changes neither the result nor the end tick', () => {
        const env = makeGame({ campaign: true, local: 0, fires: [{ at: F, type: WINNER, value: 2 }, { at: F + 10, type: WINNER, value: 0 }] });
        env.runThrough(F + 10);
        expect(env.game.localResult).toBe('lose');
        expect(env.game.savourEndTick).toBe(F + STOCK_SAVOUR_TICKS);
        expect(env.flags).toEqual([{ tick: F, result: 'lose' }]);
    });

    test('AC-8 a loss after a win before the end flags lose and restarts the savour from that tick', () => {
        const env = makeGame({ campaign: true, local: 0, fires: [{ at: F, type: WINNER, value: 0 }, { at: F + 10, type: LOSER, value: 0 }] });
        env.runThrough(F + 200);
        expect(env.flags).toEqual([{ tick: F, result: 'win' }, { tick: F + 10, result: 'lose' }]);
        expect(env.game.localResult).toBe('lose');
        expect(env.game.resultFlagTick).toBe(F + 10);
        expect(env.game.savourEndTick).toBe(F + 10 + STOCK_SAVOUR_TICKS);
        expect(env.ends).toEqual([F + 10 + STOCK_SAVOUR_TICKS]);
    });

    test('AC-9 a loss after a loss leaves the end tick', () => {
        const env = makeGame({ campaign: true, local: 0, fires: [{ at: F, type: LOSER, value: 0 }, { at: F + 10, type: WINNER, value: 2 }] });
        env.runThrough(F + 200);
        expect(env.flags).toEqual([{ tick: F, result: 'lose' }]);
        expect(env.game.savourEndTick).toBe(F + STOCK_SAVOUR_TICKS);
        expect(env.ends).toEqual([F + STOCK_SAVOUR_TICKS]);
    });
});

describe('AC-10 a campaign flags no result for a player with no assets', () => {
    test('AC-10 300 ticks of a local player that owns nothing: no flag, no end', () => {
        const env = makeGame({ campaign: true, local: 0, localWithoutAssets: true, fires: [] });
        env.runThrough(299);
        expect(env.game.currentTick).toBe(300);
        expect(env.game.resultFlagTick).toBeUndefined();
        expect(env.game.localResult).toBeUndefined();
        expect(env.ends).toEqual([]);
    });
});

describe('outside a campaign the actions act the same (no GameMode branch in 0x6DD8B0)', () => {
    test('AC-11 a skirmish Winner with an equal value ends the match as a win after the savour', () => {
        const env = makeGame({ campaign: false, local: 0, fires: [{ at: F, type: WINNER, value: 0 }] });
        env.runThrough(F + STOCK_SAVOUR_TICKS + 50);
        // The defeat check ran on each tick and decided nothing: both houses live and are hostile.
        expect(env.local.defeated).toBe(false);
        expect(env.flags).toEqual([{ tick: F, result: 'win' }]);
        expect(env.ends).toEqual([F + STOCK_SAVOUR_TICKS]);
        expect(env.game.status).toBe(GameStatus.Ended);
        expect(env.game.localResult).toBe('win');
    });

    // The defeat check runs after the triggers of its tick (Game.update), so a house stripped on
    // tick D is defeated and the match decided on the update of D.
    const D = 20;

    test('AC-11 a defeat-check win, then a Loser with the local value: lose, savour restarts from that tick', () => {
        const env = makeGame({
            campaign: false, local: 0, stripAssetsAt: { house: 'enemy', at: D },
            fires: [{ at: D + 10, type: LOSER, value: 0 }],
        });
        env.runThrough(D);
        expect(env.flags).toEqual([{ tick: D, result: 'win' }]);
        expect(env.game.savourEndTick).toBe(D + STOCK_SAVOUR_TICKS);
        env.runThrough(D + 10 + STOCK_SAVOUR_TICKS + 50);
        expect(env.flags).toEqual([{ tick: D, result: 'win' }, { tick: D + 10, result: 'lose' }]);
        expect(env.game.localResult).toBe('lose');
        expect(env.game.resultFlagTick).toBe(D + 10);
        expect(env.game.savourEndTick).toBe(D + 10 + STOCK_SAVOUR_TICKS);
        expect(env.ends).toEqual([D + 10 + STOCK_SAVOUR_TICKS]);
    });

    test('AC-11 a defeat-check loss, then a Winner with the local value: nothing changes', () => {
        const env = makeGame({
            campaign: false, local: 0, stripAssetsAt: { house: 'local', at: D },
            fires: [{ at: D + 10, type: WINNER, value: 0 }],
        });
        env.runThrough(D + 10 + STOCK_SAVOUR_TICKS + 50);
        expect(env.local.defeated).toBe(true);
        expect(env.flags).toEqual([{ tick: D, result: 'lose' }]);
        expect(env.game.localResult).toBe('lose');
        expect(env.game.resultFlagTick).toBe(D);
        expect(env.game.savourEndTick).toBe(D + STOCK_SAVOUR_TICKS);
        expect(env.ends).toEqual([D + STOCK_SAVOUR_TICKS]);
    });

    for (const [name, type] of [['Winner', WINNER], ['Loser', LOSER]] as const) {
        test(`AC-12 a lobby observer: ${name} flags with no local result`, () => {
            const env = makeGame({ campaign: false, local: null, fires: [{ at: F, type, value: 0 }] });
            env.runThrough(F);
            expect(env.game.localPlayer.isObserver).toBe(true);
            expect(env.game.resultFlagTick).toBe(F);
            expect(env.game.localResult).toBeUndefined();
            expect(env.flags).toEqual([{ tick: F, result: undefined }]);
        });
    }
});

/** The type-1 and type-2 action count of a raw [Actions] section: `n,(type,p1..p7) x n`. */
function rawWinLoseActions(section: any): number {
    let count = 0;
    for (const [, raw] of section.entries) {
        if (typeof raw !== 'string') continue;
        const parts = raw.split(',');
        const n = Number(parts[0]);
        for (let i = 0; i < n; i++) {
            const type = Number(parts[1 + i * 8]);
            if (type === WINNER || type === LOSER) count++;
        }
    }
    return count;
}

const TIMEOUT_MS = 300_000;
const gameRes = locateGameRes();

describe.skipIf(!gameRes.dir)('AC-16 sov06lmd keeps every action of type 1 and 2', () => {
    test('AC-16 the reader keeps as many Winner/Loser actions as the [Actions] section holds', async () => {
        const engine = await loadHeadlessEngine(gameRes.dir!);
        const mapFile: any = loadMapFile(engine, 'sov06lmd.map');
        const raw = rawWinLoseActions(mapFile.getSection('Actions'));
        const kept = mapFile.triggers.flatMap((t: any) => t.actions).filter((a: any) => a.type === WINNER || a.type === LOSER).length;
        expect(raw).toBeGreaterThan(0);
        expect(kept).toBe(raw);
        expect([...mapFile.unknownActionTypes].filter((t: any) => t === WINNER || t === LOSER)).toEqual([]);
    }, TIMEOUT_MS);

    // WinnerLoserExecutor compares params[1] with Number(localPlayer.country.id), reading the port's
    // country id as the retail HouseType index (Type+0xB8). This pins that reading on the stock
    // rules: the player house is resolved the way GameFactory.create / createCampaignHouses does it
    // (rulesmd merged with the map INI by mergeMapIni, [Basic] Player= -> house section Country=
    // -> Country.factory), with no full game load.
    test('AC-16 a Winner value of sov06lmd equals the country id of the mission player house', async () => {
        const engine = await loadHeadlessEngine(gameRes.dir!);
        const mapFile: any = loadMapFile(engine, 'sov06lmd.map');
        // Engine.getRules prints the whole IniFile through console.log; nothing else is logged here.
        const log = spyOn(console, 'log').mockImplementation(() => {});
        const merged = Engine.getRules().clone();
        log.mockRestore();
        mergeMapIni(merged, mapFile);
        const rules = new Rules(merged, { debug() {}, info() {}, log() {}, warn() {}, error() {} } as any);
        const playerHouse: string = mapFile.basic.player;
        expect(mapFile.houseNames).toContain(playerHouse);
        const countryName = (GameFactory as any).findHouseCountry(playerHouse, mapFile.getSection(playerHouse), rules);
        const countryId = Number(Country.factory(countryName, rules as any).id);
        expect(countryId).toBe(rules.getCountryNames().indexOf(countryName));
        const winnerValues = mapFile.triggers.flatMap((t: any) => t.actions)
            .filter((a: any) => a.type === WINNER).map((a: any) => Number(a.params[1]));
        expect(winnerValues.length).toBeGreaterThan(0);
        expect(winnerValues).toContain(countryId);
    }, TIMEOUT_MS);
});

// Row 1.5b announce-win-lose: actions 67 and 68 call Flag_To_Win / Flag_To_Lose with a2 = 1
// (0x6DD8B0 c:610389-610396), which skips the savour timer (c:213654, c:213770).
const ANNOUNCE_WIN = 67;
const ANNOUNCE_LOSE = 68;

describe('1.5b actions 67 and 68 flag with no savour timer', () => {
    for (const [name, type, result] of [['67', ANNOUNCE_WIN, 'win'], ['68', ANNOUNCE_LOSE, 'lose']] as const) {
        test(`1.5b AC-${type === ANNOUNCE_WIN ? 1 : 3} action ${name} flags ${result} with no prior flag`, () => {
            const env = makeGame({ campaign: true, local: 0, fires: [{ at: F, type, value: 0 }] });
            env.runThrough(F);
            expect(env.game.localResult).toBe(result);
            expect(env.game.resultFlagTick).toBe(F);
        });

        test(`1.5b AC-${type === ANNOUNCE_WIN ? 2 : 4} action ${name} ends the game in the tick of the flag`, () => {
            const env = makeGame({ campaign: true, local: 0, fires: [{ at: F, type, value: 0 }] });
            env.runThrough(F + 5);
            expect(env.ends).toEqual([F]);
            expect(env.game.status).toBe(GameStatus.Ended);
        });

        test(`1.5b AC-10 action ${name} dispatches onResultFlagged once, in the tick of the flag`, () => {
            const env = makeGame({ campaign: true, local: 0, fires: [{ at: F, type, value: 0 }] });
            env.runThrough(F + 5);
            expect(env.flags).toEqual([{ tick: F, result }]);
        });
    }

    test('1.5b AC-5 a network game does not round the end tick of action 67 up', () => {
        const env = makeGame({ campaign: true, local: 0, fires: [{ at: F, type: ANNOUNCE_WIN, value: 0 }] });
        env.game.isNetworkGame = true;
        env.runThrough(F + 20);
        expect(env.ends).toEqual([F]);
    });

    test('1.5b AC-6 action 68 during the savour of an action 1 win flags lose', () => {
        const G = F + 10;
        const env = makeGame({ campaign: true, local: 0, fires: [{ at: F, type: WINNER, value: 0 }, { at: G, type: ANNOUNCE_LOSE, value: 0 }] });
        env.runThrough(G);
        expect(env.game.localResult).toBe('lose');
        expect(env.flags).toEqual([{ tick: F, result: 'win' }, { tick: G, result: 'lose' }]);
    });

    test('1.5b AC-7 action 68 during the savour keeps the end tick F + 90', () => {
        const G = F + 10;
        const env = makeGame({ campaign: true, local: 0, fires: [{ at: F, type: WINNER, value: 0 }, { at: G, type: ANNOUNCE_LOSE, value: 0 }] });
        env.runThrough(G);
        expect(env.game.status).toBe(GameStatus.Started);
        expect(env.game.savourEndTick).toBe(F + STOCK_SAVOUR_TICKS);
        env.runThrough(F + STOCK_SAVOUR_TICKS + 50);
        expect(env.ends).toEqual([F + STOCK_SAVOUR_TICKS]);
        expect(env.game.localResult).toBe('lose');
    });

    for (const [name, first] of [['win', WINNER], ['lose', LOSER]] as const) {
        test(`1.5b AC-8 action 67 after a ${name} flag leaves the result and the end tick`, () => {
            const env = makeGame({ campaign: true, local: 0, fires: [{ at: F, type: first, value: 0 }, { at: F + 10, type: ANNOUNCE_WIN, value: 0 }] });
            env.runThrough(F + 10);
            expect(env.game.localResult).toBe(name);
            expect(env.game.savourEndTick).toBe(F + STOCK_SAVOUR_TICKS);
            expect(env.flags.length).toBe(1);
        });
    }

    test('1.5b AC-9 action 68 after a lose flag leaves the end tick', () => {
        const env = makeGame({ campaign: true, local: 0, fires: [{ at: F, type: LOSER, value: 0 }, { at: F + 10, type: ANNOUNCE_LOSE, value: 0 }] });
        env.runThrough(F + 10);
        expect(env.game.savourEndTick).toBe(F + STOCK_SAVOUR_TICKS);
        expect(env.flags).toEqual([{ tick: F, result: 'lose' }]);
    });

    test('1.5b AC-11 a lobby observer is flagged with no result by action 67', () => {
        const env = makeGame({ campaign: false, local: null, fires: [{ at: F, type: ANNOUNCE_WIN, value: 0 }] });
        env.runThrough(F);
        expect(env.game.resultFlagTick).toBe(F);
        expect(env.game.localResult).toBeUndefined();
        expect(env.flags).toEqual([{ tick: F, result: undefined }]);
    });

    test('1.5b AC-12 a skirmish ends in the tick of action 67', () => {
        const env = makeGame({ campaign: false, local: 0, fires: [{ at: F, type: ANNOUNCE_WIN, value: 0 }] });
        env.runThrough(F + 5);
        expect(env.ends).toEqual([F]);
        expect(env.game.localResult).toBe('win');
    });

    test('1.5b AC-13 the reader keeps actions 67 and 68 with no Unknown action type warning', () => {
        expect(mapAction(ANNOUNCE_WIN, 0)?.type).toBe(ANNOUNCE_WIN);
        expect(mapAction(ANNOUNCE_LOSE, 0)?.type).toBe(ANNOUNCE_LOSE);
        expect(warn).not.toHaveBeenCalled();
    });
});
