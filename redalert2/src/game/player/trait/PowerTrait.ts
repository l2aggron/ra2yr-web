import { PowerLowEvent } from '../../event/PowerLowEvent';
import { PowerRestoreEvent } from '../../event/PowerRestoreEvent';
import { PowerChangeEvent } from '../../event/PowerChangeEvent';
import { NotifyPower } from '../../trait/interface/NotifyPower';
import { fnv32a } from '@/util/math';
export enum PowerLevel {
    Low = 0,
    Normal = 1
}
export class PowerTrait {
    private player: any;
    // Masked output: 0 while a producer is drained, matching retail
    // HouseClass::UpdatePower @0x508C30 which reads GetPowerOutput() as 0
    // while IsBeingDrained and derives Low/Normal from that same value.
    private power: number;
    // True output, unmasked, kept so a released drain can restore `power`.
    private rawPower: number;
    private drain: number;
    private level: PowerLevel;
    private blackoutFrames: number;
    // Buildings currently drained by a Floating Disc (retail HouseClass.isBeingDrained).
    private drainedBuildings: Set<any>;
    private contributionByObject: Map<any, {
        output: number;
        drain: number;
    }>;
    constructor(player: any) {
        this.player = player;
        this.power = 0;
        this.rawPower = 0;
        this.drain = 0;
        this.level = PowerLevel.Normal;
        this.blackoutFrames = 0;
        this.drainedBuildings = new Set();
        this.contributionByObject = new Map();
    }
    isLowPower(): boolean {
        return this.level === PowerLevel.Low;
    }
    setBlackoutFor(frames: number, world: any) {
        const wasBlackedOut = this.blackoutFrames > 0;
        this.blackoutFrames = frames;
        if (!wasBlackedOut) {
            this.updateLevel(world);
        }
    }
    isDrained(): boolean {
        return this.drainedBuildings.size > 0;
    }
    setDrained(building: any, drained: boolean, world: any) {
        const wasDrained = this.isDrained();
        if (drained) {
            this.drainedBuildings.add(building);
        }
        else {
            this.drainedBuildings.delete(building);
        }
        if (wasDrained !== this.isDrained()) {
            this.power = this.isDrained() ? 0 : this.rawPower;
            this.updateLevel(world);
            world.traits.filter(NotifyPower).forEach((trait: any) => {
                trait[NotifyPower.onPowerChange](this.player, world);
            });
            world.events.dispatch(new PowerChangeEvent(this.player, this.power, this.drain));
        }
    }
    updateBlackout(world: any) {
        if (this.blackoutFrames > 0) {
            this.blackoutFrames--;
            if (this.blackoutFrames <= 0) {
                this.updateLevel(world);
            }
        }
    }
    getBlackoutDuration(): number {
        return this.blackoutFrames;
    }
    /**
     * Retail BuildingClass::GetPowerOutput @0x44E7B0, term for term:
     *
     *     p = Type->Power
     *     if (UnitAbsorb || InfantryAbsorb) && ExtraPower > 0 && NumPassengers > 0
     *             p += Type->ExtraPower * NumPassengers
     *     if (p <= 0 || !HasPower) return 0
     *     return _ftol(GetHealthRatio() * p)
     *
     * One truncation over the WHOLE sum: the absorbed batteries are inside the
     * health scaling, so a Bio Reactor at half health pays half of its
     * passengers too. `HasExtraPowerBonus` (@+0x668) is dead in retail - only
     * the ctor clearing it and this one read exist - so the flat +ExtraPower
     * term it guards is deliberately not modelled.
     */
    private computeOutput(object: any): number {
        const power = object.rules.power;
        if (power <= 0 || !this.hasPower(object)) {
            return 0;
        }
        let sum = power;
        const passengers = object.absorbTrait?.getPassengerCount() ?? 0;
        if (object.rules.extraPower > 0 && passengers > 0) {
            sum += object.rules.extraPower * passengers;
        }
        return Math.trunc((sum * object.healthTrait.health) / 100);
    }
    /**
     * Retail BuildingClass::GetPowerDrain @0x44E880 is the mirror of the output
     * with no absorb term and no health scaling: a building drains its full
     * -Power until it stops having power, and then drains nothing.
     */
    private computeDrain(object: any): number {
        const power = object.rules.power;
        return power < 0 && this.hasPower(object) ? -power : 0;
    }
    /** Retail BuildingClass+0x660 HasPower, which gates output and drain alike. */
    private hasPower(object: any): boolean {
        return object.poweredTrait?.isTurnedOn() !== false;
    }
    updateFrom(object: any, action: 'add' | 'update' | 'remove', world: any) {
        if (!object.rules.power)
            return;
        let powerDelta = 0;
        let drainDelta = 0;
        if (action === 'add') {
            const contribution = {
                output: this.computeOutput(object),
                drain: this.computeDrain(object)
            };
            this.contributionByObject.set(object, contribution);
            powerDelta = contribution.output;
            drainDelta = contribution.drain;
        }
        else {
            const previous = this.contributionByObject.get(object);
            if (previous === undefined) {
                throw new Error("Cannot update power before add.");
            }
            if (action === 'update') {
                const contribution = {
                    output: this.computeOutput(object),
                    drain: this.computeDrain(object)
                };
                this.contributionByObject.set(object, contribution);
                powerDelta = contribution.output - previous.output;
                drainDelta = contribution.drain - previous.drain;
            }
            else {
                this.contributionByObject.delete(object);
                powerDelta = -previous.output;
                drainDelta = -previous.drain;
            }
        }
        this.rawPower += powerDelta;
        this.drain += drainDelta;
        this.power = this.isDrained() ? 0 : this.rawPower;
        this.updateLevel(world);
        world.traits.filter(NotifyPower).forEach((trait: any) => {
            trait[NotifyPower.onPowerChange](this.player, world);
        });
        world.events.dispatch(new PowerChangeEvent(this.player, this.power, this.drain));
    }
    private updateLevel(world: any) {
        const oldLevel = this.level;
        // `power` is already masked to 0 while drained, so a drained house
        // with any drain > 0 fails this comparison on its own (AC-4) and one
        // with no drain at all still reads Normal (AC-5) - no separate
        // drainedBuildings special case needed here.
        this.level = this.power >= this.drain && !this.blackoutFrames
            ? PowerLevel.Normal
            : PowerLevel.Low;
        if (this.level !== oldLevel) {
            if (oldLevel === PowerLevel.Normal && this.level === PowerLevel.Low) {
                world.traits.filter(NotifyPower).forEach((trait: any) => {
                    trait[NotifyPower.onPowerLow](this.player, world);
                });
                world.events.dispatch(new PowerLowEvent(this.player));
            }
            if (oldLevel === PowerLevel.Low && this.level === PowerLevel.Normal) {
                world.traits.filter(NotifyPower).forEach((trait: any) => {
                    trait[NotifyPower.onPowerRestore](this.player, world);
                });
                world.events.dispatch(new PowerRestoreEvent(this.player));
            }
        }
    }
    getHash(): number {
        // rawPower, not the masked `power`: a house with a drained producer
        // hashes 0 for `power` on every client alike, so hashing that value
        // would hide a desync in the accumulated producer contributions
        // until the drain is released.
        return fnv32a([this.rawPower, this.drain, this.drainedBuildings.size]);
    }
    debugGetState() {
        return { power: this.power, rawPower: this.rawPower, drain: this.drain };
    }
    dispose() {
        this.player = undefined;
        this.contributionByObject.clear();
        this.drainedBuildings.clear();
    }
}
