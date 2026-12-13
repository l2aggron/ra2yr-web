import { describe, expect, test } from 'bun:test';
import '@/game/gameobject/trait/HarvesterTrait';
import { ObjectType } from '@/engine/type/ObjectType';
import { Player } from '@/game/Player';
import { buildScoreView } from '@/gui/screen/mainMenu/score/ScoreTable';
import { getGameNumber, noteGameEnded } from '@/gui/screen/mainMenu/score/gameCounter';
import { Strings } from '@/data/Strings';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ScoreTable } from '@/gui/screen/mainMenu/score/ScoreTable';

// Task yr-score-screen-layout (5.5cw). Retail MPScore dialog 264: columns Player,
// Kills, Losses, Built, Score; AI rows read TXT_COMPUTER; header TXT_GAME and
// TXT_TIME_FORMAT_HOURS (hours capped at 99, c:381411).

const strings = new Strings({
    TXT_GAME: 'Game: %d',
    TXT_TIME_FORMAT_HOURS: 'Time: %02d:%02d:%02d',
    TXT_COMPUTER: 'Computer',
    'GUI:Player': 'Player',
    'GUI:Kills': 'Kills',
    'GUI:Losses': 'Losses',
    'GUI:Built': 'Built',
    'GUI:Score': 'Score',
});

const rules = (dontScore: boolean) => ({ type: ObjectType.Vehicle, name: 'X', buildLimit: 0, dontScore }) as any;

function fakePlayer(name: string, over: any = {}): any {
    return {
        name, isAi: false, isObserver: false, defeated: false, finalScore: 0, color: '#112233',
        getUnitsKilled: () => 0, getUnitsLost: () => 0, getScoredBuilt: () => 0,
        ...over,
    };
}
function fakeGame(players: any[], seconds = 65): any {
    return { currentTime: seconds * 1000, speed: { value: 1 }, getNonNeutralPlayers: () => players };
}

describe('Built counter (AC-2)', () => {
    test('a produced unit and a placed building add 1 each', () => {
        const p = new Player('Red', { isPlayable: () => true } as any, 0);
        p.addUnitsBuilt(rules(false), 1);
        p.addUnitsBuilt({ ...rules(false), type: ObjectType.Building }, 1);
        expect(p.getScoredBuilt()).toBe(2);
    });
    test('a DontScore type adds 0 but still counts for build limits', () => {
        const p = new Player('Red', { isPlayable: () => true } as any, 0);
        p.addUnitsBuilt(rules(true), 1);
        expect(p.getScoredBuilt()).toBe(0);
        expect(p.getUnitsBuilt()).toBe(1);
    });
});

describe('score view (AC-1, 3, 4, 5, 7, 8)', () => {
    const local = fakePlayer('Me', { finalScore: 10, color: '#ff0000', getUnitsKilled: () => 3, getUnitsLost: () => 2, getScoredBuilt: () => 7 });
    const bot = fakePlayer('Easy AI', { isAi: true, finalScore: 50, defeated: true });
    const obs = fakePlayer('Watcher', { isObserver: true, finalScore: 99 });
    const view = buildScoreView({ game: fakeGame([local, bot, obs]), localPlayer: local, strings, gameNumber: 4 });

    test('AC-1: five columns in order with their classes and labels', () => {
        expect(view.columns.map((c) => c.className)).toEqual(['player-col', 'kills-col', 'losses-col', 'built-col', 'score-col']);
        expect(view.columns.map((c) => c.label)).toEqual(['Player', 'Kills', 'Losses', 'Built', 'Score']);
    });
    test('AC-3: an AI row reads TXT_COMPUTER', () => {
        expect(view.rows[0].name).toBe('Computer');
        expect(view.rows[1].name).toBe('Me');
    });
    test('AC-4: the row carries the house colour', () => {
        expect(view.rows[1].color).toBe('#ff0000');
    });
    test('AC-8: observers drop out, rows sort by score descending, flags carried', () => {
        expect(view.rows.map((r) => r.key)).toEqual(['Easy AI', 'Me']);
        expect(view.rows[0].defeated).toBe(true);
        expect(view.rows[1].local).toBe(true);
        expect(view.rows[1]).toMatchObject({ kills: 3, losses: 2, built: 7, score: 10 });
    });
    test('AC-8: a defeated observer stays', () => {
        const v = buildScoreView({ game: fakeGame([local, fakePlayer('O', { isObserver: true, defeated: true })]), localPlayer: local, strings });
        expect(v.rows.length).toBe(2);
    });
    test('AC-6: the header carries the game number', () => {
        expect(view.gameLabel).toBe('Game: 4');
    });
    test('AC-7: the time is h:m:s and the hours cap at 99', () => {
        expect(view.timeLabel).toBe('Time: 00:01:05');
        const long = buildScoreView({ game: fakeGame([local], 3600 * 150 + 61), localPlayer: local, strings });
        expect(long.timeLabel).toBe('Time: 99:59:59');
        const mid = buildScoreView({ game: fakeGame([local], 3725), localPlayer: local, strings });
        expect(mid.timeLabel).toBe('Time: 01:02:05');
    });
    test('AC-5: the view has no result field', () => {
        expect(Object.keys(view)).toEqual(['gameLabel', 'timeLabel', 'columns', 'rows']);
    });
    test('AC-5: a non-tournament table renders no result title', () => {
        const html = renderToStaticMarkup(React.createElement(ScoreTable, {
            game: fakeGame([local, bot]), singlePlayer: true, tournament: false, localPlayer: local, strings, gameNumber: 1,
        }));
        expect(html).toContain('score-header');
        expect(html).not.toContain('score-title');
        expect(html).not.toContain('game-result');
    });
    test('AC-5: a tournament table without a report shows only the pending line', () => {
        const html = renderToStaticMarkup(React.createElement(ScoreTable, {
            game: fakeGame([local, bot]), singlePlayer: false, tournament: true, localPlayer: local, strings, gameNumber: 1,
        }));
        expect(html).toContain('pending-results');
        expect(html).not.toContain('game-result');
    });
});

describe('session game counter (AC-6)', () => {
    test('counts each game object once, though every skirmish has id 0', () => {
        // SkirmishScreen gives every skirmish the id '0', so the counter cannot key on the id.
        const first = { id: '0' };
        const second = { id: '0' };
        expect(getGameNumber()).toBe(0);
        expect(noteGameEnded(first)).toBe(1);
        expect(noteGameEnded(first)).toBe(1);
        expect(noteGameEnded(second)).toBe(2);
        // Coming back to an earlier game's score adds nothing.
        expect(noteGameEnded(first)).toBe(2);
        expect(getGameNumber()).toBe(2);
    });
});
