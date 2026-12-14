import { describe, expect, test } from 'bun:test';
// Game sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { Game, GameStatus } from '@/game/Game';
import { Alliances, AllianceStatus } from '@/game/Alliances';
import { Country } from '@/game/Country';
import { Player } from '@/game/Player';
import { PlayerList } from '@/game/PlayerList';
import { ObjectType } from '@/engine/type/ObjectType';
import { EventDispatcher } from '@/util/event';
import { OBS_COUNTRY_ID } from '@/game/gameopts/constants';

// Task yr-last-human-defeat-ends-match (yr-port 5.5ch), SPEC-END-18, -23.
// Retail HouseClass::AcceptDefeat 0x4FC0B0 counts the living houses and the
// living human houses after each defeat (c:213245-213271). The match is
// decided when no living pair is hostile, when one house lives, or when no
// human lives (c:213272-213327). The local player then gets Flag_To_Win when
// it is not defeated, else Flag_To_Lose (c:213328-213387). Flag_To_Lose
// 0x4FCBD0 clears IsWinner and starts the savour timer again
// (c:213761-213812). These tests drive the real Game.update and
// checkGameEndConditions; only the collaborators are stubs.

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

interface Seat {
    name: string;
    ai: boolean;
}

/**
 * A started Game. Each seat owns one building. `kills` maps a tick to the
 * seats that lose their building inside an object update of that tick.
 * `local` names the local seat; `'observer'` adds an observer from the lobby
 * as the local player. `allies` lists the pairs that start allied, `breaks`
 * the pairs whose alliance breaks at a tick.
 */
function makeGame(opts: {
    seats: Seat[];
    local: string | 'observer';
    allies?: [string, string][];
    kills: Record<number, string[]>;
    isNetworkGame?: boolean;
    // Seat pairs whose alliance breaks inside an object update of that tick.
    breaks?: Record<number, [string, string][]>;
}) {
    const playerList = new PlayerList();
    const alliances = new Alliances(playerList);
    const players = new Map<string, any>();
    const hqs = new Map<string, any>();
    opts.seats.forEach((seat, i) => {
        const player: any = new Player(seat.name, PLAYABLE, i);
        player.isAi = seat.ai;
        player.radarTrait = { isDisabled: () => false, setDisabled: () => undefined };
        const hq = building('GAPOWR');
        player.addOwnedObject(hq);
        playerList.addPlayer(player);
        players.set(seat.name, player);
        hqs.set(seat.name, hq);
    });
    let localPlayer: any = players.get(opts.local);
    if (opts.local === 'observer') {
        localPlayer = new Player('Observer', undefined);
        playerList.addPlayer(localPlayer);
    }
    for (const [a, b] of opts.allies ?? []) {
        alliances.setAlliance(players.get(a), players.get(b), AllianceStatus.Formed);
    }
    const humanPlayers: any[] = opts.seats.filter((s) => !s.ai).map((s) => ({ name: s.name, countryId: 0 }));
    if (opts.local === 'observer') {
        humanPlayers.unshift({ name: 'Observer', countryId: OBS_COUNTRY_ID });
    }
    const game: any = Object.create(Game.prototype);
    game.teams = [];
    game.playerList = playerList;
    game.alliances = alliances;
    game.status = GameStatus.Started;
    game.botManager = { update: () => undefined };
    game.updatableObjects = new Set();
    game.traits = { filter: () => [] };
    game.localPlayer = localPlayer;
    game.unitSelection = { getSelectedUnits: () => [] };
    game.afterTickCallbacks = [];
    game.triggers = { update: () => undefined };
    game.countdownTimer = { update: () => undefined };
    game.currentTick = 0;
    game.currentTime = 0;
    game._onEnd = new EventDispatcher();
    game._onResultFlagged = new EventDispatcher();
    game.isNetworkGame = !!opts.isNetworkGame;
    game.gameOpts = {
        shortGame: false,
        humanPlayers,
        aiPlayers: opts.seats.filter((s) => s.ai).map(() => ({})),
    };
    game.rules = { general: { baseUnit: ['AMCV', 'SMCV'] }, audioVisual: { savourDelay: 0.1 } };
    game.events = { dispatch: () => undefined };
    game.stalemateDetectTrait = undefined;
    game.mapShroudTrait = { getPlayerShroud: () => undefined };
    // end() draws the score-screen bonus of each house that is not defeated (5.5cx).
    game.generateRandomInt = (min: number) => min;

    const flags: { tick: number; result: unknown }[] = [];
    const ends: number[] = [];
    game._onResultFlagged.subscribe(() => { flags.push({ tick: game.currentTick, result: game.localResult }); });
    game._onEnd.subscribe(() => { ends.push(game.currentTick); });
    game.updatableObjects.add({
        isSpawned: true,
        update: (g: any) => {
            for (const name of opts.kills[g.currentTick] ?? []) {
                players.get(name).removeOwnedObject(hqs.get(name));
            }
            for (const [a, b] of opts.breaks?.[g.currentTick] ?? []) {
                alliances.breakAlliance(players.get(a), players.get(b));
            }
        },
    });
    /** Runs turns until the game has run the update of tick `tick`; no update once Ended. */
    const runThrough = (tick: number) => {
        while (game.currentTick <= tick && game.status !== GameStatus.Ended) {
            game.update();
        }
    };
    return { game, player: (name: string) => players.get(name), flags, ends, runThrough };
}

const human = (name: string): Seat => ({ name, ai: false });
const bot = (name: string): Seat => ({ name, ai: true });

describe('SPEC-END-18: the defeat of the last living human decides the match', () => {
    test('AC-1: the last living human is defeated while two hostile AI players live; the result is flagged within that tick', () => {
        const env = makeGame({
            seats: [human('H1'), human('H2'), bot('X'), bot('Y')],
            local: 'H1',
            kills: { 5: ['H1'], 10: ['H2'] },
        });
        env.runThrough(9);
        // H2 still fights the bots: H1 watches, the match goes on (SPEC-END-6).
        expect(env.player('H1').defeated).toBe(true);
        expect(env.player('H1').isObserver).toBe(true);
        expect(env.flags).toEqual([]);
        env.runThrough(10);
        expect(env.player('H2').defeated).toBe(true);
        expect(env.player('X').defeated).toBe(false);
        expect(env.player('Y').defeated).toBe(false);
        expect(env.game.alliances.getHostilePlayers().length).toBe(1);
        expect(env.flags).toEqual([{ tick: 10, result: 'lose' }]);
        expect(env.game.resultFlagTick).toBe(10);
    });

    test('AC-1: a lone human defeated by one of two hostile bots ends the match within that tick', () => {
        const env = makeGame({ seats: [human('L'), bot('X'), bot('Y')], local: 'L', kills: { 7: ['L'] } });
        env.runThrough(200);
        expect(env.flags).toEqual([{ tick: 7, result: 'lose' }]);
        expect(env.ends).toEqual([97]);
    });

    test('AC-4: two humans live and a hostile pair exists; the defeat of an AI player flags nothing', () => {
        const env = makeGame({
            seats: [human('H1'), human('H2'), bot('X'), bot('Y')],
            local: 'H1',
            kills: { 5: ['X'] },
        });
        env.runThrough(200);
        expect(env.player('X').defeated).toBe(true);
        expect(env.flags).toEqual([]);
        expect(env.game.resultFlagTick).toBeUndefined();
        expect(env.game.status).toBe(GameStatus.Started);
    });

    test('AC-5: a lobby with no human combatant; the defeat of one of three hostile bots flags nothing', () => {
        const env = makeGame({
            seats: [bot('X'), bot('Y'), bot('Z')],
            local: 'observer',
            kills: { 5: ['X'], 50: ['Y'] },
        });
        env.runThrough(49);
        expect(env.player('X').defeated).toBe(true);
        expect(env.flags).toEqual([]);
        // The last hostile pair falls: the match is decided, and the observer gets no result.
        env.runThrough(50);
        expect(env.flags).toEqual([{ tick: 50, result: undefined }]);
    });
});

describe('SPEC-END-23: the result of the local player', () => {
    test('AC-2: the local player is defeated in a skirmish while its AI ally lives; localResult is lose', () => {
        const env = makeGame({
            seats: [human('L'), bot('A'), bot('E')],
            local: 'L',
            allies: [['L', 'A']],
            kills: { 8: ['L'] },
        });
        env.runThrough(8);
        expect(env.player('A').defeated).toBe(false);
        expect(env.player('E').defeated).toBe(false);
        expect(env.game.localResult).toBe('lose');
        expect(env.flags).toEqual([{ tick: 8, result: 'lose' }]);
    });

    test('AC-3: the last enemy of the local player is defeated; localResult is win', () => {
        const env = makeGame({
            seats: [human('L'), bot('A'), bot('E')],
            local: 'L',
            allies: [['L', 'A']],
            kills: { 12: ['E'] },
        });
        env.runThrough(12);
        expect(env.game.localResult).toBe('win');
        expect(env.flags).toEqual([{ tick: 12, result: 'win' }]);
    });

    test('a network game: a defeated local player wins through a living human ally', () => {
        const env = makeGame({
            seats: [human('L'), human('H2'), bot('E')],
            local: 'L',
            allies: [['L', 'H2']],
            kills: { 5: ['L'], 20: ['E'] },
            isNetworkGame: true,
        });
        env.runThrough(19);
        expect(env.flags).toEqual([]);
        env.runThrough(200);
        expect(env.flags).toEqual([{ tick: 20, result: 'win' }]);
        // The defeat came before the win flag, so it does not flag the match again.
        expect(env.ends).toEqual([110]);
    });

    test('a skirmish: the same seats give a defeated local player no win through its ally', () => {
        const env = makeGame({
            seats: [human('L'), human('H2'), bot('E')],
            local: 'L',
            allies: [['L', 'H2']],
            kills: { 5: ['L'], 20: ['E'] },
        });
        env.runThrough(200);
        expect(env.flags).toEqual([{ tick: 20, result: 'lose' }]);
    });
});

describe('Flag_To_Lose during the savour flags a winner again as the loser', () => {
    const W = 10;
    const D = 40;

    test('AC-6: the local player is defeated during the savour after a win flag; localResult is lose', () => {
        const env = makeGame({ seats: [human('L'), bot('E')], local: 'L', kills: { [W]: ['E'], [D]: ['L'] } });
        env.runThrough(D - 1);
        expect(env.game.localResult).toBe('win');
        env.runThrough(D);
        expect(env.player('L').defeated).toBe(true);
        expect(env.game.localResult).toBe('lose');
        expect(env.flags).toEqual([{ tick: W, result: 'win' }, { tick: D, result: 'lose' }]);
    });

    test('AC-7: that defeat restarts the savour; onEnd comes 90 ticks after the second flag', () => {
        const env = makeGame({ seats: [human('L'), bot('E')], local: 'L', kills: { [W]: ['E'], [D]: ['L'] } });
        env.runThrough(300);
        expect(env.game.resultFlagTick).toBe(D);
        expect(env.game.savourEndTick).toBe(D + 90);
        expect(env.ends).toEqual([D + 90]);
        expect(env.game.status).toBe(GameStatus.Ended);
    });

    test('a winner that keeps its assets through the savour is flagged once', () => {
        const env = makeGame({ seats: [human('L'), bot('E')], local: 'L', kills: { [W]: ['E'] } });
        env.runThrough(300);
        expect(env.flags).toEqual([{ tick: W, result: 'win' }]);
        expect(env.ends).toEqual([W + 90]);
    });

    test('a defeat on the end tick comes after the end', () => {
        const env = makeGame({ seats: [human('L'), bot('E')], local: 'L', kills: { [W]: ['E'], [W + 90]: ['L'] } });
        env.runThrough(300);
        expect(env.flags).toEqual([{ tick: W, result: 'win' }]);
        expect(env.ends).toEqual([W + 90]);
    });
});

describe('the decision is made again on each defeat during the savour (AcceptDefeat)', () => {
    // A network game: L and H2 are human allies, A is their AI ally, E is the
    // enemy. L is defeated first, E then decides the match.
    const network = (kills: Record<number, string[]>, breaks?: Record<number, [string, string][]>) => makeGame({
        seats: [human('L'), human('H2'), bot('A'), bot('E')],
        local: 'L',
        allies: [['L', 'H2'], ['L', 'A'], ['H2', 'A']],
        kills,
        breaks,
        isNetworkGame: true,
    });

    test('a network ally win stays win when a player other than the local one is defeated during the savour', () => {
        const env = network({ 5: ['L'], 20: ['E'], 40: ['A'] });
        env.runThrough(300);
        expect(env.player('A').defeated).toBe(true);
        expect(env.game.localResult).toBe('win');
        expect(env.flags).toEqual([{ tick: 20, result: 'win' }]);
        expect(env.ends).toEqual([110]);
    });

    test('a network ally win is flagged again as lose when the last human ally is defeated during the savour', () => {
        const env = network({ 5: ['L'], 20: ['E'], 40: ['A'], 60: ['H2'] });
        env.runThrough(300);
        expect(env.game.localResult).toBe('lose');
        expect(env.flags).toEqual([{ tick: 20, result: 'win' }, { tick: 60, result: 'lose' }]);
        // 60 + 90, on a multiple of 10 (network rounding).
        expect(env.game.savourEndTick).toBe(150);
        expect(env.ends).toEqual([150]);
    });

    test('an alliance break during the savour with no defeat does not change the result', () => {
        const env = network({ 5: ['L'], 20: ['E'] }, { 40: [['L', 'H2'], ['L', 'A']] });
        env.runThrough(300);
        expect(env.game.alliances.getAllies(env.player('L'))).toEqual([]);
        expect(env.game.localResult).toBe('win');
        expect(env.flags).toEqual([{ tick: 20, result: 'win' }]);
        expect(env.ends).toEqual([110]);
    });

    test('a network winner defeated during the savour stays win while a human ally lives', () => {
        const env = network({ 20: ['E'], 40: ['L'] });
        env.runThrough(39);
        expect(env.flags).toEqual([{ tick: 20, result: 'win' }]);
        env.runThrough(300);
        expect(env.player('L').defeated).toBe(true);
        expect(env.game.localResult).toBe('win');
        expect(env.flags).toEqual([{ tick: 20, result: 'win' }]);
        expect(env.ends).toEqual([110]);
    });

    test('a network ally win needs no hostile pair or one living house: two hostile bots remain, the result is lose', () => {
        const env = makeGame({
            seats: [human('L'), human('H2'), bot('X'), bot('Y')],
            local: 'L',
            allies: [['L', 'H2']],
            kills: { 5: ['L'], 10: ['H2'] },
            isNetworkGame: true,
        });
        env.runThrough(300);
        expect(env.player('X').defeated).toBe(false);
        expect(env.player('Y').defeated).toBe(false);
        expect(env.game.alliances.getHostilePlayers().length).toBe(1);
        expect(env.flags).toEqual([{ tick: 10, result: 'lose' }]);
    });
});
