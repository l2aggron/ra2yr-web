import { clamp, fnv32a } from "@/util/math";
export class AmmoTrait {
    private _ammo: number;
    private maxAmmo: number;
    constructor(maxAmmo: number, ammo: number = maxAmmo) {
        this.maxAmmo = maxAmmo;
        this.ammo = ammo;
    }
    get ammo(): number {
        return this._ammo;
    }
    set ammo(value: number) {
        this._ammo = clamp(value, 0, this.maxAmmo);
    }
    isFull(): boolean {
        return this.ammo === this.maxAmmo;
    }

    /** SPEC-NET-HASHCOV-2. */
    getHash(): number {
        return fnv32a([this._ammo, this.maxAmmo]);
    }
    debugGetState(): { ammo: number; maxAmmo: number } {
        return { ammo: this._ammo, maxAmmo: this.maxAmmo };
    }
}
