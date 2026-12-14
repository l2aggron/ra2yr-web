import { GameSpeed } from './GameSpeed';
import { fnv32a } from '@/util/math';
export class CountdownTimer {
    private ticks: number = 0;
    private running: boolean = false;
    /** The label the Timer Text action sets. Only the HUD reads it, so the hash leaves it out. */
    public text?: string;
    getSeconds(): number {
        return Math.floor(this.ticks / GameSpeed.BASE_TICKS_PER_SECOND);
    }
    setSeconds(seconds: number): void {
        this.ticks = Math.max(0, Math.floor(GameSpeed.BASE_TICKS_PER_SECOND * seconds));
    }
    addSeconds(seconds: number): void {
        this.ticks = Math.max(0, this.ticks + Math.floor(GameSpeed.BASE_TICKS_PER_SECOND * seconds));
    }
    start(): void {
        this.running = true;
    }
    stop(): void {
        this.running = false;
    }
    isRunning(): boolean {
        return this.running;
    }
    /** SPEC-NET-HASHCOV-8, in debugGetState key order. `ticks` is an integer: every write floors it. */
    getHash(): number {
        return fnv32a([this.ticks, this.running ? 1 : 0]);
    }
    debugGetState(): { ticks: number; running: boolean } {
        return { ticks: this.ticks, running: this.running };
    }
    /**
     * True while the timer runs with no time left: the test of event 14 (HasOccured 0x71E940
     * c:657398-657408) and of the logic loop (0x55AFB0 c:291319-291332), which read the retail timer
     * {start Scenario+0x11E8, duration +0x11F0} as `start != -1 && Frame - start >= duration`. The port
     * counts ticks down, so a timer set to S seconds before the update of tick F is expired in the
     * update of tick F + 15 * S, the frame `start + duration` of retail (SPEC-TRIG-96).
     */
    isExpired(): boolean {
        return this.running && this.ticks === 0;
    }
    /** The stop at the end of the logic loop (0x55AFB0 c:291343-291364): an expired timer stops, at 0. */
    stopIfExpired(): void {
        if (this.isExpired()) {
            this.running = false;
        }
    }
    /**
     * One tick of a running timer. It does not stop at 0: the trigger update that follows reads the
     * expired timer and stops it (`TriggerManager.update`).
     * ceiling: `_game` is unused; Game.update still passes itself (Game.ts:996, outside row 1.4b-2a's
     * zone). Upgrade path: drop the parameter together with that argument.
     */
    update(_game?: unknown): void {
        if (this.running && this.ticks > 0) {
            this.ticks--;
        }
    }
}
