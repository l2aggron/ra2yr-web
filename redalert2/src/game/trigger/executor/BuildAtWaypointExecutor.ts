import type { Game } from '@/game/Game';
import type { Player } from '@/game/Player';
import { TriggerExecutor } from '../TriggerExecutor';
import type { TriggerHouses } from '../triggerHouse';
import { placeMapBuilding } from '../placeMapBuilding';

export class BuildAtWaypointExecutor extends TriggerExecutor {
    execute(game: Game, _targets: unknown[], { house }: TriggerHouses<Player>): void {
        const tile = game.map.getTileAtWaypoint(this.action.params[6]);
        if (house && tile) placeMapBuilding(game, house, this.action.params[1], tile);
    }
}
