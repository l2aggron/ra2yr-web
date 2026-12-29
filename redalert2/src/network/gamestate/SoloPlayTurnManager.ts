import { processPlayerAction } from '@/game/action/Action';
import { NoAction } from '@/game/action/NoAction';
import { GameStatus } from '@/game/Game';
import { GameSpeed } from '@/game/GameSpeed';
import { EventDispatcher } from '@/util/event';
import type { ActionRecord } from './Replay';

export interface SoloResumeData {
    records: ActionRecord[];
    untilTick: number;
    actionFactory: any;
}

export class SoloPlayTurnManager {
    private gameTurnMillis = 1000 / GameSpeed.BASE_TICKS_PER_SECOND;
    // A local movie consumes frame slots without changing speed or recording input.
    private movieOwners = new Set<string>();
    get moviePlaying(): boolean { return this.movieOwners.size > 0; }
    setMoviePlaying(owner: string, playing: boolean): void {
        if (playing) this.movieOwners.add(owner);
        else this.movieOwners.delete(owner);
    }
    private errorState = false;
    private gameSpeedChanged = false;
    private resumeActionsByTick?: Map<number, ActionRecord[]>;
    private resumeUntilTick = 0;
    private resumeActionFactory?: any;
    public readonly onActionsSent = new EventDispatcher<this, void>();

    private readonly onGameSpeedChanged = () => {
        this.gameSpeedChanged = true;
    };

    constructor(
        private readonly game: any,
        private readonly currentPlayer: any,
        private readonly inputActions: { dequeueAll(): any[] },
        private readonly actionLogger?: { debug(message: string): void },
        private readonly replayRecorder?: { recordActions?(tick: number, actions: any[]): void; recordTick?(tick: number): void },
        resume?: SoloResumeData
    ) {
        if (resume) {
            this.resumeUntilTick = resume.untilTick;
            this.resumeActionFactory = resume.actionFactory;
            this.resumeActionsByTick = new Map();
            for (const record of resume.records) {
                let list = this.resumeActionsByTick.get(record.tick);
                if (!list) {
                    this.resumeActionsByTick.set(record.tick, list = []);
                }
                list.push(record);
            }
        }
    }

    isResuming(): boolean {
        return !!this.resumeActionsByTick && this.game.currentTick < this.resumeUntilTick;
    }

    init(): void {
        this.game.desiredSpeed.onChange.subscribe(this.onGameSpeedChanged);
        this.computeGameTurn(this.game.speed.value);
    }

    private computeGameTurn(speed: number): void {
        this.gameTurnMillis = 1000 / (speed * GameSpeed.BASE_TICKS_PER_SECOND);
    }

    setErrorState(): void {
        this.errorState = true;
    }

    getErrorState(): boolean {
        return this.errorState;
    }

    getTurnMillis(): number {
        return this.gameTurnMillis;
    }

    doGameTurn(_timestamp: number): boolean {
        if (this.errorState) {
            return false;
        }

        // Save-game catch-up: replay the recorded actions for this tick and
        // ignore live input until the saved tick is reached.
        if (this.isResuming()) {
            this.inputActions.dequeueAll();
            const records = this.resumeActionsByTick!.get(this.game.currentTick);
            if (records) {
                for (const record of records) {
                    try {
                        const action = this.resumeActionFactory.create(record.actionType);
                        action.unserialize(record.data);
                        action.player = this.game.getPlayer(record.playerId);
                        processPlayerAction(this.game, action);
                    }
                    catch (error) {
                        console.warn(`[TurnManager] Failed to resume action at tick ${this.game.currentTick}:`, error);
                    }
                }
            }
            this.game.update();
            if (!this.isResuming()) {
                this.resumeActionsByTick = undefined;
                this.resumeActionFactory = undefined;
            }
            if (this.gameSpeedChanged) {
                this.game.speed.value = this.game.desiredSpeed.value;
                this.computeGameTurn(this.game.speed.value);
                this.gameSpeedChanged = false;
            }
            return true;
        }

        if (this.moviePlaying) return true;
        const tick = this.game.currentTick;
        if (this.game.status !== GameStatus.Ended) {
            let actions = this.inputActions.dequeueAll();
            const hasInput = actions.length > 0;
            if (!hasInput) {
                actions = [new NoAction()];
            }
            // The owner is set before recording: the record names the player.
            actions.forEach((action) => action.player = this.currentPlayer);
            if (hasInput) {
                this.replayRecorder?.recordActions?.(tick, actions);
                this.onActionsSent.dispatch(this);
            }
            this.processActions(actions);
        }

        this.game.update();
        // Checkpoint only a tick the update actually ran: a game that is not
        // started yet returns from update() without advancing the clock.
        if (this.game.currentTick === tick + 1) {
            this.replayRecorder?.recordTick?.(tick);
        }

        if (this.gameSpeedChanged) {
            this.game.speed.value = this.game.desiredSpeed.value;
            this.computeGameTurn(this.game.speed.value);
            this.gameSpeedChanged = false;
        }

        return true;
    }

    private processActions(actions: any[]): void {
        actions.forEach((action) => {
            // A malformed or failing action must not abort the whole turn:
            // the throw would skip every remaining action AND this tick's
            // game.update(), permanently jamming the input pipeline while the
            // world keeps rendering — the game appears alive but ignores all
            // commands. Drop the bad action and keep the turn going.
            try {
                processPlayerAction(this.game, action);
            }
            catch (error) {
                console.error(`[TurnManager] Dropped action that failed to process: ${action?.constructor?.name}`, error);
            }
            const printable = action.print?.();
            if (printable) {
                this.actionLogger?.debug(`(${action.player.name})@${this.game.currentTick}: ${printable}`);
            }
        });
    }

    dispose(): void {
        this.game.desiredSpeed.onChange.unsubscribe(this.onGameSpeedChanged);
    }
}
