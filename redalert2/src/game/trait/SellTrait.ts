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
    sell(target: any, allowZeroRefund = false): void {
        if (!target.isBuilding() || !target.rules.unsellable) {
            let refundValue = this.computeRefundValue(target);
            if (refundValue || allowZeroRefund) {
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
                        .unplace(target, refundValue);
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
     * HouseClass::CalculateCostMultipliers), truncated. Sim-side callers
     * (queue charge, purchaseValue at spawn) and the sidebar must all go
     * through here so the shown price is the charged price.
     *
     * Retail TechnoTypeClass::GetCost(house) @0x711F00 ends in Math::RoundToInt
     * @0x7C5F00, the CRT _ftol running with control word 0xE7F (round toward
     * zero), so 1750 x 0.75 = 1312.5 costs 1312, not 1313.
     */
    computePurchaseValue(rules: any, player: any): number {
        const multiplier = this.computeCostMultiplier(rules, player);
        return multiplier === 1 ? rules.cost : Math.floor(rules.cost * multiplier);
    }
    /**
     * The plant product, in the retail evaluation order: HouseClass +0x5390..
     * holds one float32 per category, so every plant rounds the running product
     * back to single precision. Neither the plant's power state nor its buildup
     * enters: retail recomputes the five multipliers only in BuildingClass::Unlimbo
     * and HouseClass::UnRegister.
     */
    computeCostMultiplier(rules: any, player: any): number {
        if (!player?.getOwnedObjectsByType) {
            return 1;
        }
        const bonusKey = this.costBonusKeyFor(rules);
        let multiplier = 1;
        for (const building of player.getOwnedObjectsByType(ObjectType.Building)) {
            if (building.rules.factoryPlant) {
                // fround twice: the bonus itself lives in a float32 type field
                // (BuildingType +0x16D0..) and the product in a float32 house field.
                multiplier = Math.fround(multiplier * Math.fround(building.rules[bonusKey]));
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
