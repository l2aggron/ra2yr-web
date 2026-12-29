import { LanDropAgreement, type AgreementMessage, type Vote, type LanRelayedBatch } from './LanDropAgreement';
import { LanMeshAppMessage, LanMeshSession } from '@/network/lan/LanMeshSession';
import { LAN_RELAY_AFTER_MILLIS, LAN_PEER_TIMEOUT_MILLIS, LanWaitState } from '@/network/lan/LanPeerTimeout';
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
    getRoundTripMillisByPeer?(): Record<string, number>;
    /** Absent on legacy broadcast-only test transports. */
    sendAppMessage?(peerId: string, payload: unknown): void;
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

export interface LanChat {
    from: string;
    text: string;
    team: boolean;
}

export function validChatText(text: unknown): text is string {
    return typeof text === 'string' && text.length > 0 && text.length <= 128;
}

interface LanGameChatBody {
    type: 'lan-game-chat';
    text: string;
    team: boolean;
}

interface LanGameTauntBody {
    type: 'lan-game-taunt';
    tauntNo: number;
}

type MatchMessageBody = LanGameTauntBody | LanGameChatBody;

type MatchMessage = MatchMessageBody & {
    gameId: string;
    fromPeerId: string;
    originId?: string;
    to?: string;
};

interface LanGameLoadProgressMessage {
    type: 'lan-game-load-progress';
    gameId: string;
    fromPeerId: string;
    loadPercent: number;
}

interface Links {
    type: 'lan-game-links';
    originId: string;
    seq: number;
    closed: string[];
    unheard: string[];
}

interface Relay {
    type: 'lan-game-relay';
    peerId: string;
    batches: LanRelayedBatch[];
}

type ProtocolMessage = (AgreementMessage | Links | Relay) & { gameId: string; fromPeerId: string };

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
    /** Lowest retained slot for the turn log. */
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
 * Relay missing turns before starting a vote. LanDropAgreement fixes membership
 * immediately. DropPlayer changes the active roster only at the agreed boundary.
 */
export class LanMatchSession {
    private readonly descriptor: LanLaunchDescriptor;
    private readonly schedule: LanTurnSchedule;
    private readonly now: () => number;
    private readonly orderedAssignments: LanHumanAssignment[];
    private readonly assignmentByPeerId = new Map<string, LanHumanAssignment>();
    private readonly activePeerIds = new Set<string>();
    private readonly seenConnectedPeerIds = new Set<string>();
    private readonly agreement: LanDropAgreement;
    private readonly links = new Map<string, Links>();
    private readonly closed = new Set<string>();
    private readonly unheard = new Set<string>();
    private seq = 0;
    /** Batches of the ticks not consumed yet. */
    private readonly turnBatchesByTick = new Map<number, Map<string, LanMatchTurnBatch>>();
    /** Batches of consumed ticks, kept inputDelayTicks + turnTicks ticks, for votes and relay. */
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
    public readonly onChat = new EventDispatcher<this, LanChat>();
    public readonly onTaunt = new EventDispatcher<this, { from: string; tauntNo: number }>();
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
        this.agreement = new LanDropAgreement(this.transport.getSelf().id, this.getOrderedActivePeerIds(),
            this.schedule.turnTicks, vote => this.validateCurrentVote(vote));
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

    /** Stop listening before the mesh publishes its room reset. */
    leaveRoom(): void {
        if (this.roomLeft) {
            return;
        }
        this.roomLeft = true;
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

    /** Average round trip per peer in ms, 0 for this machine; a peer with no measured link is absent. */
    getRoundTripMillisByPeer(): Record<string, number> {
        return { ...this.transport.getRoundTripMillisByPeer?.(), [this.transport.getSelf().id]: 0 };
    }

    getSnapshot(): LanMatchSnapshotState {
        return this.createSnapshot();
    }

    isLocalDropped(): boolean {
        return this.localDropped;
    }

    sendTaunt(tauntNo: number, skipNames: ReadonlySet<string>): void {
        if (!isInteger(tauntNo) || tauntNo < 1 || tauntNo > 8) return;
        this.sendToMembers({ type: 'lan-game-taunt', tauntNo }, name => !skipNames.has(name));
    }

    sendChat(text: string, team: boolean, recipients: ReadonlySet<string>): void {
        if (!validChatText(text) || typeof team !== 'boolean') return;
        this.sendToMembers({ type: 'lan-game-chat', text, team }, name => recipients.has(name));
    }

    private sendToMembers(body: MatchMessageBody, include: (name: string) => boolean): void {
        if (this.disposed || this.localDropped) return;
        for (const id of this.agreement.members) {
            if (id === this.agreement.self || !this.activePeerIds.has(id)) continue;
            if (include(this.assignmentByPeerId.get(id)!.name)) this.sendMatchMessage(id, body);
        }
    }

    private connectedMember(id: string): boolean {
        return this.activePeerIds.has(id) && this.agreement.members.includes(id) &&
            this.lastSnapshot.members.some(member => member.id === id && !member.isSelf && member.status === 'connected');
    }

    private sendMatchMessage(to: string, body: MatchMessageBody | MatchMessage): void {
        const self = this.agreement.self;
        const direct = this.connectedMember(to);
        // ceiling: one relay only. Two-hop routes would need explicit paths to prevent loops.
        if (!direct && 'fromPeerId' in body) {
            warnLanMatch('no-match-route', { to });
            return;
        }
        const next = direct ? to : this.agreement.members.find(id => this.connectedMember(id) &&
            !this.links.get(id)?.closed.includes(to) && !this.links.get(to)?.closed.includes(id));
        if (!next) {
            warnLanMatch('no-match-route', { to });
            return;
        }
        try {
            this.transport.sendAppMessage?.(next, {
                ...body, gameId: this.descriptor.gameId, fromPeerId: self,
                ...(!direct && { originId: self, to }),
            } satisfies MatchMessage);
        } catch (error) {
            warnLanMatch('match-message-failed', { to, error: String(error) });
        }
    }

    private matchMessageAuthor(message: MatchMessage): string | undefined {
        const { fromPeerId, originId, to } = message;
        if (to === undefined && originId === undefined) return fromPeerId;
        if (!this.isAssignedPeer(originId) || !this.agreement.members.includes(originId) ||
            originId === this.agreement.self || !this.isAssignedPeer(to) || to === originId) return;
        if (to === this.agreement.self) {
            // ceiling: forwarded messages are unsigned. A relay can forge the author when the link is closed.
            if (!this.connectedMember(originId) || this.links.get(originId)?.closed.includes(to)) return originId;
            return;
        }
        if (originId === fromPeerId) this.sendMatchMessage(to, message);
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

    /** ceiling: a peer leaving during loading still blocks the barrier until a turn can run. */
    areAllPlayersLoaded(): boolean {
        return this.getOrderedActivePeerIds().every((peerId) => (this.loadPercentByPeerId.get(peerId) ?? 0) >= 100);
    }

    /** Sends the local batch of `tick`, once. Returns its turn id, or '' once this peer is out of the match. */
    submitLocalTurn(tick: number, actionData: Uint8Array, checkpoint?: LanTurnCheckpoint): string {
        const existingTurnId = this.localTurnIdByTick.get(tick);
        if (existingTurnId) {
            return existingTurnId;
        }
        if (this.localDropped || this.disposed) {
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
        if (this.localDropped || this.disposed) {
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
            const round = this.agreement.round;
            this.apply(this.agreement.wait(this.getWaitState()!.missingPeerIds, false, this.freeze));
            if (round !== this.agreement.round) return this.tryConsumeTurn(tick);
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

    checkWait(wait: LanWaitState): void {
        if (this.disposed || this.localDropped) return;
        if (wait.waitedMillis >= LAN_RELAY_AFTER_MILLIS) {
            const before = this.unheard.size;
            for (const id of wait.missingPeerIds) {
                if (this.agreement.kept.includes(id) && !this.closed.has(id)) this.unheard.add(id);
            }
            if (before !== this.unheard.size) this.publishLinks();
        }
        if (wait.waitedMillis >= LAN_PEER_TIMEOUT_MILLIS) {
            const current = this.getWaitState();
            if (current && current.waitedMillis >= LAN_PEER_TIMEOUT_MILLIS) {
                this.apply(this.agreement.wait(current.missingPeerIds, true, this.freeze));
            }
        }
    }

    private readonly freeze = (peerId: string) => {
        const held = this.getHeldThroughTick(peerId);
        return { peerId, held, batches: this.getRelayBatches(peerId, -Infinity, held) };
    };

    private apply(messages: AgreementMessage[], via?: string): void {
        const { self } = this.agreement;
        for (const message of messages) {
            const forwarded = message.type === 'lan-game-vote' && message.originId !== self;
            if (message.type === 'lan-game-drop') {
                for (const { peerId, fromTick, batches } of message.drops) {
                    this.forEachBatchMap((tick, map) => {
                        if (tick >= fromTick) map.delete(peerId);
                    });
                    this.storeRelayedBatches(peerId, batches, fromTick - this.schedule.turnTicks);
                }
            }
            // A survivor blocked behind a dropped author can only send its next turn after the decision.
            if (!forwarded && this.wait) {
                this.wait.startedAt = this.now();
            }
            this.sendProtocol(message, forwarded ? via : undefined);
        }
        if (this.agreement.out && !this.localDropped) {
            this.localDropped = true;
            this.onLocalDropped.dispatch(this, 'Connection lost');
        }
        if (messages.length || this.localDropped) this.dispatchSnapshot();
    }

    private sendProtocol(message: Links | AgreementMessage, except?: string): void {
        this.broadcast({ ...message, gameId: this.descriptor.gameId, fromPeerId: this.agreement.self }, except);
    }

    private publishLinks(): void {
        const originId = this.agreement.self;
        const ids = this.orderedAssignments.map(a => a.peerId);
        const closed = ids.filter(id => this.closed.has(id));
        this.agreement.link(originId, closed);
        this.sendProtocol({ type: 'lan-game-links', originId, seq: ++this.seq, closed,
            unheard: ids.filter(id => this.unheard.has(id)) });
    }

    private receiveLinks(message: Links, via: string): void {
        const { originId, closed, unheard } = message;
        const previous = this.links.get(originId);
        if (previous && previous.seq >= message.seq) return;
        this.links.set(originId, message);
        this.agreement.link(originId, closed);
        this.sendProtocol(message, via);
        // R8 can restore one unheard author while adding another to the same request.
        for (const peerId of new Set([...unheard, ...closed.filter(id => !previous?.closed.includes(id))])) {
            this.relay(originId, peerId, this.getRelayBatches(peerId, -Infinity, Infinity));
        }
    }

    private relay(to: string, peerId: string, batches: LanRelayedBatch[]): void {
        if (!batches.length || this.disposed || this.localDropped || this.closed.has(to) ||
            !this.agreement.members.includes(to)) return;
        try {
            this.transport.sendAppMessage?.(to, { type: 'lan-game-relay', gameId: this.descriptor.gameId,
                fromPeerId: this.agreement.self, peerId, batches } satisfies ProtocolMessage);
        } catch (error) {
            warnLanMatch('relay-failed', { to, peerId, error: String(error) });
        }
    }

    private handleSnapshotChange(snapshot: LanMatchTransportSnapshot, _source: LanMeshSession): void {
        if (this.disposed) return;
        this.lastSnapshot = snapshot;
        if (snapshot.isInRoom === false) {
            // The mesh left or reset its room under the match: every link is gone at once, and
            // that is this peer leaving, not every other peer failing.
            this.roomLeft = true;
            this.dispose();
            warnLanMatch('room-left', { localPeerId: this.transport.getSelf().id });
            this.dispatchSnapshot();
            return;
        }
        if (this.localDropped) return;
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
        const before = this.closed.size;
        for (const id of closedPeerIds) {
            this.closed.add(id);
            this.unheard.delete(id);
        }
        if (this.closed.size !== before) this.publishLinks();
        this.dispatchSnapshot();
    }

    private handleAppMessage(entry: LanMeshAppMessage, _source: LanMeshSession): void {
        if (this.disposed || this.localDropped || !entry.payload || typeof entry.payload !== 'object') return;
        const message = entry.payload as LanGameTurnMessage | LanGameLoadProgressMessage | MatchMessage | ProtocolMessage;
        if (message.gameId !== this.descriptor.gameId) return;
        const via = message.fromPeerId;
        if (via !== entry.from.id || !this.isAssignedPeer(via)) {
            warnLanMatch('discard-sender', { via, link: entry.from.id });
            return;
        }
        if (!this.agreement.members.includes(via)) return;
        if (message.type === 'lan-game-chat') {
            const { text, team } = message;
            if (validChatText(text) && typeof team === 'boolean') {
                const author = this.matchMessageAuthor(message);
                if (author) this.onChat.dispatch(this, { from: this.assignmentByPeerId.get(author)!.name, text, team });
            }
            return;
        }
        if (message.type === 'lan-game-taunt') {
            const { tauntNo } = message;
            if (isInteger(tauntNo) && tauntNo >= 1 && tauntNo <= 8) {
                const author = this.matchMessageAuthor(message);
                if (author) this.onTaunt.dispatch(this, { from: this.assignmentByPeerId.get(author)!.name, tauntNo });
            }
            return;
        }
        if (message.type === 'lan-game-load-progress') {
            if (isInteger(message.loadPercent) && message.loadPercent > (this.loadPercentByPeerId.get(via) ?? 0)) {
                this.loadPercentByPeerId.set(via, Math.min(100, message.loadPercent));
                this.dispatchSnapshot();
            }
            return;
        }
        if (message.type === 'lan-game-turn') {
            if (this.agreement.frozen.has(via)) return;
            const data = this.decodeBatch(message, false);
            if (!data) return;
            if (this.unheard.delete(via)) this.publishLinks();
            this.storeBatch({ peerId: via, tick: message.tick, turnId: message.turnId,
                actionData: data, receivedAt: entry.timestamp, checkpoint: parseCheckpoint(message.checkpoint) });
            return;
        }
        if ((message.type === 'lan-game-links' || message.type === 'lan-game-vote') &&
            message.originId === this.agreement.self) return;
        if (!this.validMessage(message)) {
            warnLanMatch('discard-protocol-message', { via, type: message.type });
            return;
        }
        switch (message.type) {
            case 'lan-game-links':
                this.receiveLinks(message, via);
                break;
            case 'lan-game-relay':
                if (!this.agreement.frozen.has(message.peerId)) {
                    this.storeRelayedBatches(message.peerId, message.batches, this.getHighestHoldableTick());
                }
                break;
            case 'lan-game-vote':
                this.apply(this.agreement.vote(message, this.freeze), via);
                break;
            case 'lan-game-drop': {
                const restored = message.kept.filter(id => this.agreement.frozen.has(id));
                const result = this.agreement.decision(via, message, this.freeze);
                this.apply(result);
                if (result.length && restored.length) {
                    for (const id of restored) this.unheard.add(id);
                    this.publishLinks();
                }
                break;
            }
        }
    }

    private validIds(ids: unknown): ids is string[] {
        return Array.isArray(ids) && ids.length <= this.assignmentByPeerId.size &&
            ids.every(id => this.isAssignedPeer(id)) && new Set(ids).size === ids.length;
    }

    private partition(kept: string[], removed: string[]): boolean {
        const ids = [...kept, ...removed];
        return ids.length === this.agreement.members.length && this.agreement.members.every(id => ids.includes(id));
    }

    private validateCurrentVote(vote: Vote): boolean {
        if (this.partition(vote.kept, vote.excluded.map(e => e.peerId)) &&
            vote.excluded.every(e => this.isValidReportTick(e.held))) return true;
        warnLanMatch('discard-vote', { originId: vote.originId, round: vote.round });
        return false;
    }

    // ceiling: relays and votes are unsigned. Validate the complete envelope before
    // recording or flooding anything. A malformed batch costs only that batch.
    private validMessage(m: ProtocolMessage): boolean {
        if (m.type === 'lan-game-links') {
            return this.isAssignedPeer(m.originId) && Number.isSafeInteger(m.seq) && m.seq >= 0 &&
                this.validIds(m.closed) && this.validIds(m.unheard);
        }
        if (m.type === 'lan-game-relay') return this.isAssignedPeer(m.peerId) && Array.isArray(m.batches);
        if (m.type !== 'lan-game-vote' && m.type !== 'lan-game-drop') return false;
        if (!isInteger(m.round) || m.round < 0 || m.round > this.assignmentByPeerId.size || !this.validIds(m.kept)) return false;
        const rows = m.type === 'lan-game-vote' ? m.excluded : m.drops;
        if (!Array.isArray(rows) || !rows.length || rows.length > this.assignmentByPeerId.size ||
            !rows.every(row => row && Array.isArray(row.batches))) return false;
        const removed = rows.map(row => row.peerId);
        if (!this.validIds([...m.kept, ...removed])) return false;
        if (m.type === 'lan-game-vote') {
            if (!m.kept.includes(m.originId) || !m.excluded.every(e => isInteger(e.held))) return false;
        } else if (!m.kept.includes(m.fromPeerId) || !m.drops.every(d => this.isValidDecisionTick(d.fromTick)) ||
            (m.round === this.agreement.round && !this.partition(m.kept, removed))) return false;
        for (const row of rows) row.batches = row.batches.filter(batch => this.decodeBatch(batch));
        return true;
    }

    private decodeBatch(batch: LanRelayedBatch, boundary = true): Uint8Array | undefined {
        if (!batch || !isInteger(batch.tick) || batch.tick < 0 || (boundary && !this.isValidDropTick(batch.tick)) ||
            typeof batch.turnId !== 'string' || typeof batch.actionData !== 'string') return undefined;
        try {
            return base64StringToUint8Array(batch.actionData);
        } catch {
            return undefined;
        }
    }

    private broadcast(payload: unknown, excludedPeerId?: string): void {
        if (this.disposed || this.localDropped) return;
        this.transport.broadcastAppMessage(payload, excludedPeerId);
    }

    private storeRelayedBatches(peerId: string, batches: LanRelayedBatch[], maxTick: number): void {
        for (const batch of batches) {
            const actionData = this.decodeBatch(batch);
            if (!actionData) {
                warnLanMatch('discard-relayed-batch', { peerId, tick: batch?.tick });
                continue;
            }
            if (batch.tick > maxTick || this.isDroppedAt(peerId, batch.tick)) continue;
            this.storeBatch({ peerId, tick: batch.tick, turnId: batch.turnId,
                actionData, receivedAt: this.now(), checkpoint: parseCheckpoint(batch.checkpoint) });
        }
    }

    private storeBatch(batch: LanMatchTurnBatch): void {
        if (!this.activePeerIds.has(batch.peerId) || (this.lastConsumedTick !== undefined && batch.tick <= this.lastConsumedTick)) {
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
        for (const to of this.agreement.members) {
            const links = this.links.get(to);
            if (links && (links.closed.includes(batch.peerId) || links.unheard.includes(batch.peerId))) {
                this.relay(to, batch.peerId, [{ tick: batch.tick, turnId: batch.turnId,
                    actionData: uint8ArrayToBase64String(batch.actionData), checkpoint: batch.checkpoint }]);
            }
        }
        this.dispatchSnapshot();
    }

    /**
     * Keeps the batches of a consumed tick for inputDelayTicks + turnTicks ticks, so a vote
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
        const agreedTick = this.agreement.dropTicks.get(peerId);
        return agreedTick !== undefined && agreedTick <= tick;
    }

    /** No batch of `peerId` for `tick`, or `peerId` is frozen below `tick` without a decision. */
    private isMissingAt(peerId: string, tick: number, tickBatches: Map<string, LanMatchTurnBatch> | undefined): boolean {
        const suspicion = this.agreement.frozen.get(peerId);
        if (suspicion && !this.agreement.dropTicks.has(peerId) && tick > suspicion.held) {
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

    /** A vote's H from the network: on a turn boundary, from -turnTicks (nothing held) up to the delay window. */
    private isValidReportTick(tick: unknown): tick is number {
        return isInteger(tick) && tick >= -this.schedule.turnTicks && tick % this.schedule.turnTicks === 0 &&
            tick <= this.getHighestHoldableTick();
    }

    /** A decision's D from the network or from this peer's own votes: max(H) + turnTicks, so one turn past the window. */
    private isValidDecisionTick(tick: unknown): tick is number {
        return this.isValidDropTick(tick) && tick <= this.getHighestHoldableTick() + this.schedule.turnTicks;
    }

    private getControlPeerId(): string {
        return this.agreement.kept[0];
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
            suspectedDropPeerIds: orderedActivePeerIds.filter((peerId) => this.agreement.frozen.has(peerId)),
            agreedDropTicks: Object.fromEntries(this.agreement.dropTicks.entries()),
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
