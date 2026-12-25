import { MoveTask } from "@/game/gameobject/task/move/MoveTask";
import { MoveState } from "@/game/gameobject/trait/MoveTrait";
import { FactoryType } from "@/game/rules/TechnoRules";
import { ScatterTask } from "@/game/gameobject/task/ScatterTask";
/**
 * Retail's radio-contact gate (SuperClass::Launch 0x6CC390 case 4, and
 * TemporalClass::CanWarpTarget 0x71AE50): a vehicle in contact with a weapons
 * factory that stands on that factory's cell is left alone by the ChronoSphere
 * and the Chrono Legionnaire. The contact is modelled as a running
 * ExitFactoryTask - the only radio link a fresh vehicle holds with its factory.
 */
export function isOnContactWarFactoryCell(unit: any, map: any): boolean {
    if (!unit.isVehicle?.()) {
        return false;
    }
    const task = unit.unitOrderTrait?.getCurrentTask();
    const factory = task instanceof ExitFactoryTask ? task.getFactory() : undefined;
    return !!factory?.rules.weaponsFactory &&
        map.tileOccupation.isTileOccupiedBy(unit.tile, factory);
}

export class ExitFactoryTask extends MoveTask {
    private factory: any;
    private rallyPoint: any;
    private rampBlockersPushed: boolean = false;
    private checkRampTiles?: any[];
    private exitRow?: number;
    constructor(game: any, factory: any, targetTile: any, rallyPoint: any) {
        super(game, targetTile, false, {
            ignoredBlockers: [factory],
            closeEnoughTiles: 0,
            strictCloseEnough: true,
            forceWaitOnPathBlocked: factory.factoryTrait?.type !== FactoryType.InfantryType,
        });
        this.factory = factory;
        this.rallyPoint = rallyPoint;
        this.preventOpportunityFire = true;
        this.cancellable = false;
    }
    getFactory(): any {
        return this.factory;
    }
    onStart(unit: any): void {
        // Set before the first path is planned - super.onStart computes it.
        if (this.factory.factoryTrait?.type === FactoryType.UnitType) {
            this.exitRow = unit.tile.ry;
        }
        super.onStart(unit);
        if (this.factory.factoryTrait?.type === FactoryType.UnitType) {
            // The factory blocks its whole foundation for anyone without the
            // link, so the ramp tiles have to be asked for through it - the
            // exiting unit's own view of the footprint.
            this.checkRampTiles = this.game.map.tileOccupation
                .calculateTilesForGameObject(this.factory.tile, this.factory)
                .filter(tile => this.game.map.terrain.getPassableSpeed(tile, unit.rules.speedType, unit.isInfantry(), false, [this.factory]) > 0);
        }
    }
    /**
     * Retail takes the new unit out of the door with the Drive locomotor's
     * Force Track, which ignores the building outright - it never plans a route
     * over the rest of the footprint, so a tank cannot be seen crossing the
     * roof to reach its rally point. Reproduce the shape by putting the other
     * rows of the foundation out of the planner's reach while the unit is
     * still leaving. The veto lasts exactly as long as the unit stands on the
     * footprint, and its own row is always among the cells left open, so it can
     * never seal a unit in - which is also why a locomotor with no Force Track
     * does not get stuck here the way retail's hover units do.
     */
    protected getOffLimitsCheck(unit: any): ((node: any) => boolean) | undefined {
        if (this.exitRow === undefined ||
            !this.game.map.tileOccupation.isTileOccupiedBy(unit.tile, this.factory)) {
            return undefined;
        }
        const exitRow = this.exitRow;
        return (node: any) => node.tile.ry !== exitRow &&
            this.game.map.tileOccupation.isTileOccupiedBy(node.tile, this.factory);
    }
    canStopAtTile(unit: any, tile: any, onBridge: any): boolean {
        return !this.game.map.tileOccupation.isTileOccupiedBy(tile, this.factory) &&
            super.canStopAtTile(unit, tile, onBridge);
    }
    onTick(unit: any): boolean {
        if (this.checkRampTiles) {
            for (const tile of this.checkRampTiles) {
                for (const obj of this.game.map.tileOccupation.getGroundObjectsOnTile(tile)) {
                    // The exiting unit itself spawns ON the ramp (factory
                    // center) — counting it as a ramp blocker deadlocks the
                    // exit forever: the unit waits for itself to move, the
                    // factory stays Delivering and the whole vehicle queue
                    // freezes at "Ready".
                    if (obj === unit) {
                        continue;
                    }
                    if (obj.isUnit()) {
                        if (this.rampBlockersPushed)
                            return false;
                        const scatterTask = new ScatterTask(this.game, undefined, {
                            excludedTiles: this.checkRampTiles,
                        });
                        scatterTask.setCancellable(false);
                        const currentTask = obj.unitOrderTrait.getCurrentTask();
                        if (currentTask) {
                            if (currentTask.isRunning() &&
                                currentTask.cancellable &&
                                obj.unitOrderTrait.canResume(currentTask)) {
                                const duplicateTask = currentTask.duplicate();
                                currentTask.cancel();
                                obj.unitOrderTrait.addTaskNext(duplicateTask);
                                obj.unitOrderTrait.addTaskNext(scatterTask);
                            }
                            else if (currentTask.isCancelling()) {
                                // The order is ending anyway: no duplicate to
                                // restore, but the squatter still has to
                                // leave the ramp once it is gone.
                                obj.unitOrderTrait.addTaskNext(scatterTask);
                            }
                        }
                        else {
                            obj.unitOrderTrait.addTask(scatterTask);
                        }
                    }
                }
            }
            if (!this.rampBlockersPushed) {
                this.rampBlockersPushed = true;
                return false;
            }
            this.checkRampTiles = undefined;
        }
        // The exit is over once the unit has passed the columns the factory
        // keeps impassable - retail's "tanks unlimbo on the second cell". Ask
        // that of the factory itself: whether the factory blocks the cell for
        // a unit with no link is a different question, and since
        // yr-building-impassable-scope its answer is yes anywhere on the
        // footprint, which left the unit parked on the exit lane with the
        // player's rally point never applied.
        if (unit.moveTrait.moveState === MoveState.ReachedNextWaypoint &&
            this.options?.ignoredBlockers &&
            !this.game.map.terrain.isImpassableFoundationCell(this.factory, unit.tile, unit.isInfantry())) {
            this.options.ignoredBlockers = undefined;
            this.preventOpportunityFire = false;
            if (this.rallyPoint?.housePost && !unit.guardArea?.housePost) this.rallyPoint = undefined;
            if (this.rallyPoint) {
                this.updateTarget(this.rallyPoint.tile, !!this.rallyPoint.onBridge);
                this.cancellable = true;
                this.options.closeEnoughTiles = this.game.rules.general.closeEnough;
                this.options.strictCloseEnough = false;
                this.options.forceWaitOnPathBlocked = false;
            }
        }
        // The link drops on the ramp. PerCellProcess waits until the whole
        // footprint is behind the unit (asm 1422420..1422438, 1422489..1422585).
        if (unit.awaitingHouseExit &&
            !this.game.map.tileOccupation.isTileOccupiedBy(unit.tile, this.factory)) {
            this.game.houseProduction!.clearGate(unit);
            if (unit.guardArea?.housePost) {
                this.updateTarget(unit.guardArea.tile, !!unit.guardArea.onBridge);
            }
            else if (unit.rules.harvester || unit.rules.weeder || unit.rules.enslaves) {
                this.setCancellable(true).cancel();
            }
        }
        const finished = super.onTick(unit);
        if (!finished || !unit.awaitingHouseExit) return finished;
        // A short rally can finish on the last ramp cell. Aim just beyond
        // the door and keep the task alive for the first off-footprint tick.
        const outside = this.factory.factoryTrait.computeDefaultRallyPoint(
            this.factory, FactoryType.UnitType, this.game.map);
        // A new order or a walled-in door ends the exit, and the post is lost with it.
        if (!outside || this.isCancelling()) {
            unit.awaitingHouseExit = false;
            return true;
        }
        this.options!.closeEnoughTiles = 0;
        this.options!.strictCloseEnough = true;
        this.updateTarget(outside, false);
        return false;
    }
}
