import { SuperWeaponEffect } from "@/game/superweapon/SuperWeaponEffect";
import { Game } from "@/game/Game";
import { Coords } from "@/game/Coords";

/**
 * Force Shield (battle labs), SuperClass::Launch 0x6CC390 case 10: the caster
 * blacks out first, then every building of the caster or an ally whose centre
 * lies within ForceShieldRadius (int) cells of the target cell centre, in 3D,
 * gets the shield for ForceShieldDuration.
 */
export class ForceShieldEffect extends SuperWeaponEffect {
    onStart(game: Game): void {
        const general = (game.rules as any).ini.getSection("General");
        const radius = Math.trunc(general?.getNumber("ForceShieldRadius", 4) ?? 4);
        const duration = general?.getNumber("ForceShieldDuration", 500) ?? 500;
        const blackout = general?.getNumber("ForceShieldBlackoutDuration", 1000) ?? 1000;
        this.owner.powerTrait?.setBlackoutFor(blackout, game);
        // Retail compares the target coords with two static (0,0,0)/(128,128,0)
        // coords (0xB0C020/0xB0C070) and shields nobody on a match, i.e. for
        // target cell (0,0) at height 0.
        if (this.tile.rx === 0 && this.tile.ry === 0 && this.tile.z === 0) {
            return;
        }
        // The world's object list holds every building, so a caster's ally is
        // covered without a per-player walk; unspawned (limbo) ones are skipped.
        const target = Coords.tile3dToWorld(this.tile.rx + 0.5, this.tile.ry + 0.5, this.tile.z);
        const limit = radius * Coords.LEPTONS_PER_TILE;
        for (const object of game.getWorld().getAllObjects() as any[]) {
            if (!object.isBuilding() || object.isDestroyed || !object.isSpawned) {
                continue;
            }
            if (object.owner !== this.owner && !game.alliances.areAllied(object.owner, this.owner)) {
                continue;
            }
            // Coord_Length 0x41C380: 3D length, rounded to an int. Vector3.distanceTo
            // goes through GameMath.sqrt, the engine's deterministic root.
            // ceiling: Math.round rounds .5 up where retail's RoundToInt rounds
            // to even; the two differ only on an exact half-lepton.
            if (Math.round(target.distanceTo(object.position.worldPosition)) < limit) {
                object.invulnerableTrait.setActiveFor(duration, game.currentTick, true);
            }
        }
    }
}
