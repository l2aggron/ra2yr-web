import { LanMeshAppMessage, LanMeshSession } from '@/network/lan/LanMeshSession';
import { LanWaitState } from '@/network/lan/LanPeerTimeout';
import { LanHumanAssignment, LanLaunchDescriptor } from '@/network/lan/LanRoomSession';
import { isValidTurnSchedule, LAN_SINGLE_TICK_SCHEDULE, LanTurnSchedule } from '@/network/lan/LanTurnSchedule';
import { EventDispatcher } from '@/util/event';
import { base64StringToUint8Array, uint8ArrayToBase64String } from '@/util/string';

interface LanMatchPeerIdentity {
    id: string;
    name: string;
}

interface LanMatchSnapshotMember {
    id: string;
    isSelf: boolean;
    status: 'self' | 'known' | 'connected' | 'connecting';
}

interface LanMatchTransportSnapshot {
    members: LanMatchSnapshotMember[];
    /** False once the mesh has left or reset its room (LanMeshSession.reset); absent means in the room. */
    isInRoom?: boolean;
}

interface LanMatchTransportMessage {
    from: LanMatchPeerIdentity;
    payload: unknown;
    timestamp: number;
}

export interface LanMatchTransport {
    getSelf(): LanMatchPeerIdentity;
    getSnapshot(): LanMatchTransportSnapshot;
    broadcastAppMessage(payload: unknown, excludedPeerId?: string): void;
    leaveRoom?(): void;
    onSnapshotChange: {
        subscribe(listener: (snapshot: LanMatchTransportSnapshot, source: LanMeshSession) => void): void;
        unsubscribe(listener: (snapshot: LanMatchTransportSnapshot, source: LanMeshSession) => void): void;
    };
    onAppMessage: {
        subscribe(listener: (entry: LanMatchTransportMessage, source: LanMeshSession) => void): void;
        unsubscribe(listener: (entry: LanMatchTransportMessage, source: LanMeshSession) => void): void;
    };
}

/**
 * The state hash a peer computed after `game.update()` of tick `tick`. It rides
 * in a later turn message of the same peer and is compared on receipt
 * (SPEC-NET-HASH, task net-hash-exchange).
 */
export interface LanTurnCheckpoint {
    tick: number;
    hash: number;
}

interface LanGameTurnMessage {
    type: 'lan-game-turn';
    gameId: string;
    tick: number;
    fromPeerId: string;
    turnId: string;
    actionData: string;
    checkpoint?: LanTurnCheckpoint;
}

interface LanGameLoadProgressMessage {
    type: 'lan-game-load-progress';
    gameId: string;
    fromPeerId: string;
    loadPercent: number;
}

/** A batch of the suspected peer carried inside a drop report or a drop decision. */
interface LanRelayedBatch {
    tick: number;
    turnId: string;
    actionData: string;
    checkpoint?: LanTurnCheckpoint;
}

/**
 * "I suspect `dropPeerId`, and I hold or have consumed every one of its batches up to
 * `lastTick`." It carries those batches (as many as this peer still keeps) and every drop
 * decision this peer holds, so a new authority adopts a decision a survivor already has.
 * `witnessed` is false when the reporter only spreads a suspicion it learned from a report.
 */
interface LanGameDropReportMessage {
    type: 'lan-game-drop-report';
    gameId: string;
    fromPeerId: string;
    dropPeerId: string;
    lastTick: number;
    witnessed: boolean;
    batches: LanRelayedBatch[];
    decisions: Array<{ dropPeerId: string; fromTick: number }>;
}

/**
 * The authority's decision: `dropPeerId` is dropped on tick `fromTick` on every peer, after its
 * batches below `fromTick` run. It relays the batches that some survivor may lack. A peer that
 * takes a decision it did not hold forwards it once, with `fromPeerId` set to itself, so the
 * decision crosses a mesh with a link down.
 */
interface LanGameDropMessage {
    type: 'lan-game-drop';
    gameId: string;
    fromPeerId: string;
    dropPeerId: string;
    fromTick: number;
    batches: LanRelayedBatch[];
}

export interface LanMatchTurnBatch {
    tick: number;
    peerId: string;
    turnId: string;
    actionData: Uint8Array;
    receivedAt: number;
    checkpoint?: LanTurnCheckpoint;
}

export interface LanResolvedTurn {
    tick: number;
    controlPeerId: string;
    /** Peers dropped on this tick: their DropPlayer runs after the batches of this turn. */
    dropPeerIds: string[];
    batches: LanMatchTurnBatch[];
}

export interface LanMatchSnapshotState {
    gameId: string;
    localPeerId: string;
    /** The drop authority: the active peer with the lowest slot that this peer does not suspect on its own evidence. */
    controlPeerId: string;
    activePeerIds: string[];
    suspectedDropPeerIds: string[];
    /** The agreed drop tick of each peer with a decision that this peer holds. */
    agreedDropTicks: Record<string, number>;
    localDropped: boolean;
    bufferedTicks: number[];
    batchPeerIdsByTick: Record<number, string[]>;
    pendingLocalTicks: number[];
    allPeersLoaded: boolean;
    loadPercentByPeerId: Record<string, number>;
    transportMembers: LanMatchSnapshotMember[];
}

export interface LanMatchSessionOptions {
    /** Wall clock of the lag timing, in ms (default `Date.now`). */
    now?: () => number;
}

function sortAssignments(assignments: LanHumanAssignment[]): LanHumanAssignment[] {
    return assignments
        .slice()
        .sort((left, right) => left.slotIndex - right.slotIndex || left.name.localeCompare(right.name, 'zh-Hans-CN'));
}

function cloneBatch(batch: LanMatchTurnBatch): LanMatchTurnBatch {
    return {
        tick: batch.tick,
        peerId: batch.peerId,
        turnId: batch.turnId,
        actionData: new Uint8Array(batch.actionData),
        receivedAt: batch.receivedAt,
        checkpoint: batch.checkpoint ? { ...batch.checkpoint } : undefined,
    };
}

/** Network input is untrusted: a checkpoint is accepted only with a non-negative integer tick and an integer hash. */
function parseCheckpoint(value: unknown): LanTurnCheckpoint | undefined {
    if (!value || typeof value !== 'object') {
        return undefined;
    }
    const { tick, hash } = value as { tick?: unknown; hash?: unknown };
    if (typeof tick !== 'number' || !Number.isInteger(tick) || tick < 0) {
        return undefined;
    }
    if (typeof hash !== 'number' || !Number.isInteger(hash)) {
        return undefined;
    }
    return { tick, hash };
}

function cloneLaunchDescriptor(descriptor: LanLaunchDescriptor): LanLaunchDescriptor {
    return {
        ...descriptor,
        humanAssignments: descriptor.humanAssignments.map((assignment) => ({ ...assignment })),
        mapTransferStateByPeerId: Object.fromEntries(
            Object.entries(descriptor.mapTransferStateByPeerId).map(([peerId, transferState]) => [peerId, { ...transferState }])
        ),
    };
}

function isInteger(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value);
}

function logLanMatch(event: string, details: Record<string, unknown>): void {
    console.log(`[lan-match] ${event}`, details);
}

function warnLanMatch(event: string, details: Record<string, unknown>): void {
    console.warn(`[lan-match] ${event}`, details);
}

/**
 * One LAN match over the mesh: it stores every peer's turn batches, resolves a boundary tick
 * once every active peer's batch for it is in, and drops a peer on a tick the survivors agree on
 * (task peer-timeout, yr-port 8.3f; kflow/specs/netplay-lockstep.md).
 *
 * The drop protocol. A peer suspects P on a closed link, on a wait past the timeout (the turn
 * manager calls `suspect`), or on a report naming P. On suspicion it freezes P at H, the highest
 * boundary tick up to which it holds or has consumed every batch of P (the ordered, reliable data
 * channel delivers P's batches as a gap-free run), ignores P's direct batches above H, resolves
 * no tick above H, and broadcasts a report {P, H, P's batches it keeps}. The authority (the
 * active peer with the lowest slot that it does not suspect on its own evidence: a closed link or
 * its own timeout) decides once it holds a report from every active peer it does not suspect,
 * itself included: D = max(H) + turnTicks, with P's batches
 * above the lowest H up to the highest relayed. Every peer then runs P's batches below D and
 * `DropPlayer` on D. No survivor can have consumed a tick at or above D with P's batch: it would
 * hold that batch, so its own H, which is part of the max, would be at least that tick.
 * Retail models the same thing as REMOVEPLAYER, an event on an agreed frame (lead, ra2-engine
 * `docs/re/net-protocol.md` § 6; kflow/wiki/input-delay-research.md K-1).
 */
export class LanMatchSession {
    private readonly descriptor: LanLaunchDescriptor;
    private readonly schedule: LanTurnSchedule;
    private readonly now: () => number;
    private readonly orderedAssignments: LanHumanAssignment[];
    private readonly assignmentByPeerId = new Map<string, LanHumanAssignment>();
    private readonly activePeerIds = new Set<string>();
    /** Peers seen connected in this match: only their link closing makes them suspects. */
    private readonly seenConnectedPeerIds = new Set<string>();
    /** The frozen tick H of each peer this peer suspects, on any evidence. */
    private readonly suspicionByPeerId = new Map<string, { lastTick: number }>();
    /**
     * The suspects on this peer's own evidence: a closed link, or its own wait past the timeout.
     * Only these, and peers under a decision, count toward isolation and toward the choice of the
     * authority; a suspicion learned from a report only freezes the peer and spreads. Why: when
     * one link A-B is cut, both ends time out within a round trip and report each other, so a
     * third peer that counted reports would suspect every other peer and end its own match (or,
     * in a match of 4, take neither end as the authority while both are thrown out).
     */
    private readonly ownSuspectPeerIds = new Set<string>();
    /** Reports held about each suspected peer: reporter id to its H, and whether the reporter saw it itself. */
    private readonly reportsByDropPeerId = new Map<string, Map<string, { lastTick: number; witnessed: boolean }>>();
    /** The decision this peer holds for each dropped peer: the agreed drop tick. */
    private readonly agreedDropTickByPeerId = new Map<string, number>();
    /** Decisions this peer has broadcast as the authority. */
    private readonly decisionsSent = new Set<string>();
    /** Batches of the ticks not consumed yet. */
    private readonly turnBatchesByTick = new Map<number, Map<string, LanMatchTurnBatch>>();
    /** Batches of consumed ticks, kept inputDelayTicks + turnTicks ticks, for a drop report. */
    private readonly consumedBatchesByTick = new Map<number, Map<string, LanMatchTurnBatch>>();
    private readonly localTurnIdByTick = new Map<number, string>();
    private readonly loadPercentByPeerId = new Map<string, number>();

    private lastSnapshot: LanMatchTransportSnapshot;
    private lastConsumedTick: number | undefined;
    /** The boundary tick this peer waits on, and the wall time the wait began. */
    private wait: { tick: number; startedAt: number } | undefined;
    private localDropped = false;
    private localTurnCounter = 0;
    private disposed = false;
    private roomLeft = false;

    public readonly onSnapshotChange = new EventDispatcher<this, LanMatchSnapshotState>();
    public readonly onActionsReceived = new EventDispatcher<this, string>();
    /** Raised once, with the reason, when this peer is out of the match: a decision names it, or it suspects every other peer of a match of 3+. */
    public readonly onLocalDropped = new EventDispatcher<this, string>();

    constructor(
        private readonly transport: LanMatchTransport,
        descriptor: LanLaunchDescriptor,
        options: LanMatchSessionOptions = {}
    ) {
        this.descriptor = cloneLaunchDescriptor(descriptor);
        const schedule = { turnTicks: this.descriptor.turnTicks, inputDelayTicks: this.descriptor.inputDelayTicks };
        this.schedule = isValidTurnSchedule(schedule) ? schedule : { ...LAN_SINGLE_TICK_SCHEDULE };
        this.now = options.now ?? Date.now;
        this.orderedAssignments = sortAssignments(this.descriptor.humanAssignments);
        this.orderedAssignments.forEach((assignment) => {
            this.assignmentByPeerId.set(assignment.peerId, { ...assignment });
            this.activePeerIds.add(assignment.peerId);
            this.loadPercentByPeerId.set(assignment.peerId, 0);
        });
        this.lastSnapshot = this.transport.getSnapshot();
        this.handleSnapshotChange = this.handleSnapshotChange.bind(this);
        this.handleAppMessage = this.handleAppMessage.bind(this);
        this.transport.onSnapshotChange.subscribe(this.handleSnapshotChange);
        this.transport.onAppMessage.subscribe(this.handleAppMessage);
        this.handleSnapshotChange(this.lastSnapshot, this.transport as LanMeshSession);
    }

    dispose(): void {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        this.transport.onSnapshotChange.unsubscribe(this.handleSnapshotChange);
        this.transport.onAppMessage.unsubscribe(this.handleAppMessage);
    }

    /**
     * Leaves the mesh room. The flag is set first: the mesh resets and reports a snapshot with
     * this peer alone, and that must not read as every link closing (no suspicion, no report:
     * the mesh would throw on a broadcast without a room, and the quit path would stop there).
     */
    leaveRoom(): void {
        if (this.roomLeft) {
            return;
        }
        this.roomLeft = true;
        // Stop listening first: the mesh's own leave publishes a snapshot without the other peers,
        // which would read as their drop and rewrite turns into the room just left (throws).
        this.dispose();
        this.transport.leaveRoom?.();
    }

    getLaunchDescriptor(): LanLaunchDescriptor {
        return cloneLaunchDescriptor(this.descriptor);
    }

    getHumanAssignment(peerId: string): LanHumanAssignment | undefined {
        const assignment = this.assignmentByPeerId.get(peerId);
        return assignment ? { ...assignment } : undefined;
    }

    getSnapshot(): LanMatchSnapshotState {
        return this.createSnapshot();
    }

    isLocalDropped(): boolean {
        return this.localDropped;
    }

    reportLoadProgress(percent: number): void {
        const localPeerId = this.transport.getSelf().id;
        const nextPercent = Math.max(0, Math.min(100, Math.floor(percent)));
        const currentPercent = this.loadPercentByPeerId.get(localPeerId) ?? 0;
        if (nextPercent <= currentPercent) {
            return;
        }
        this.loadPercentByPeerId.set(localPeerId, nextPercent);
        this.broadcast({
            type: 'lan-game-load-progress',
            gameId: this.descriptor.gameId,
            fromPeerId: localPeerId,
            loadPercent: nextPercent,
        } satisfies LanGameLoadProgressMessage);
        this.dispatchSnapshot();
    }

    /**
     * The load barrier (GameScreen.waitForLanPlayersLoaded) waits on this.
     * ceiling: a peer that leaves during loading keeps the barrier waiting. Its link closing makes
     * it suspected, but it stays active, and so stays in this check, until its drop tick D is
     * consumed, and no tick runs before the barrier opens. Pre-existing; the live check of it
     * belongs to 8.4a. Upgrade path: leave out of this check a peer that is suspected or holds a
     * decision.
     */
    areAllPlayersLoaded(): boolean {
        return this.getOrderedActivePeerIds().every((peerId) => (this.loadPercentByPeerId.get(peerId) ?? 0) >= 100);
    }

    /** Sends the local batch of `tick`, once. Returns its turn id, or '' once this peer is out of the match. */
    submitLocalTurn(tick: number, actionData: Uint8Array, checkpoint?: LanTurnCheckpoint): string {
        const existingTurnId = this.localTurnIdByTick.get(tick);
        if (existingTurnId) {
            return existingTurnId;
        }
        if (this.localDropped) {
            return '';
        }

        const localPeerId = this.transport.getSelf().id;
        const turnId = `${localPeerId}:${tick}:${++this.localTurnCounter}`;
        const batch: LanMatchTurnBatch = {
            tick,
            peerId: localPeerId,
            turnId,
            actionData: new Uint8Array(actionData),
            receivedAt: this.now(),
            checkpoint: checkpoint ? { ...checkpoint } : undefined,
        };

        this.localTurnIdByTick.set(tick, turnId);
        this.storeBatch(batch);
        logLanMatch('submit-local-turn', {
            localPeerId,
            tick,
            turnId,
            activePeerIds: this.getOrderedActivePeerIds(),
        });
        this.broadcast({
            type: 'lan-game-turn',
            gameId: this.descriptor.gameId,
            tick,
            fromPeerId: localPeerId,
            turnId,
            actionData: uint8ArrayToBase64String(actionData),
            ...(batch.checkpoint ? { checkpoint: { ...batch.checkpoint } } : {}),
        } satisfies LanGameTurnMessage);

        return turnId;
    }

    /**
     * Resolves boundary tick `tick` when every active peer has a batch for it, except a peer
     * whose agreed drop tick is at or below it; that peer is dropped on this tick. While a peer is
     * suspected without a decision, no tick above its frozen H resolves.
     */
    tryConsumeTurn(tick: number): LanResolvedTurn | undefined {
        if (this.localDropped) {
            return undefined;
        }
        const orderedActivePeerIds = this.getOrderedActivePeerIds();
        const dropPeerIds = orderedActivePeerIds.filter((peerId) => this.isDroppedAt(peerId, tick));
        const expectedPeerIds = orderedActivePeerIds.filter((peerId) => !dropPeerIds.includes(peerId));
        const tickBatches = this.turnBatchesByTick.get(tick);
        if (expectedPeerIds.some((peerId) => this.isMissingAt(peerId, tick, tickBatches))) {
            if (this.wait?.tick !== tick) {
                this.wait = { tick, startedAt: this.now() };
            }
            return undefined;
        }

        const resolvedBatches = expectedPeerIds.map((peerId) => cloneBatch(tickBatches!.get(peerId)!));
        this.turnBatchesByTick.delete(tick);
        this.retainConsumedBatches(tick, resolvedBatches);
        this.wait = undefined;
        const controlPeerId = this.getControlPeerId();
        this.commitDrops(dropPeerIds);
        logLanMatch('resolve-turn', {
            localPeerId: this.transport.getSelf().id,
            tick,
            controlPeerId,
            dropPeerIds,
            peerIds: resolvedBatches.map((batch) => batch.peerId),
        });

        const localTurnId = this.localTurnIdByTick.get(tick);
        if (localTurnId) {
            this.localTurnIdByTick.delete(tick);
            this.onActionsReceived.dispatch(this, localTurnId);
        }

        if (dropPeerIds.length) {
            this.maybeDecide();
        }
        this.dispatchSnapshot();
        return {
            tick,
            controlPeerId,
            dropPeerIds: [...dropPeerIds],
            batches: resolvedBatches,
        };
    }

    /** The boundary tick this peer waits on, for how long at `now`, and whose batch it misses; undefined while it does not wait. */
    getWaitState(now = this.now()): LanWaitState | undefined {
        if (!this.wait) {
            return undefined;
        }
        const { tick, startedAt } = this.wait;
        const localPeerId = this.transport.getSelf().id;
        const tickBatches = this.turnBatchesByTick.get(tick);
        const missingPeerIds = this.getOrderedActivePeerIds().filter((peerId) =>
            peerId !== localPeerId && !this.isDroppedAt(peerId, tick) && this.isMissingAt(peerId, tick, tickBatches)
        );
        return { tick, waitedMillis: now - startedAt, missingPeerIds };
    }

    /**
     * Suspects each named peer on this peer's own evidence (the turn manager calls this when a
     * wait reaches the timeout; a closed link calls it too): it is frozen at the highest tick up
     * to which this peer holds or has consumed all its batches, and a drop report goes to every
     * peer. A peer already suspected from a report only becomes an own-evidence suspect (no second
     * report). A dropped peer, or the local peer itself, is skipped. Returns the peers it newly
     * suspects on its own evidence.
     */
    suspect(peerIds: string[], reason = 'timeout'): string[] {
        return this.suspectPeers(peerIds, reason, true);
    }

    private suspectPeers(peerIds: string[], reason: string, ownEvidence: boolean): string[] {
        if (this.localDropped || this.roomLeft) {
            return [];
        }
        const localPeerId = this.transport.getSelf().id;
        const suspected: string[] = [];
        for (const peerId of peerIds) {
            if (peerId === localPeerId || !this.activePeerIds.has(peerId)) {
                continue;
            }
            if (this.suspicionByPeerId.has(peerId)) {
                if (ownEvidence && !this.ownSuspectPeerIds.has(peerId)) {
                    this.ownSuspectPeerIds.add(peerId);
                    suspected.push(peerId);
                    warnLanMatch('suspect-peer-own-evidence', { localPeerId, peerId, reason });
                }
                continue;
            }
            const lastTick = this.getHeldThroughTick(peerId);
            this.suspicionByPeerId.set(peerId, { lastTick });
            if (ownEvidence) {
                this.ownSuspectPeerIds.add(peerId);
                suspected.push(peerId);
            }
            this.recordReport(peerId, localPeerId, lastTick, ownEvidence);
            warnLanMatch('suspect-peer', { localPeerId, peerId, reason, ownEvidence, lastTick, lastConsumedTick: this.lastConsumedTick });
            this.broadcast({
                type: 'lan-game-drop-report',
                gameId: this.descriptor.gameId,
                fromPeerId: localPeerId,
                dropPeerId: peerId,
                lastTick,
                witnessed: ownEvidence,
                batches: this.getRelayBatches(peerId, -Infinity, lastTick),
                decisions: Array.from(this.agreedDropTickByPeerId.entries()).map(([dropPeerId, fromTick]) => ({ dropPeerId, fromTick })),
            } satisfies LanGameDropReportMessage);
        }
        // The isolation test runs before any decision: a peer that suspects everybody else
        // must not decide to drop them all and play on alone. A peer that becomes the authority
        // through this suspicion decides in this same call, so a decision only ever flows from
        // the authority outward; the sticky decisions a report carries cover the case where the
        // old authority's decision reached only some survivors (a double fault: see the
        // conflicting-decision ceiling in applyDecision).
        this.checkIsolation();
        this.maybeDecide();
        this.dispatchSnapshot();
        return suspected;
    }

    private handleSnapshotChange(snapshot: LanMatchTransportSnapshot, _source: LanMeshSession): void {
        if (this.roomLeft || this.disposed) {
            return;
        }
        this.lastSnapshot = snapshot;
        if (snapshot.isInRoom === false) {
            // The mesh left or reset its room under the match: every link is gone at once, and
            // that is this peer leaving, not every other peer failing.
            this.roomLeft = true;
            warnLanMatch('room-left', { localPeerId: this.transport.getSelf().id });
            this.dispatchSnapshot();
            return;
        }
        const connectedPeerIds = new Set(
            snapshot.members
                .filter((member) => member.isSelf || member.status === 'connected')
                .map((member) => member.id)
        );

        const closedPeerIds: string[] = [];
        this.getOrderedActivePeerIds().forEach((peerId) => {
            if (connectedPeerIds.has(peerId)) {
                this.seenConnectedPeerIds.add(peerId);
            }
            else if (this.seenConnectedPeerIds.has(peerId)) {
                closedPeerIds.push(peerId);
            }
        });

        // A link that closes stays closed (ICE `disconnected` is final, LanMeshSession
        // handleLinkClosed); a peer that was never connected is left to the timeout.
        this.suspect(closedPeerIds, 'link closed');
        this.dispatchSnapshot();
    }

    private handleAppMessage(entry: LanMeshAppMessage, _source: LanMeshSession): void {
        const payload = entry.payload;
        if (!payload || typeof payload !== 'object') {
            return;
        }

        const message = payload as LanGameTurnMessage | LanGameLoadProgressMessage | LanGameDropReportMessage | LanGameDropMessage;
        if (message.gameId !== this.descriptor.gameId) {
            return;
        }
        if (message.fromPeerId !== entry.from.id || !this.assignmentByPeerId.has(message.fromPeerId)) {
            return;
        }

        switch (message.type) {
            case 'lan-game-load-progress': {
                const currentPercent = this.loadPercentByPeerId.get(message.fromPeerId) ?? 0;
                if (message.loadPercent > currentPercent) {
                    this.loadPercentByPeerId.set(message.fromPeerId, Math.min(100, Math.floor(message.loadPercent)));
                    this.dispatchSnapshot();
                }
                return;
            }
            case 'lan-game-turn':
                this.handleTurnMessage(message, entry.timestamp);
                return;
            case 'lan-game-drop-report':
            case 'lan-game-drop':
                // A peer this one has dropped, or holds a decision against, no longer speaks for
                // the match: a woken peer that suspects everyone must not drop the survivors.
                // A forwarded decision passes this gate on the forwarder's standing, not the
                // authority's: when C forwards B's decision, `fromPeerId` is C (the sender check
                // above holds), so it is accepted while C is active here and no decision against C
                // is held, and its content is validated like any decision. A peer whose only link
                // to B is down thus learns B's decision through C.
                if (!this.activePeerIds.has(message.fromPeerId) || this.agreedDropTickByPeerId.has(message.fromPeerId)) {
                    logLanMatch('ignore-drop-message-from-dropped-peer', { localPeerId: this.transport.getSelf().id, fromPeerId: message.fromPeerId, type: message.type });
                    return;
                }
                if (message.type === 'lan-game-drop-report') {
                    this.handleDropReport(message);
                }
                else {
                    this.handleDropDecision(message);
                }
                return;
            default:
                return;
        }
    }

    private handleTurnMessage(message: LanGameTurnMessage, receivedAt: number): void {
        const peerId = message.fromPeerId;
        const agreedTick = this.agreedDropTickByPeerId.get(peerId);
        const suspicion = this.suspicionByPeerId.get(peerId);
        // A peer suspected on a report alone keeps its batches above H: none of them is consumed
        // while it is frozen, a decision deletes those at or above D, and if the suspicion is lifted
        // (liftUnwitnessedSuspicions) the peer runs on with nothing lost on the reliable channel.
        const frozen = suspicion !== undefined && this.ownSuspectPeerIds.has(peerId) && message.tick > suspicion.lastTick;
        if (agreedTick !== undefined ? message.tick >= agreedTick : frozen) {
            logLanMatch('ignore-frozen-turn', {
                localPeerId: this.transport.getSelf().id,
                fromPeerId: peerId,
                tick: message.tick,
                frozenAt: suspicion?.lastTick,
                agreedTick,
            });
            return;
        }
        this.storeBatch({
            tick: message.tick,
            peerId,
            turnId: message.turnId,
            actionData: base64StringToUint8Array(message.actionData),
            receivedAt,
            checkpoint: parseCheckpoint(message.checkpoint),
        });
        logLanMatch('receive-turn', {
            localPeerId: this.transport.getSelf().id,
            fromPeerId: peerId,
            tick: message.tick,
            turnId: message.turnId,
        });
    }

    private handleDropReport(message: LanGameDropReportMessage): void {
        const { fromPeerId, dropPeerId, lastTick } = message;
        if (dropPeerId === fromPeerId) {
            // A peer never suspects itself: such a report could only make the others freeze it,
            // and it carries decisions under a standing it should not have. All of it is dropped.
            warnLanMatch('discard-self-naming-drop-report', { localPeerId: this.transport.getSelf().id, fromPeerId, lastTick });
            return;
        }
        if (!this.isAssignedPeer(dropPeerId) || !this.isValidReportTick(lastTick)) {
            warnLanMatch('discard-drop-report', { localPeerId: this.transport.getSelf().id, fromPeerId, dropPeerId, lastTick });
            return;
        }
        // A decision a survivor already holds wins over a new one (sticky decisions).
        // ceiling: a decision adopted from a report carries no batches of the dropped peer, so a
        // peer that also missed the highest report (and so the batches above its own H) waits at
        // its H. That needs two lost deliveries; the stalled peer is then timed out by all.
        // Upgrade path: relay the dropped peer's batches with each carried decision.
        if (Array.isArray(message.decisions)) {
            message.decisions.forEach((decision) => {
                if (!decision || !this.isAssignedPeer(decision.dropPeerId) || !this.isValidDecisionTick(decision.fromTick)) {
                    warnLanMatch('discard-carried-decision', { localPeerId: this.transport.getSelf().id, fromPeerId, decision });
                    return;
                }
                this.applyDecision(decision.dropPeerId, decision.fromTick, fromPeerId);
            });
        }
        const localPeerId = this.transport.getSelf().id;
        if (dropPeerId === localPeerId) {
            warnLanMatch('suspected-by-peer', { localPeerId, fromPeerId, lastTick });
            return;
        }
        if (!this.activePeerIds.has(dropPeerId) || this.localDropped) {
            return;
        }
        // Spread the suspicion first, so this peer's own H counts only what it received directly.
        // A report without the flag counts as witnessed: that only keeps a suspicion standing.
        this.suspectPeers([dropPeerId], `report from ${fromPeerId}`, false);
        this.recordReport(dropPeerId, fromPeerId, lastTick, message.witnessed !== false);
        this.storeRelayedBatches(dropPeerId, message.batches, lastTick);
        this.maybeDecide();
        this.dispatchSnapshot();
    }

    private handleDropDecision(message: LanGameDropMessage): void {
        const { fromPeerId, dropPeerId, fromTick } = message;
        if (!this.isAssignedPeer(dropPeerId) || !this.isValidDecisionTick(fromTick)) {
            warnLanMatch('discard-drop-decision', { localPeerId: this.transport.getSelf().id, fromPeerId, dropPeerId, fromTick });
            return;
        }
        const taken = this.applyDecision(dropPeerId, fromTick, fromPeerId);
        if (this.activePeerIds.has(dropPeerId)) {
            this.storeRelayedBatches(dropPeerId, message.batches, fromTick - this.schedule.turnTicks);
        }
        if (taken) {
            this.forwardDecision(dropPeerId, fromTick, message.batches, fromPeerId);
        }
        this.dispatchSnapshot();
    }

    /**
     * Flood: a decision this peer has just taken goes once to every open link but the one it came
     * from. Only a newly taken decision is forwarded, so a copy that comes back (the same
     * dropPeerId and fromTick, already held) stops here, as does a conflicting one.
     */
    private forwardDecision(dropPeerId: string, fromTick: number, batches: unknown, receivedFrom: string): void {
        if (this.localDropped) {
            return;
        }
        const localPeerId = this.transport.getSelf().id;
        logLanMatch('forward-drop-decision', { localPeerId, dropPeerId, fromTick, receivedFrom });
        this.broadcast({
            type: 'lan-game-drop',
            gameId: this.descriptor.gameId,
            fromPeerId: localPeerId,
            dropPeerId,
            fromTick,
            // The relayed batches go on as received: every receiver validates them
            // (storeRelayedBatches), whoever sent them.
            batches: Array.isArray(batches) ? batches : [],
        } satisfies LanGameDropMessage, receivedFrom);
    }

    /**
     * Takes the decision "drop `peerId` on `fromTick`"; the first decision held for a peer is final.
     * `fromPeerId` is the peer that handed it over (the authority, a forwarder, or a reporter that
     * carried it). Returns true when this peer did not hold a decision for `peerId` and now does.
     */
    private applyDecision(peerId: string, fromTick: number, fromPeerId: string): boolean {
        const localPeerId = this.transport.getSelf().id;
        if (peerId === localPeerId) {
            // A peer this one suspects (on any evidence) is the likely other end of a failure;
            // its word that this peer is out is not taken. A decision from the authority still
            // arrives through every peer this one trusts.
            if (this.suspicionByPeerId.has(fromPeerId)) {
                warnLanMatch('ignore-local-drop-from-suspect', { localPeerId, fromPeerId, fromTick });
                return false;
            }
            this.setLocalDropped(`dropped by ${fromPeerId} from tick ${fromTick}`);
            return false;
        }
        const heldTick = this.agreedDropTickByPeerId.get(peerId);
        if (heldTick !== undefined) {
            if (heldTick !== fromTick) {
                // ceiling: two different decisions for one peer need a second failure while the
                // first is open; that case is not covered, and the hash exchange (SPEC-NET-HASH-4)
                // ends such a match as a desync. The first decision held is kept.
                warnLanMatch('conflicting-drop-decision', { localPeerId, peerId, heldTick, fromTick, fromPeerId });
            }
            return false;
        }
        if (!this.activePeerIds.has(peerId)) {
            return false;
        }
        this.agreedDropTickByPeerId.set(peerId, fromTick);
        if (!this.suspicionByPeerId.has(peerId)) {
            this.suspicionByPeerId.set(peerId, { lastTick: this.getHeldThroughTick(peerId) });
        }
        // Batches of the dropped peer at or above the drop tick never run.
        this.forEachBatchMap((tick, tickBatches) => {
            if (tick >= fromTick) {
                tickBatches.delete(peerId);
            }
        });
        if (this.lastConsumedTick !== undefined && this.lastConsumedTick >= fromTick) {
            warnLanMatch('drop-decision-in-the-past', { localPeerId, peerId, fromTick, lastConsumedTick: this.lastConsumedTick });
        }
        logLanMatch('drop-decision', { localPeerId, peerId, fromTick, fromPeerId });
        this.liftUnwitnessedSuspicions();
        return true;
    }

    /**
     * Lifts each suspicion this peer learned from reports alone once no witness of it is left: no
     * active reporter that suspects the peer on its own evidence and is not under a decision. The
     * case is one cut link A-B: a third peer C suspects both ends from their reports; when the
     * authority's decision drops B, C's suspicion of A rested on B's word only, so A runs on at C
     * (C kept A's batches, see handleTurnMessage).
     * ceiling: a report that spread a suspicion is never re-sent as witnessed when the reporter
     * later gains evidence of its own, so a lift can come early if the only first-hand reporter is
     * dropped (a second fault). Upgrade path: re-send the report with `witnessed` on the upgrade.
     */
    private liftUnwitnessedSuspicions(): void {
        const localPeerId = this.transport.getSelf().id;
        for (const peerId of Array.from(this.suspicionByPeerId.keys())) {
            if (this.ownSuspectPeerIds.has(peerId) || this.agreedDropTickByPeerId.has(peerId)) {
                continue;
            }
            const reports = this.reportsByDropPeerId.get(peerId);
            const witnessed = Array.from(reports?.entries() ?? []).some(([reporterId, report]) =>
                report.witnessed && reporterId !== localPeerId && this.activePeerIds.has(reporterId) && !this.agreedDropTickByPeerId.has(reporterId)
            );
            if (witnessed) {
                continue;
            }
            this.suspicionByPeerId.delete(peerId);
            this.reportsByDropPeerId.delete(peerId);
            logLanMatch('lift-suspicion', { localPeerId, peerId, reporters: Array.from(reports?.keys() ?? []) });
        }
    }

    /**
     * As the authority, decides each suspected peer whose reports are complete: one from every
     * active peer this peer does not suspect, itself included.
     * ceiling: in a 3+ match a 2-2 split of the mesh lets each half suspect the other and decide
     * on its own; both halves play on. Upgrade path: a quorum rule (more than half of the peers
     * that started the match) before a decision.
     */
    private maybeDecide(): void {
        if (this.localDropped) {
            return;
        }
        const localPeerId = this.transport.getSelf().id;
        if (this.getControlPeerId() !== localPeerId) {
            return;
        }
        const orderedActivePeerIds = this.getOrderedActivePeerIds();
        const reporterIds = orderedActivePeerIds.filter((peerId) => !this.suspicionByPeerId.has(peerId));
        for (const peerId of orderedActivePeerIds) {
            if (!this.suspicionByPeerId.has(peerId) || this.decisionsSent.has(peerId)) {
                continue;
            }
            const reports = this.reportsByDropPeerId.get(peerId);
            if (!reports || reporterIds.some((reporterId) => !reports.has(reporterId))) {
                continue;
            }
            const lastTicks = Array.from(reports.values(), (report) => report.lastTick);
            const lowestTick = Math.min(...lastTicks);
            const highestTick = Math.max(...lastTicks);
            // ceiling: D = max(H) + turnTicks, with a relay of the batches above min(H). A report
            // holds at most about 2k / turnTicks + 2 batches, far under the data channel's message
            // limit for any k up to 250. Relayed batches are not signed: peers are trusted, as
            // they are for their own turns.
            // ceiling: the protocol trusts every active peer it does not suspect (no signatures):
            // such a peer can still report a peer falsely, or name this peer in a decision. The
            // checks here only bound what one message can do (a self-naming report, a decision
            // from a suspect, a tick off the boundary or past the window). Upgrade path: signed
            // reports and a quorum of witnesses before a decision.
            const fromTick = this.agreedDropTickByPeerId.get(peerId) ?? highestTick + this.schedule.turnTicks;
            if (!this.isValidDecisionTick(fromTick)) {
                warnLanMatch('drop-decision-out-of-range', { localPeerId, peerId, fromTick, lastConsumedTick: this.lastConsumedTick });
                continue;
            }
            const batches = this.getRelayBatches(peerId, lowestTick, Math.min(highestTick, fromTick - this.schedule.turnTicks));
            const expectedCount = Math.max(0, (Math.min(highestTick, fromTick - this.schedule.turnTicks) - lowestTick) / this.schedule.turnTicks);
            if (batches.length !== expectedCount) {
                warnLanMatch('drop-relay-incomplete', { localPeerId, peerId, lowestTick, highestTick, relayed: batches.map((batch) => batch.tick) });
            }
            this.decisionsSent.add(peerId);
            this.applyDecision(peerId, fromTick, localPeerId);
            this.broadcast({
                type: 'lan-game-drop',
                gameId: this.descriptor.gameId,
                fromPeerId: localPeerId,
                dropPeerId: peerId,
                fromTick,
                batches,
            } satisfies LanGameDropMessage);
        }
    }

    /**
     * A match of 3+ active peers in which this peer distrusts every other one, on its own
     * evidence or by a decision, is over for this peer. Reports alone do not count (ownSuspectPeerIds).
     */
    private checkIsolation(): void {
        const localPeerId = this.transport.getSelf().id;
        const orderedActivePeerIds = this.getOrderedActivePeerIds();
        const others = orderedActivePeerIds.filter((peerId) => peerId !== localPeerId);
        if (orderedActivePeerIds.length >= 3 && others.every((peerId) => this.isDistrusted(peerId))) {
            this.setLocalDropped('every other peer is suspected');
        }
    }

    private setLocalDropped(reason: string): void {
        if (this.localDropped) {
            return;
        }
        this.localDropped = true;
        warnLanMatch('local-dropped', { localPeerId: this.transport.getSelf().id, reason });
        this.onLocalDropped.dispatch(this, reason);
        this.dispatchSnapshot();
    }

    private recordReport(dropPeerId: string, reporterId: string, lastTick: number, witnessed: boolean): void {
        let reports = this.reportsByDropPeerId.get(dropPeerId);
        if (!reports) {
            reports = new Map<string, { lastTick: number; witnessed: boolean }>();
            this.reportsByDropPeerId.set(dropPeerId, reports);
        }
        if (!reports.has(reporterId)) {
            reports.set(reporterId, { lastTick, witnessed });
        }
    }

    /** Sends to every open link; nothing once this peer has left the room (the mesh throws without one). */
    private broadcast(payload: unknown, excludedPeerId?: string): void {
        if (this.roomLeft) {
            return;
        }
        this.transport.broadcastAppMessage(payload, excludedPeerId);
    }

    /** Stores relayed batches of `peerId` up to `maxTick`: one this peer has not consumed past and does not hold yet. */
    private storeRelayedBatches(peerId: string, batches: unknown, maxTick: number): void {
        if (!Array.isArray(batches)) {
            return;
        }
        const agreedTick = this.agreedDropTickByPeerId.get(peerId);
        batches.forEach((value) => {
            const relayed = value as Partial<LanRelayedBatch> | undefined;
            if (!relayed || !this.isValidDropTick(relayed.tick) || typeof relayed.turnId !== 'string' || typeof relayed.actionData !== 'string') {
                warnLanMatch('discard-relayed-batch', { localPeerId: this.transport.getSelf().id, peerId, tick: relayed?.tick });
                return;
            }
            const tick = relayed.tick;
            if (tick > maxTick || (agreedTick !== undefined && tick >= agreedTick) ||
                (this.lastConsumedTick !== undefined && tick <= this.lastConsumedTick) || this.holdsBatch(peerId, tick)) {
                return;
            }
            let actionData: Uint8Array;
            try {
                actionData = base64StringToUint8Array(relayed.actionData);
            }
            catch (error) {
                warnLanMatch('discard-relayed-batch', { localPeerId: this.transport.getSelf().id, peerId, tick, error: String(error) });
                return;
            }
            this.storeBatch({
                tick,
                peerId,
                turnId: relayed.turnId,
                actionData,
                receivedAt: this.now(),
                checkpoint: parseCheckpoint(relayed.checkpoint),
            });
        });
    }

    private storeBatch(batch: LanMatchTurnBatch): void {
        if (!this.activePeerIds.has(batch.peerId)) {
            return;
        }

        let tickBatches = this.turnBatchesByTick.get(batch.tick);
        if (!tickBatches) {
            tickBatches = new Map<string, LanMatchTurnBatch>();
            this.turnBatchesByTick.set(batch.tick, tickBatches);
        }
        if (tickBatches.has(batch.peerId)) {
            return;
        }

        tickBatches.set(batch.peerId, cloneBatch(batch));
        this.dispatchSnapshot();
    }

    /**
     * Keeps the batches of a consumed tick for inputDelayTicks + turnTicks ticks, so a drop report
     * can hand a peer that is up to k ticks behind the batches it lacks.
     */
    private retainConsumedBatches(tick: number, batches: LanMatchTurnBatch[]): void {
        this.lastConsumedTick = tick;
        this.consumedBatchesByTick.set(tick, new Map(batches.map((batch) => [batch.peerId, batch])));
        const oldestKept = tick - this.schedule.inputDelayTicks - this.schedule.turnTicks;
        for (const keptTick of Array.from(this.consumedBatchesByTick.keys())) {
            if (keptTick < oldestKept) {
                this.consumedBatchesByTick.delete(keptTick);
            }
        }
    }

    private commitDrops(dropPeerIds: string[]): void {
        if (!dropPeerIds.length) {
            return;
        }

        dropPeerIds.forEach((peerId) => {
            this.activePeerIds.delete(peerId);
            this.suspicionByPeerId.delete(peerId);
            this.ownSuspectPeerIds.delete(peerId);
            this.reportsByDropPeerId.delete(peerId);
        });

        this.forEachBatchMap((tick, tickBatches, owner) => {
            dropPeerIds.forEach((peerId) => tickBatches.delete(peerId));
            if (!tickBatches.size) {
                owner.delete(tick);
            }
        });
    }

    /** The highest boundary tick up to which this peer holds or has consumed every batch of `peerId`. */
    private getHeldThroughTick(peerId: string): number {
        const turnTicks = this.schedule.turnTicks;
        let tick = this.lastConsumedTick ?? -turnTicks;
        while (this.holdsBatch(peerId, tick + turnTicks)) {
            tick += turnTicks;
        }
        return tick;
    }

    private holdsBatch(peerId: string, tick: number): boolean {
        return Boolean(this.turnBatchesByTick.get(tick)?.has(peerId) || this.consumedBatchesByTick.get(tick)?.has(peerId));
    }

    /** The batches of `peerId` this peer keeps, with `afterTick` < tick <= `throughTick`, by tick. */
    private getRelayBatches(peerId: string, afterTick: number, throughTick: number): LanRelayedBatch[] {
        const batches: LanMatchTurnBatch[] = [];
        this.forEachBatchMap((tick, tickBatches) => {
            const batch = tickBatches.get(peerId);
            if (batch && tick > afterTick && tick <= throughTick) {
                batches.push(batch);
            }
        });
        return batches
            .sort((left, right) => left.tick - right.tick)
            .map((batch) => ({
                tick: batch.tick,
                turnId: batch.turnId,
                actionData: uint8ArrayToBase64String(batch.actionData),
                ...(batch.checkpoint ? { checkpoint: { ...batch.checkpoint } } : {}),
            }));
    }

    private forEachBatchMap(visit: (tick: number, tickBatches: Map<string, LanMatchTurnBatch>, owner: Map<number, Map<string, LanMatchTurnBatch>>) => void): void {
        for (const owner of [this.consumedBatchesByTick, this.turnBatchesByTick]) {
            Array.from(owner.entries()).forEach(([tick, tickBatches]) => visit(tick, tickBatches, owner));
        }
    }

    private isDroppedAt(peerId: string, tick: number): boolean {
        const agreedTick = this.agreedDropTickByPeerId.get(peerId);
        return agreedTick !== undefined && agreedTick <= tick;
    }

    /** No batch of `peerId` for `tick`, or `peerId` is frozen below `tick` without a decision. */
    private isMissingAt(peerId: string, tick: number, tickBatches: Map<string, LanMatchTurnBatch> | undefined): boolean {
        const suspicion = this.suspicionByPeerId.get(peerId);
        if (suspicion && !this.agreedDropTickByPeerId.has(peerId) && tick > suspicion.lastTick) {
            return true;
        }
        return !tickBatches?.has(peerId);
    }

    private isAssignedPeer(peerId: unknown): peerId is string {
        return typeof peerId === 'string' && this.assignmentByPeerId.has(peerId);
    }

    /** A drop tick or a relayed batch tick from the network: a non-negative integer on a turn boundary. */
    private isValidDropTick(tick: unknown): tick is number {
        return isInteger(tick) && tick >= 0 && tick % this.schedule.turnTicks === 0;
    }

    /**
     * The highest tick through which any active peer can hold another active peer's batches, seen
     * from here. A peer cannot hold batches further ahead than the delay window allows: every peer
     * needs this peer's batch to consume a tick, and this peer has sent its batches through
     * L + turnTicks + k (L its last consumed tick; at a boundary its turn goes out before the
     * consume). So no peer has consumed past that, none has reached a boundary past
     * L + 2·turnTicks + k, and none has sent a batch past L + 2·(turnTicks + k). L only grows, so
     * a bound that holds on receipt holds later too.
     */
    private getHighestHoldableTick(): number {
        const { turnTicks, inputDelayTicks } = this.schedule;
        return (this.lastConsumedTick ?? -turnTicks) + 2 * (turnTicks + inputDelayTicks);
    }

    /** A report's H from the network: on a turn boundary, from -turnTicks (nothing held) up to the delay window. */
    private isValidReportTick(tick: unknown): tick is number {
        return isInteger(tick) && tick >= -this.schedule.turnTicks && tick % this.schedule.turnTicks === 0 &&
            tick <= this.getHighestHoldableTick();
    }

    /** A decision's D from the network or from this peer's own reports: max(H) + turnTicks, so one turn past the window. */
    private isValidDecisionTick(tick: unknown): tick is number {
        return this.isValidDropTick(tick) && tick <= this.getHighestHoldableTick() + this.schedule.turnTicks;
    }

    /** Suspected on this peer's own evidence, or under a decision: what isolation and the authority count. */
    private isDistrusted(peerId: string): boolean {
        return this.ownSuspectPeerIds.has(peerId) || this.agreedDropTickByPeerId.has(peerId);
    }

    /** The authority: the lowest active slot this peer does not distrust (reports alone do not count, see ownSuspectPeerIds). */
    private getControlPeerId(): string {
        const orderedActivePeerIds = this.getOrderedActivePeerIds();
        const availableControlPeers = orderedActivePeerIds.filter((peerId) => !this.isDistrusted(peerId));
        return availableControlPeers[0] ?? orderedActivePeerIds[0] ?? this.transport.getSelf().id;
    }

    private getOrderedActivePeerIds(): string[] {
        return this.orderedAssignments
            .map((assignment) => assignment.peerId)
            .filter((peerId) => this.activePeerIds.has(peerId));
    }

    private createSnapshot(): LanMatchSnapshotState {
        const orderedActivePeerIds = this.getOrderedActivePeerIds();
        const batchPeerIdsByTick = Object.fromEntries(
            Array.from(this.turnBatchesByTick.entries())
                .sort(([left], [right]) => left - right)
                .map(([tick, tickBatches]) => [
                    tick,
                    Array.from(tickBatches.keys()).sort((left, right) => orderedActivePeerIds.indexOf(left) - orderedActivePeerIds.indexOf(right)),
                ])
        );
        return {
            gameId: this.descriptor.gameId,
            localPeerId: this.transport.getSelf().id,
            controlPeerId: this.getControlPeerId(),
            activePeerIds: orderedActivePeerIds,
            suspectedDropPeerIds: orderedActivePeerIds.filter((peerId) => this.suspicionByPeerId.has(peerId)),
            agreedDropTicks: Object.fromEntries(this.agreedDropTickByPeerId.entries()),
            localDropped: this.localDropped,
            bufferedTicks: Array.from(this.turnBatchesByTick.keys()).sort((left, right) => left - right),
            batchPeerIdsByTick,
            pendingLocalTicks: Array.from(this.localTurnIdByTick.keys()).sort((left, right) => left - right),
            allPeersLoaded: orderedActivePeerIds.every((peerId) => (this.loadPercentByPeerId.get(peerId) ?? 0) >= 100),
            loadPercentByPeerId: Object.fromEntries(
                this.orderedAssignments.map((assignment) => [assignment.peerId, this.loadPercentByPeerId.get(assignment.peerId) ?? 0])
            ),
            transportMembers: this.lastSnapshot.members.map((member) => ({ ...member })),
        };
    }

    private dispatchSnapshot(): void {
        this.onSnapshotChange.dispatch(this, this.createSnapshot());
    }
}
