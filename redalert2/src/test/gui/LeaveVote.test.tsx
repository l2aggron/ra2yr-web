import React from 'react';
import { test, expect } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { LobbyForm } from '@/gui/screen/mainMenu/lobby/component/LobbyForm';
import { LobbyType } from '@/gui/screen/mainMenu/lobby/component/viewmodel/lobby';
import { LeaveVotePanel, voteRows } from '@/gui/screen/game/component/LeaveVotePanel';

const strings = { get: (key: string) => key };
test('departure settings are network only and read-only for guests', () => {
    const render = (lobbyType: LobbyType) => renderToStaticMarkup(<LobbyForm {...{
        lobbyType, strings, playerSlots: [], mpDialogSettings: {}, leaveRule: 'weakest', leaveVote: true,
    } as any}/>);
    expect(render(LobbyType.Singleplayer)).not.toMatch(/leaveRule|leaveVote/);
    const guest = render(LobbyType.MultiplayerGuest);
    expect(guest).toContain('GUI:LeaveRuleweakest');
    expect(guest).toContain('select disabled');
    expect(guest).toContain('aria-label="GUI:LeaveRule"');
    expect(guest).toMatch(/<input(?=[^>]*leaveVote)(?=[^>]*disabled)(?=[^>]*checked)/);
});

test('only eligible allies see the countdown and a recorded vote locks every choice', () => {
    const players = ['Lee', 'Ann', 'Bo'].map(name => ({ name }));
    const entry = { player: 0, deadline: 121, votes: [] as { voter: number; recipient: number }[] };
    const game: any = {
        currentTick: 60, speed: { value: 4 }, gameOpts: { gameSpeed: 6 }, pendingDepartures: [entry],
        rules: { mpDialogSettings: { mustAlly: true } },
        alliances: { getAllies: () => players.slice(1) },
        getPlayer: (id: number) => players[id], getPlayerNumber: (p: any) => players.indexOf(p),
    };
    const local: any = players[1];
    expect(voteRows(game, players[0] as any)).toEqual([]);
    local.isObserver = true;
    expect(voteRows(game, local)).toEqual([]);
    local.isObserver = false;
    const render = () => renderToStaticMarkup(<LeaveVotePanel rows={voteRows(game, local)} strings={strings} onVote={() => {}}/>);
    expect(voteRows(game, local)[0].seconds).toBe(2);
    game.speed.value = Number.EPSILON;
    game.desiredSpeed = { value: 3 };
    entry.deadline = 151;
    expect(voteRows(game, local)[0].seconds).toBe(3);
    expect(render()).not.toContain('disabled');
    entry.votes.push({ voter: 1, recipient: 2 });
    expect(render().match(/disabled=/g)).toHaveLength(2);
    expect(render()).toContain('aria-pressed="true"');
});
