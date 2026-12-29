import { Action } from './Action';
import { ActionType } from './ActionType';
import { castVote } from '../departures';
import type { Game } from '../Game';

export class LeaveVoteAction extends Action {
    public departed: number;
    public recipient: number;
    constructor(private game: Game) {
        super(ActionType.LeaveVote);
    }
    unserialize(data: Uint8Array): void {
        if (data.length !== 2) throw new Error('Invalid leave vote length');
        [this.departed, this.recipient] = data;
    }
    serialize(): Uint8Array {
        return Uint8Array.of(this.departed, this.recipient);
    }
    process(): void {
        castVote(this.game, this.player, this.departed, this.recipient);
    }
}
