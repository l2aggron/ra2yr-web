import { Vector2 } from '@/game/math/Vector2';
import { Vector3 } from '@/game/math/Vector3';
import { GameObject } from '@/game/gameobject/GameObject';
import { Game } from '@/game/Game';
export class ChronoLocomotor {
    private game: Game;
    private ignoresTerrain: boolean;
    private distanceToWaypoint: Vector2;
    constructor(game: Game) {
        this.game = game;
        this.ignoresTerrain = true;
        this.distanceToWaypoint = new Vector2();
    }
    onNewWaypoint(unit: GameObject, waypoint: Vector2): void { }
    tick(unit: GameObject, waypoint: Vector2, speed: number, isMoving: boolean): {
        distance: Vector3;
        done: boolean;
        isTeleport?: boolean;
    } {
        if (isMoving) {
            return { distance: new Vector3(), done: true };
        }
        this.distanceToWaypoint
            .copy(waypoint)
            .sub(unit.position.getMapPosition());
        // Retail RoundToInt (0x7C5F00) truncates: the game runs the x87 in chop mode.
        const distance = Math.trunc(this.distanceToWaypoint.length());
        const rules = this.game.rules.general;
        if (!unit.rules.harvester) {
            const frames = rules.chronoTrigger && distance >= rules.chronoRangeMinimum
                ? Math.trunc(distance / rules.chronoDistanceFactor)
                : 0;
            const delay = Math.max(rules.chronoMinimumDelay, frames);
            // Even setTimed(0) sends a warp-start notification.
            if (delay > 0) {
                unit.warpedOutTrait.setTimed(delay, false, this.game);
            }
        }
        return {
            distance: new Vector3(this.distanceToWaypoint.x, 0, this.distanceToWaypoint.y),
            done: true,
            isTeleport: true
        };
    }
}
