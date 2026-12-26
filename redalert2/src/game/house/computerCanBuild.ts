import { productionTechLevel } from '@/game/player/production/Production';
import type { Player } from "@/game/Player";
import type { TechnoRules } from "@/game/rules/TechnoRules";

/** 0x4F7870(type, 0, 0). The choosers accept both 1 and -1. */
export function computerCanBuild(house: Player, type: TechnoRules): boolean {
    for (const building of house.buildings) {
        if (type.prerequisiteOverride?.includes(building.name)
            || (building as { secretProduction?: TechnoRules }).secretProduction === type) {
            return type.buildLimit > 0 || -type.buildLimit > house.getLimitedUnitsBuilt(type.name);
        }
    }
    // ceiling: trace the house masks (+0x2C4..+0x2D0) that widen RequiredHouses.
    const production = house.production!;
    const level = productionTechLevel(production, type);
    return level !== -1 && production.meetsStolenTech(type)
        && type.isAvailableTo(house.country!) && level <= production.maxTechLevel;
}
