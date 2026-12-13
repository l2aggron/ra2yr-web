import { Action } from './Action';
export class ActionQueue {
    private actions: Action[];
    constructor() {
        this.actions = [];
    }
    push(...actions: Action[]): void {
        this.actions.push(...actions);
    }
    getLast(): Action | undefined {
        return this.actions[this.actions.length - 1];
    }
    dequeueAll(): Action[] {
        const actions = [...this.actions];
        this.actions.length = 0;
        return actions;
    }
    /**
     * Removes and returns the leading actions while `take` accepts them, `taken` being how many
     * it accepted before; the first refused action and all after it stay queued, in order.
     */
    dequeueWhile(take: (action: Action, taken: number) => boolean): Action[] {
        let count = 0;
        while (count < this.actions.length && take(this.actions[count], count)) {
            count++;
        }
        return this.actions.splice(0, count);
    }
    dequeueLast(): Action | undefined {
        return this.actions.pop();
    }
    clear(): void {
        this.actions.length = 0;
    }
}
