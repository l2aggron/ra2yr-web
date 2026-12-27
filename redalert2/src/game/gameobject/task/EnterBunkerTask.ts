import { EnterBuildingTask } from "@/game/gameobject/task/EnterBuildingTask";
import { MoveTask } from "@/game/gameobject/task/move/MoveTask";
import { Task } from "@/game/gameobject/task/system/Task";
import { BuildStatus } from "@/game/gameobject/BuildStatus";
import { FacingUtil } from "@/game/gameobject/unit/FacingUtil";
import { queueScatter } from "@/game/gameobject/unit/scatterContent";
import type { Unit } from "@/game/gameobject/Unit";
import type { Tile } from "@/game/map/Tile";
import { TurnTask } from "./TurnTask";
import { WaitTicksTask } from "./system/WaitTicksTask";
import { LocomotorType } from "@/game/type/LocomotorType";
import { SpeedType } from "@/game/type/SpeedType";

/**
 * Retail's Tank Bunker gate @0x70FB50, the only reader of `Bunkerable` in the
 * exe, called by FootClass::EnterTankBunker @0x4DFF40. It returns false at the
 * first failing condition, in this order: Bunkerable, Turret, an armed turret
 * weapon, SpeedType != Hover, no parasite riding the vehicle.
 *
 * The bunker side is retail's search: it walks `Owner->Bunkers` only, so an
 * ally's bunker is never a candidate, and skips one that already holds a tank
 * or has an entrant on its radio link.
 */
export function canEnterBunker(unit: any, building: any): boolean {
    const entrant = building.tankBunkerTrait?.entrant;
    return !!building.tankBunkerTrait &&
        building.isSpawned !== false && building.buildStatus !== BuildStatus.BuildDown &&
        (!entrant || entrant === unit) &&
        !building.isDestroyed &&
        !building.tankBunkerTrait.isOccupied() &&
        // Own house only - allies are not in Owner->Bunkers.
        unit.owner === building.owner &&
        unit.rules.bunkerable &&
        unit.rules.turret &&
        !!unit.rules.primary &&
        unit.rules.speedType !== SpeedType.Hover &&
        !unit.parasiteableTrait?.isInfested();
}

function hasLiveMove(task: Task): boolean {
    return !task.isCancelling() && (task instanceof MoveTask || task.children.some(hasLiveMove));
}

const REPAIR_INTERVAL = 15;

// Once the pad has cleared, retail drives a fixed track even if another unit arrives.
// ceiling: a Stop, or the loss of the bunker, in the middle of the drive can leave two vehicles on one cell until the
// next move order; scatter the tank there if it shows.
export class BunkerDriveTask extends MoveTask {
    protected override ignoredBlockersFor(unit: Unit) {
        const ignored = [...(super.ignoredBlockersFor(unit) ?? [])];
        const bunker = this.options!.ignoredBlockers![0];
        const map = this.game.map;
        for (const tile of map.tileOccupation.calculateTilesForGameObject(bunker.tile, bunker)) {
            for (const obj of map.getGroundObjectsOnTile(tile)) {
                if (obj !== unit && obj.isUnit() && !ignored.includes(obj)) ignored.push(obj);
            }
        }
        return ignored;
    }
}

export class EnterBunkerTask extends EnterBuildingTask {
    private phase = 0;
    private stopTick = 0;
    private entered: boolean = false;
    getSimulationFields(): number[] {
        return [this.phase, this.stopTick];
    }
    isAllowed(e: any): boolean {
        return canEnterBunker(e, this.target) &&
            (this.phase === 0 || this.target.tankBunkerTrait.entrant === e);
    }
    private foundation(): Tile[] {
        return this.game.map.tileOccupation.calculateTilesForGameObject(this.target.tile, this.target);
    }
    private bystanders(unit: any, tiles = this.foundation()): Set<any> {
        const map = this.game.map;
        const others = new Set();
        for (const tile of tiles) {
            for (const obj of map.getGroundObjectsOnTile(tile)) {
                if (obj !== unit && obj.isUnit()) others.add(obj);
            }
        }
        return others;
    }

    protected createParkingTask(unit: any): Task | undefined {
        const bunker = this.target.tankBunkerTrait;
        const tick = this.game.currentTick;
        // ceiling: the first Repair poll is aligned to the stop until retail's initial phase is measured.
        if (this.phase === 0) {
            if (unit.moveTrait.isMoving()) return new WaitTicksTask(0);
            bunker.claim(unit, this);
            this.stopTick = tick;
        }
        // A blocking turn or drive may have spanned several Repair polls.
        const elapsed = (tick - this.stopTick) % REPAIR_INTERVAL;
        if (elapsed) return new WaitTicksTask(REPAIR_INTERVAL - elapsed - 1);
        switch (this.phase) {
            case 0: {
                const excludedTiles = this.foundation();
                const { x, z } = this.target.position.worldPosition;
                for (const obj of this.bystanders(unit, excludedTiles)) {
                    // Retail's UnitClass::Scatter returns at once for a hovercraft (asm:1436447-1436452).
                    if (obj.moveTrait && obj.unitOrderTrait && obj.rules.locomotor !== LocomotorType.Hover && !obj.moveTrait.isDisabled() && obj.moveTrait.isIdle() &&
                        !obj.unitOrderTrait.getTasks().some(hasLiveMove)) {
                        queueScatter(this.game, obj, { x, y: z }, { excludedTiles });
                    }
                }
                this.phase = 1;
                break;
            }
            case 1: {
                if (this.bystanders(unit).size) break;
                const delta = this.target.position.getMapPosition().sub(unit.position.getMapPosition());
                this.phase = 2;
                if (delta.x || delta.y) return new TurnTask(FacingUtil.fromMapCoords(delta));
                break;
            }
            case 2: {
                const spot = bunker.getParkingSpot(this.game);
                this.phase = 3;
                if (spot && (unit.tile !== spot.tile || !unit.position.getTileOffset().equals(spot.offset))) {
                    return new BunkerDriveTask(this.game, spot.tile, false, {
                        targetOffset: spot.offset,
                        closeEnoughTiles: 0,
                        strictCloseEnough: true,
                        ignoredBlockers: [this.target],
                    });
                }
                break;
            }
            case 3: {
                if (unit.moveTrait.isMoving()) break;
                const spot = bunker.getParkingSpot(this.game);
                if (!spot || unit.tile !== spot.tile || !unit.position.getTileOffset().equals(spot.offset)) {
                    // A failed path or a displacement can still leave the tank short.
                    this.phase = 1;
                    break;
                }
                this.phase = 4;
                return new TurnTask(180);
            }
            case 4:
                bunker.raiseWalls();
                this.phase = 5;
                break;
            case 5:
                return undefined;
        }
        return new WaitTicksTask(REPAIR_INTERVAL - 1);
    }
    onEnter(e: any): void {
        this.game.limboObject(e, {
            // Retail keeps the dug-in tank drawn between the bunker's halves.
            keepRendered: true,
            // Retail never limbos it (UpdateBunker @0x458E50), so it stays in
            // the Short-Game-off asset count (countsAsShortGameOffAsset).
            inTankBunker: true,
            selected: false,
            controlGroup: this.game
                .getUnitSelection()
                .getOrCreateSelectionModel(e)
                .getControlGroupNumber(),
        });
        this.target.tankBunkerTrait.store(e, this.game);
        this.entered = true;
    }
    onTick(e: any): boolean {
        // Retail's Mission::Enter is over once the tank is bunkered. The base
        // task never reports done, and a bunkered occupant keeps its task queue
        // (limboData.keepRendered leaves it in the world), so the task would
        // outlive the stay and swallow the exit move queued on release.
        if (this.phase && !this.target.isSpawned) return true;
        return super.onTick(e) || this.entered;
    }
}
