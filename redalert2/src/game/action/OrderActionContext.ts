import { UnitSelectionLite } from '../gameobject/selection/UnitSelectionLite';
export class OrderActionContext {
    private unitSelectionByPlayer: Map<number, UnitSelectionLite>;
    /** A campaign game: the selections take `PlayerControl=yes` houses as the issuer's own (controlsHouse). */
    constructor(private readonly isCampaign: boolean = false) {
        this.unitSelectionByPlayer = new Map();
    }
    getOrCreateSelection(playerId: number): UnitSelectionLite {
        let selection = this.unitSelectionByPlayer.get(playerId);
        if (!selection) {
            selection = new UnitSelectionLite(playerId, this.isCampaign);
            this.unitSelectionByPlayer.set(playerId, selection);
        }
        return selection;
    }
}
