import { HoverBobTrait } from './HoverBobTrait';
import { DockableTrait } from './DockableTrait';
import { DisableReason } from '@/game/gameobject/trait/DisableReason';
import { TriggerSoundFxEvent } from '@/game/event/TriggerSoundFxEvent';
import { NotifyTick } from './interface/NotifyTick';
import { BuildStatus } from '@/game/gameobject/Building';
import { fnv32a } from '@/util/math';
// Retail YR: units with PoweredUnit=yes (Robot Tank) only operate while their owner
// has at least one powered building with PowersUnit=<unit name> (Robot Control Center).
// When the last center dies, sells or the base goes low-power, the unit shuts down in
// place until a center comes back online.
export class RobotControlTrait implements NotifyTick {
    private gameObject: any;
    private offline: boolean = false;
    private shutdownDeferred = false;
    constructor(gameObject: any) {
        this.gameObject = gameObject;
    }
    isOffline(): boolean {
        return this.offline;
    }
    [NotifyTick.onTick](obj: any, gameState: any): void {
        // An Enter order can put the unit in limbo earlier in this tick.
        if (obj.limboData) return;
        const powered = this.hasActiveControlCenter(obj);
        // Deactivate 0x70FC90 skips a linked building. After unlinking,
        // PerCellProcess 0x739EC0 retries only in a cell without a building.
        this.shutdownDeferred = !powered && gameState.map.getObjectsOnTile(obj.tile).some((other: any) =>
            other.isBuilding() && (this.shutdownDeferred || other.factoryTrait?.deliveringUnit === obj ||
                other === obj.traits.find(DockableTrait)?.dock));
        const shouldBeOffline = !powered && !this.shutdownDeferred;
        if (shouldBeOffline !== this.offline) {
            this.offline = shouldBeOffline;
            const sound = shouldBeOffline ? obj.rules.deactivateSound : obj.rules.activateSound;
            if (sound) {
                gameState.events.dispatch(new TriggerSoundFxEvent(sound, obj.tile));
            }
            if (shouldBeOffline) {
                if (!obj.magnetizedTrait?.isActive()) {
                    obj.traits.find(HoverBobTrait)?.powerOff(obj, gameState);
                }
                obj.unitOrderTrait.getTasks().forEach((task: any) => task.cancel?.());
            }
            obj.moveTrait?.setDisabled(shouldBeOffline, DisableReason.Offline);
            obj.attackTrait?.setDisabled(shouldBeOffline, DisableReason.Offline);
        }
    }
    private hasActiveControlCenter(obj: any): boolean {
        for (const building of obj.owner.buildings) {
            if (building.rules.powersUnit === obj.name &&
                building.buildStatus === BuildStatus.Ready &&
                !building.warpedOutTrait.isActive() &&
                (!building.poweredTrait || building.poweredTrait.isPoweredOn())) return true;
        }
        return false;
    }
    dispose(): void {
        this.gameObject = undefined;
    }
    /** SPEC-NET-HASHCOV-6, in debugGetState key order. */
    getHash(): number {
        return fnv32a([this.offline ? 1 : 0, this.shutdownDeferred ? 1 : 0]);
    }
    debugGetState(): { offline: boolean; shutdownDeferred: boolean } {
        return { offline: this.offline, shutdownDeferred: this.shutdownDeferred };
    }
}
