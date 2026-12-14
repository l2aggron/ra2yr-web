import { describe, expect, test } from 'bun:test';
import { GameStatus } from '@/game/Game';
import { LAN_TURN_TICKS, LanTurnSchedule } from '@/network/lan/LanTurnSchedule';
import { makeLoopbackPeers, runLoopback } from '@/test/support/lanLoopback';

// Task end-flag-rng-divergence (queue row 8.2c-5), SPEC-NET-HASHCOV-10. Retail keeps the savour
// timer on the local player's house (Flag_To_Lose 0x4FCBD0, house+664/+672, c:213775-213777;
// AcceptDefeat flags only HouseClass_Player, c:213335-213387), so each peer ends on its own tick.
// A winner that is flagged to lose later ends later than the loser. The loser's end draws from the
// game RNG (finalizeScores); that draw must never reach a checkpoint another peer compares.

const NAMES: Record<string, string> = { pa: 'alice', pb: 'bob' };
const SCHEDULE: LanTurnSchedule = { turnTicks: LAN_TURN_TICKS, inputDelayTicks: 15 };

describe('a peer that ends first and draws at its end tick', () => {
    // 300 is a checkpoint tick (interval 30); the others put the end between boundaries and checkpoints.
    for (const loserEnd of [290, 295, 300, 305]) {
        test(`AC-1/AC-2: loser ends at ${loserEnd}, the re-flagged winner at 600: no desync, no checkpoint at or after the end`, () => {
            const { hub, peers } = makeLoopbackPeers(NAMES, SCHEDULE, true);
            const [winner, loser] = peers;
            winner.game.endAtTick = 600;
            loser.game.endAtTick = loserEnd;
            // The end draw of finalizeScores: the loser's state differs from its end tick on.
            loser.game.driftFromTick = loserEnd;
            runLoopback(peers, hub, 800);

            expect(winner.desyncs).toEqual([]);
            expect(loser.desyncs).toEqual([]);
            expect(loser.game.status).toBe(GameStatus.Ended);
            const loserCheckpointTicks = hub.sent
                .filter((m) => m.from === 'pb' && m.payload.type === 'lan-game-turn' && m.payload.checkpoint)
                .map((m) => m.payload.checkpoint.tick);
            expect(loserCheckpointTicks.length).toBeGreaterThan(0);
            expect(Math.max(...loserCheckpointTicks)).toBeLessThan(loserEnd);
            // The winner has no turn of the loser past the loser's last boundary and waits in lag;
            // the loser's leave on its game end drops it there (SPEC-NET-LEAVE-2).
            expect(winner.game.status).toBe(GameStatus.Started);
            expect(winner.lagChanges[winner.lagChanges.length - 1].lag).toBe(true);
        });
    }
});
