import { Task } from "./Task";

interface TaskAction {
    run(unit: any): void;
}

export class CallbackTask extends Task {
    // Non-game callers can still provide a callback. Campaign tasks use data only.
    constructor(private readonly action: TaskAction | ((unit: any) => void)) {
        super();
    }

    static from(action: TaskAction): CallbackTask {
        return new this(action);
    }

    onTick(unit: any): boolean {
        if (typeof this.action === 'function') this.action(unit);
        else this.action.run(unit);
        return true;
    }
}
