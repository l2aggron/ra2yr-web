import { describe, expect, test } from 'bun:test';
import {
    RING_POINTS, RING_RADIUS, RING_SEGMENT_END_INTENSITY, diskLaserStartSector, diskLaserStep,
} from '@/game/diskLaserRing';

// Task yr-disk-spin-and-laser, AC-5 (SPEC-LASER-10): retail DiskLaserClass
// (Fire 0x4A71A0, Update 0x4A7340) sweeps a charge round a 16-point ring and
// then fires the real beam from the target-side point.

describe('the DiskLaser ring (SPEC-LASER-10)', () => {
    test('the 16 points sit on a 240-lepton circle, north first, clockwise', () => {
        expect(RING_POINTS.length).toBe(16);
        expect(RING_POINTS[0]).toEqual({ x: 0, y: -RING_RADIUS });
        expect(RING_POINTS[4]).toEqual({ x: RING_RADIUS, y: 0 });
        expect(RING_POINTS[8]).toEqual({ x: 0, y: RING_RADIUS });
        expect(RING_POINTS[12]).toEqual({ x: -RING_RADIUS, y: 0 });
        for (const point of RING_POINTS) {
            expect(Math.abs(Math.hypot(point.x, point.y) - RING_RADIUS)).toBeLessThan(1);
        }
    });

    test('the sweep starts on the side of the disc opposite the target', () => {
        expect(diskLaserStartSector(1000, 0)).toBe(12);   // target east -> start west
        expect(diskLaserStartSector(0, -1000)).toBe(8);   // target north -> start south
        expect(diskLaserStartSector(0, 1000)).toBe(0);    // target south -> start north
        expect(diskLaserStartSector(-1000, 0)).toBe(4);   // target west -> start east
    });

    test('steps 0..7 draw two segments outward from the start, living 8 - step frames; step 8 is the beam from the target side', () => {
        const start = diskLaserStartSector(1000, 0);
        const steps = Array.from({ length: 9 }, (_, step) => diskLaserStep(start, step));
        const ring = steps.slice(0, 8).map((s) => {
            if (s.kind !== 'ring') throw new Error('expected a ring step');
            return s;
        });
        expect(ring.map((s) => s.durationTicks)).toEqual([8, 7, 6, 5, 4, 3, 2, 1]);
        // First step: from the west point (12) to its north-west neighbour (13,
        // 202 degrees) and its south-west one (11, 157 degrees).
        expect(ring[0].halves[0]).toEqual({ from: RING_POINTS[12], to: RING_POINTS[13] });
        expect(ring[0].halves[1]).toEqual({ from: RING_POINTS[12], to: RING_POINTS[11] });
        // The last ring step of each half ends on the east point.
        expect(ring[7].halves[0].to).toEqual(RING_POINTS[4]);
        expect(ring[7].halves[1].to).toEqual(RING_POINTS[4]);
        expect(steps[8]).toEqual({ kind: 'beam', from: { x: RING_RADIUS, y: 0 } });
        expect(RING_SEGMENT_END_INTENSITY).toBe(0.5);
    });

    test('the sweep touches every ring point', () => {
        const seen = new Set<number>();
        for (let step = 0; step < 8; step++) {
            const s = diskLaserStep(5, step);
            if (s.kind !== 'ring') throw new Error('expected a ring step');
            for (const half of s.halves) for (const end of [half.from, half.to]) seen.add(RING_POINTS.indexOf(end));
        }
        expect(seen.size).toBe(16);
    });
});
