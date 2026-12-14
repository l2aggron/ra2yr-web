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
    init(game: any): void {
        const player = game
            .getAllPlayers()
            .find((p: any) => p.country?.name === this.trigger.houseName);
        if (player) {
            this.player = player;
        }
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
