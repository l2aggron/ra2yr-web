import { isRetailAiHouse } from './isRetailAiHouse';
import { superWeaponTarget } from './superWeaponTarget';
import type { Game } from '../Game';
import type { Player } from '../Player';
import type { SuperWeapon } from '../SuperWeapon';
import { SuperWeaponsTrait } from '../trait/SuperWeaponsTrait';
import { SuperWeaponType as SW } from '../type/SuperWeaponType';

/** 0x5098F0, called after enemy selection on the existing house AI timer. */
export function fireSuperWeapons(house: Player, game: Game): void {
    if (!isRetailAiHouse(house, game) || !house.superWeaponsTrait || house.isInPlayerControl || house.customBotId !== undefined
        || (game.isCampaign && house.iq < game.rules.iq.superWeapons)) return;
    const effects = game.traits.get(SuperWeaponsTrait);
    const weapons: SuperWeapon[] = house.superWeaponsTrait.getAll();
    weapons.sort((a, b) => a.rules.index - b.rules.index);
    for (const weapon of weapons) {
        if (!weapon.canFire()) continue;
        const type = weapon.rules.type;
        switch (type) {
            case SW.PsychicDominator:
            case SW.LightningStorm:
                if (!house.enemyHouse || effects.hasActiveEffect(type)) continue;
                break;
            case SW.MultiMissile:
                if (!house.enemyHouse) continue;
                break;
            case SW.GeneticConverter:
            case SW.ForceShield:
            case SW.ParaDrop:
            case SW.AmerParaDrop:
            case SW.PsychicReveal:
            case SW.SpyPlane:
                break;
            default:
                continue;
        }
        const target = superWeaponTarget(game, house, type);
        if (target) effects.activateSuperWeapon(type, house, game, target, undefined);
    }
}
