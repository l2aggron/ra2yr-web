import { fnv32a, pushHashString } from '@/util/math';
export class SuperWeaponsTrait {
    readonly rechargeTimes = new Map<string, number>();
    declare superWeaponTarget?: { rx: number; ry: number };
    private superWeapons: Map<string, any>;
    constructor() {
        this.superWeapons = new Map();
    }
    getAll(): any[] {
        return [...this.superWeapons.values()];
    }
    add(superWeapon: any): void {
        this.superWeapons.set(superWeapon.name, superWeapon);
    }
    has(name: string): boolean {
        return this.superWeapons.has(name);
    }
    get(name: string): any | undefined {
        return this.superWeapons.get(name);
    }
    remove(name: string): void {
        this.superWeapons.delete(name);
    }

    /**
     * SPEC-NET-HASHCOV-2: the count, then each super weapon in insertion order: its key
     * (length, then char codes), status, charge and recharge ticks, gift and one-time flags.
     */
    getHash(): number {
        const out = [this.superWeapons.size];
        for (const [name, superWeapon] of this.superWeapons) {
            out.push(name.length);
            for (let i = 0; i < name.length; i++) {
                out.push(name.charCodeAt(i));
            }
            out.push(
                superWeapon.status,
                superWeapon.chargeTicks,
                superWeapon.rechargeTicks,
                superWeapon.isGift ? 1 : 0,
                superWeapon.oneTimeOnly ? 1 : 0,
            );
            if (superWeapon.readyWhileHeld || superWeapon.runningWhileHeld) {
                out.push((superWeapon.readyWhileHeld ? 1 : 0) | (superWeapon.runningWhileHeld ? 2 : 0));
            }
        }
        // Empty fields append nothing to legacy skirmish hashes.
        for (const name of [...this.rechargeTimes.keys()].sort()) {
            pushHashString(out, name);
            out.push(this.rechargeTimes.get(name)!);
        }
        if (this.superWeaponTarget) out.push(this.superWeaponTarget.rx, this.superWeaponTarget.ry);
        return fnv32a(out);
    }
    debugGetState(): {
        count: number;
        superWeapons: Array<{ name: string; status: number; chargeTicks: number; rechargeTicks: number; isGift: boolean; oneTimeOnly: boolean }>;
    } {
        return {
            count: this.superWeapons.size,
            superWeapons: [...this.superWeapons].map(([name, superWeapon]) => ({
                name,
                status: superWeapon.status,
                chargeTicks: superWeapon.chargeTicks,
                rechargeTicks: superWeapon.rechargeTicks,
                isGift: !!superWeapon.isGift,
                oneTimeOnly: !!superWeapon.oneTimeOnly,
            })),
        };
    }
}
