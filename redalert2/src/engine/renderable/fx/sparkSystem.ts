import type { ParticleRules } from '@/game/rules/ParticleRules';
import type { ParticleSystemRules } from '@/game/rules/ParticleSystemRules';
import { X87Chop } from '@/game/math/X87Chop';

type Position = { x: number; y: number; z: number };
type Spark = Position & {
    vx: number; vy: number; vz: number;
    pair: number; fraction: number; start: number[]; color: number[];
};

// byte_83358C: 5, 10 .. 60, 61, 62, 63, 63, 63, 62 .. 0. A spotlight steps by 8 (0x5FF390).
const LIGHT_CURVE = Array.from({ length: 80 }, (_, i) => i < 12 ? 5 * (i + 1) : Math.min(49 + i, 63, 79 - i));

// dword_AC4A0C: a deck is four levels above the ground of its cell.
const BRIDGE_LEPTONS = 416;

export class SparkSystem {
    particles: Spark[] = [];
    age = 0;
    light = 0;
    flicker = 29;

    constructor(private readonly system: ParticleSystemRules, private readonly type: ParticleRules,
        private readonly origin: Position, private readonly gravity: number, private readonly random: () => number,
        private readonly ground: (x: number, y: number) => number,
        private readonly blocked: (x: number, y: number) => boolean,
        private readonly bridge: (x: number, y: number) => boolean = () => false) {}

    get done() {
        return this.age >= this.system.sparkSpawnFrames && !this.particles.length && !this.light &&
            (this.system.oneFrameLight || !this.system.lightSize || this.age * 8 >= LIGHT_CURVE.length);
    }

    // ParticleSystemClass 0x62E840. Only the horizontal remainders are signed.
    private spawn() {
        const half = Math.trunc(this.system.particleCap / 2);
        if (half < 1) return;
        const draw = () => (this.random() * 2**32) | 0;
        const count = half + Math.abs(draw()) % half;
        const [dx = 0, dy = 0, dz = 0] = this.system.spawnDirection;
        const t = this.type;
        // The constructor 0x62B5E0 lifts a particle to the ground and picks its first colour.
        const ground = this.ground(this.origin.x, this.origin.y);
        const z0 = Number.isFinite(ground) ? Math.max(this.origin.z, ground) : this.origin.z;
        const [from, to] = [t.startColor1, t.startColor2];
        const ranged = [...from, ...to].some(c => c);
        for (let i = 0; i < count; i++) {
            const x = draw() % Math.max(1, t.xVelocity);
            const y = draw() % Math.max(1, t.yVelocity);
            const z = t.minZVelocity + Math.abs(draw()) % Math.max(1, t.zVelocityRange);
            const length = Math.hypot(x + dx, y + dy, z + dz);
            const scale = length ? Math.hypot(x, y, z) / length : 0;
            const mix = ranged ? this.random() : 0;
            const start = ranged ? from.map((c, k) => Math.trunc(c + (to[k] - c) * mix)) : t.colorList[0];
            this.particles.push({ ...this.origin, z: z0, start, vx: (x + dx) * scale, vy: (y + dy) * scale,
                vz: (z + dz) * scale, pair: 0, fraction: 0, color: [] });
        }
    }

    // ParticleClass 0x62C6E0 and 0x62CEC0. A new particle moves immediately.
    private advance(p: Spark) {
        const from = { x: p.x, y: p.y, z: p.z };
        p.vz -= this.gravity;
        p.x = Math.trunc(p.x + p.vx);
        p.y = Math.trunc(p.y + p.vy);
        // The step takes gravity off a second time (0x62C6E0, asm 962093).
        p.z = Math.trunc(p.z + p.vz - this.gravity);
        const ground = this.ground(p.x, p.y);
        const deck = ground + BRIDGE_LEPTONS;
        if ((p.z < deck) !== (from.z < deck) &&
            (this.bridge(p.x, p.y) || this.bridge(from.x, from.y))) return false;
        const height = p.z - ground;
        if (height < 0 || (height < 150 && this.blocked(p.x, p.y))) return false;
        const colors = this.type.colorList;
        p.fraction += this.type.colorSpeed + this.random() * 0.05;
        if (p.fraction > 1) {
            if (p.pair + 2 < colors.length) {
                p.pair++;
                p.fraction = 0;
            } else p.fraction = 1;
        }
        const a = p.pair ? colors[p.pair] : p.start, b = colors[p.pair + 1] ?? a;
        p.color = a.map((c, i) => c + (b[i] - c) * p.fraction);
        return true;
    }

    step() {
        const s = this.system;
        const remaining = s.sparkSpawnFrames - this.age;
        if (remaining > 0 && (remaining === 1 || this.random() <= s.spawnSparkPercentage)) {
            this.spawn();
        }
        // 0x62E840 updates +0xF4 for every remaining frame, including failed rolls.
        if (remaining > 0 && s.oneFrameLight) {
            const r = this.random();
            this.flicker = Math.max(17, Math.min(41, this.flicker + (r < .3 ? -3 : r < .6 ? 3 : 0)));
        }
        this.particles = this.particles.filter(p => this.advance(p));
        // 0x62E280 sizes the one-frame light by the live particles and reads the curve at +0xF4.
        const index = s.oneFrameLight ? this.flicker : this.age * 8;
        const size = !s.oneFrameLight ? s.lightSize : !this.particles.length ? 0
            : Math.trunc(X87Chop.mul(Math.min(1, Math.max(.4, X87Chop.div(this.particles.length, s.particleCap))), s.lightSize));
        this.light = Math.trunc((LIGHT_CURVE[index] ?? 0) * size / 64);
        this.age++;
    }
}
