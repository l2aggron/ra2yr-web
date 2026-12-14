import { TriggerCondition } from "@/game/trigger/TriggerCondition";
import { bridgeStrip, destroyedBridgeSpec } from "@/game/trigger/triggerRaise";
/**
 * Event 31 "Destroyed bridge". In a raise it never reaches this check: a raise of 31 holds it with no test and a raise of
 * any other kind fails it (0x71E940 c:657524, c:657541-657543, c:657772-657776; TriggerManager.ts `walk`, SPEC-TRIG-118).
 * The raise comes from the bridge code (triggerRaise.ts `bridgeRaises`). This check serves the one walk per tick of a
 * tag with the house flag (SPEC-TRIG-90): it stands for that raise and holds when a bridge piece destroyed in the tick
 * has a strip (`bridgeStrip`) that covers one of the event's target cells.
 * The answer is a boolean with no target: the raise carries no object and no cell, so a SemiPersistent fire on this
 * walk detaches nothing (SPEC-TRIG-110).
 * ceiling: the walk tests the event once per tick, however many pieces fell and whichever strip cells hold the tag;
 * retail raises it once per strip cell per piece. Upgrade path: the house lists of row 1.4b-2c.
 */
export class DestroyedBridgeCondition extends TriggerCondition {
    check(context: any, events: any[]): boolean {
        for (const event of events) {
            const spec = destroyedBridgeSpec(event);
            if (spec === undefined) {
                continue;
            }
            for (const { x, y } of bridgeStrip(spec)) {
                const cell = context.map.tiles.getByMapCoords(x, y);
                if (cell !== undefined && this.targets.includes(cell)) {
                    return true;
                }
            }
        }
        return false;
    }
}
