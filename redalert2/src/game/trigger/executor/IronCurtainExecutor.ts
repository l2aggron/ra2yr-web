import { SuperWeaponsTrait } from '@/game/trait/SuperWeaponsTrait';
import { SuperWeaponType } from '@/game/type/SuperWeaponType';
import { TriggerExecutor } from '@/game/trigger/TriggerExecutor';
import type { TriggerHouses } from '@/game/trigger/triggerHouse';
export class IronCurtainExecutor extends TriggerExecutor {
    execute(game: Game, _targets: any[], houses: TriggerHouses<any>): void {
        const waypoint = this.action.params[6];
        const tile = game.map.getTileAtWaypoint(waypoint);
        if (!tile) {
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
        const ironCurtainRule = [...game.rules.superWeaponRules.values()].find((rule) => rule.type === SuperWeaponType.IronCurtain);
        if (ironCurtainRule) {
            game.traits
                .get(SuperWeaponsTrait)
                .activateEffect(ironCurtainRule, player, game, tile, undefined, true);
        }
    }
}
