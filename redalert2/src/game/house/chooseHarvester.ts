import { isFreedSlave } from '@/game/gameobject/unit/isEnslaved';
import { ObjectType } from "@/engine/type/ObjectType";
import type { Game } from "@/game/Game";
import { productionTechLevel } from '@/game/player/production/Production';
import type { Player } from "@/game/Player";
import type { TechnoRules } from "@/game/rules/TechnoRules";
import { SideType } from "@/game/SideType";
import { isHumanControlled } from "@/game/team/Team";

// The stock [Sides] order differs from the port's SideType enum.
const planningSides = [SideType.GDI, SideType.Nod, SideType.Yuri, SideType.Civilian, SideType.Mutant];

/** FirstBuildableFromArray (0x5051E0, asm:463504-463626). */
export function refinery(game: Game, parent: string, side: SideType, names = game.rules.ai.buildRefineries): TechnoRules | undefined {
    const rules = game.rules;
    for (const name of names) {
        if (!rules.hasObject(name, ObjectType.Building)) continue;
        const type = rules.getObject(name, ObjectType.Building) as TechnoRules;
        if (!type.owner.includes(parent)) continue;
        if (type.requiredHouses.length && !type.requiredHouses.includes(parent)) continue;
        if (type.forbiddenHouses.includes(parent)) continue;
        if (type.aiBasePlanningSide !== undefined && planningSides[type.aiBasePlanningSide] !== side) continue;
        // ceiling: no stock refinery reaches the superweapon filter.
        return type;
    }
}

export function countryHarvester(game: Game, parent: string): TechnoRules | undefined {
    return countryVehicle(game, parent, game.rules.general.harvesterUnit);
}

export function countryVehicle(game: Game, parent: string, names: readonly string[]): TechnoRules | undefined {
    const { rules } = game;
    for (const name of names) {
        if (!rules.hasObject(name, ObjectType.Vehicle)) break;
        const type = rules.getObject(name, ObjectType.Vehicle) as TechnoRules;
        if (type.owner.includes(parent)) {
            return type;
        }
    }
}

/** Vehicle choice before team demand (0x4FEA60, asm:453088-453205). */
export function chooseHarvester(house: Player, game: Game, noOre: boolean): TechnoRules | undefined {
    const { rules } = game;
    const { general } = rules;
    const country = house.country;
    if (!country?.parentCountry) return;
    const parent = rules.findCountryByName(country.parentCountry);
    if (!parent) return;
    const side = Number(country.side);
    const own = countryHarvester(game, parent);
    // Unlimbo/Limbo and ownership transfers change both counters independently.
    let gatherers = 0, destinations = 0;
    for (const obj of house.getOwnedObjects()) {
        const type = (obj as unknown as { rules: TechnoRules }).rules;
        if (isFreedSlave(obj)) continue;
        if (type.resourceGatherer) gatherers++;
        if (type.resourceDestination) destinations++;
    }
    const d = house.difficultyIndex;
    const cap = general.aiSlaveMinerNumber[d] ?? 0;
    if (own) {
        const target = refinery(game, parent, side)
            ? (general.harvestersPerRefinery[d] ?? 0) * destinations : cap;
        if (house.iq < rules.iq.harvester || noOre || isHumanControlled(house, game.isCampaign)) return;
        if (gatherers >= target || (productionTechLevel(house.production!, own) >>> 0) > (house.production!.maxTechLevel >>> 0)) return;
        return own;
    }
    if (gatherers >= cap) return;
    const miner = refinery(game, parent, side)?.undeploysInto;
    if (miner && rules.hasObject(miner, ObjectType.Vehicle)) {
        return rules.getObject(miner, ObjectType.Vehicle) as TechnoRules;
    }
}
