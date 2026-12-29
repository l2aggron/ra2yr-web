export class GameSpeed {
    static BASE_TICKS_PER_SECOND = 15;
    static computeGameSpeed(speed: number): number {
        let ticksPerSecond: number;
        if (speed === 6) {
            ticksPerSecond = 60;
        }
        else if (speed === 5) {
            ticksPerSecond = 45;
        }
        else {
            ticksPerSecond = 60 / (6 - speed);
        }
        return ticksPerSecond / GameSpeed.BASE_TICKS_PER_SECOND;
    }
}

/** Ticks per second of a lobby game speed (0..6), as the match runs it. */
export function ticksPerSecondOfGameSpeed(gameSpeed: number): number {
    return GameSpeed.computeGameSpeed(gameSpeed) * GameSpeed.BASE_TICKS_PER_SECOND;
}

/** How long a match of `endTick` ticks lasted at one speed setting. */
export function replayDurationSeconds(endTick: number, gameSpeed: number): number {
    return Math.floor(endTick / ticksPerSecondOfGameSpeed(gameSpeed));
}
