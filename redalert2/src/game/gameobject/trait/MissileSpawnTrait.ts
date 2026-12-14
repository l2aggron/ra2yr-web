import { CollisionType } from '@/game/gameobject/unit/CollisionType';
import { NotifyDestroy } from './interface/NotifyDestroy';
import { GameObject } from '@/game/gameobject/GameObject';
import { World } from '@/game/World';
import { fnv32a, pushHashString } from '@/util/math';
/**
 * The attacker a spawned missile's blast names: its launcher while that lives,
 * nobody once it is gone. Retail TechnoClass::RegisterDestruction @0x702D40
 * credits the missile's SpawnOwner (TechnoClass+0x2D4), and
 * TechnoClass::PointerExpired @0x7077C0 clears SpawnOwner when the launcher
 * expires, so a missile that outlives its launcher scores nobody. Both
 * detonation sites use this helper: the arrival callback in AirSpawnTrait and
 * the destroyed-in-flight path below. VeteranTrait[NotifyTargetDestroy.onDestroy]
 * already refuses to score a destroyed source (VeteranTrait.ts:80, early return), so
 * this is not the only gate; it makes the attacker shape match retail.
 */
export function missileBlastScorer(launcher: GameObject): GameObject | undefined {
    return launcher.isDestroyed ? undefined : launcher;
}
export class MissileSpawnTrait {
    private warhead?: any;
    private damage?: number;
    private launcher?: GameObject;
    private inFlight = false;
    /** Handed to the locomotor: RocketLocomotionClass::IsInFlight @0x661F90 (states 3..5). */
    markInFlight(): void {
        this.inFlight = true;
    }
    isInFlight(): boolean {
        return this.inFlight;
    }
    setWarhead(warhead: any): this {
        this.warhead = warhead;
        return this;
    }
    setDamage(damage: number): this {
        this.damage = damage;
        return this;
    }
    setLauncher(launcher: GameObject): this {
        this.launcher = launcher;
        return this;
    }
    [NotifyDestroy.onDestroy](gameObject: GameObject, world: World): void {
        if (this.warhead && this.damage && this.launcher) {
            // The scorer is the missile's SpawnOwner (see missileBlastScorer); the player stays set.
            // The destroyer is the missile itself (retail 0x663030 c:509047), read by the loss counters.
            const scorer = missileBlastScorer(this.launcher);
            this.warhead.detonate(world, this.damage, gameObject.tile, gameObject.tileElevation, gameObject.position.worldPosition, gameObject.zone, CollisionType.None, world.createTarget(undefined, gameObject.tile), { player: gameObject.owner, obj: scorer, destroyer: gameObject, weapon: undefined } as any, false, undefined, undefined);
        }
    }
    dispose(): void {
        this.launcher = undefined;
    }
    /** SPEC-NET-HASHCOV-6, in debugGetState key order. The warhead goes in as its name. */
    getHash(): number {
        const out: number[] = [];
        pushHashString(out, this.warhead?.rules?.name);
        out.push(this.damage ?? -1, this.launcher?.id ?? -1, this.inFlight ? 1 : 0);
        return fnv32a(out);
    }
    debugGetState(): { warhead: string | null; damage: number; launcher: number; inFlight: boolean } {
        return { warhead: this.warhead?.rules?.name ?? null, damage: this.damage ?? -1, launcher: this.launcher?.id ?? -1, inFlight: this.inFlight };
    }
}
