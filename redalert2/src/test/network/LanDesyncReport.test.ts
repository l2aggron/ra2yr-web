import { describe, expect, spyOn, test } from 'bun:test';
import { LAN_CHECKPOINT_INTERVAL } from '@/network/lan/LanLockstepTurnManager';
import { LAN_TURN_TICKS, LanTurnSchedule } from '@/network/lan/LanTurnSchedule';
import { makeLoopbackPeers, runLoopback } from '@/test/support/lanLoopback';

// Task desync-report, AC-10..13: the report the turn manager hands to onDesync.

const NAMES: Record<string, string> = { pa: 'alice', pb: 'bob' };
const SCHEDULE: LanTurnSchedule = { turnTicks: LAN_TURN_TICKS, inputDelayTicks: 15 };

function drifted() {
    const { hub, peers } = makeLoopbackPeers(NAMES, SCHEDULE);
    peers[1].game.driftFromTick = 2 * LAN_CHECKPOINT_INTERVAL + 5;
    runLoopback(peers, hub, 10 * LAN_CHECKPOINT_INTERVAL);
    return peers;
}

describe('desync report of the turn manager', () => {
    test('AC-10/11/12: the payload carries tick 90, stopTick 110, the checkpoint parts and the turns up to 105', () => {
        const peers = drifted();
        peers.forEach((peer) => {
            const desync = peer.desyncs[0];
            expect(desync.report).toBeDefined();
            const report = desync.report!;
            expect(report.tick).toBe(90);
            expect(report.stopTick).toBe(110);
            expect(report.gameId).toBe('game-test');
            expect(report.localHash).toBe(desync.localHash);
            expect(report.remoteHash).toBe(desync.remoteHash);
            // The loopback game has no getHashParts: the report says so rather than inventing parts.
            expect(report.checkpointParts).toBeNull();
            const ticks = report.turns.map((turn) => turn.tick);
            expect(ticks[ticks.length - 1]).toBe(105);
            expect(ticks).not.toContain(110);
        });
    });

    test('AC-11: with a game that has getHashParts, the report holds the parts of tick 90', () => {
        const { hub, peers } = makeLoopbackPeers(NAMES, SCHEDULE);
        peers.forEach((peer) => {
            (peer.game as any).getHashParts = () => ({ lastRandom: 0, nextObjectId: peer.game.currentTick, objects: [], players: [], alliances: 0, traits: [] });
        });
        peers[1].game.driftFromTick = 2 * LAN_CHECKPOINT_INTERVAL + 5;
        runLoopback(peers, hub, 10 * LAN_CHECKPOINT_INTERVAL);
        peers.forEach((peer) => {
            // The parts were taken after the update of tick 90, when currentTick was 91.
            expect(peer.desyncs[0].report!.checkpointParts?.nextObjectId).toBe(91);
        });
    });

    test('AC-13: in sync, at most floor((turnTicks + k) / 30) + 1 checkpoints of parts stay retained', () => {
        const { hub, peers } = makeLoopbackPeers(NAMES, SCHEDULE);
        peers.forEach((peer) => {
            (peer.game as any).getHashParts = () => ({ lastRandom: 0, nextObjectId: 0, objects: [], players: [], alliances: 0, traits: [] });
        });
        const bound = Math.floor((SCHEDULE.turnTicks + SCHEDULE.inputDelayTicks) / LAN_CHECKPOINT_INTERVAL) + 1;
        let seen = 0;
        for (let until = 10; until <= 600; until += 10) {
            runLoopback(peers, hub, until);
            peers.forEach((peer) => {
                seen = Math.max(seen, peer.mgr.getRetainedCheckpointCount());
                expect(peer.mgr.getRetainedCheckpointCount()).toBeLessThanOrEqual(bound);
            });
        }
        expect(seen).toBe(bound);
    });
    test('review 2: a report that cannot be built still ends the match with the desync notice', () => {
        const { hub, peers } = makeLoopbackPeers(NAMES, SCHEDULE);
        peers.forEach((peer) => {
            (peer.game as any).debugGetState = () => { throw new Error('boom'); };
        });
        peers[1].game.driftFromTick = 2 * LAN_CHECKPOINT_INTERVAL + 5;
        const error = spyOn(console, 'error').mockImplementation(() => {});
        let logged: string[];
        try {
            runLoopback(peers, hub, 10 * LAN_CHECKPOINT_INTERVAL);
            logged = error.mock.calls.map((call) => String(call[0]));
        } finally {
            error.mockRestore();
        }
        peers.forEach((peer) => {
            expect(peer.desyncs.length).toBe(1);
            expect(peer.desyncs[0].tick).toBe(90);
            expect(peer.desyncs[0].report).toBeUndefined();
        });
        expect(logged.length).toBe(2);
        logged.forEach((line) => expect(line).toMatch(/^\[lan\] could not build the desync report/));
    });
});
