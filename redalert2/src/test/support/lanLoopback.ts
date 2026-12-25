// LAN lockstep peers over an in-process loopback: real LanMatchSession and
// LanLockstepTurnManager instances, a deterministic stand-in game, and a hub
// that carries every broadcast to the other peers. Used by the lockstep tests
// under src/test/network (net-hash-exchange, input-delay).
import { GameStatus } from '@/game/Game';
import { ActionQueue } from '@/game/action/ActionQueue';
import { ActionType } from '@/game/action/ActionType';
import { NoAction } from '@/game/action/NoAction';
import { LanDesyncInfo, LanLockstepTurnManager } from '@/network/lan/LanLockstepTurnManager';
import { LanMatchSession, LanMatchTransport } from '@/network/lan/LanMatchSession';
import type { LanTurnSchedule } from '@/network/lan/LanTurnSchedule';

export interface LoopbackMessage {
    from: string;
    payload: any;
}

/**
 * Deterministic game: every update folds the tick into the state, every scripted order
 * folds its player, its value and the tick it ran on. `driftFromTick` adds a divergence
 * from that tick on; `endAtTick` ends the match in the update of that tick, as
 * `Game.update` does when the savour timer runs out.
 */
export class LoopbackGame {
    currentTick = 0;
    status = GameStatus.Started;
    state = 1;
    driftFromTick = Infinity;
    endAtTick = Infinity;
    /** `order <player>:<value>@<tick>` for each order, `update@<tick>` for each update, in run order. */
    readonly log: string[] = [];
    /** The hash after the update of tick T, at index T. */
    readonly hashByTick: number[] = [];
    readonly players: Array<{ name: string; defeated?: boolean }>;
    readonly speed = { value: 4 };

    constructor(names: string[]) {
        this.players = [{ name: 'neutral' }, ...names.map((name) => ({ name }))];
    }

    update(): void {
        this.log.push(`update@${this.currentTick}`);
        this.state = (Math.imul(this.state, 31) + this.currentTick + 7) >>> 0;
        if (this.currentTick >= this.driftFromTick) {
            this.state = (this.state + 1) >>> 0;
        }
        this.hashByTick.push(this.state);
        if (this.currentTick === this.endAtTick) {
            this.status = GameStatus.Ended;
        }
        this.currentTick++;
    }

    applyOrder(player: { name: string }, value: number): void {
        this.log.push(`order ${player.name}:${value}@${this.currentTick}`);
        this.state = (Math.imul(this.state, 17) + this.players.indexOf(player as any) * 1000 + value + this.currentTick) >>> 0;
    }

    getHash(): number {
        return this.state;
    }

    getPlayerByName(name: string): any {
        const player = this.players.find((p) => p.name === name);
        if (!player) {
            throw new Error(`Player with name "${name}" not found`);
        }
        return player;
    }
}

/** A scripted order: its one-byte payload and its issuer reach the game state when it runs. */
export class LoopbackOrder {
    readonly actionType = ActionType.OrderUnits;
    player: any;

    constructor(private readonly game: LoopbackGame, public value = 0) {}

    serialize(): Uint8Array {
        return new Uint8Array([this.value]);
    }
    unserialize(data: Uint8Array): void {
        this.value = data[0] ?? 0;
    }
    process(): void {
        this.game.applyOrder(this.player, this.value);
    }
    print(): string {
        return '';
    }
}

export function loopbackActionFactory(game: LoopbackGame) {
    return {
        create: (id: number): any => {
            if (id === ActionType.NoAction) {
                return new NoAction();
            }
            if (id === ActionType.DropPlayer) {
                return { player: undefined, unserialize() {}, process() { game.log.push(`drop ${this.player?.name}@${game.currentTick}`); } };
            }
            return new LoopbackOrder(game);
        },
    };
}

/**
 * Transports of `peerIds` wired as a full mesh. A broadcast is recorded in `sent`; it reaches
 * the other peers at once, or, with `delayed`, only at the next `flush()`. `disconnect()`
 * cuts a peer off, as a closed link does. `silence()` keeps a peer's links open but loses
 * everything it sends (a sleeping tab), and `cutLink()` loses what one pair sends each
 * other while both links stay open, so a batch can reach one peer and not another.
 * `lose()` loses only the messages a predicate picks, so one message kind can go astray.
 */
export class LoopbackHub {
    readonly sent: LoopbackMessage[] = [];
    private readonly listeners = new Map<string, Array<(entry: any, source: any) => void>>();
    private readonly snapshotListeners = new Map<string, Array<(snapshot: any, source: any) => void>>();
    private readonly gone = new Set<string>();
    private readonly left = new Set<string>();
    private readonly silenced = new Set<string>();
    private readonly closed = new Set<string>();

    closeLink(a: string, b: string): void {
        this.cutLink(a, b);
        this.closed.add(pairKey(a, b));
        for (const id of [a, b]) {
            this.snapshotListeners.get(id)!.forEach(listener => listener(this.snapshotOf(id), undefined));
        }
    }

    listenerCount(id: string): number {
        return this.listeners.get(id)!.length + this.snapshotListeners.get(id)!.length;
    }

    private readonly cutPairs = new Set<string>();
    private readonly losses: Array<(message: { from: string; to: string; payload: any }) => boolean> = [];
    private queue: Array<{ to: string; from: string; payload: unknown }> = [];

    constructor(private readonly peerIds: readonly string[], private readonly names: Record<string, string>, private readonly delayed = false) {
        peerIds.forEach((peerId) => {
            this.listeners.set(peerId, []);
            this.snapshotListeners.set(peerId, []);
        });
    }

    /**
     * Cuts `peerId` off: what it still has in flight is lost, it neither sends nor receives from
     * now on, and every other peer sees it leave the snapshot (status `known`, not `connected`).
     */
    disconnect(peerId: string): void {
        this.gone.add(peerId);
        this.queue = this.queue.filter((entry) => entry.from !== peerId && entry.to !== peerId);
        this.peerIds.filter((id) => !this.gone.has(id)).forEach((id) => {
            this.snapshotListeners.get(id)!.forEach((listener) => listener(this.snapshotOf(id), undefined));
        });
    }

    /**
     * `peerId` leaves the room as LanMeshSession.leaveRoom does: its own snapshot drops to itself
     * alone (`isInRoom: false`), a broadcast from it throws as the mesh's does once the room is
     * gone, and the other peers see its link close.
     */
    leave(peerId: string): void {
        this.left.add(peerId);
        const alone = { isInRoom: false, members: [{ id: peerId, isSelf: true, status: 'self' }] };
        this.snapshotListeners.get(peerId)!.forEach((listener) => listener(alone, undefined));
        this.disconnect(peerId);
    }

    /** From now on nothing `peerId` sends reaches anyone (what it has in flight still does); it still receives, and its links stay open. */
    silence(peerId: string): void {
        this.silenced.add(peerId);
    }

    /** From now on `a` and `b` lose what they send each other, in flight included; neither sees a closed link. */
    cutLink(a: string, b: string): void {
        this.cutPairs.add(pairKey(a, b));
        this.queue = this.queue.filter((entry) => pairKey(entry.from, entry.to) !== pairKey(a, b));
    }

    silenceDirection(from: string, to: string): void {
        this.lose(m => m.from === from && m.to === to);
    }

    /** From now on a message for which `predicate` holds is lost on delivery, in flight included; links stay open. */
    lose(predicate: (message: { from: string; to: string; payload: any }) => boolean): void {
        this.losses.push(predicate);
    }

    private snapshotOf(self: string) {
        return {
            members: this.peerIds.map((id) => ({
                id,
                isSelf: id === self,
                status: id === self ? 'self' : this.gone.has(id) || this.closed.has(pairKey(self, id)) ? 'known' : 'connected',
            })),
        };
    }

    transport(self: string): LanMatchTransport {
        return {
            getSelf: () => ({ id: self, name: this.names[self] }),
            getSnapshot: () => this.snapshotOf(self) as any,
            leaveRoom: () => this.leave(self),
            sendAppMessage: (to: string, payload: unknown) => {
                if (this.gone.has(to) || this.closed.has(pairKey(self, to))) {
                    throw new Error('Link closed');
                }
                this.sent.push({ from: self, payload });
                if (!this.silenced.has(self)) {
                    this.send(self, to, payload);
                }
            },
            broadcastAppMessage: (payload: unknown, excludedPeerId?: string) => {
                if (this.left.has(self)) {
                    throw new Error('There is no LAN room yet.');
                }
                if (this.gone.has(self)) {
                    return;
                }
                // A silenced peer still sends, as far as it knows: `sent` records it, nobody gets it.
                this.sent.push({ from: self, payload });
                if (this.silenced.has(self)) {
                    return;
                }
                this.peerIds.filter((peerId) => peerId !== self && peerId !== excludedPeerId).forEach((to) => {
                    this.send(self, to, payload);
                });
            },
            onSnapshotChange: {
                subscribe: (listener: any) => this.snapshotListeners.get(self)!.push(listener),
                unsubscribe: (listener: any) => {
                    this.snapshotListeners.set(self, this.snapshotListeners.get(self)!.filter((l) => l !== listener));
                },
            },
            onAppMessage: {
                subscribe: (listener: any) => this.listeners.get(self)!.push(listener),
                unsubscribe: (listener: any) => {
                    this.listeners.set(self, this.listeners.get(self)!.filter((l) => l !== listener));
                },
            },
        };
    }

    /** Delivers every queued message; returns how many there were. */
    flush(): number {
        const batch = this.queue;
        this.queue = [];
        batch.forEach(({ to, from, payload }) => this.deliver(to, from, payload));
        return batch.length;
    }

    private send(from: string, to: string, payload: unknown): void {
        if (this.delayed) {
            this.queue.push({ to, from, payload });
        } else {
            this.deliver(to, from, payload);
        }
    }

    deliverLink(from: string, to: string): void {
        const batch = this.queue.filter(m => m.from === from && m.to === to);
        this.queue = this.queue.filter(m => m.from !== from || m.to !== to);
        batch.forEach(m => this.deliver(to, from, m.payload));
    }

    /** Pick one nonempty channel, preserving FIFO within each channel. */
    deliverNext(pick: (size: number) => number): boolean {
        const heads: number[] = [];
        const seen = new Set<string>();
        this.queue.forEach(({ from, to }, i) => {
            const key = JSON.stringify([from, to]);
            if (!seen.has(key)) heads.push(i);
            seen.add(key);
        });
        if (!heads.length) return false;
        const [{ to, from, payload }] = this.queue.splice(heads[pick(heads.length)], 1);
        this.deliver(to, from, payload);
        return true;
    }

    private deliver(to: string, from: string, payload: unknown): void {
        if (this.gone.has(to) || this.gone.has(from) || this.cutPairs.has(pairKey(from, to)) ||
            this.losses.some((lost) => lost({ from, to, payload }))) {
            return;
        }
        this.listeners.get(to)!.forEach((listener) => listener({ from: { id: from, name: this.names[from] }, payload, timestamp: 0 }, undefined));
    }
}

function pairKey(a: string, b: string): string {
    return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export function loopbackDescriptor(peerIds: readonly string[], names: Record<string, string>, localPeerId: string, schedule: LanTurnSchedule): any {
    return {
        kind: 'lan',
        roomId: 'room-test',
        gameId: 'game-test',
        timestamp: 0,
        hostPeerId: peerIds[0],
        localPeerId,
        localPlayerName: names[localPeerId],
        gameOpts: {},
        humanAssignments: peerIds.map((peerId, slotIndex) => ({ peerId, slotIndex, name: names[peerId] })),
        mapTransferStateByPeerId: {},
        returnRoute: { screenType: 0 },
        turnTicks: schedule.turnTicks,
        inputDelayTicks: schedule.inputDelayTicks,
    };
}

export interface LoopbackPeer {
    peerId: string;
    game: LoopbackGame;
    session: LanMatchSession;
    mgr: LanLockstepTurnManager;
    /** The local input queue: what is pushed here is dequeued on the next boundary tick. */
    queue: ActionQueue;
    desyncs: LanDesyncInfo[];
    /** Every lag-state change the manager raised, with the tick it happened on. */
    lagChanges: Array<{ tick: number; lag: boolean }>;
}

/**
 * A full mesh of loopback peers. `now` is the wall clock every match session reads for its
 * lag timing (default `Date.now`), so a test can step the time of a wait.
 */
export function makeLoopbackPeers(
    names: Record<string, string>,
    schedule: LanTurnSchedule,
    delayed = false,
    options: { now?: () => number } = {}
): { hub: LoopbackHub; peers: LoopbackPeer[] } {
    const peerIds = Object.keys(names);
    const hub = new LoopbackHub(peerIds, names, delayed);
    const peers = peerIds.map((peerId) => {
        const game = new LoopbackGame(peerIds.map((id) => names[id]));
        const session = new LanMatchSession(hub.transport(peerId), loopbackDescriptor(peerIds, names, peerId, schedule), { now: options.now });
        const queue = new ActionQueue();
        const mgr = new LanLockstepTurnManager(game, game.getPlayerByName(names[peerId]), queue, loopbackActionFactory(game), session, schedule);
        const peer: LoopbackPeer = { peerId, game, session, mgr, queue, desyncs: [], lagChanges: [] };
        mgr.onDesync.subscribe((info) => peer.desyncs.push(info));
        mgr.onLagStateChange.subscribe((lag) => peer.lagChanges.push({ tick: game.currentTick, lag }));
        return peer;
    });
    // Every session exists before any manager starts, as in the lobby: the launch creates the
    // match session on every peer, and only then does each game screen build its manager.
    // init() sends nothing: the opening turns go out on each peer's first doGameTurn at tick 0,
    // which in the game runs only after the load barrier (GameScreen.waitForLanPlayersLoaded).
    peers.forEach((peer) => peer.mgr.init());
    return { hub, peers };
}

/**
 * Runs the peers' game loops in rounds until each reaches `untilTick` or none can advance.
 * `beforeTurn` runs before each doGameTurn call, so a script can push input at a given tick.
 */
export function runLoopback(
    peers: LoopbackPeer[],
    hub: LoopbackHub,
    untilTick: number,
    beforeTurn?: (peer: LoopbackPeer) => void
): void {
    for (let guard = 0; guard < untilTick * 4 + 8; guard++) {
        let advanced = false;
        for (const peer of peers) {
            if (peer.game.currentTick < untilTick) {
                beforeTurn?.(peer);
                if (peer.mgr.doGameTurn(0)) {
                    advanced = true;
                }
            }
        }
        if (hub.flush() > 0) {
            advanced = true;
        }
        if (!advanced) {
            return;
        }
    }
}
