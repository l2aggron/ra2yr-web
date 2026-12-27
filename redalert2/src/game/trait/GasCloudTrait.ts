import { GasParticleSystem } from "@/game/gas/GasParticleSystem";
import { GasParticleType } from "@/game/gas/GasParticle";
import { NotifyTick } from "@/game/trait/interface/NotifyTick";
import { Warhead } from "@/game/Warhead";
import { Coords } from "@/game/Coords";
import { getAnimMiddleTicks } from "@/game/art/animDuration";
import { fnv32a, pushHashString } from '@/util/math';
interface TrackedAnimation {
    spawnsParticle: GasParticleType;
    numParticles: number;
    middleOffsetTicks: number;
    tile: any;
    location: {
        x: number;
        y: number;
    };
    /**
     * The house AnimClass::SetOwnerHouse 0x424CA0 stores on the animation
     * (+0x180). Nothing here reads it: the particles go into the unowned global
     * system, whose OwnerHouse is what a gas pulse credits (SPEC-GAS-10).
     */
    owner?: any;
}
/**
 * The single global gas particle system for the scenario (SPEC-GAS-3,
 * PostLoadInitScenario .text:00684FF6 -> the global 0xA8ED78) and the
 * anim-middle-frame emission hook (SPEC-GAS-4, AnimClass::Middle 0x424F00):
 * every animation whose type declares SpawnsParticle is tracked here from the
 * tick it starts, and emits NumParticles once, on the tick its own middle
 * frame is reached.
 */
export class GasCloudTrait {
    public readonly system: GasParticleSystem;
    private tracked: {
        anim: TrackedAnimation;
        middleTick: number;
        emitted: boolean;
    }[] = [];
    constructor(house: any) {
        this.system = new GasParticleSystem(house);
    }
    trackAnimation(anim: TrackedAnimation, game: any): void {
        this.tracked.push({ anim, middleTick: game.currentTick + anim.middleOffsetTicks, emitted: false });
    }
    /**
     * The entry point a caller reaches whenever it plays an animation in the
     * sim (AnimClass::Middle 0x424F00's caller side): resolves the art's own
     * `SpawnsParticle`/`NumParticles` and, when present, tracks the anim so it
     * emits at its own middle frame. WHICH animation to play for a given event
     * is the caller's: the one production caller is the InfDeath=8 death,
     * VIRUSD (Warhead.playVirusDeath). An art name with no SpawnsParticle is a
     * no-op here, same as any other animation.
     * The emission location is always the anim's own tile centre - never a
     * separately supplied point - so the spawned particle's birth cell and its
     * first location agree (GasParticle's damage tick resolves the cell from
     * location, not from the birth-tile record).
     */
    playAnimation(animName: string, tile: any, game: any, owner?: any): void {
        const art = game.art.getAnimation(animName);
        if (!art.spawnsParticle) {
            return;
        }
        this.trackAnimation({
            spawnsParticle: this.resolveParticleType(art.spawnsParticle, game),
            numParticles: art.numParticles,
            // The first AnimClass::Update only clears the flag at +0x19C.
            middleOffsetTicks: getAnimMiddleTicks(art) + 1,
            tile,
            location: Coords.tileToWorld(tile.rx + 0.5, tile.ry + 0.5),
            owner,
        }, game);
    }
    /**
     * One particle of the animation's `SpawnsParticle`, emitted now rather than
     * at a middle frame: the NotHuman and Paradrop arms of
     * InfantryClass::ReceiveDamage 0x517FA0 (InfantryClass_ReceiveDamage_0x517FA0.c:186-200
     * and :223-237) build the animation, call ParticleSystemClass::SpawnParticle
     * 0x62E430 once on the global system (`mov ecx, dword_A8ED78`,
     * gamemd.exe.asm:498672 and :498808) and delete the animation at once
     * (vtable +0x20 with 1), so it never reaches its own middle frame. The
     * emission goes through the same post-tick pass as playAnimation's, so the
     * particle is not ticked on the frame it is born.
     */
    spawnParticleOf(animName: string, tile: any, game: any): void {
        const art = game.art.getAnimation(animName);
        if (!art.spawnsParticle) {
            return;
        }
        this.trackAnimation({
            spawnsParticle: this.resolveParticleType(art.spawnsParticle, game),
            numParticles: 1,
            middleOffsetTicks: 0,
            tile,
            location: Coords.tileToWorld(tile.rx + 0.5, tile.ry + 0.5),
        }, game);
    }
    /** [Particles] -> GasParticleType, resolving Warhead and the NextParticle chain (SPEC-GAS-1/15/26). */
    private resolveParticleType(name: string, game: any, seen: Set<string> = new Set()): GasParticleType {
        if (seen.has(name)) {
            throw new Error(`Particle type "${name}" NextParticle chain cycles back to itself`);
        }
        seen.add(name);
        const rules = game.rules.getParticle(name);
        const [offsetX, offsetY] = rules.nextParticleOffset;
        return {
            name,
            // ceiling: an absent Image falls back to the section name (the retail ParticleTypeClass
            // ctor default, read from the YRpp layout, not re-checked in our decompile).
            image: rules.image || name,
            translucency: rules.translucency,
            startStateAI: rules.startStateAI,
            maxDC: rules.maxDC,
            maxEC: rules.maxEC,
            damage: rules.damage,
            warhead: new Warhead(game.rules.getWarhead(rules.warhead)),
            windEffect: rules.windEffect,
            stateAIAdvance: rules.stateAIAdvance,
            endStateAI: rules.endStateAI,
            deleteOnStateLimit: rules.deleteOnStateLimit,
            nextParticle: rules.nextParticle ? this.resolveParticleType(rules.nextParticle, game, seen) : undefined,
            nextParticleOffset: rules.nextParticle ? { x: offsetX ?? 0, y: offsetY ?? 0 } : undefined,
        };
    }
    /**
     * The system ticks first, then this frame's emissions are added: a
     * particle is not ticked on the frame it is born, so its first damage
     * tick lands exactly MaxDC frames after emission (AC-14) and it keeps its
     * full RemainingEC.
     */
    [NotifyTick.onTick](game: any): void {
        this.system[NotifyTick.onTick](game);
        for (const entry of this.tracked) {
            if (!entry.emitted && game.currentTick >= entry.middleTick) {
                for (let i = 0; i < entry.anim.numParticles; i++) {
                    this.system.spawnParticle(entry.anim.spawnsParticle, entry.anim.tile, entry.anim.location, { x: 0, y: 0 }, 0, game);
                }
                entry.emitted = true;
            }
        }
        this.tracked = this.tracked.filter(entry => !entry.emitted);
    }
    /**
     * SPEC-NET-HASHCOV-6, in debugGetState key order. The particle system first
     * (GasParticleSystem.getHash), then each tracked animation: particle type ([Particles] section name),
     * numParticles, middleOffsetTicks, tile rx, ry, middleTick, emitted. Skipped: anim.location
     * (the tile centre); anim.owner (nothing reads it, see TrackedAnimation).
     */
    getHash(): number {
        const out = [this.system.getHash(), this.tracked.length];
        for (const entry of this.tracked) {
            const anim = entry.anim;
            pushHashString(out, anim.spawnsParticle?.name);
            out.push(anim.numParticles, anim.middleOffsetTicks, anim.tile?.rx ?? -1, anim.tile?.ry ?? -1, entry.middleTick, entry.emitted ? 1 : 0);
        }
        return fnv32a(out);
    }
    debugGetState(): Record<string, unknown> {
        return {
            ...this.system.debugGetState(),
            tracked: this.tracked.map((entry) => ({
                particleType: entry.anim.spawnsParticle?.name ?? null,
                numParticles: entry.anim.numParticles,
                middleOffsetTicks: entry.anim.middleOffsetTicks,
                tileRx: entry.anim.tile?.rx ?? -1,
                tileRy: entry.anim.tile?.ry ?? -1,
                middleTick: entry.middleTick,
                emitted: entry.emitted,
            })),
        };
    }
}
