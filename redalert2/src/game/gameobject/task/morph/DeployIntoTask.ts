import { Mission } from "@/game/type/Mission";
import { MorphIntoTask } from "@/game/gameobject/task/morph/MorphIntoTask";
import { MoveTask } from "@/game/gameobject/task/move/MoveTask";
import { ObjectType } from "@/engine/type/ObjectType";
import { findDeployableCell } from "@/game/gameobject/unit/findDeployableCell";
export class DeployIntoTask extends MorphIntoTask {
    /** Retail Unload: a deploy runs under it. */
    getMission(): Mission {
        return Mission.Unload;
    }
    static readonly MAX_PLACEMENT_ATTEMPTS = 3;
    private placementRadius: number;
    private placementAttempts = 0;
    /**
     * `placementRadius` > 0 makes the deploy resilient: if the cell under the
     * unit will not hold the building, it steps to the nearest one that will
     * instead of dropping the order. Yuri's slave miner needs it — it is sent
     * to ore, and an ore cell can never host a building — and a cell that was
     * free when the order was given may be taken by the time the miner arrives.
     * Left at 0 (the default) the deploy behaves as it always did: it either
     * fits where it stands or gives up, which is what an MCV does.
     */
    constructor(game: any, placementRadius: number = 0) {
        super(game);
        this.placementRadius = placementRadius;
    }
    /** True for a deploy that looks for its own cell: a slave miner's relocation. */
    get searchesPlacement(): boolean {
        return this.placementRadius > 0;
    }
    onStart(unit: any): void {
        const deploysInto = unit.rules.deploysInto;
        if (!deploysInto) {
            throw new Error(`Object type "${unit.name}" doesn't deploy into anything`);
        }
        this.morphInto = this.game.rules.getObject(deploysInto, ObjectType.Building);
        super.onStart(unit);
    }
    onTick(unit: any): boolean {
        if (this.isCancelling()) {
            return true;
        }
        if (this.placementRadius > 0) {
            const cell = findDeployableCell(this.game, unit, unit.rules.deploysInto, unit.tile, this.placementRadius);
            if (cell !== unit.tile) {
                if (!cell || ++this.placementAttempts > DeployIntoTask.MAX_PLACEMENT_ATTEMPTS) {
                    return true;
                }
                this.children.push(new MoveTask(this.game, cell, false));
                return false;
            }
        }
        return super.onTick(unit);
    }
}
