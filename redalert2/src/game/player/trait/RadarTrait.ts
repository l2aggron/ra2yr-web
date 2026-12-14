import { fnv32a } from '@/util/math';
export class RadarTrait {
    private disabled: boolean;
    private activeEvents: any[];
    constructor() {
        this.disabled = true;
        this.activeEvents = [];
    }
    isDisabled(): boolean {
        return this.disabled;
    }
    setDisabled(value: boolean): void {
        this.disabled = value;
    }
    /** SPEC-NET-HASHCOV-6, in debugGetState key order. An event goes in as startTick, tile rx, ry and type. */
    getHash(): number {
        const out = [this.disabled ? 1 : 0, this.activeEvents.length];
        for (const event of this.activeEvents) {
            out.push(event.startTick, event.tile?.rx ?? -1, event.tile?.ry ?? -1, event.type);
        }
        return fnv32a(out);
    }
    debugGetState(): { disabled: boolean; activeEvents: number[][] } {
        return {
            disabled: this.disabled,
            activeEvents: this.activeEvents.map((event) => [event.startTick, event.tile?.rx ?? -1, event.tile?.ry ?? -1, event.type]),
        };
    }
}
