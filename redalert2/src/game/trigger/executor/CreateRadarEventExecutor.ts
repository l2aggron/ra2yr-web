import { Game } from '@/game/Game';
import { RadarEventType } from '@/game/rules/general/RadarRules';
import { RadarTrait } from '@/game/trait/RadarTrait';
import { TriggerExecutor } from '@/game/trigger/TriggerExecutor';
export class CreateRadarEventExecutor extends TriggerExecutor {
    execute(game: Game): void {
        // 0x6DF1C3 passes the map's number as it is: 0 is GenericCombat.
        const eventType = Number(this.action.params[1]);
        if (Object.values(RadarEventType).includes(eventType)) {
            const waypointId = this.action.params[6];
            const tile = game.map.getTileAtWaypoint(waypointId);
            if (tile) {
                // Retail TAction 55 (c:610277-610281) creates the event and plays no EVA line: announce = false.
                for (const combatant of game.getCombatants()) {
                    game.traits.get(RadarTrait).addEventForPlayer(eventType, combatant, tile, game, false);
                }
            }
            else {
                console.warn(`No valid location found for waypoint ${waypointId}. ` +
                    `Skipping action ${this.getDebugName()}.`);
            }
        }
        else {
            console.warn(`Unknown radar event type "${eventType}". Skipping action ${this.getDebugName()}.`);
        }
    }
}
