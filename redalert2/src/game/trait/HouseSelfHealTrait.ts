import { ObjectType } from '@/engine/type/ObjectType';
import { NotifyTick } from './interface/NotifyTick';

/**
 * The Tech Hospital / Tech Machine Shop heal, retail TechnoClass::Update
 * @0x6F9E50 (the branch below ShouldSelfHealOneStep). It is house-wide and
 * entirely separate from SelfHealing= / the veteran SELF_HEAL ability, which
 * SelfHealingTrait implements per object:
 *
 *   every SelfHealInfantryFrames frames each owned infantry gains
 *     min(SelfHealInfantryAmount x house.InfantrySelfHeal, missing HP)
 *   every SelfHealUnitFrames frames each owned vehicle gains
 *     min(SelfHealUnitAmount x house.UnitsSelfHeal, missing HP)
 *
 * Organic=yes moves a vehicle onto the infantry (hospital) track; buildings and
 * aircraft take neither branch; an object at 0 HP is skipped. Retail keeps the
 * two house counters in HouseClass+0x164/+0x168, summed by
 * BuildingClass::SetOwningHouse @0x448260 as buildings are built, captured,
 * sold or destroyed. Here they are summed off the owner's live building list
 * instead -- the same number, with no cache to keep in sync with ownership.
 */
export class HouseSelfHealTrait {
    [NotifyTick.onTick](game: any): void {
        const general = game.rules.general;
        const frame = game.currentTick;
        // A cadence of 0 or less never fires (retail's idiv would fault on 0).
        const healInfantry = general.selfHealInfantryFrames > 0 && frame % general.selfHealInfantryFrames === 0;
        const healUnits = general.selfHealUnitFrames > 0 && frame % general.selfHealUnitFrames === 0;
        if (!healInfantry && !healUnits) {
            return;
        }
        // Every house, no combatant filter: retail runs the step per object from
        // its owner house (TechnoClass::Update @0x6F9E50), civilians included.
        for (const player of game.getAllPlayers()) {
            const infantryStep = healInfantry
                ? general.selfHealInfantryAmount * this.countGain(player, 'infantryGainSelfHeal')
                : 0;
            const unitStep = healUnits
                ? general.selfHealUnitAmount * this.countGain(player, 'unitsGainSelfHeal')
                : 0;
            if (!infantryStep && !unitStep) {
                continue;
            }
            for (const object of player.getOwnedObjects()) {
                const step = this.stepFor(object, infantryStep, unitStep);
                // healBy clamps at max hit points, which is retail's
                // min(step, Strength - Health).
                if (step > 0) {
                    object.healthTrait.healBy(step, object, game);
                }
            }
        }
    }

    /** The house counter: the sum of the key over every building the house owns. */
    private countGain(player: any, key: 'infantryGainSelfHeal' | 'unitsGainSelfHeal'): number {
        let total = 0;
        for (const building of player.getOwnedObjectsByType(ObjectType.Building)) {
            if (building.isSpawned && !building.isDestroyed) {
                total += building.rules[key];
            }
        }
        return total;
    }

    private stepFor(object: any, infantryStep: number, unitStep: number): number {
        if (!object.isSpawned || object.isDestroyed || object.isCrashing) {
            return 0;
        }
        if (object.healthTrait.getHitPoints() === 0) {
            return 0;
        }
        if (object.isInfantry()) {
            return infantryStep;
        }
        if (object.isVehicle()) {
            return object.rules.organic ? infantryStep : unitStep;
        }
        return 0;
    }
}
