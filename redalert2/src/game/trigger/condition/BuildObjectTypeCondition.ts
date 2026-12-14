import { TriggerCondition } from "@/game/trigger/TriggerCondition";
/**
 * Events 19 "Build building type", 20 "Build unit type", 21 "Build infantry type" and 22 "Build aircraft type":
 * HasOccured 0x71E940 (c:657680-657699) holds while the last-built type index of the trigger's own house, for the
 * event's category (+620 building, +628 unit, +624 infantry, +632 aircraft), equals the value, a level read at every
 * walk (SPEC-TRIG-120). The index is `Player.getJustBuilt`: -1 at house creation, written by a factory completion
 * (JustBuilt 0x4FB6B0) and by a building capture after map load (0x44D5D0); a map line, a reinforcement or another
 * spawn writes nothing. With no trigger house the walk goes to the last step, which holds (c:657740-657776,
 * SPEC-TRIG-26).
 * ceiling: the callers of 0x4FB6B0 (0x4FB0E0, 0x4500F0; game-end interaction row 45) are not read for which completions they
 * cover; the port writes the index in Player.addUnitsBuilt (a factory completion, a building placement), so a
 * Cloning Vats clone and an MCV deploy write nothing. Upgrade path: read both callers and write the index there.
 * Its tag has the house flag (0x71F680), so the house pass raises it every 8th frame (SPEC-TRIG-99); 19-22 are latch
 * kinds, and on a trigger with a house the event sets the persistent flag, so a holding walk latches it
 * (c:664632-664633, SPEC-TRIG-16).
 */
export class BuildObjectTypeCondition extends TriggerCondition {
    private objectType: any;
    private objectIndex: number;
    constructor(event: any, trigger: any, objectType: any) {
        super(event, trigger);
        this.objectType = objectType;
        this.objectIndex = Number(event.params[1]);
    }
    check(_context: any, _events: any[]): boolean {
        if (!this.player) {
            return true;
        }
        return this.justBuilt() === this.objectIndex;
    }
    /** The trigger house's last-built index of the event's category; -1 with no house, as before any completion. */
    private justBuilt(): number {
        return this.player ? this.player.getJustBuilt(this.objectType) : -1;
    }
    /**
     * SPEC-NET-HASHCOV-8: the last-built index the event reads. Player.getHash leaves it out, so the condition folds
     * it (1.4b-2c-1 AC-19).
     */
    getHashFields(out: number[]): void {
        out.push(this.justBuilt());
    }
    debugGetFields(): Record<string, unknown> {
        return { justBuilt: this.justBuilt() };
    }
}
