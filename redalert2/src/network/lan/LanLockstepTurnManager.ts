import { GameStatus } from '@/game/Game';
import { GameSpeed } from '@/game/GameSpeed';
import { ActionType } from '@/game/action/ActionType';
import { NoAction } from '@/game/action/NoAction';
import { Parser } from '@/network/gameopt/Parser';
import { Serializer } from '@/network/gameopt/Serializer';
import { LanMatchSession, LanResolvedTurn, LanTurnCheckpoint } from '@/network/lan/LanMatchSession';
import { LAN_LAG_DIALOG_MILLIS, LAN_PEER_TIMEOUT_MILLIS, LanWaitState } from '@/network/lan/LanPeerTimeout';
import { isValidTurnSchedule, LanTurnSchedule } from '@/network/lan/LanTurnSchedule';
import type { GameHashParts } from '@/game/HashParts';
import { buildDesyncReport, captureDesyncState, toHex, TurnRing, type DesyncReport } from '@/network/desync/DesyncReport';
import { buildId } from '@/network/lan/NetIdentity';
import { EventDispatcher } from '@/util/event';

export interface LanDesyncInfo {
    tick: number;
    peerId: string;
    localHash: number;
    remoteHash: number;
    /** What this peer saves for the diff (SPEC-NET-DESYNC-2). */
    report?: DesyncReport;
}

/**
 * Ticks between two state-hash checkpoints (SPEC-NET-HASH-1).
 * ceiling: a fixed interval, not retail's; the retail cadence is for 8.2c/8.3b to settle.
 */
export const LAN_CHECKPOINT_INTERVAL = 30;
/** Local checkpoint hashes older than this many intervals are dropped (SPEC-NET-HASH-5). */
const LOCAL_HASH_KEEP_INTERVALS = 16;
/** Bytes the serializer writes per turn (the action count) and per action (id, payload length). */
const TURN_HEADER_BYTES = 1;
const ACTION_HEADER_BYTES = 3;
/** Upper bound of the quit path's wait for its own last turn, so a stalled match can still be left. */
const MAX_LOCAL_TURN_WAIT_MILLIS = 5000;

/** The lag dialog opens with the wait it shows and closes when the awaited turn resolves. */
export interface LanLagDialogEvent {
    open: boolean;
    waitState?: LanWaitState;
}

interface ActionRecord {
    id: number;
    params: Uint8Array;
}

export class LanLockstepTurnManager {
    private readonly serializer = new Serializer();
    private readonly parser = new Parser();
    private readonly submittedTicks = new Set<number>();
    private gameTurnMillis = 1000 / GameSpeed.BASE_TICKS_PER_SECOND;
    private errorState = false;
    private passiveMode = false;
    private lagState = false;
    private lagDialogOpen = false;
    private localDropped = false;
    private matchDisposed = false;
    private openingTurnsSent = false;
    private readonly localHashByTick = new Map<number, number>();
    private readonly pendingCheckpoints: LanTurnCheckpoint[] = [];
    /** Hash parts of the checkpoints a remote hash can still name (SPEC-NET-DESYNC-4). */
    private readonly checkpointParts = new Map<number, GameHashParts>();
    private readonly turnRing = new TurnRing();
    /** What the last `submitLocalTurn` dequeued, read by the quit wait as the turn goes out. */
    private lastDequeuedActions: readonly any[] = [];
    private lastSubmittedTick = 0;
    /** Raised with the tick of each local turn this peer has consumed and processed. */
    private readonly onTurnExecuted = new EventDispatcher<this, number>();

    public readonly onActionsSent = new EventDispatcher<this, string>();
    public readonly onActionsReceived = new EventDispatcher<this, string>();
    public readonly onLagStateChange = new EventDispatcher<this, boolean>();
    public readonly onDesync = new EventDispatcher<this, LanDesyncInfo>();
    /** Opens after LAN_LAG_DIALOG_MILLIS of waiting on one boundary turn; closes when it resolves. */
    public readonly onLagDialog = new EventDispatcher<this, LanLagDialogEvent>();
    /** Raised once, with the reason, when the local peer is out of the match; it submits no turn after it. */
    public readonly onLocalDropped = new EventDispatcher<this, string>();

    constructor(
        private readonly game: any,
        private readonly localPlayer: any,
        private readonly inputActions: { dequeueWhile(take: (action: any, taken: number) => boolean): any[]; getLast?(): any },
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
        this.matchSession.onLocalDropped.subscribe(this.handleLocalDropped);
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
        if (this.errorState || this.localDropped) {
            return false;
        }

        const tick = this.game.currentTick;
        // Only a boundary tick sends, waits and executes a turn; the ticks between run the
        // simulation alone (retail protocol 2, c:485443-485446 and c:485584-485586).
        if (this.game.status !== GameStatus.Ended && tick % this.schedule.turnTicks === 0) {
            this.sendOpeningTurns();
            const localTurnId = this.submitLocalTurn(tick + this.schedule.inputDelayTicks);
            if (localTurnId) {
                this.onActionsSent.dispatch(this, localTurnId);
            }

            const resolvedTurn = this.matchSession.tryConsumeTurn(tick);
            if (!resolvedTurn) {
                this.updateLagState(true, tick);
                this.checkWait();
                return false;
            }

            this.updateLagState(false, tick);
            this.closeLagDialog();
            this.submittedTicks.delete(tick);
            const desync = this.findDesync(resolvedTurn);
            if (desync) {
                this.setErrorState();
                try {
                    desync.report = this.buildReport(desync);
                } catch (error) {
                    // The match still ends with the desync message; it only goes without a report.
                    console.error(`[lan] could not build the desync report at tick ${desync.tick}`, error);
                }
                this.lockstepLogger?.warn?.(`[lan] desync at tick ${desync.tick}: peer=${desync.peerId} local=${desync.localHash} remote=${desync.remoteHash}`);
                this.onDesync.dispatch(this, desync);
                return false;
            }
            const processedActions = this.processResolvedTurn(tick, resolvedTurn);
            this.turnRing.push({ tick, batches: resolvedTurn.batches.map((batch) => ({ peer: batch.peerId, data: toHex(batch.actionData) })), drops: [...resolvedTurn.dropPeerIds] });
            if (processedActions.length) {
                this.replayRecorder?.recordActions?.(tick, processedActions);
            }
            this.onTurnExecuted.dispatch(this, tick);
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

    /** Checkpoints whose hash parts are held now; bounded by (turnTicks + k) / interval + 1. */
    getRetainedCheckpointCount(): number {
        return this.checkpointParts.size;
    }

    dispose(): void {
        this.matchSession.onActionsReceived.unsubscribe(this.handleActionsReceived);
        this.matchSession.onLocalDropped.unsubscribe(this.handleLocalDropped);
        if (!this.matchDisposed) {
            this.matchSession.dispose();
            this.matchDisposed = true;
        }
    }

    /**
     * Waits for the action queued last (the resign) to be safe from a drop. It latches the turn
     * of tick R whose dequeued actions include that action (a turn capped by the action count or
     * the payload budget leaves it for a later one), and resolves `true` once this peer has also
     * executed its own turn of tick R + k. Consuming R + k needs every other peer's batch for
     * R + k, and a peer sends that batch in the same `doGameTurn` that consumes R: so when this
     * resolves, every other peer has reached boundary R and holds this peer's turn of R, so the
     * drop tick the survivors agree on once it leaves (the highest tick they hold, plus a turn)
     * lies above R. With k = 0 the turn awaited is R itself. Resolves `false` when
     * `timeoutMillis` passes first; the bound is logged. With nothing queued it latches the next
     * turn sent.
     */
    waitForNextLocalTurnExecuted(timeoutMillis = this.getLocalTurnWaitMillis()): Promise<boolean> {
        const target = this.inputActions.getLast?.();
        return new Promise<boolean>((resolve) => {
            let latchedTick: number | undefined;
            const onSent = () => {
                if (latchedTick === undefined && (target === undefined || this.lastDequeuedActions.includes(target))) {
                    latchedTick = this.lastSubmittedTick;
                }
            };
            const onExecuted = (tick: number) => {
                if (latchedTick !== undefined && tick >= latchedTick + this.schedule.inputDelayTicks) {
                    finish(true);
                }
            };
            const timer = setTimeout(() => {
                const turn = latchedTick === undefined ? '(not sent yet)' : `${latchedTick} (awaiting ${latchedTick + this.schedule.inputDelayTicks})`;
                this.lockstepLogger?.warn?.(`[lan] own turn ${turn} not executed within ${timeoutMillis} ms; leaving without it`);
                finish(false);
            }, timeoutMillis);
            const finish = (executed: boolean) => {
                clearTimeout(timer);
                this.onActionsSent.unsubscribe(onSent);
                this.onTurnExecuted.unsubscribe(onExecuted);
                resolve(executed);
            };
            this.onActionsSent.subscribe(onSent);
            this.onTurnExecuted.subscribe(onExecuted);
        });
    }

    /**
     * Wall time of the next boundary, twice the delay (to R, then to R + k) and one turn of slack
     * at the match speed, plus a second for the link, at most `MAX_LOCAL_TURN_WAIT_MILLIS`.
     */
    private getLocalTurnWaitMillis(): number {
        const ticks = 2 * this.schedule.inputDelayTicks + 2 * this.schedule.turnTicks;
        return Math.min(MAX_LOCAL_TURN_WAIT_MILLIS, ticks * this.gameTurnMillis + 1000);
    }

    private readonly handleActionsReceived = (turnId: string) => {
        this.onActionsReceived.dispatch(this, turnId);
    };

    private readonly handleLocalDropped = (reason: string) => {
        if (this.localDropped) {
            return;
        }
        this.localDropped = true;
        this.closeLagDialog();
        this.lockstepLogger?.warn?.(`[lan] the local peer is out of the match: ${reason}`);
        this.onLocalDropped.dispatch(this, reason);
    };

    /**
     * On each failed consume: the lag dialog opens once the wait reaches LAN_LAG_DIALOG_MILLIS,
     * and the peers still missing are suspected once it reaches LAN_PEER_TIMEOUT_MILLIS.
     */
    private checkWait(): void {
        const waitState = this.matchSession.getWaitState();
        if (!waitState) {
            return;
        }
        if (waitState.waitedMillis >= LAN_LAG_DIALOG_MILLIS && !this.lagDialogOpen) {
            this.lagDialogOpen = true;
            this.onLagDialog.dispatch(this, { open: true, waitState });
        }
        if (waitState.waitedMillis >= LAN_PEER_TIMEOUT_MILLIS && waitState.missingPeerIds.length) {
            const suspected = this.matchSession.suspect(waitState.missingPeerIds, 'timeout');
            if (suspected.length) {
                this.lockstepLogger?.warn?.(`[lan] turn ${waitState.tick} waited ${waitState.waitedMillis} ms for ${suspected.join(',')}; suspecting them`);
            }
        }
    }

    private closeLagDialog(): void {
        if (!this.lagDialogOpen) {
            return;
        }
        this.lagDialogOpen = false;
        this.onLagDialog.dispatch(this, { open: false });
    }

    private computeGameTurn(speed: number): void {
        this.gameTurnMillis = 1000 / (speed * GameSpeed.BASE_TICKS_PER_SECOND);
    }

    /**
     * Nobody can dequeue an action early enough to run on a boundary tick below the delay, so
     * every peer opens the match with empty turns for them (retail stamps its first events
     * CurrentFrame + MaxAhead, c:486851-486855, and runs the frames before them empty). They go
     * out on the first boundary tick, tick 0, which runs after the load barrier, so no turn
     * leaves before every peer has loaded.
     */
    private sendOpeningTurns(): void {
        if (this.openingTurnsSent) {
            return;
        }
        this.openingTurnsSent = true;
        for (let tick = 0; tick < this.schedule.inputDelayTicks; tick += this.schedule.turnTicks) {
            this.submitTurn(tick, [toRecord(new NoAction())]);
        }
    }

    /**
     * Dequeues the local actions as the turn of `executionTick`, at most once per tick: a peer
     * that waits on its boundary tick calls this again for the same execution tick. One turn
     * takes at most `Serializer.MAX_ACTIONS_PER_TURN` actions and only as many as keep it within
     * `Serializer.MAX_ACTION_PAYLOAD_SIZE`; the rest stay queued, in order, for the next boundary.
     */
    private submitLocalTurn(executionTick: number): string | undefined {
        if (this.submittedTicks.has(executionTick)) {
            return undefined;
        }
        const records: ActionRecord[] = [];
        let size = TURN_HEADER_BYTES;
        this.lastDequeuedActions = this.inputActions.dequeueWhile((action, taken) => {
            if (taken >= Serializer.MAX_ACTIONS_PER_TURN) {
                return false;
            }
            const record = toRecord(action);
            const nextSize = size + ACTION_HEADER_BYTES + record.params.byteLength;
            if (nextSize > Serializer.MAX_ACTION_PAYLOAD_SIZE) {
                if (taken > 0) {
                    return false;
                }
                // An action too large for any turn would block the queue forever: it is dropped, loudly.
                console.error(`[lan] action #${record.id} of ${record.params.byteLength} bytes cannot fit in a turn; it is dropped`);
                return true;
            }
            size = nextSize;
            records.push(record);
            return true;
        });
        this.lastSubmittedTick = executionTick;
        return this.submitTurn(executionTick, records.length ? records : [toRecord(new NoAction())]);
    }

    private submitTurn(tick: number, records: ActionRecord[]): string {
        const actionData = this.serializer.serializePlayerActions(records);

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
        this.retainCheckpointParts(tick);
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

    /**
     * The remote checkpoint of T is judged on the turn of at most T + turnTicks + k; a checkpoint
     * whose turn has passed needs no parts any more.
     */
    private retainCheckpointParts(tick: number): void {
        if (typeof this.game.getHashParts !== 'function') {
            return;
        }
        this.checkpointParts.set(tick, this.game.getHashParts());
        const window = this.schedule.turnTicks + this.schedule.inputDelayTicks;
        for (const keptTick of this.checkpointParts.keys()) {
            if (keptTick < tick + 1 - window) {
                this.checkpointParts.delete(keptTick);
            }
        }
    }

    private buildReport(desync: LanDesyncInfo): DesyncReport {
        return buildDesyncReport({
            gameId: this.matchSession.getLaunchDescriptor().gameId,
            buildId: buildId(),
            localPlayer: this.localPlayer.name,
            remotePeerId: desync.peerId,
            tick: desync.tick,
            stopTick: this.game.currentTick,
            localHash: desync.localHash,
            remoteHash: desync.remoteHash,
            checkpointParts: this.checkpointParts.get(desync.tick) ?? null,
            state: captureDesyncState(this.game),
            turns: this.turnRing.toArray(),
        });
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

function toRecord(action: any): ActionRecord {
    return { id: action.actionType, params: action.serialize?.() ?? new Uint8Array() };
}
