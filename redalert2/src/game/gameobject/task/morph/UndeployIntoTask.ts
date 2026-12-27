import { Mission } from "@/game/type/Mission";
import { MorphIntoTask } from "@/game/gameobject/task/morph/MorphIntoTask";
import { ObjectType } from "@/engine/type/ObjectType";
export class UndeployIntoTask extends MorphIntoTask {
    /** `toOre`: the order named an ore cell. The move behind it parks beside the ore, not on it. */
    constructor(game: any, toOre = false) {
        super(game);
        this.toOre = toOre;
    }
    /** Retail Unload: an undeploy runs under it. */
    getMission(): Mission {
        return Mission.Unload;
    }
    onStart(unit: any): void {
        const undeploysInto = unit.rules.undeploysInto;
        if (!undeploysInto) {
            throw new Error(`Object type "${unit.name}" doesn't undeploy into anything`);
        }
        this.morphInto = this.game.rules.getObject(undeploysInto, ObjectType.Vehicle);
        super.onStart(unit);
    }
}
