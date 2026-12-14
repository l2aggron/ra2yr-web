export class TriggerCondition {
    [key: string]: any;
    public event: any;
    public trigger: any;
    public blocking: boolean;
    public targets: any[];
    public player?: any;
    constructor(event: any, trigger: any) {
        this.event = event;
        this.trigger = trigger;
        this.blocking = false;
        this.targets = [];
    }
    /**
     * Setup, once, when the trigger instance is made. `house` is the trigger's own house
     * (triggerHouse.ts, SPEC-TRIG-62), undefined when `House=` names no HouseType or no house has it.
     * A condition that reads a house from its value resolves it here from `game.getAllPlayers()`.
     */
    init(_game: any, house?: any): void {
        this.player = house;
    }
    setTargets(targets: any[]): void {
        this.targets = targets;
    }
    reset(): void { }
    /**
     * Appends the hash terms of the fields the condition writes while the game runs (outside the
     * constructor and `init`), in the key order of `debugGetFields` (SPEC-NET-HASHCOV-8). A
     * condition with such a field overrides both; the coverage scan in HashCoverage.test.ts fails
     * a class that writes one with no override of its own. The base folds none.
     */
    getHashFields(_out: number[]): void { }
    /** The fields `getHashFields` folds, as JSON values, in the same key order. */
    debugGetFields(): Record<string, unknown> {
        return {};
    }
    getDebugName(): string {
        return `${this.event.triggerId}[${this.event.eventIndex}] (${this.trigger.name}).`;
    }
}
