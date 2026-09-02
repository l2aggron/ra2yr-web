import { Order } from "./Order";
import { OrderType } from "./OrderType";
import { PointerType } from "@/engine/type/PointerType";
import { GatherOreTask } from "@/game/gameobject/task/harvester/GatherOreTask";
import { DeployIntoTask } from "@/game/gameobject/task/morph/DeployIntoTask";
import { MoveTask } from "@/game/gameobject/task/move/MoveTask";
import { OrderFeedbackType } from "./OrderFeedbackType";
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
        if (!this.target) {
            return false;
        }
        const sourceObject = this.sourceObject;
        // Yuri's slave miner ([SMIN]) carries no Harvester=yes: it never mines
        // itself, it deploys on the patch and its slaves do the digging. Retail
        // still gives it a real harvest order ([SMIN] VoiceHarvest).
        const canWorkOre = sourceObject.harvesterTrait ||
            (sourceObject.rules.enslaves && sourceObject.rules.deploysInto);
        return (!(!sourceObject.isVehicle() ||
            !canWorkOre ||
            sourceObject.moveTrait.isDisabled() ||
            this.game.mapShroudTrait
                .getPlayerShroud(sourceObject.owner)
                ?.isShrouded(this.target.tile, this.target.obj?.tileElevation)) && this.target.isOre);
    }
    isAllowed(): boolean {
        return true;
    }
    process(): (GatherOreTask | MoveTask | DeployIntoTask)[] {
        if (!this.sourceObject.harvesterTrait) {
            return [
                new MoveTask(this.game, this.target.tile, false),
                new DeployIntoTask(this.game),
            ];
        }
        return [new GatherOreTask(this.game, this.target.tile, true)];
    }
}
