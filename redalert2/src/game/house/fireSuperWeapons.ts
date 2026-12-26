import type { Game } from '../Game';
import type { Player } from '../Player';
import { SuperWeaponStatus, type SuperWeapon } from '../SuperWeapon';
import { SuperWeaponsTrait } from '../trait/SuperWeaponsTrait';
import { SuperWeaponType as SW } from '../type/SuperWeaponType';

/** 0x5098F0, called after enemy selection on the existing house AI timer. */
export function fireSuperWeapons(house: Player, game: Game): void {
    const target = house.superWeaponsTrait?.superWeaponTarget;
    // ceiling: automatic target selection and Force Shield belong to row 3.2e.
    if (!target || house.isInPlayerControl || house.customBotId !== undefined
        || house.iq < game.rules.iq.superWeapons) return;
    const effects = game.traits.get(SuperWeaponsTrait);
    const weapons: SuperWeapon[] = house.superWeaponsTrait.getAll();
    weapons.sort((a, b) => a.rules.index - b.rules.index);
    for (const weapon of weapons) {
        if (weapon.status !== SuperWeaponStatus.Ready) continue;
        const type = weapon.rules.type;
        switch (type) {
            case SW.LightningStorm:
                if (!house.enemyHouse || effects.hasActiveEffect(type)) continue;
                break;
            case SW.MultiMissile:
                if (!house.enemyHouse) continue;
                break;
            case SW.ParaDrop:
            case SW.AmerParaDrop:
            case SW.PsychicReveal:
            case SW.SpyPlane:
                break;
            default:
                // Given cells skip both Mutator and Dominator (asm:471423-427,471630-635).
                continue;
        }
        effects.activateSuperWeapon(type, house, game, target, undefined);
    }
}
