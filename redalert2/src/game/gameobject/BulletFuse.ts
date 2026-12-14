import { Vector3 } from '@/game/math/Vector3';
import { fnv32a, pushHashDouble } from '@/util/math';

export enum FuseVerdict {
    /** Keep flying. */
    Flying = 0,
    /** Close enough to the recorded aim point to count as a hit. */
    Hit = 1,
    /** Was inside the miss radius and is now receding from the aim point. */
    Missed = 2
}

/**
 * Retail's BulletData sub-object (BulletClass+0xB8): the arming countdown and
 * the proximity test that decides whether a bullet goes off near its aim point.
 *
 * The radii are hardcoded in BulletData::Advance 0x4E11F0 - the `Proximity=`
 * projectile key is parsed into BulletTypeClass+0x29F and never read by any
 * code, so it plays no part here. BulletData::Init 0x4E1130 seeds the running
 * distance with the FULL launch distance while Advance compares halved
 * distances, which is why the first armed tick can never report a miss.
 */
export class BulletFuse {
    /**
     * BulletData::Advance: compared against the HALVED distance - a halved
     * distance under 32 (a real distance under 64 leptons) counts as a hit.
     */
    static readonly HIT_RADIUS = 0x20;
    /**
     * BulletData::Advance: compared against the HALVED distance - a halved
     * distance under 256 (a real distance under 512 leptons) can count as a miss.
     */
    static readonly MISS_RADIUS = 0x100;

    private readonly location: Vector3;
    private readonly armDelay: number;
    private ticks = 0;
    private distance: number;

    /**
     * @param from  where the bullet was launched from
     * @param to    the target point, recorded once at launch and never updated
     * @param armDelay ticks of flight before the fuse may fire
     */
    constructor(from: Vector3, to: Vector3, armDelay: number) {
        this.location = to.clone();
        this.armDelay = armDelay;
        this.distance = Math.trunc(to.clone().sub(from).length());
    }

    /** One tick of flight. Returns what retail's Advance returns: 0, 1 or 2. */
    advance(current: Vector3): FuseVerdict {
        this.ticks++;
        if (this.ticks < this.armDelay) {
            return FuseVerdict.Flying;
        }
        // Retail truncates the distance to an int before halving it.
        const distance = Math.trunc(Math.trunc(current.clone().sub(this.location).length()) / 2);
        if (distance < BulletFuse.HIT_RADIUS) {
            return FuseVerdict.Hit;
        }
        if (distance < BulletFuse.MISS_RADIUS && this.distance < distance) {
            return FuseVerdict.Missed;
        }
        this.distance = distance;
        return FuseVerdict.Flying;
    }

    /**
     * SPEC-NET-HASHCOV-7, in debugGetState key order: ticks, distance (an int, truncated), the
     * aim point as three doubles. Skipped: armDelay (set in the constructor, never written).
     */
    getHash(): number {
        const out: number[] = [this.ticks, this.distance];
        pushHashDouble(out, this.location.x);
        pushHashDouble(out, this.location.y);
        pushHashDouble(out, this.location.z);
        return fnv32a(out);
    }

    debugGetState(): { ticks: number; distance: number; location: number[] } {
        return { ticks: this.ticks, distance: this.distance, location: [this.location.x, this.location.y, this.location.z] };
    }
}
