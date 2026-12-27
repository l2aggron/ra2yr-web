import type { ParticleRules } from '@/game/rules/ParticleRules';
import type { ParticleSystemRules } from '@/game/rules/ParticleSystemRules';

type Position = { x: number; y: number; z: number };
type Spark = Position & {
    vx: number; vy: number; vz: number;
    pair: number; fraction: number; color: number[];
};

// 0x5FF390, 0x5FF850. Measured for SparkSys, LightSize=15.
const levels = [1, 10, 14, 12, 11, 9, 7, 5, 3, 1];

export class SparkSystem {
    particles: Spark[] = [];
    age = 0;
    light = 0;
    flicker = 29;

    constructor(private readonly system: ParticleSystemRules, private readonly type: ParticleRules,
        private readonly origin: Position, private readonly gravity: number, private readonly random: () => number,
        private readonly ground: (x: number, y: number) => number,
        private readonly building: (x: number, y: number) => boolean) {}

    get done() {
        return this.age >= this.system.sparkSpawnFrames && !this.particles.length && !this.light &&
            (this.system.oneFrameLight || !this.system.lightSize || this.age >= levels.length);
    }

    // ParticleSystemClass 0x62E840. Only the horizontal remainders are signed.
    private spawn() {
        const half = Math.trunc(this.system.particleCap / 2);
        if (half < 1) return;
        const draw = () => (this.random() * 2**32) | 0;
        const count = half + Math.abs(draw()) % half;
        const [dx = 0, dy = 0, dz = 0] = this.system.spawnDirection;
        const t = this.type;
        for (let i = 0; i < count; i++) {
            const x = draw() % Math.max(1, t.xVelocity);
            const y = draw() % Math.max(1, t.yVelocity);
            const z = t.minZVelocity + Math.abs(draw()) % Math.max(1, t.zVelocityRange);
            const length = Math.hypot(x + dx, y + dy, z + dz);
            const scale = length ? Math.hypot(x, y, z) / length : 0;
            this.particles.push({ ...this.origin, vx: (x + dx) * scale, vy: (y + dy) * scale,
                vz: (z + dz) * scale, pair: 0, fraction: 0, color: [] });
        }
    }

    // ParticleClass 0x62C6E0 and 0x62CEC0. A new particle moves immediately.
    private advance(p: Spark) {
        p.vz -= this.gravity;
        p.x = Math.round(p.x + p.vx);
        p.y = Math.round(p.y + p.vy);
        p.z = Math.round(p.z + p.vz);
        const height = p.z - this.ground(p.x, p.y);
        if (height < 0 || (height < 150 && this.building(p.x, p.y))) return false;
        const colors = this.type.colorList;
        p.fraction += this.type.colorSpeed + this.random() * 0.05;
        if (p.fraction > 1) {
            if (p.pair + 2 < colors.length) {
                p.pair++;
                p.fraction = 0;
            } else p.fraction = 1;
        }
        const a = colors[p.pair], b = colors[p.pair + 1] ?? a;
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
        // 0x62E280 uses the spotlight index at +0xF4 (word 61).
        // ceiling: only every eighth sample at LightSize=15 is known. Replace
        // interpolation and scaling with the raw 0x5FF390 table when available.
        const index = s.oneFrameLight ? this.flicker : this.age * 8;
        const k = Math.floor(index / 8);
        const a = levels[k] ?? 0, b = levels[k + 1] ?? 0;
        const level = a + (b - a) * (index % 8) / 8;
        const intensity = !s.oneFrameLight ? 1 : !this.particles.length ? 0
            : Math.min(1, Math.max(.4, this.particles.length / s.particleCap));
        this.light = Math.trunc(level * s.lightSize * intensity / 15);
        this.age++;
    }
}
