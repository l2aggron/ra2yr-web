import { describe, expect, test } from 'bun:test';
import { GameStatus } from '@/game/Game';
import { LAN_CHECKPOINT_INTERVAL, LanDesyncInfo, LanLockstepTurnManager } from '@/network/lan/LanLockstepTurnManager';
import { LanMatchSession, LanMatchTransport } from '@/network/lan/LanMatchSession';

// Task net-hash-exchange (yr-port 8.2a): two peers exchange the state hash of a
// checkpoint tick inside a later turn message and compare it on receipt
// (kflow/specs/netplay-lockstep.md, SPEC-NET-HASH-1..6).

const PEERS = ['pa', 'pb'] as const;
const NAMES: Record<string, string> = { pa: 'alice', pb: 'bob' };

/** Deterministic game: every update folds the tick into the state; `drift` adds a divergence from a given tick on. */
class FakeGame {
    currentTick = 0;
    status = GameStatus.Started;
    state = 1;
    driftFromTick = Infinity;
    readonly players = [{ name: 'neutral' }, { name: 'alice' }, { name: 'bob' }];
    readonly speed = { value: 6 };

    update(): void {
        this.state = (Math.imul(this.state, 31) + this.currentTick + 7) >>> 0;
        if (this.currentTick >= this.driftFromTick) {
            this.state = (this.state + 1) >>> 0;
        }
        this.currentTick++;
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

class FakeAction {
    player: any;
    unserialize(): void {}
    process(): void {}
    print(): string {
        return '';
    }
}

/** Two transports wired back to back; a broadcast reaches the other peer synchronously. */
function linkedTransports(sent: Array<{ from: string; payload: any }>): Record<string, LanMatchTransport> {
    const listeners: Record<string, Array<(entry: any, source: any) => void>> = { pa: [], pb: [] };
    const make = (self: string): LanMatchTransport => ({
        getSelf: () => ({ id: self, name: NAMES[self] }),
        getSnapshot: () => ({
            members: PEERS.map((id) => ({ id, isSelf: id === self, status: id === self ? 'self' : 'connected' })),
        }),
        broadcastAppMessage: (payload: unknown) => {
            sent.push({ from: self, payload });
            const other = self === 'pa' ? 'pb' : 'pa';
            listeners[other].forEach((listener) => listener({ from: { id: self, name: NAMES[self] }, payload, timestamp: 0 }, undefined));
        },
        onSnapshotChange: { subscribe() {}, unsubscribe() {} },
        onAppMessage: {
            subscribe: (listener: any) => listeners[self].push(listener),
            unsubscribe: (listener: any) => {
                listeners[self] = listeners[self].filter((l) => l !== listener);
            },
        },
    });
    return { pa: make('pa'), pb: make('pb') };
}

function descriptor(localPeerId: string): any {
    return {
        kind: 'lan',
        roomId: 'room-test',
        gameId: 'game-test',
        timestamp: 0,
        hostPeerId: 'pa',
        localPeerId,
        localPlayerName: NAMES[localPeerId],
        gameOpts: {},
        humanAssignments: PEERS.map((peerId, slotIndex) => ({ peerId, slotIndex, name: NAMES[peerId] })),
        mapTransferStateByPeerId: {},
        returnRoute: { screenType: 0 },
    };
}

function makePeers() {
    const sent: Array<{ from: string; payload: any }> = [];
    const transports = linkedTransports(sent);
    const peers = PEERS.map((peerId) => {
        const game = new FakeGame();
        const session = new LanMatchSession(transports[peerId], descriptor(peerId));
        const desyncs: LanDesyncInfo[] = [];
        const mgr = new LanLockstepTurnManager(
            game,
            game.getPlayerByName(NAMES[peerId]),
            { dequeueAll: () => [] },
            { create: () => new FakeAction() },
            session
        );
        mgr.init();
        mgr.onDesync.subscribe((info) => desyncs.push(info));
        return { peerId, game, session, mgr, desyncs };
    });
    return { sent, peers };
}

/** Alternates the two peers' game loops until both reach `untilTick` or neither can advance. */
function run(peers: ReturnType<typeof makePeers>['peers'], untilTick: number): void {
    for (let guard = 0; guard < untilTick * 4 + 8; guard++) {
        let advanced = false;
        for (const peer of peers) {
            if (peer.game.currentTick < untilTick && peer.mgr.doGameTurn(0)) {
                advanced = true;
            }
        }
        if (!advanced) {
            return;
        }
    }
}

describe('LAN state hash exchange (net-hash-exchange)', () => {
    test('AC-1/AC-2: every checkpoint tick hash rides in the next turn message of the same peer', () => {
        const { sent, peers } = makePeers();
        run(peers, 3 * LAN_CHECKPOINT_INTERVAL + 5);

        const turns = sent.filter((m) => m.payload.type === 'lan-game-turn' && m.from === 'pa');
        const withCheckpoint = turns.filter((m) => m.payload.checkpoint);
        expect(withCheckpoint.map((m) => m.payload.checkpoint.tick)).toEqual([0, 1, 2, 3].map((n) => n * LAN_CHECKPOINT_INTERVAL));
        withCheckpoint.forEach((m) => {
            expect(m.payload.tick).toBe(m.payload.checkpoint.tick + 1);
        });
    });

    test('AC-3: peers in sync play on with no desync', () => {
        const { peers } = makePeers();
        const target = 10 * LAN_CHECKPOINT_INTERVAL + 3;
        run(peers, target);
        peers.forEach((peer) => {
            expect(peer.desyncs).toEqual([]);
            expect(peer.mgr.getErrorState()).toBe(false);
            expect(peer.game.currentTick).toBe(target);
        });
        expect(peers[0].game.getHash()).toBe(peers[1].game.getHash());
    });

    test('AC-4/AC-5: a differing checkpoint stops both loops and names the checkpoint tick', () => {
        const { peers } = makePeers();
        const driftTick = 2 * LAN_CHECKPOINT_INTERVAL + 5;
        peers[1].game.driftFromTick = driftTick;
        run(peers, 10 * LAN_CHECKPOINT_INTERVAL);

        // The first checkpoint after the drift is 3 * interval; it is compared when tick 3 * interval + 1 is consumed.
        const desyncTick = 3 * LAN_CHECKPOINT_INTERVAL;
        peers.forEach((peer) => {
            expect(peer.desyncs.length).toBe(1);
            expect(peer.desyncs[0].tick).toBe(desyncTick);
            expect(peer.desyncs[0].peerId).toBe(peer.peerId === 'pa' ? 'pb' : 'pa');
            expect(peer.desyncs[0].localHash).not.toBe(peer.desyncs[0].remoteHash);
            expect(peer.mgr.getErrorState()).toBe(true);
            // The loop did not run the turn that carried the mismatch.
            expect(peer.game.currentTick).toBe(desyncTick + 1);
            expect(peer.mgr.doGameTurn(0)).toBe(false);
        });
    });

    test('AC-6: a malformed checkpoint from the network is dropped, the turn still resolves', () => {
        const sent: Array<{ from: string; payload: any }> = [];
        const transports = linkedTransports(sent);
        const sessionB = new LanMatchSession(transports.pb, descriptor('pb'));
        const bad = [{ tick: 'x', hash: 1 }, { tick: 3, hash: 1.5 }, { tick: -1, hash: 1 }, 'junk'];
        bad.forEach((checkpoint, i) => {
            transports.pa.broadcastAppMessage({
                type: 'lan-game-turn',
                gameId: 'game-test',
                tick: i,
                fromPeerId: 'pa',
                turnId: `pa:${i}:1`,
                actionData: '',
                dropPeerIds: [],
                checkpoint,
            });
            sessionB.submitLocalTurn(i, new Uint8Array());
            const resolved = sessionB.tryConsumeTurn(i);
            expect(resolved).toBeDefined();
            resolved!.batches.forEach((batch) => expect(batch.checkpoint).toBeUndefined());
        });
    });
});
