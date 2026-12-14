import { NotifyUnspawn } from "@/game/gameobject/trait/interface/NotifyUnspawn";
import { NotifyOwnerChange } from "@/game/gameobject/trait/interface/NotifyOwnerChange";
import { NotifyTeleport } from "@/game/gameobject/trait/interface/NotifyTeleport";
import { fnv32a } from '@/util/math';
export class DockableTrait {
    public dock?: any;
    public reservedDock?: any;
    [NotifyUnspawn.onUnspawn](target: any): void {
        this.undock(target);
        this.unreserve(target);
    }
    [NotifyOwnerChange.onChange](target: any): void {
        if (target.owner !== this.dock?.owner) {
            this.undock(target);
        }
        if (target.owner !== this.reservedDock?.owner) {
            this.reservedDock?.dockTrait.unreserveDockForUnit(target);
        }
    }
    [NotifyTeleport.onBeforeTeleport](target: any, context: any, tile: any, keepDock: boolean): void {
        if (!keepDock) {
            this.undock(target);
            // UnitOrderTrait.onBeforeTeleport drops the task queue without
            // onEnd, so a ReturnOreTask's reservation would otherwise leak and
            // hold the dock against every later harvester.
            this.unreserve(target);
        }
    }
    unreserve(target: any): void {
        if (this.reservedDock && !this.reservedDock.isDisposed) {
            this.reservedDock.dockTrait.unreserveDockForUnit(target);
        }
    }
    undock(target: any): void {
        if (this.dock && !this.dock.isDisposed) {
            this.dock.dockTrait.undockUnit(target);
        }
    }
    dispose(): void {
        this.dock = undefined;
        this.reservedDock = undefined;
    }
    /** SPEC-NET-HASHCOV-6, in debugGetState key order. */
    getHash(): number {
        return fnv32a([this.dock?.id ?? -1, this.reservedDock?.id ?? -1]);
    }
    debugGetState(): { dock: number; reservedDock: number } {
        return { dock: this.dock?.id ?? -1, reservedDock: this.reservedDock?.id ?? -1 };
    }
}
