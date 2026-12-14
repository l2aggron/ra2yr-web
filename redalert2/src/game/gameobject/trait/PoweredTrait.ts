import { PowerLevel } from '@/game/player/trait/PowerTrait';
import { GameObject } from '@/game/gameobject/GameObject';
import { fnv32a } from '@/util/math';
export class PoweredTrait {
    private obj: GameObject;
    private turnedOn: boolean;
    constructor(obj: GameObject) {
        this.obj = obj;
        this.turnedOn = true;
    }
    setTurnedOn(turnedOn: boolean): void {
        this.turnedOn = turnedOn;
    }
    /**
     * Retail BuildingClass+0x660 HasPower - the building's own on/off state,
     * as opposed to isPoweredOn() below, which folds in the house's brownout.
     * GetPowerOutput @0x44E7B0 and GetPowerDrain @0x44E880 both gate on this
     * one, which is why it cannot be the house-wide level: a power plant whose
     * output depended on the house not browning out would feed back on itself.
     */
    isTurnedOn(): boolean {
        return this.turnedOn;
    }
    isCharged(): boolean {
        return (!!this.obj.isBuilding() &&
            !!this.obj.overpoweredTrait?.hasChargersToPowerOn());
    }
    isPoweredOn(checkCharged: boolean = false): boolean {
        return (!(!this.obj || !this.turnedOn) &&
            (!(checkCharged || !this.isCharged()) ||
                (!this.obj.rules.power && this.obj.rules.needsEngineer
                    ? !this.obj.owner.isNeutral
                    : !!this.obj.owner.powerTrait &&
                        this.obj.owner.powerTrait?.level !== PowerLevel.Low)));
    }
    dispose(): void {
        this.obj = undefined;
    }
    /** SPEC-NET-HASHCOV-6, in debugGetState key order. */
    getHash(): number {
        return fnv32a([this.turnedOn ? 1 : 0]);
    }
    debugGetState(): { turnedOn: boolean } {
        return { turnedOn: this.turnedOn };
    }
}
