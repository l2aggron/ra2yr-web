import { Task } from "./Task";
export class WaitTicksTask extends Task {
    private ticks: number;
    constructor(ticks: number) {
        super();
        this.ticks = ticks;
    }
    get ticksLeft(): number {
        return Math.max(0, this.ticks);
    }
    onTick(): boolean {
        return this.isCancelling() || !(this.ticks-- > 0);
    }
}
