import { TriggerExecutor } from '@/game/trigger/TriggerExecutor';
export class ChangeHouseAllExecutor extends TriggerExecutor {
    private static readonly locationHouseIdBegin: number = 4475;
    public execute(game: any): void {
        const sourcePlayer = game
            .getAllPlayers()
            .find((player: any) => player.country?.name === this.trigger.houseName);
        if (!sourcePlayer) {
            return;
        }
        const targetHouseId = Number(this.action.params[1]);
        let targetPlayer;
        // A house with no start location (a campaign house) never matches a
        // location id. ceiling: a campaign names its houses by [Houses] index,
        // which comes with queue row 1.4 (houses in triggers).
        if (targetHouseId >= ChangeHouseAllExecutor.locationHouseIdBegin &&
            targetHouseId < ChangeHouseAllExecutor.locationHouseIdBegin + game.map.startingLocations.length) {
            const locationIndex = targetHouseId - ChangeHouseAllExecutor.locationHouseIdBegin;
            targetPlayer = game.getAllPlayers().find((player: any) => player.startLocation === locationIndex);
        }
        else {
            targetPlayer = game.getAllPlayers().find((player: any) => player.country?.id === targetHouseId);
        }
        if (!targetPlayer) {
            return;
        }
        for (const ownedObject of sourcePlayer.getOwnedObjects(true)) {
            game.changeObjectOwner(ownedObject, targetPlayer);
        }
    }
}
