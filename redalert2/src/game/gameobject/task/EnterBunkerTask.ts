import { EnterBuildingTask } from "@/game/gameobject/task/EnterBuildingTask";
import { MoveTask } from "@/game/gameobject/task/move/MoveTask";
import { Task } from "@/game/gameobject/task/system/Task";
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
    return !!building.tankBunkerTrait &&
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

export class EnterBunkerTask extends EnterBuildingTask {
    private parkAttempted: boolean = false;
    private entered: boolean = false;
    isAllowed(e: any): boolean {
        return canEnterBunker(e, this.target);
    }
    /**
     * Retail BuildingClass::UpdateBunker @0x458E50 waits for the tank to come to
     * a stop anywhere on the foundation (states 0-1) and only then force-tracks
     * it onto the bunker's own coordinate (state 2, tracks 67..70 picked by
     * facing) before the halves rise in state 4. Without that leg the tank jumps
     * up to a whole cell inwards the instant it touches the first foundation
     * cell - measured at 229x128 leptons on a 2x2 [NATBNK] - which is what made
     * the drive-in read as a jump rather than an entry.
     */
    protected createParkingTask(e: any): Task | undefined {
        if (this.parkAttempted) {
            return undefined;
        }
        this.parkAttempted = true;
        const spot = this.target.tankBunkerTrait?.getParkingSpot(this.game);
        if (!spot ||
            (e.tile === spot.tile && e.position.getTileOffset().equals(spot.offset))) {
            return undefined;
        }
        return new MoveTask(this.game, spot.tile, false, {
            targetOffset: spot.offset,
            closeEnoughTiles: 0,
            ignoredBlockers: [this.target],
        });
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
        return super.onTick(e) || this.entered;
    }
}
