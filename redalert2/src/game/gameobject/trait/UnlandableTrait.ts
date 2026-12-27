import { drawEntryTile } from '@/game/house/houseEdge';
import { Vector2 } from '@/game/math/Vector2';
import { bresenham } from '@/util/bresenham';
import { isNotNullOrUndefined } from '@/util/typeGuard';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { CallbackTask } from '@/game/gameobject/task/system/CallbackTask';
import { TaskGroup } from '@/game/gameobject/task/system/TaskGroup';
import { NotifyTick } from './interface/NotifyTick';
import { GameObject } from '@/game/gameobject/GameObject';
import { World } from '@/game/World';
import { fnv32a } from '@/util/math';
export class UnlandableTrait {
    private enabled: boolean = true;
    setEnabled(enabled: boolean): void {
        this.enabled = enabled;
    }
    [NotifyTick.onTick](gameObject: GameObject, world: World): void {
        if (!this.enabled)
            return;
        if (!gameObject.owner.isNeutral &&
            gameObject.name !== world.rules.general.paradrop.paradropPlane)
            return;
        if (!gameObject.unitOrderTrait.isIdle())
            return;
        const exitTile = gameObject.name === world.rules.general.paradrop.paradropPlane
            ? drawEntryTile(world, gameObject.owner)
            : this.chooseExitTile(gameObject.tile, world);
        if (!exitTile) return;
        gameObject.unitOrderTrait.addTask(new TaskGroup(new MoveTask(world as any, exitTile, false, { allowOutOfBoundsTarget: true }), CallbackTask.from(new FinishFlight(world))).setCancellable(false));
    }
    private chooseExitTile(tile: any, world: World): any {
        const mapSize = world.map.tiles.getMapSize();
        const targetPoint = world.generateRandom() > 0.5
            ? new Vector2(Math.floor(mapSize.width / 2), 0)
            : new Vector2(0, Math.floor(mapSize.height / 2));
        const startPoint = new Vector2(tile.rx, tile.ry);
        const path = bresenham(startPoint.x, startPoint.y, targetPoint.x, targetPoint.y)
            .map(point => world.map.tiles.getByMapCoords(point.x, point.y))
            .filter(isNotNullOrUndefined);
        if (!path.length) {
            throw new Error('No valid exit tile found');
        }
        return path[path.length - 1];
    }
    /** SPEC-NET-HASHCOV-6, in debugGetState key order. */
    getHash(): number {
        return fnv32a([this.enabled ? 1 : 0]);
    }
    debugGetState(): { enabled: boolean } {
        return { enabled: this.enabled };
    }
}

export class FinishFlight {
    constructor(private readonly world: any) {}
    run(obj: any): void {
        const { world } = this;
        // A loaned plane can leave with passengers after five refused passes.
        // Discard them without entering the death or survivor paths.
        if (obj.name === world.rules.general.paradrop.paradropPlane && obj.transportTrait) {
            for (const man of obj.transportTrait.units.splice(0)) {
                man.team?.liberateMember(man, true);
                man.owner.removeOwnedObject(man);
                man.dispose();
            }
        }
        world.unspawnObject(obj);
    }
}
