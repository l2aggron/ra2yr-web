import { fnv32a } from '@/util/math';
import { NotifyDestroy } from './interface/NotifyDestroy';
import { NotifyUnspawn } from './interface/NotifyUnspawn';
import { NotifyOwnerChange } from './interface/NotifyOwnerChange';

/**
 * Victim side of the Floating Disc drain (retail TechnoClass.drainingMe on a
 * Drainable=yes building). While drained: a power building forces its owner's
 * power level Low (HouseClass.isBeingDrained), a defense cannot fire. The
 * refinery credit stream lives on the drainer (DrainTrait).
 */
export class DrainableTrait {
    private building: any;
    private drainer?: any;
    private attackDisabledByDrain: boolean = false;
    private powerDrained: boolean = false;
    constructor(building: any) {
        this.building = building;
    }
    isDrained(): boolean {
        return !!this.drainer;
    }
    getDrainer(): any {
        return this.drainer;
    }
    startDrain(drainer: any, game: any): void {
        if (this.drainer) {
            throw new Error(`"${this.building.name}" is already being drained`);
        }
        this.drainer = drainer;
        const building = this.building;
        // Retail link start calls CaptureManager::FreeAll on the target.
        building.mindControllerTrait?.releaseAll(game);
        if (building.attackTrait && !building.attackTrait.isDisabled()) {
            building.attackTrait.setDisabled(true);
            this.attackDisabledByDrain = true;
        }
        if (building.owner.powerTrait) {
            building.owner.powerTrait.setDrained(building, true, game);
            this.powerDrained = true;
        }
    }
    stopDrain(drainer: any, game: any): void {
        if (this.drainer !== drainer) {
            return;
        }
        this.drainer = undefined;
        this.undoEffects(game);
    }
    private undoEffects(game: any): void {
        const building = this.building;
        if (this.attackDisabledByDrain) {
            this.attackDisabledByDrain = false;
            building.attackTrait?.setDisabled(false);
        }
        if (this.powerDrained) {
            this.powerDrained = false;
            building.owner.powerTrait?.setDrained(building, false, game);
        }
    }
    /** The building goes away: cut the link from the drainer's side too. */
    private releaseDrainer(game: any): void {
        const drainer = this.drainer;
        if (drainer) {
            this.drainer = undefined;
            this.undoEffects(game);
            drainer.drainTrait?.release(game);
        }
    }
    [NotifyDestroy.onDestroy](building: any, game: any): void {
        this.releaseDrainer(game);
    }
    [NotifyUnspawn.onUnspawn](building: any, game: any): void {
        this.releaseDrainer(game);
    }
    [NotifyOwnerChange.onChange](building: any, oldOwner: any, game: any): void {
        // The power flag was registered on the old owner's PowerTrait; move it,
        // and let DrainTrait's friendliness check decide whether the link survives.
        if (this.powerDrained) {
            oldOwner?.powerTrait?.setDrained(building, false, game);
            this.powerDrained = false;
            if (building.owner.powerTrait) {
                building.owner.powerTrait.setDrained(building, true, game);
                this.powerDrained = true;
            }
        }
    }
    /** SPEC-NET-HASHCOV-6, in debugGetState key order. Skipped: building (the owner of the trait). */
    getHash(): number {
        return fnv32a([this.drainer?.id ?? -1, this.attackDisabledByDrain ? 1 : 0, this.powerDrained ? 1 : 0]);
    }
    debugGetState(): { drainer: number; attackDisabledByDrain: boolean; powerDrained: boolean } {
        return {
            drainer: this.drainer?.id ?? -1,
            attackDisabledByDrain: this.attackDisabledByDrain,
            powerDrained: this.powerDrained,
        };
    }
    dispose(): void {
        this.building = undefined;
        this.drainer = undefined;
    }
}
