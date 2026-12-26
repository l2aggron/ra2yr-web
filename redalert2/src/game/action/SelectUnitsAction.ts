import { Action } from './Action';
import { ActionType } from './ActionType';
import { DataStream } from '@/data/DataStream';
import { OrderUnitsAction, ORDER_UNIT_LIMIT } from './OrderUnitsAction';
import { OrderActionContext } from './OrderActionContext';
import { GameObject } from '../gameobject/GameObject';
import { controlsHouse } from '../playerControl';
export class SelectUnitsAction extends Action {
    private _unitIds: number[] = [];
    private orderActionContext: OrderActionContext;
    private game: any;
    constructor(game: any, orderActionContext: OrderActionContext) {
        super(ActionType.SelectUnits);
        this.game = game;
        this.orderActionContext = orderActionContext;
    }
    get unitIds(): number[] {
        return this._unitIds;
    }
    set unitIds(value: number[]) {
        this._unitIds = value.slice(0, ORDER_UNIT_LIMIT);
    }
    unserialize(data: Uint8Array): void {
        const stream = new DataStream(data);
        this.unitIds = new Array(data.byteLength / 4);
        for (let i = 0; i < data.byteLength / 4; i++) {
            this.unitIds[i] = stream.readUint32();
        }
    }
    serialize(): Uint8Array {
        const stream = new DataStream(4 * this.unitIds.length);
        stream.dynamicSize = false;
        for (const id of this.unitIds) {
            stream.writeUint32(id);
        }
        return stream.toUint8Array();
    }
    print(): string {
        return `Select unit(s) [${this.unitIds.join(',')}]`;
    }
    process(): void {
        const player = this.player;
        // Compare the transmitted ids before the ownership filter. A neutral
        // object may carry event 33 even though it cannot receive orders.
        const seen = new Set<number>(player.previousSelection);
        player.previousSelection = [...this.unitIds];
        for (const id of this.unitIds) {
            if (!seen.has(id) && this.game.triggers && this.game.world.hasObjectId(id)) {
                seen.add(id);
                const object = this.game.getObjectById(id);
                if (object?.isTechno()) this.game.triggers.raiseSelected(object);
            }
        }
        const units: GameObject[] = [];
        // The issuer's own houses: itself, and in a campaign every
        // `PlayerControl=yes` house (0x5F4520 c:418088-418095, controlsHouse).
        const houses = this.game.isCampaign
            ? this.game.getAllPlayers().filter((house: any) => controlsHouse(player, house, true))
            : [player];
        for (const id of this.unitIds) {
            for (const house of houses) {
                const unit = house.getOwnedObjectById(id);
                if (unit) {
                    units.push(unit);
                    break;
                }
            }
        }
        this.orderActionContext.getOrCreateSelection(player).update(units);
    }
}
