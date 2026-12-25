import { ObjectType } from "@/engine/type/ObjectType";
// The house tracking rules of retail HouseClass::AddTracking 0x4FF700 and the Active counters (RegisterGain 0x502A80,
// RegisterLoss 0x5025F0), read by the Short Game check (Game.ts) and by the trigger levels (triggerHouse.ts,
// SPEC-TRIG-119). They live apart from Game.ts, which re-exports them, so the trigger code reads them without an import
// cycle (Game.ts -> TriggerManager -> the conditions -> triggerHouse.ts).
/**
 * IsVehicle 0x465D40, the building's vtbl+0x80 (ReSource:
 * `Is1x1AndUndeployable_BuildingMassSelectable`, c:81576-81589): the type has
 * UndeploysInto and a 1x1 foundation. Read by the Short Game rule below and by the under-attack
 * raise of the house list (triggerRaise.ts `underAttackHouse`, SPEC-TRIG-123).
 * ceiling: ObjectArt.foundation parses its string on every read; cache it on
 * the art if a per-tick caller shows up in a profile.
 */
export function isVehicleBuilding(building: any): boolean {
    if (!building.rules.undeploysInto) {
        return false;
    }
    const foundation = building.art.foundation;
    return foundation.width === 1 && foundation.height === 1;
}
/**
 * Short Game building rule, retail HouseClass::AddTracking 0x4FF700: a building
 * type with UndeploysInto counts as a unit, not a building, when the unit has
 * ResourceGatherer=yes (YAREFN -> SMIN) or the foundation is 1x1
 * (BuildingTypeClass::IsVehicle 0x465D40, `isVehicleBuilding`). Insignificant and DontScore never
 * count: AddTracking returns first on type+0x232 and type+0xC9F (SPEC-END-17).
 * Runs every tick (SPEC-END-1). The foundation is read last, only for a
 * building that undeploys into a non-gatherer (a Construction Yard).
 */
export function countsAsShortGameBuilding(building: any, rules: any): boolean {
    if (building.rules.insignificant || building.rules.dontScore) {
        return false;
    }
    const undeploysInto: string = building.rules.undeploysInto;
    if (!undeploysInto) {
        return true;
    }
    if (rules.hasObject(undeploysInto, ObjectType.Vehicle) &&
        rules.getObject(undeploysInto, ObjectType.Vehicle).resourceGatherer) {
        return false;
    }
    return !isVehicleBuilding(building);
}
/**
 * Short Game off asset rule (SPEC-END-3, SPEC-END-16). Retail HouseClass::Update
 * 0x4F8440 sums OwnedBuildings, the Active unit, infantry and aircraft totals and
 * the Active count of [AI] BuildRefinery[2] (c:210601-210610). RegisterGain
 * 0x502A80 and RegisterLoss 0x5025F0 move the Active counters on Unlimbo and
 * Limbo and never test Insignificant, so it does not exclude here. They test
 * DontScore, except the unit gain (c:218352-218367): the port drops a DontScore
 * vehicle, as game-end § Evidence fork 3 decides (no stock vehicle has the key).
 * - A building counts by the Short Game rule, limbo included (OwnedBuildings).
 * - A building of the type BuildRefinery[2] (stock YAREFN) also counts on the map.
 * - A unit, an infantryman or an aircraft counts on the map. The port limbos a
 *   vehicle in a Tank Bunker, but retail keeps it on the map (UpdateBunker
 *   0x458E50 links the pair and calls no Limbo), so limboData.inTankBunker counts.
 * Not modelled: the Technician flag (InfantryClass+0x6D9), see game-end § Forks.
 */
export function countsAsShortGameOffAsset(obj: any, rules: any): boolean {
    if (obj.isBuilding()) {
        // A list shorter than three gives undefined, which no name equals.
        return countsAsShortGameBuilding(obj, rules) ||
            (!obj.rules.dontScore && !obj.limboData && obj.name === rules.ai.buildRefineries[2]);
    }
    return !obj.rules.dontScore && (!obj.limboData || !!obj.limboData.inTankBunker);
}
