import type { Game } from '../Game';
import { ActionType } from './ActionType';
export abstract class Action {
    protected actionType: ActionType;
    public player: any;
    constructor(actionType: ActionType) {
        this.actionType = actionType;
    }
    abstract unserialize(data: any): void;
    serialize(): Uint8Array {
        return new Uint8Array();
    }
    print(): string {
        return "";
    }
}

export function processPlayerAction(game: Partial<Pick<Game, 'pendingDepartures' | 'getPlayer'>> | undefined,
    action: { player?: unknown; process(): void }): void {
    if (game?.pendingDepartures?.some(entry => game.getPlayer!(entry.player) === action.player)) return;
    action.process();
}
