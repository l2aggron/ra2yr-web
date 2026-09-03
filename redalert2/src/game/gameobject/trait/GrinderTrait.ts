/**
 * Yuri's Grinder (`Grinding=yes`): counts the units fed into it.
 *
 * Retail plays the building's `SpecialAnim` one pass per unit ground -
 * `ClearAnims(Active)` then `PlayNthAnim(Special)` at @0x519630 for infantry
 * and @0x739EC0 for a vehicle, both gated on `BuildingTypeClass` `Grinding` -
 * and replays the `ActiveAnim` when that pass expires (@0x44E8F0). The renderer
 * has no event feed, it polls the game object the way it polls
 * `attackTrait.attackState` and `factoryTrait.status`, so what it needs is a
 * value that changes on each grind rather than a one-shot flag: a count is that
 * value and it needs no clearing pass in the sim.
 */
export class GrinderTrait {
    private unitsGround: number = 0;
    getUnitsGround(): number {
        return this.unitsGround;
    }
    notifyUnitGround(): void {
        this.unitsGround++;
    }
    getHash(): number {
        return this.unitsGround;
    }
    debugGetState() {
        return { unitsGround: this.unitsGround };
    }
}
