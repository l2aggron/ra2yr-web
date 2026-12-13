import { GameStatus } from '@/game/Game';
import { GameSpeed } from '@/game/GameSpeed';
import { ActionType } from '@/game/action/ActionType';
import { NoAction } from '@/game/action/NoAction';
import { Parser } from '@/network/gameopt/Parser';
import { Serializer } from '@/network/gameopt/Serializer';
import { LanMatchSession, LanResolvedTurn, LanTurnCheckpoint } from '@/network/lan/LanMatchSession';
import { isValidTurnSchedule, LanTurnSchedule } from '@/network/lan/LanTurnSchedule';
import { EventDispatcher } from '@/util/event';

export interface LanDesyncInfo {
    tick: number;
    peerId: string;
    localHash: number;
    remoteHash: number;
}

/**
 * Ticks between two state-hash checkpoints (SPEC-NET-HASH-1).
 * ceiling: a fixed interval, not retail's; the retail cadence is for 8.2c/8.3b to settle.
 */
export const LAN_CHECKPOINT_INTERVAL = 30;
/** Local checkpoint hashes older than this many intervals are dropped (SPEC-NET-HASH-5). */
const LOCAL_HASH_KEEP_INTERVALS = 16;

export class LanLockstepTurnManager {
    private readonly serializer = new Serializer();
    private readonly parser = new Parser();
    private readonly submittedTicks = new Set<number>();
    private gameTurnMillis = 1000 / GameSpeed.BASE_TICKS_PER_SECOND;
    private errorState = false;
    private passiveMode = false;
    private lagState = false;
    private matchDisposed = false;
    private readonly localHashByTick = new Map<number, number>();
    private readonly pendingCheckpoints: LanTurnCheckpoint[] = [];

    public readonly onActionsSent = new EventDispatcher<this, string>();
    public readonly onActionsReceived = new EventDispatcher<this, string>();
    public readonly onLagStateChange = new EventDispatcher<this, boolean>();
    public readonly onDesync = new EventDispatcher<this, LanDesyncInfo>();

    constructor(
        private readonly game: any,
        private readonly localPlayer: any,
        private readonly inputActions: { dequeueAll(): any[] },
        private readonly actionFactory: any,
        private readonly matchSession: LanMatchSession,
        private readonly schedule: LanTurnSchedule,
        private readonly actionLogger?: { debug(message: string): void },
        private readonly lockstepLogger?: { debug?(message: string): void; warn?(message: string): void },
        private readonly replayRecorder?: { recordActions?(tick: number, actions: any[]): void; recordTick?(tick: number): void }
    ) {
        if (!isValidTurnSchedule(schedule)) {
            throw new Error(`Invalid LAN turn schedule: ${JSON.stringify(schedule)}`);
        }
    }

    init(): void {
        this.computeGameTurn(this.game.speed.value);
        this.matchSession.onActionsReceived.subscribe(this.handleActionsReceived);
        // Nobody can dequeue an action early enough to run on a boundary tick below the delay, so
        // every peer opens the match with empty turns for them (retail stamps its first events
        // CurrentFrame + MaxAhead, c:486851-486855, and runs the frames before them empty).
        for (let tick = 0; tick < this.schedule.inputDelayTicks; tick += this.schedule.turnTicks) {
            this.submitTurn(tick, [new NoAction()]);
        }
    }

    getTurnMillis(): number {
        return this.gameTurnMillis;
    }

    setPassiveMode(passive: boolean): void {
        this.passiveMode = passive;
    }

    setErrorState(): void {
        this.errorState = true;
    }

    getErrorState(): boolean {
        return this.errorState;
    }

    doGameTurn(_timestamp: number): boolean {
        if (this.errorState) {
            return false;
        }

        const tick = this.game.currentTick;
        // Only a boundary tick sends, waits and executes a turn; the ticks between run the
        // simulation alone (retail protocol 2, c:485443-485446 and c:485584-485586).
        if (this.game.status !== GameStatus.Ended && tick % this.schedule.turnTicks === 0) {
            const localTurnId = this.submitLocalTurn(tick + this.schedule.inputDelayTicks);
            if (localTurnId) {
                this.onActionsSent.dispatch(this, localTurnId);
            }

            const resolvedTurn = this.matchSession.tryConsumeTurn(tick);
            if (!resolvedTurn) {
                this.updateLagState(true, tick);
                return false;
            }

            this.updateLagState(false, tick);
            this.submittedTicks.delete(tick);
            const desync = this.findDesync(resolvedTurn);
            if (desync) {
                this.setErrorState();
                this.lockstepLogger?.warn?.(`[lan] desync at tick ${desync.tick}: peer=${desync.peerId} local=${desync.localHash} remote=${desync.remoteHash}`);
                this.onDesync.dispatch(this, desync);
                return false;
            }
            const processedActions = this.processResolvedTurn(tick, resolvedTurn);
            if (processedActions.length) {
                this.replayRecorder?.recordActions?.(tick, processedActions);
            }
            if (tick > 0 && tick % 300 === 0) {
                this.lockstepLogger?.debug?.(`[lan] tick=${tick} hash=${this.game.getHash()} peers=${resolvedTurn.batches.map((batch) => batch.peerId).join(',')}`);
            }
        }

        this.game.update();
        // Checkpoint only a tick the update actually ran (see SoloPlayTurnManager).
        if (this.game.currentTick === tick + 1) {
            this.replayRecorder?.recordTick?.(tick);
            this.recordCheckpoint(tick);
        }
        return true;
    }

    dispose(): void {
        this.matchSession.onActionsReceived.unsubscribe(this.handleActionsReceived);
        if (!this.matchDisposed) {
            this.matchSession.dispose();
            this.matchDisposed = true;
        }
    }

    private readonly handleActionsReceived = (turnId: string) => {
        this.onActionsReceived.dispatch(this, turnId);
    };

    private computeGameTurn(speed: number): void {
        this.gameTurnMillis = 1000 / (speed * GameSpeed.BASE_TICKS_PER_SECOND);
    }

    /**
     * Dequeues the local actions as the turn of `executionTick`, at most once per tick: a peer
     * that waits on its boundary tick calls this again for the same execution tick.
     */
    private submitLocalTurn(executionTick: number): string | undefined {
        if (this.submittedTicks.has(executionTick)) {
            return undefined;
        }
        const actions = this.inputActions.dequeueAll();
        return this.submitTurn(executionTick, actions.length ? actions : [new NoAction()]);
    }

    private submitTurn(tick: number, actions: any[]): string {
        const actionData = this.serializer.serializePlayerActions(actions.map((action: any) => ({
            id: action.actionType,
            params: action.serialize?.() ?? new Uint8Array(),
        })));

        this.submittedTicks.add(tick);
        // A checkpoint of tick T rides in the first turn submitted after T ran (SPEC-NET-HASH-2).
        const checkpoint = this.pendingCheckpoints.shift();
        return this.matchSession.submitLocalTurn(tick, actionData, checkpoint);
    }

    /** Hash after `game.update()` of `tick`, the same point as the replay checkpoint. */
    private recordCheckpoint(tick: number): void {
        if (tick % LAN_CHECKPOINT_INTERVAL !== 0) {
            return;
        }
        const hash = this.game.getHash();
        this.localHashByTick.set(tick, hash);
        // At most one pending: after the local defeat (status Ended) update() still runs but no turn
        // is submitted, so an unbounded queue would grow; only the newest checkpoint is worth sending.
        this.pendingCheckpoints.splice(0, this.pendingCheckpoints.length, { tick, hash });
        const oldestKept = tick - LAN_CHECKPOINT_INTERVAL * LOCAL_HASH_KEEP_INTERVALS;
        for (const keptTick of this.localHashByTick.keys()) {
            if (keptTick < oldestKept) {
                this.localHashByTick.delete(keptTick);
            }
        }
    }

    /** The first batch whose checkpoint differs from the local hash of the same tick (SPEC-NET-HASH-3). */
    private findDesync(resolvedTurn: LanResolvedTurn): LanDesyncInfo | undefined {
        for (const batch of resolvedTurn.batches) {
            const checkpoint = batch.checkpoint;
            if (!checkpoint) {
                continue;
            }
            const localHash = this.localHashByTick.get(checkpoint.tick);
            if (localHash === undefined) {
                // A checkpoint of a tick this peer has not hashed (pruned, or not a checkpoint tick here)
                // cannot be judged; it is logged, not treated as a desync (SPEC-NET-HASH-5).
                this.lockstepLogger?.debug?.(`[lan] checkpoint tick=${checkpoint.tick} from ${batch.peerId} has no local hash`);
                continue;
            }
            if (localHash !== checkpoint.hash) {
                return { tick: checkpoint.tick, peerId: batch.peerId, localHash, remoteHash: checkpoint.hash };
            }
        }
        return undefined;
    }

    private processResolvedTurn(tick: number, resolvedTurn: LanResolvedTurn): any[] {
        const processedActions: any[] = [];

        resolvedTurn.batches.forEach((batch) => {
            const assignment = this.matchSession.getHumanAssignment(batch.peerId);
            if (!assignment) {
                return;
            }

            const player = this.game.getPlayerByName(assignment.name);
            const actionRecords = this.parser.parsePlayerActions(batch.actionData);
            actionRecords.forEach((record) => {
                const action = this.actionFactory.create(record.id);
                action.unserialize?.(record.params);
                action.player = player;
                action.process();
                processedActions.push(action);

                const printable = action.print?.();
                if (printable) {
                    this.actionLogger?.debug(`(${action.player.name})@${tick}: ${printable}`);
                }
            });
        });

        resolvedTurn.dropPeerIds.forEach((peerId) => {
            const assignment = this.matchSession.getHumanAssignment(peerId);
            if (!assignment) {
                return;
            }

            const player = this.game.getPlayerByName(assignment.name);
            const action = this.actionFactory.create(ActionType.DropPlayer);
            action.unserialize?.(new Uint8Array());
            action.player = player;
            action.process();
            processedActions.push(action);
            this.actionLogger?.debug(`(${player.name})@${tick}: [drop] peer disconnected`);
        });

        return processedActions;
    }

    private updateLagState(nextLagState: boolean, tick: number): void {
        if (this.lagState === nextLagState) {
            return;
        }
        this.lagState = nextLagState;
        this.onLagStateChange.dispatch(this, nextLagState);
        if (nextLagState) {
            this.lockstepLogger?.warn?.(`[lan] waiting for turn ${tick}${this.passiveMode ? ' (passive)' : ''}`);
        }
    }
}
