import { expect, test } from 'bun:test';
import { TurnTask } from '@/game/gameobject/task/TurnTask';

const degree = 360 / 256;
const target = 128 * degree;
for (const [distance, ticks] of [[128, 25], [96, 19], [64, 12], [32, 6], [3, 0], [0, 0]]) {
    for (const sign of [1, -1]) {
        test(`turn ROT 5 through ${sign * distance} takes ${ticks} ticks after Set`, () => {
            const unit = { direction: (target - sign * distance * degree + 360) % 360, spinVelocity: 1, rules: { rot: 5 * degree } };
            const turn = new TurnTask(target);
            const diff = (distance === 128 ? 1 : sign) * distance * 256;
            for (let k = 0; k < ticks; k++) {
                const previous = unit.direction;
                expect(turn.onTick(unit)).toBe(false);
                expect(unit.direction).toBe(target - (ticks - k) * Math.trunc(diff / ticks) * 360 / 65536);
                expect(unit.spinVelocity).toBe(unit.direction - previous);
            }
            expect(turn.onTick(unit)).toBe(true);
            expect(unit.direction).toBe(target);
            expect(unit.spinVelocity).toBe(0);
            const next = new TurnTask(target + degree);
            expect(next.onTick(unit)).toBe(true);
            expect(unit.direction).toBe(target + degree);
        });
    }
}
