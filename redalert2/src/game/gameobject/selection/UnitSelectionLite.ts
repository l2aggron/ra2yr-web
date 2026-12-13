import { GameObject } from '../GameObject';
import { controlsHouse } from '../../playerControl';
export class UnitSelectionLite {
    private player: any;
    private isCampaign: boolean;
    private selectedUnits: Set<GameObject>;
    constructor(player: any, isCampaign: boolean = false) {
        this.player = player;
        this.isCampaign = isCampaign;
        this.selectedUnits = new Set();
    }
    update(units: GameObject[]): void {
        const enemyUnit = [...units].reverse().find(unit => !controlsHouse(this.player, unit.owner, this.isCampaign));
        if (enemyUnit) {
            units = [enemyUnit];
        }
        this.selectedUnits.clear();
        for (const unit of units) {
            if (unit.rules.selectable) {
                this.selectedUnits.add(unit);
            }
        }
    }
    getSelectedUnits(): GameObject[] {
        return [...this.selectedUnits].filter(unit => !unit.isDestroyed && !unit.isCrashing);
    }
    isSelected(unit: GameObject): boolean {
        return this.selectedUnits.has(unit);
    }
}
