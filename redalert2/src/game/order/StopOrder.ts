import { Order } from "./Order";
import { OrderType } from "./OrderType";
import { PointerType } from "@/engine/type/PointerType";
export class StopOrder extends Order {
    private game: any;
    constructor(game: any) {
        super(OrderType.Stop);
        this.game = game;
    }
    getPointerType(): PointerType {
        return PointerType.NoAction;
    }
    isValid(): boolean {
        return this.sourceObject.isTechno();
    }
    isAllowed(): boolean {
        return true;
    }
    process(): any[] {
        return [];
    }
    onAdd(tasks: any[], isQueued: boolean): boolean {
        const source = this.sourceObject;
        if (source.isBuilding() && source.rallyTrait?.getRallyPoint()) {
            source.unitRepairTrait?.resetRallyPoint(source, this.game);
            source.factoryTrait?.resetRallyPoint(source, this.game);
        }
        return true;
    }
}
