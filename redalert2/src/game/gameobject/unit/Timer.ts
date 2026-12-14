import { fnv32a, pushHashDouble } from '@/util/math';
export class Timer {
    private activeTicks: number = 0;
    private activeFor?: number;
    private activeSince?: number;
    constructor() {
        this.activeTicks = 0;
    }
    isActive(): boolean {
        return this.activeTicks > 0;
    }
    setActiveFor(ticks: number, timestamp?: number): void {
        this.activeTicks = ticks;
        this.activeFor = ticks;
        this.activeSince = timestamp;
    }
    reset(): void {
        this.activeTicks = 0;
        this.activeSince = undefined;
        this.activeFor = undefined;
    }
    getTicksLeft(): number {
        return this.activeTicks;
    }
    getInitialTicks(): number {
        return this.activeFor ?? 0;
    }
    tick(timestamp: number): boolean {
        if (this.activeTicks <= 0) {
            return false;
        }
        this.activeTicks--;
        if (this.activeTicks <= 0 ||
            (this.activeSince !== undefined &&
                timestamp - this.activeSince > this.activeFor!)) {
            this.reset();
            return true;
        }
        return false;
    }
    /**
     * The timer's share of a trait hash (SPEC-NET-HASHCOV-6), in debugGetState key order.
     * A duration can come from a rules key in seconds or minutes, so the two tick counts go
     * in as doubles; activeSince is a tick.
     */
    getHash(): number {
        const out: number[] = [];
        pushHashDouble(out, this.activeTicks);
        pushHashDouble(out, this.activeFor);
        out.push(this.activeSince ?? -1);
        return fnv32a(out);
    }
    debugGetState(): { activeTicks: number; activeFor: number | null; activeSince: number } {
        return { activeTicks: this.activeTicks, activeFor: this.activeFor ?? null, activeSince: this.activeSince ?? -1 };
    }
}
