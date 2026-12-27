import { cratePowerups, cratePowerupType } from '@/game/type/PowerupType';
import { TriggerExecutor } from '@/game/trigger/TriggerExecutor';
export class CreateCrateExecutor extends TriggerExecutor {
    execute(game: any): void {
        const typeId = Number(this.action.params[1]);
        const waypointId = this.action.params[6];
        const origin = game.map.getTileAtWaypoint(waypointId);
        if (!origin) {
            console.warn(`No valid location found for waypoint ${waypointId}. ` +
                `Skipping action ${this.getDebugName()}.`);
            return;
        }
        const tile = game.crateGeneratorTrait.findCrateTile(game, origin);
        if (!tile) return;
        const requested = cratePowerups[typeId];
        if (requested !== undefined) {
            const type = cratePowerupType(requested);
            const powerup = game.rules.powerups.powerups.find((p: any) => p.type === type);
            if (powerup) {
                game.crateGeneratorTrait.spawnCrateAt(tile, typeId === 0 ? { ...powerup, solo: true } : powerup, game);
            }
        }
        else {
            game.crateGeneratorTrait.spawnRandomCrateAt(tile, game);
        }
    }
}
