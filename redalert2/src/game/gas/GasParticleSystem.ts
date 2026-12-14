import { GasParticle, GasParticleType } from "@/game/gas/GasParticle";
import { NotifyTick } from "@/game/trait/interface/NotifyTick";
import { fnv32a } from '@/util/math';
/**
 * Retail ParticleSystemClass under BehavesLike=Gas (ParticleSystemClass::Update
 * 0x62FD60 -> the Gas-system handler 0x62E6D0): ticks every particle it holds,
 * then replaces each expired one with its NextParticle successor. Unlike its
 * type's own `Lifetime`, this system never self-destructs (SPEC-GAS-3) - the
 * global scenario instance is the only one this engine creates, so that case
 * is simply never implemented.
 */
export class GasParticleSystem {
    public particles: GasParticle[] = [];
    private nextId = 0;
    constructor(public readonly house: any) {
    }
    spawnParticle(type: GasParticleType, tile: any, location: {
        x: number;
        y: number;
    }, velocity: {
        x: number;
        y: number;
    }, speed: number, game: any): GasParticle {
        const particle = this.createParticle(type, tile, location, velocity, speed, game);
        this.particles.push(particle);
        return particle;
    }
    private createParticle(type: GasParticleType, tile: any, location: {
        x: number;
        y: number;
    }, velocity: {
        x: number;
        y: number;
    }, speed: number, game: any): GasParticle {
        // ParticleClass::ctor 0x62B5E0: RemainingEC = |Random % MaxEC| + MaxEC,
        // uniform in [MaxEC, 2*MaxEC - 1], drawn from the synced RNG.
        const remainingEC = game.generateRandomInt(0, type.maxEC - 1) + type.maxEC;
        return new GasParticle(this.nextId++, type, tile, { ...location }, { ...velocity }, speed, remainingEC);
    }
    [NotifyTick.onTick](game: any): void {
        for (const particle of this.particles) {
            particle.tick(game, this.house);
        }
        const survivors: GasParticle[] = [];
        for (const particle of this.particles) {
            if (!particle.expired) {
                survivors.push(particle);
                continue;
            }
            const nextType = particle.type.nextParticle;
            if (!nextType) {
                continue;
            }
            const offset = particle.type.nextParticleOffset ?? { x: 0, y: 0 };
            const successor = this.createParticle(nextType, particle.tile, { x: particle.location.x + offset.x, y: particle.location.y + offset.y }, particle.velocity, particle.speed, game);
            survivors.push(successor);
        }
        this.particles = survivors;
    }
    /** The system's share of GasCloudTrait.getHash (SPEC-NET-HASHCOV-6). Skipped: house (set at construction). */
    getHash(): number {
        const out = [this.nextId, this.particles.length];
        for (const particle of this.particles) {
            out.push(particle.getHash());
        }
        return fnv32a(out);
    }
    debugGetState(): { nextId: number; particles: Array<ReturnType<GasParticle['debugGetState']>> } {
        return { nextId: this.nextId, particles: this.particles.map((particle) => particle.debugGetState()) };
    }
}
