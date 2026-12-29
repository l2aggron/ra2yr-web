import { LeaveVoteAction } from '../LeaveVoteAction';
import type { Game } from '@/game/Game';

export class LeaveVoteActionFactory {
    constructor(private game: Game) { }
    create(): LeaveVoteAction {
        return new LeaveVoteAction(this.game);
    }
}
