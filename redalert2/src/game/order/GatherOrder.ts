import { Order } from "./Order";
import { OrderType } from "./OrderType";
import { PointerType } from "@/engine/type/PointerType";
import { GatherOreTask } from "@/game/gameobject/task/harvester/GatherOreTask";
import { DeployIntoTask } from "@/game/gameobject/task/morph/DeployIntoTask";
import { UndeployIntoTask } from "@/game/gameobject/task/morph/UndeployIntoTask";
import { MoveTask } from "@/game/gameobject/task/move/MoveTask";
import { findDeployableCell } from "@/game/gameobject/unit/findDeployableCell";
import { OrderFeedbackType } from "./OrderFeedbackType";
import { Task } from "@/game/gameobject/task/system/Task";
export class GatherOrder extends Order {
    private game: any;
    constructor(game: any) {
        super(OrderType.Gather);
        this.game = game;
        this.targetOptional = false;
        this.feedbackType = OrderFeedbackType.Harvest;
    }
    getPointerType(isMini: boolean): PointerType {
        return isMini ? PointerType.AttackMini : PointerType.AttackNoRange;
    }
    isValid(): boolean {
        if (!this.target?.isOre) {
            return false;
        }
        const sourceObject = this.sourceObject;
        if (this.game.mapShroudTrait
            .getPlayerShroud(sourceObject.owner)
            ?.isShrouded(this.target.tile, this.target.obj?.tileElevation)) {
            return false;
        }
        const rules = sourceObject.rules;
        // Retail asks two questions over an ore cell, and neither mentions
        // Enslaves. UnitClass::MouseOverCell 0x7404B0 gives a vehicle the
        // harvest action for Harvester/Weeder, else for
        // ResourceGatherer + ResourceDestination — which is how [SMIN] gets it
        // without Harvester=yes. BuildingClass::MouseOverCell 0x447540 gives a
        // building the same action for UndeploysInto + ResourceDestination +
        // ResourceGatherer, which is [YAREFN].
        const gathersResources = rules.resourceGatherer && rules.resourceDestination;
        if (sourceObject.isVehicle()) {
            if (sourceObject.moveTrait.isDisabled()) {
                return false;
            }
            // DeploysInto is ours, not retail's: a miner that cannot deploy
            // would queue a task with nothing to morph into.
            return !!(sourceObject.harvesterTrait ||
                (gathersResources && rules.deploysInto));
        }
        return !!(sourceObject.isBuilding() &&
            gathersResources &&
            rules.undeploysInto);
    }
    isAllowed(): boolean {
        return true;
    }
    process(): Task[] {
        const sourceObject = this.sourceObject;
        if (sourceObject.harvesterTrait) {
            return [new GatherOreTask(this.game, this.target.tile, true)];
        }
        // The miner has to end up on a cell that will hold its building, and
        // the clicked cell never is one: it is ore, and an ore overlay makes
        // the cell unbuildable. Park beside the patch instead. With nothing
        // deployable in range, drive at the patch anyway and let the deploy
        // look again on arrival.
        const placementRadius = this.game.rules.general.slaveMinerShortScan;
        const buildingName = sourceObject.isBuilding()
            ? sourceObject.name
            : sourceObject.rules.deploysInto;
        const destination = findDeployableCell(this.game, sourceObject.owner, buildingName, this.target.tile, placementRadius, [sourceObject]) ?? this.target.tile;
        const drive = [
            new MoveTask(this.game, destination, false),
            new DeployIntoTask(this.game, placementRadius),
        ];
        return sourceObject.isBuilding()
            ? [new UndeployIntoTask(this.game), ...drive]
            : drive;
    }
}
