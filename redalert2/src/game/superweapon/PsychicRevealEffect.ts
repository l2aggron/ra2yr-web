import { SuperWeaponEffect } from "@/game/superweapon/SuperWeaponEffect";
import { Game } from "@/game/Game";

// MapClass::RevealArea2 (0x5678E0) clamps any requested radius to 10 cells
// before it walks CellSpreadOffsets, so retail's [CombatDamage]
// PsychicRevealRadius=15 clears 10 and a radius of 0 reveals nothing at all.
const RETAIL_REVEAL_CAP = 10;

/** Yuri's Psychic Reveal (Psychic Sensor): uncovers shroud around the target. */
export class PsychicRevealEffect extends SuperWeaponEffect {
    onStart(game: Game): void {
        const radius = Math.min(game.rules.combatDamage.psychicRevealRadius, RETAIL_REVEAL_CAP);
        if (radius <= 0) {
            return;
        }
        const shroud = (game as any).mapShroudTrait?.getPlayerShroud?.(this.owner);
        shroud?.revealAround?.(this.tile, radius);
    }
}
