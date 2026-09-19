import { GasParticleSystem } from "@/game/gas/GasParticleSystem";
import { GasParticleType } from "@/game/gas/GasParticle";
import { NotifyTick } from "@/game/trait/interface/NotifyTick";
import { Warhead } from "@/game/Warhead";
import { Coords } from "@/game/Coords";
import { getAnimDurationTicks } from "@/game/art/animDuration";
interface TrackedAnimation {
    spawnsParticle: GasParticleType;
    numParticles: number;
    durationTicks: number;
    tile: any;
    location: {
        x: number;
        y: number;
    };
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
        this.tracked.push({ anim, middleTick: game.currentTick + Math.floor(anim.durationTicks / 2), emitted: false });
    }
    /**
     * The entry point a caller reaches whenever it plays an animation in the
     * sim (AnimClass::Middle 0x424F00's caller side): resolves the art's own
     * `SpawnsParticle`/`NumParticles` and, when present, tracks the anim so it
     * emits at its own middle frame. WHICH animation to play for a given event
     * -- e.g. VIRUSD on a Virus kill -- is a companion task's job; an art name
     * with no SpawnsParticle is a no-op here, same as any other animation.
     * The emission location is always the anim's own tile centre - never a
     * separately supplied point - so the spawned particle's birth cell and its
     * first location agree (GasParticle's damage tick resolves the cell from
     * location, not from the birth-tile record).
     */
    playAnimation(animName: string, tile: any, game: any): void {
        const art = game.art.getAnimation(animName);
        if (!art.spawnsParticle) {
            return;
        }
        this.trackAnimation({
            spawnsParticle: this.resolveParticleType(art.spawnsParticle, game),
            numParticles: art.numParticles,
            durationTicks: getAnimDurationTicks(art),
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
}
