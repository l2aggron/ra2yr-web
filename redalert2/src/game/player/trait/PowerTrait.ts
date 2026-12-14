import { PowerLowEvent } from '../../event/PowerLowEvent';
import { PowerRestoreEvent } from '../../event/PowerRestoreEvent';
import { PowerChangeEvent } from '../../event/PowerChangeEvent';
import { NotifyPower } from '../../trait/interface/NotifyPower';
import { fnv32a } from '@/util/math';
import { X87Chop } from '@/game/math/X87Chop';
/**
 * Whether GetPowerOutput / GetPowerDrain (@0x44E7B0 / @0x44E880) can ever be
 * non-zero for the type: its own Power term, or the passenger term of an
 * absorber (@0x44E7B0:19-21). An absorber with Power=0 still outputs once men
 * are aboard, so it belongs in the house tally like any power plant.
 */
export function hasPowerTerm(rules: any): boolean {
    return !!rules.power ||
        (!!(rules.infantryAbsorb || rules.unitAbsorb) && rules.extraPower > 0);
}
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
    /**
     * Retail HouseClass.IsBeingDrained (+0x577B), recomputed by UpdatePower
     * @0x508C30: some drained building of the house whose GetPowerOutput is
     * above 0. A drained plant that outputs nothing (switched off, no hit
     * points) or is no longer in the tally leaves the flag down.
     */
    isDrained(): boolean {
        for (const building of this.drainedBuildings) {
            if ((this.contributionByObject.get(building)?.output ?? 0) > 0) {
                return true;
            }
        }
        return false;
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
     *     if (vtable+0x1d4()) return 0          (:13-14, unidentified, not modelled)
     *     p = Type->Power                                              (:12)
     *     if (UnitAbsorb || InfantryAbsorb) && ExtraPower > 0 && NumPassengers > 0
     *             p += Type->ExtraPower * NumPassengers                (:19-21)
     *     p += Upgrades[i]->Power for each upgrade slot                (:23-33)
     *     if (p <= 0 || !HasPower) return 0                            (:34)
     *     return _ftol(GetHealthRatio() * p)                           (:35-36)
     *
     * The zero test is on the WHOLE sum, so an absorber whose own Power is 0 or
     * negative still outputs once its passengers lift the sum above 0.
     *
     * GetHealthRatio @0x5F5C60:11 is `Strength / Type->Strength` as a ratio,
     * not a percentage (asm: fild, fdivr qword), returned in ST0; 0x44E7B0
     * then does `fimul` by the int sum and _ftol @0x7C5F00 truncates. Our max
     * hit points are Type->Strength. The match runs the x87 under control word
     * 0xE7F (53-bit, round toward zero, [[hypothesis-fpu-chop-mode]]), so both
     * operations chop: X87Chop below. Round-to-nearest lands 1 high wherever
     * the exact product is an integer (18/700 hp x 350: retail 8, nearest 9).
     *
     * One truncation over the whole sum: the absorbed batteries are inside the
     * health scaling, so a Bio Reactor at half health pays half of its
     * passengers too. `HasExtraPowerBonus` (@+0x668, :15-17) is dead in retail -
     * only the ctor clearing it and this one read exist - so the flat
     * +ExtraPower term it guards is deliberately not modelled. The upgrade term
     * is not modelled either: the engine has no building upgrades.
     */
    private computeOutput(object: any): number {
        let sum = object.rules.power;
        const passengers = object.absorbTrait?.getPassengerCount() ?? 0;
        if (object.rules.extraPower > 0 && passengers > 0) {
            sum += object.rules.extraPower * passengers;
        }
        if (sum <= 0 || !this.hasPower(object)) {
            return 0;
        }
        const health = object.healthTrait;
        // GetHealthRatio 0x5F5C60 divides and 0x44E7B0 multiplies on the x87
        // under chop (control word 0xE7F, [[hypothesis-fpu-chop-mode]]), then
        // _ftol truncates: 300 of 750 hit points on a 200 plant count 79, not 80.
        return Math.trunc(X87Chop.mul(X87Chop.div(health.getHitPoints(), health.getMaxHitPoints()), sum));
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
    /**
     * Whether this house holds a contribution for the object - the one test a
     * caller outside the spawn/warp/owner bookkeeping makes before an
     * `update`. A neutral capturable plant, a warped-out building and a type
     * with no power term are never added, and an `update` on them throws.
     */
    tracks(object: any): boolean {
        return this.contributionByObject.has(object);
    }
    updateFrom(object: any, action: 'add' | 'update' | 'remove', world: any) {
        if (!hasPowerTerm(object.rules))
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
    /**
     * SPEC-NET-HASHCOV-6, in debugGetState key order. Both the masked `power` and `rawPower`
     * go in: a house with a drained producer reads 0 for `power` on every client alike, so
     * `rawPower` keeps a desync in the producer contributions visible until the drain ends.
     * Skipped: player (the owner of the trait).
     */
    getHash(): number {
        const out = [this.power, this.rawPower, this.drain, this.level, this.blackoutFrames, this.drainedBuildings.size];
        for (const building of this.drainedBuildings) {
            out.push(building.id);
        }
        out.push(this.contributionByObject.size);
        for (const [object, contribution] of this.contributionByObject) {
            out.push(object.id, contribution.output, contribution.drain);
        }
        return fnv32a(out);
    }
    debugGetState() {
        return {
            power: this.power,
            rawPower: this.rawPower,
            drain: this.drain,
            level: this.level,
            blackoutFrames: this.blackoutFrames,
            drainedBuildings: [...this.drainedBuildings].map((building) => building.id),
            contributions: [...this.contributionByObject].map(([object, contribution]) => ({
                obj: object.id,
                output: contribution.output,
                drain: contribution.drain,
            })),
        };
    }
    dispose() {
        this.player = undefined;
        this.contributionByObject.clear();
        this.drainedBuildings.clear();
    }
}
