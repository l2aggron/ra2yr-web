import React from 'react';
import type { Game } from '@/game/Game';
import type { Player } from '@/game/Player';
import { GameSpeed } from '@/game/GameSpeed';
import { eligibleAllies } from '@/game/departures';

export function voteRows(game: Game, local: Player) {
    if (local.isObserver) return [];
    const voter = game.getPlayerNumber(local);
    // A paused turn uses EPSILON until the next speed update.
    const speed = game.speed.value <= Number.EPSILON ? game.desiredSpeed.value : game.speed.value;
    const rate = GameSpeed.BASE_TICKS_PER_SECOND * speed;
    return game.pendingDepartures.flatMap(({ player, votes, deadline }) => {
        const departed = game.getPlayer(player);
        const allies = eligibleAllies(game, departed);
        if (!allies.includes(local)) return [];
        return [{
            player, name: departed.name,
            seconds: Math.max(0, Math.ceil((deadline - game.currentTick) / rate)),
            choice: votes.find(vote => vote.voter === voter)?.recipient,
            allies: allies.map(ally => ({
                id: game.getPlayerNumber(ally), name: ally.name, self: ally === local,
            })),
        }];
    });
}

interface Props {
    rows: ReturnType<typeof voteRows>;
    strings: { get(key: string): string };
    onVote: (departed: number, recipient: number) => void;
}

export function LeaveVotePanel({ rows, strings, onVote }: Props) {
    if (!rows.length) return null;
    return <div data-leave-panel="" style={{ background: 'rgba(0,0,0,.85)', color: 'white',
        width: 290, maxHeight: '60vh', overflowY: 'auto', padding: 8, pointerEvents: 'auto', overflowWrap: 'anywhere' }}
        onMouseDown={event => { event.preventDefault(); event.stopPropagation(); }}
        onPointerDown={event => event.stopPropagation()}>
        {rows.map(row => <div key={row.player} data-departed={row.player}>
            <div>{strings.get('GUI:LeaveArmy')} {row.name} ({row.seconds} {strings.get('GUI:LeaveSeconds')})</div>
            {row.allies.map(ally => <button key={ally.id} type="button" tabIndex={-1}
                data-recipient={ally.id} disabled={row.choice !== undefined}
                style={{ background: '#5a0000', color: 'yellow', border: '1px solid red', padding: '4px 10px', margin: '6px 6px 0 0',
                    opacity: row.choice === undefined || row.choice === ally.id ? 1 : 0.5 }}
                aria-pressed={row.choice === ally.id} onClick={() => onVote(row.player, ally.id)}>
                {row.choice === ally.id && '✓ '}{ally.name}{ally.self && ' (' + strings.get('GUI:LeaveYou') + ')'}
            </button>)}
        </div>)}
    </div>;
}
