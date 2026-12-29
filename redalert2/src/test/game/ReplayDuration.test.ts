import { describe, expect, test } from 'bun:test';
import { replayDurationSeconds } from '@/game/GameSpeed';

describe('replay-list-length', () => {
    test('the length follows the speed of the match', () => {
        // 60, 45, 30 and 10 ticks per second at speeds 6, 5, 4 and 0.
        expect([6, 5, 4, 0].map(speed => replayDurationSeconds(3600, speed))).toEqual([60, 80, 120, 360]);
    });
});
