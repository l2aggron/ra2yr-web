import { ObjectType } from "@/engine/type/ObjectType";
import type { Game } from "@/game/Game";
import type { Player } from "@/game/Player";
import { VeteranLevel } from "@/game/gameobject/unit/VeteranLevel";
import { nearByLocation } from "@/game/map/nearByLocation";
import { drawEntryTile } from "@/game/house/houseEdge";
import { launchParadrop } from "@/game/team/reinforcements";
import { LandType } from "@/game/type/LandType";
import { SpeedType } from "@/game/type/SpeedType";
import { SuperWeaponEffect } from "./SuperWeaponEffect";

export class ParadropEffect extends SuperWeaponEffect {
    constructor(type: number, owner: Player, tile: any, private paradropSquad: { inf: string; num: number }) {
        super(type, owner, tile);
    }

    onStart(game: Game): void {
        let target = this.tile;
        // ceiling: no theater WaterSet lookup. Use the underlying tile even under a bridge.
        if (target.landType === LandType.Water) {
            const near = nearByLocation(game, target, SpeedType.Foot);
            if (near && near.landType !== LandType.Water) target = near;
        }
        const start = drawEntryTile(game, this.owner);
        if (!start) return;
        const rules = game.rules.getObject(this.paradropSquad.inf, ObjectType.Infantry);
        const cargo = [];
        for (let i = 0; i < this.paradropSquad.num; i++) {
            const man = game.createUnitForPlayer(rules, this.owner);
            if (man.rules.trainable && this.owner.canProduceVeteran(man.rules)) {
                man.veteranTrait?.setVeteranLevel(VeteranLevel.Veteran);
            }
            cargo.push(man);
        }
        const plane = game.rules.getObject(game.rules.general.paradrop.paradropPlane, ObjectType.Aircraft);
        launchParadrop(game, this.owner, plane, cargo, start, target);
    }
}
