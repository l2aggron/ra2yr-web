import { describe, expect, test } from 'bun:test';
import { LAN_CHECKPOINT_INTERVAL } from '@/network/lan/LanLockstepTurnManager';
import { LanMatchSession } from '@/network/lan/LanMatchSession';
import { LAN_TURN_TICKS, LanTurnSchedule } from '@/network/lan/LanTurnSchedule';
import { LoopbackHub, loopbackDescriptor, makeLoopbackPeers, runLoopback } from '@/test/support/lanLoopback';

// Task net-hash-exchange (yr-port 8.2a): two peers exchange the state hash of a
// checkpoint tick inside a later turn message and compare it on receipt
// (kflow/specs/netplay-lockstep.md, SPEC-NET-HASH-1..6). Since task input-delay
// (yr-port 8.3b, AC-9) the peers run the shipped schedule: turns of 5 ticks and a
// delay of 15, so the turn that carries a checkpoint runs 20 ticks after it.

const NAMES: Record<string, string> = { pa: 'alice', pb: 'bob' };
const SCHEDULE: LanTurnSchedule = { turnTicks: LAN_TURN_TICKS, inputDelayTicks: 15 };
/** The first turn submitted after checkpoint T is the one of boundary T + turnTicks, which runs inputDelayTicks later. */
const CHECKPOINT_TURN_LAG = SCHEDULE.turnTicks + SCHEDULE.inputDelayTicks;

function makePeers() {
    const { hub, peers } = makeLoopbackPeers(NAMES, SCHEDULE);
    return { sent: hub.sent, peers, run: (untilTick: number) => runLoopback(peers, hub, untilTick) };
}

describe('LAN state hash exchange (net-hash-exchange)', () => {
    test('AC-1/AC-2: every checkpoint tick hash rides in the next turn message of the same peer', () => {
        const { sent, run } = makePeers();
        // Checkpoint 90 goes out on boundary tick 95, the first one after it.
        run(3 * LAN_CHECKPOINT_INTERVAL + SCHEDULE.turnTicks + 1);

        const turns = sent.filter((m) => m.payload.type === 'lan-game-turn' && m.from === 'pa');
        const withCheckpoint = turns.filter((m) => m.payload.checkpoint);
        expect(withCheckpoint.map((m) => m.payload.checkpoint.tick)).toEqual([0, 1, 2, 3].map((n) => n * LAN_CHECKPOINT_INTERVAL));
        withCheckpoint.forEach((m) => {
            expect(m.payload.tick).toBe(m.payload.checkpoint.tick + CHECKPOINT_TURN_LAG);
        });
    });

    test('AC-3: peers in sync play on with no desync', () => {
        const { peers, run } = makePeers();
        const target = 10 * LAN_CHECKPOINT_INTERVAL + 3;
        run(target);
        peers.forEach((peer) => {
            expect(peer.desyncs).toEqual([]);
            expect(peer.mgr.getErrorState()).toBe(false);
            expect(peer.game.currentTick).toBe(target);
        });
        expect(peers[0].game.getHash()).toBe(peers[1].game.getHash());
    });

    test('AC-4/AC-5, input-delay AC-9: a differing checkpoint stops both loops and names the checkpoint tick under k = 15', () => {
        const { peers, run } = makePeers();
        const driftTick = 2 * LAN_CHECKPOINT_INTERVAL + 5;
        peers[1].game.driftFromTick = driftTick;
        run(10 * LAN_CHECKPOINT_INTERVAL);

        // The first checkpoint after the drift is 3 * interval (90); it rides in the turn of tick
        // 90 + 5 + 15 = 110 and is compared when that turn is consumed.
        const desyncTick = 3 * LAN_CHECKPOINT_INTERVAL;
        peers.forEach((peer) => {
            expect(peer.desyncs.length).toBe(1);
            expect(peer.desyncs[0].tick).toBe(desyncTick);
            expect(peer.desyncs[0].peerId).toBe(peer.peerId === 'pa' ? 'pb' : 'pa');
            expect(peer.desyncs[0].localHash).not.toBe(peer.desyncs[0].remoteHash);
            expect(peer.mgr.getErrorState()).toBe(true);
            // The loop did not run the turn that carried the mismatch.
            expect(peer.game.currentTick).toBe(desyncTick + CHECKPOINT_TURN_LAG);
            expect(peer.game.currentTick).toBe(110);
            expect(peer.mgr.doGameTurn(0)).toBe(false);
        });
    });

    test('AC-6: a malformed checkpoint from the network is dropped, the turn still resolves', () => {
        const loopback = new LoopbackHub(['pa', 'pb'], NAMES);
        const transports = { pa: loopback.transport('pa'), pb: loopback.transport('pb') };
        const sessionB = new LanMatchSession(transports.pb, loopbackDescriptor(['pa', 'pb'], NAMES, 'pb', SCHEDULE));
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
