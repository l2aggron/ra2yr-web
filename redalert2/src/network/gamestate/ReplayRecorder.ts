import { ActionType } from '@/game/action/ActionType';
import { Replay, ReplayEventType } from './Replay';

export class ReplayRecorder {
    private readonly checkpointInterval = 300; // ~20 seconds at 15 ticks/sec

    constructor(
        private readonly game: any,
        private readonly replay: Replay,
    ) {}

    recordActions(tick: number, actions: any[]): void {
        for (const action of actions) {
            // NoAction is only a lockstep placeholder. Other actions can have
            // an empty payload and still change simulation state (drop,
            // resign, switch to observer), so they are kept.
            if (action?.actionType === ActionType.NoAction) {
                continue;
            }
            let serialized: Uint8Array | undefined;
            try {
                serialized = action.serialize?.();
            }
            catch (error) {
                console.warn('[ReplayRecorder] Failed to serialize action for replay recording', {
                    tick,
                    actionType: action?.actionType,
                    action,
                    error,
                });
                continue;
            }
            if (!serialized) {
                continue;
            }
            this.replay.actionRecords.push({
                tick,
                playerId: this.resolveActionPlayerId(tick, action),
                actionType: action.actionType,
                data: serialized,
            });
        }
    }

    /**
     * Capture a hash checkpoint once game.update() has run `tick`: the
     * replay verifier compares at the same point, after it advanced the
     * same tick. Called on every tick, actions or not.
     */
    recordTick(tick: number): void {
        if (tick > 0 && tick % this.checkpointInterval === 0 &&
            (this.replay.hashCheckpoints.length === 0 ||
             this.replay.hashCheckpoints[this.replay.hashCheckpoints.length - 1].tick !== tick)) {
            this.replay.hashCheckpoints.push({
                tick,
                hash: this.game.getHash(),
            });
        }
    }

    recordChatMessage(tick: number, playerName: string, message: string): void {
        const playerId = this.resolvePlayerId(playerName);
        this.replay.eventRecords.push({
            tick,
            type: ReplayEventType.Chat,
            playerId,
            payload: message,
        });
    }

    recordTaunt(tick: number, playerName: string, tauntNo: number): void {
        const playerId = this.resolvePlayerId(playerName);
        this.replay.eventRecords.push({
            tick,
            type: ReplayEventType.Taunt,
            playerId,
            payload: String(tauntNo),
        });
    }

    /**
     * The record names the player by its position in the game's player list,
     * which is what game.getPlayer(playerId) resolves on playback.
     */
    private resolveActionPlayerId(tick: number, action: any): number {
        if (action.player && typeof this.game.getPlayerNumber === 'function') {
            try {
                return this.game.getPlayerNumber(action.player);
            }
            catch (error) {
                // Recording must never abort the live turn; the record is
                // kept under player 0 and the mismatch is logged.
                console.warn('[ReplayRecorder] Action player is not in the game player list', {
                    tick,
                    actionType: action.actionType,
                    player: action.player?.name,
                    error,
                });
                return 0;
            }
        }
        // Compatibility fallback for test doubles without getPlayerNumber.
        return Number.isInteger(action.player?.index) ? action.player.index : 0;
    }

    private resolvePlayerId(playerName: string): number {
        try {
            const player = this.game.getPlayerByName(playerName);
            if (player && typeof this.game.getPlayerNumber === 'function') {
                return this.game.getPlayerNumber(player);
            }
        }
        catch {
            // Silent on purpose: unreachable from the current callers
            // (ChatNetHandler and TauntHandler resolve the sender with
            // getPlayerByName before they record); kept for test doubles, and
            // the option list below decides.
        }
        const humanPlayerId = this.replay.gameOpts?.humanPlayers?.findIndex((player: any) => player.name === playerName);
        return humanPlayerId !== undefined && humanPlayerId >= 0 ? humanPlayerId : 0;
    }
}
