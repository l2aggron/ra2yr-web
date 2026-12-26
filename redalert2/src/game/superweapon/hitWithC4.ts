import type { Game } from "@/game/Game";
import type { Player } from "@/game/Player";
import { Warhead } from "@/game/Warhead";

export function hitWithC4(game: Game, target: any, source: { player: Player; obj?: any } | undefined, ignoreDefenses: boolean): void {
    let warhead: Warhead;
    try {
        warhead = new Warhead(game.rules.getWarhead(game.rules.combatDamage.c4Warhead));
    }
    catch (error) {
        console.error("[Superweapon] C4Warhead unavailable, destroying target without a hit", error);
        game.destroyObject(target, source);
        return;
    }
    const strength = target.rules.strength;
    const damage = ignoreDefenses ? strength : warhead.computeDamage(strength, target, game as any);
    if (damage > 0) {
        warhead.inflictDamage(damage, target, source as any, game as any);
    }
}
