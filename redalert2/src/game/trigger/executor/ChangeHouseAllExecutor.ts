import { TriggerExecutor } from '@/game/trigger/TriggerExecutor';
import { actionHouse, type TriggerHouses } from '@/game/trigger/triggerHouse';
/**
 * Action 36 "All change house", P2 = an action house value: every object of the trigger's own house
 * goes to the house that 0x6E45E0 names (0x6E0B60, c:611325-611350: the objects whose owner is the
 * trigger's house, `v12[135] == a2`; SPEC-TRIG-62, SPEC-TRIG-64). No house on either side changes nothing.
 */
export class ChangeHouseAllExecutor extends TriggerExecutor {
    public execute(game: any, _targets: any[], houses: TriggerHouses<any>): void {
        const sourcePlayer = houses.house;
        if (!sourcePlayer) {
            return;
        }
        const targetPlayer = actionHouse(Number(this.action.params[1]), houses, game.getAllPlayers());
        if (!targetPlayer) {
            return;
        }
        for (const ownedObject of sourcePlayer.getOwnedObjects(true)) {
            game.changeObjectOwner(ownedObject, targetPlayer);
        }
    }
}
