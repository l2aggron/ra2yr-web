import { ObjectSellEvent } from '../event/ObjectSellEvent';
import { ObjectType } from '@/engine/type/ObjectType';
import { BuildCat } from '../rules/TechnoRules';
import { NotifySell } from '../gameobject/trait/interface/NotifySell';
export class SellTrait {
    private game: any;
    private generalRules: any;
    constructor(game: any, generalRules: any) {
        this.game = game;
        this.generalRules = generalRules;
    }
    sell(target: any): void {
        if (!target.isBuilding() || !target.rules.unsellable) {
            let refundValue = this.computeRefundValue(target);
            if (refundValue) {
                if (target.rules.wall) {
                    refundValue = 0;
                }
                target.traits
                    .filter(NotifySell)
                    .forEach((trait: any) => {
                    trait[NotifySell.onSell](target, this.game);
                });
                if (target.isBuilding()) {
                    this.game
                        .getConstructionWorker(target.owner)
                        .unplace(target, () => this.afterObjectUnspawned(target, refundValue));
                }
                else {
                    this.game.unspawnObject(target);
                    this.afterObjectUnspawned(target, refundValue);
                }
            }
        }
    }
    private afterObjectUnspawned(target: any, refundValue: number): void {
        target.owner.credits += refundValue;
        this.game.events.dispatch(new ObjectSellEvent(target));
        target.dispose();
    }
    private computeRefundValue(target: any): number {
        let refundValue = 0;
        if (target.rules.soylent > 0) {
            refundValue = target.rules.soylent;
        }
        else if (target.rules.cost) {
            refundValue = target.purchaseValue;
            if (!target.owner.isAi) {
                refundValue = Math.floor(refundValue * this.generalRules.refundPercent);
            }
        }
        return refundValue;
    }
    /**
     * Price the player pays for `rules` right now: Cost times the product of the
     * owner's FactoryPlant bonuses for the rules' category (retail
     * HouseClass::CalculateCostMultipliers), rounded half up. Sim-side callers
     * (queue charge, purchaseValue at spawn) and the sidebar must all go
     * through here so the shown price is the charged price.
     */
    computePurchaseValue(rules: any, player: any): number {
        const multiplier = this.computeCostMultiplier(rules, player);
        return multiplier === 1 ? rules.cost : Math.floor(rules.cost * multiplier + 0.5);
    }
    computeCostMultiplier(rules: any, player: any): number {
        if (!player?.getOwnedObjectsByType) {
            return 1;
        }
        const bonusKey = this.costBonusKeyFor(rules);
        let multiplier = 1;
        for (const building of player.getOwnedObjectsByType(ObjectType.Building)) {
            if (building.rules.factoryPlant) {
                multiplier *= building.rules[bonusKey];
            }
        }
        return multiplier;
    }
    private costBonusKeyFor(rules: any): string {
        switch (rules.type) {
            case ObjectType.Infantry:
                return "infantryCostBonus";
            case ObjectType.Vehicle:
                return "unitsCostBonus";
            case ObjectType.Aircraft:
                return "aircraftCostBonus";
            case ObjectType.Building:
                // Defenses are what the sidebar files under the armory tab
                // (Production.getQueueTypeForObject): BuildCat=Combat.
                return rules.buildCat === BuildCat.Combat ? "defensesCostBonus" : "buildingsCostBonus";
            default:
                throw new Error(`No cost bonus category for object type ${ObjectType[rules.type]}`);
        }
    }
    dispose(): void {
        this.game = undefined;
    }
}
