import { Mission } from "@/game/type/Mission";
import { MoveTask } from "@/game/gameobject/task/move/MoveTask";
import { WaitMinutesTask } from "@/game/gameobject/task/system/WaitMinutesTask";
import { LocomotorType } from "@/game/type/LocomotorType";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { MoveState } from "../../trait/MoveTrait";
import type { ReturnOreTask } from "./ReturnOreTask";

export class TeleportMoveToRefineryTask extends MoveTask {
    /** Retail Harvest: the dump leg of the harvest loop. */
    getMission(): Mission {
        return Mission.Harvest;
    }
    private teleportTile: any;
    private refinery: any;
    constructor(game: any, refinery: any, teleportTile: any, targetTile: any, private readonly returnTask: ReturnOreTask) {
        super(game, targetTile ?? teleportTile, false, {
            closeEnoughTiles: targetTile ? undefined : 0,
            strictCloseEnough: !targetTile,
            // The docking pad lies inside the refinery's foundation, which is
            // closed to anyone without a link to it.
            ignoredBlockers: [refinery],
        });
        this.refinery = refinery;
        this.teleportTile = teleportTile;
    }
    onStart(unit: any): void {
        super.onStart(unit);
        if (!unit.harvesterTrait || unit.rules.locomotor !== LocomotorType.Chrono) {
            throw new Error(`Vehicle ${unit.name} is not a chrono miner`);
        }
    }
    onTick(unit: any): boolean {
        if (unit.moveTrait.isDisabled()) {
            return false;
        }
        if (this.canWarp(unit) && unit.moveTrait.moveState === MoveState.ReachedNextWaypoint) {
            return this.warp(unit);
        }
        if (super.onTick(unit) !== true) {
            return false;
        }
        // A cell step ends in a virtual onTick call, so the warp may have happened
        // inside super.onTick: a second one here would keep the task alive on the
        // path of the cell it left.
        if (unit.moveTrait.lastTeleportTick === this.game.currentTick) {
            return true;
        }
        return this.canWarp(unit) ? this.warp(unit) : true;
    }
    private canWarp(unit: any): boolean {
        return !this.isCancelling() &&
            unit.tile !== this.teleportTile &&
            this.returnTask.chronoMinerCanTeleport(unit, this.teleportTile);
    }
    /**
     * Warps onto the pad and ends the task. Retail's Move_To (0x718B70,
     * gamemd.exe.c:652752-652812) lands on a free cell nearby when the pad is
     * blocked, and Mission_Enter asks for the pad again every 14..16 frames.
     * The nearest cell is an exit of the pad, where the miner would box in the
     * one that leaves, so it lands on a waiting cell instead (SPEC-HARV-20, -35).
     */
    private warp(unit: any): boolean {
        const padBlocked = this.game.map.terrain
            .findObstacles({ tile: this.teleportTile, onBridge: undefined }, unit)
            .some((obstacle: any) => obstacle.obj !== this.refinery);
        const landingTile = padBlocked
            ? this.returnTask.findWarpLandingTile(unit, this.refinery)
            : this.teleportTile;
        if (!landingTile || landingTile === unit.tile) {
            // It stops here: a standing miner holds no cell of its path.
            unit.moveTrait.unreservePathNodes();
            unit.moveTrait.velocity.set(0, 0, 0);
            this.children.push(new WaitMinutesTask(1 / 60));
            return false;
        }
        unit.moveTrait.teleportUnitToTile(landingTile, undefined, true, true, this.game);
        if (unit.zone === ZoneType.Air) {
            unit.zone = ZoneType.Ground;
            unit.position.tileElevation = 0;
        }
        return true;
    }
}
