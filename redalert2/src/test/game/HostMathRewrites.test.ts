import { describe, expect, test } from 'bun:test';
import { diskLaserStartSector, RING_POINTS, RING_POINT_COUNT } from '@/game/diskLaserRing';
import { fleeFacing8 } from '@/game/gameobject/unit/crush';

// Task net-determinism-gate AC-14: the host-independent rewrites keep the old results.

// RING_POINTS as the former formula (round(cos|sin(0.0174532925199433 * deg) * 240)) produced them.
const RECORDED_RING = [
    [0, -240], [90, -223], [170, -170], [221, -94], [240, 0], [223, 90], [170, 170], [94, 221],
    [0, 240], [-90, 223], [-170, 170], [-221, 94], [-240, 0], [-223, -90], [-138, -197], [-54, -234],
];
const RING_ANGLES = [270, 292, 315, 337, 0, 22, 45, 67, 90, 112, 135, 157, 180, 202, 235, 257];

// The former implementations, with the host Math.atan2.
function oldStartSector(dx: number, dy: number): number {
    const angle = Math.atan2(-dy, dx);
    const facing = Math.round((angle - Math.PI / 2) * -10430.06004058427) & 0xffff;
    return ((((facing >> 11) + 1) >> 1) & 0xf) + 8 & 0xf;
}
function oldFlee(self: { x: number; y: number }, attacker: { x: number; y: number }, roll: number): number {
    const angle = Math.atan2(Math.floor(attacker.y) - Math.floor(self.y), Math.floor(self.x) - Math.floor(attacker.x));
    const dir16 = Math.trunc((angle - Math.PI / 2) * -10430.06004058427) & 0xffff;
    return ((((dir16 >> 12) + 1) >> 1 & 7) + roll - 2) & 7;
}

/** Bearings (radians) whose distance to every `step`-wide boundary (offset by half a step) exceeds 1e-4. */
function safeBearings(step: number): number[] {
    const out: number[] = [];
    for (let k = 0; k < 720; k++) {
        const bearing = (k / 720) * 2 * Math.PI + 0.0037;
        const phase = ((bearing / step) + 0.5) % 1;
        const distance = Math.min(phase, 1 - phase) * step;
        if (distance > 1e-4) {
            out.push(bearing);
        }
    }
    return out;
}

describe('host-math rewrites keep their results', () => {
    test('AC-14: RING_POINTS equals the values of the former cos/sin formula', () => {
        expect(RING_POINTS.map((p) => [p.x, p.y])).toEqual(RECORDED_RING);
        const formula = RING_ANGLES.map((deg) => [
            Math.round(Math.cos(0.0174532925199433 * deg) * 240) + 0,
            Math.round(Math.sin(0.0174532925199433 * deg) * 240) + 0,
        ]);
        expect(RECORDED_RING).toEqual(formula);
    });

    test('AC-14: diskLaserStartSector matches the old results on the 16 reference bearings', () => {
        for (const p of RING_POINTS) {
            expect(diskLaserStartSector(p.x, p.y)).toBe(oldStartSector(p.x, p.y));
        }
        expect(RING_POINTS.map((p) => diskLaserStartSector(p.x, p.y))).toHaveLength(RING_POINT_COUNT);
    });

    test('AC-14: diskLaserStartSector matches the old results on a grid away from sector boundaries', () => {
        const bearings = safeBearings(Math.PI / 8);
        expect(bearings.length).toBeGreaterThan(600);
        for (const bearing of bearings) {
            for (const radius of [300, 1280, 5000]) {
                const dx = Math.cos(bearing) * radius;
                const dy = Math.sin(bearing) * radius;
                expect(diskLaserStartSector(dx, dy)).toBe(oldStartSector(dx, dy));
            }
        }
    });

    test('AC-14: fleeFacing8 matches the old results on the 8 reference bearings and a grid', () => {
        const self = { x: 5000, y: 5000 };
        const bearings = [...Array.from({ length: 8 }, (_, k) => (k * Math.PI) / 4), ...safeBearings(Math.PI / 4)];
        for (const bearing of bearings) {
            for (const roll of [0, 2, 4]) {
                const attacker = { x: self.x + Math.round(Math.cos(bearing) * 1000), y: self.y + Math.round(Math.sin(bearing) * 1000) };
                expect(fleeFacing8(self, attacker, roll)).toBe(oldFlee(self, attacker, roll));
            }
        }
    });

    test('AC-14: coincident points give the old Math.atan2 result (angle 0), not pi/2', () => {
        expect(oldStartSector(0, 0)).toBe(12);
        expect(diskLaserStartSector(0, 0)).toBe(12);
        // Old Math.atan2(+0, -0) gave pi (sector 4) here; retail fpatan of a zero vector, and the new code, give 0.
        expect(diskLaserStartSector(-0, -0)).toBe(12);
        const self = { x: 5000.7, y: 5000.2 };
        for (const attacker of [{ x: 5000.7, y: 5000.2 }, { x: 5000.1, y: 5000.9 }]) {
            for (const roll of [0, 2, 4, 7]) {
                expect(fleeFacing8(self, attacker, roll)).toBe(oldFlee(self, attacker, roll));
            }
        }
    });

    test('AC-14: the four axis directions match the old results, both signs', () => {
        for (const d of [1, -1, 300, -300, 5000, -5000]) {
            expect(diskLaserStartSector(d, 0)).toBe(oldStartSector(d, 0));
            expect(diskLaserStartSector(0, d)).toBe(oldStartSector(0, d));
            const self = { x: 5000, y: 5000 };
            for (const attacker of [{ x: 5000 + d, y: 5000 }, { x: 5000, y: 5000 + d }]) {
                for (const roll of [0, 3]) {
                    expect(fleeFacing8(self, attacker, roll)).toBe(oldFlee(self, attacker, roll));
                }
            }
        }
    });
});
