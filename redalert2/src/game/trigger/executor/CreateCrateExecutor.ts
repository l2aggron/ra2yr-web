import { cratePowerups, cratePowerupType } from '@/game/type/PowerupType';
import { TriggerExecutor } from '@/game/trigger/TriggerExecutor';
export class CreateCrateExecutor extends TriggerExecutor {
    execute(game: any): void {
        const typeId = Number(this.action.params[1]);
        const waypointId = this.action.params[6];
        const tile = game.map.getTileAtWaypoint(waypointId);
        if (!tile) {
            console.warn(`No valid location found for waypoint ${waypointId}. ` +
                `Skipping action ${this.getDebugName()}.`);
            return;
        }
        if (cratePowerups[typeId] !== undefined) {
            const type = cratePowerupType(cratePowerups[typeId]);
            const powerup = game.rules.powerups.powerups.find((p: any) => p.type === type);
            if (powerup) {
                game.crateGeneratorTrait.spawnCrateAt(tile, typeId === 0 ? { ...powerup, data: 5000 } : powerup, game);
            }
        }
        else {
            game.crateGeneratorTrait.spawnRandomCrateAt(tile, game);
        }
    }
}
