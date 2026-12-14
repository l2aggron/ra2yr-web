import { SuperWeaponsTrait } from '@/game/trait/SuperWeaponsTrait';
import { SuperWeaponType } from '@/game/type/SuperWeaponType';
import { TriggerExecutor } from '@/game/trigger/TriggerExecutor';
import type { TriggerHouses } from '@/game/trigger/triggerHouse';
export class NukeStrikeExecutor extends TriggerExecutor {
    execute(game: Game, _targets: any[], houses: TriggerHouses<any>): void {
        const waypoint = this.action.params[6];
        const targetTile = game.map.getTileAtWaypoint(waypoint);
        if (!targetTile) {
            console.warn(`No valid location found for waypoint ${waypoint}. ` +
                `Skipping action ${this.getDebugName()}.`);
            return;
        }
        // The trigger's own house (SPEC-TRIG-62); a defeated house launches nothing.
        // ceiling: the defeated test is the port's; the retail case was not read.
        const player = houses.house;
        if (!player || player.defeated) {
            return;
        }
        const superWeapon = [...game.rules.superWeaponRules.values()].find((sw) => sw.type === SuperWeaponType.MultiMissile);
        if (superWeapon) {
            game.traits
                .get(SuperWeaponsTrait)
                .activateEffect(superWeapon, player, game, targetTile, undefined, true);
        }
    }
}
