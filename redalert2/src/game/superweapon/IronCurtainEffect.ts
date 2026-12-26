import { hitWithC4 } from "@/game/superweapon/hitWithC4";
import { RadarTrait } from "@/game/trait/RadarTrait";
import { RadialTileFinder } from "@/game/map/tileFinder/RadialTileFinder";
import { SuperWeaponEffect } from "@/game/superweapon/SuperWeaponEffect";
import { Game } from "@/game/Game";
export class IronCurtainEffect extends SuperWeaponEffect {
    onStart(game: Game) {
        // Retail SuperClass::Launch raises SuperweaponActivated at the target (0x6CC390).
        game.traits.get(RadarTrait).addSuperweaponActivatedEvent(this.tile, game);
        const duration = game.rules.combatDamage.ironCurtainDuration;
        const source = { player: this.owner };
        const tileFinder = new RadialTileFinder(game.map.tiles, game.map.mapBounds, this.tile, { width: 1, height: 1 }, 0, 1, () => true);
        let tile;
        while ((tile = tileFinder.getNextTile())) {
            for (const object of game.map.getGroundObjectsOnTile(tile)) {
                if (!object.isTechno() ||
                    (object.isUnit() && object.tile !== tile) ||
                    object.rules.missileSpawn) {
                    continue;
                }
                if (object.rules.organic) {
                    if (!object.isDestroyed) {
                        hitWithC4(game, object, source, object.isInfantry());
                    }
                }
                else {
                    object.invulnerableTrait.setActiveFor(duration, game.currentTick);
                    if ((object.isVehicle() || object.isAircraft()) &&
                        object.parasiteableTrait?.isInfested()) {
                        object.parasiteableTrait.destroyParasite(source, game);
                    }
                }
            }
        }
    }
    onTick(game: Game): boolean {
        return true;
    }
}
