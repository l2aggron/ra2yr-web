import { CloakState } from '@/game/gameobject/trait/CloakableTrait';

/** SelectNavalTargeting 0x6F3820 counts both transitions as submerged. */
export function isSubmerged(object: any): boolean {
    return !!object.rules.underwater && !!object.cloakableTrait &&
        object.cloakableTrait.getCloakState() !== CloakState.Uncloaked;
}

/** VisualCharacter 0x703860 and GetFireError 0x6FC0B0 consult the viewer's own cell count. */
export function hiddenByCloak(house: any, object: any, alliances: any): boolean {
    return !!object?.cloakableTrait?.isCloaked() &&
        !alliances?.haveSharedIntel(house, object.owner) &&
        !house?.cloakSensors?.senses(object.tile);
}

export function deselectHidden(game: any, object: any): void {
    if (game.localPlayer && game.unitSelection?.isSelected(object) &&
        hiddenByCloak(game.localPlayer, object, game.alliances)) {
        game.unitSelection.removeFromSelection([object]);
    }
}
