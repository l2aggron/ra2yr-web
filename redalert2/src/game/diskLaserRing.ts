/**
 * The geometry of retail's DiskLaserClass (`[DiskLaser] DiskLaser=yes`): a
 * charge sweeps round a ring of 16 points hugging the firer, from the point
 * opposite the target out along both halves of the ring at once, and meets on
 * the target side, where the real beam leaves for the target.
 *
 * Retail: `DiskLaserClass::Fire 0x4A71A0` (gamemd.exe.c:140446) picks the start
 * sector; `Update 0x4A7340` (.c:140534) draws one step per call that finds its
 * delay counter at 0; the ring table `dword_8A0180/84` is built by the
 * initialiser at .c:140300-140412. The link that steps through it lives in the
 * simulation (DiskLaserTrait); this module is the pure part a test can pin.
 */
import { GameMath } from '@/game/math/GameMath';
export const RING_POINT_COUNT = 16;
/** Ring radius in leptons (`* 240.0` in the table initialiser). */
export const RING_RADIUS = 240;
/** Steps before both halves meet: (start + 8) % 16 == (start - 8) % 16. */
export const SWEEP_STEPS = 8;
/** Retail EndIntensity of a ring segment's LaserDrawClass (`0.5f`, .c:140830, .c:140877); the final beam's is 0 (.c:140754). */
export const RING_SEGMENT_END_INTENSITY = 0.5;

// The 16 table points as literals, so no sin or cos runs in the simulation (a host
// engine may round them differently). They are round(cos * 240), round(sin * 240) of
// the angles in degrees below, copied from the initialiser, including its irregular
// 235 (a 225 would be regular) and the 22/67/112/157 roundings. Point 0 is straight
// north (y < 0 is north in lepton space), point 4 east, point 8 south, point 12 west.
// The decompile labels the x term `ArcTan2`; it can only be the cosine (the
// points lie on a circle) - an inference, not a read.
// Angles: 270, 292, 315, 337, 0, 22, 45, 67, 90, 112, 135, 157, 180, 202, 235, 257.
export const RING_POINTS: ReadonlyArray<{ x: number; y: number }> = [
    { x: 0, y: -240 }, { x: 90, y: -223 }, { x: 170, y: -170 }, { x: 221, y: -94 },
    { x: 240, y: 0 }, { x: 223, y: 90 }, { x: 170, y: 170 }, { x: 94, y: 221 },
    { x: 0, y: 240 }, { x: -90, y: 223 }, { x: -170, y: 170 }, { x: -221, y: 94 },
    { x: -240, y: 0 }, { x: -223, y: -90 }, { x: -138, y: -197 }, { x: -54, y: -234 },
];

/**
 * Sector (0 = north, clockwise, 16 of them) that `Fire` starts the sweep from:
 * the sector of the firer-to-target bearing, plus 8, so the sweep begins on
 * the far side of the firer. dx, dy are target minus firer in leptons.
 */
export function diskLaserStartSector(dx: number, dy: number): number {
    // Retail CalcAngle(firer.y - target.y, target.x - firer.x): counter-clockwise
    // from east. The 16-bit facing is (angle - 90 degrees) * -65536 / 2pi.
    // ceiling: GameMath.atan2 is a polynomial (~1e-5 rad error), so a bearing within ~1e-5 rad of a
    // sector boundary can land in the neighbouring sector. Upgrade path: an exact integer bearing.
    // Coincident points: retail fpatan gives 0, GameMath.atan2(0, 0) gives pi/2.
    const angle = dx === 0 && dy === 0 ? 0 : GameMath.atan2(-dy, dx);
    const facing = Math.round((angle - Math.PI / 2) * -10430.06004058427) & 0xffff;
    const targetSector = (((facing >> 11) + 1) >> 1) & 0xf;
    return (targetSector + 8) % RING_POINT_COUNT;
}

export type RingPoint = { x: number; y: number };
export type DiskLaserStep =
    /** Two ring segments, one per half, each living `8 - step` frames. */
    | { kind: 'ring'; halves: [{ from: RingPoint; to: RingPoint }, { from: RingPoint; to: RingPoint }]; durationTicks: number }
    /** The halves met: the beam leaves this ring point for the target. */
    | { kind: 'beam'; from: RingPoint };

/**
 * What `Update` draws at sweep step `step` (`+0x38`) from start sector `start`
 * (`+0x34`): the halves are at `(start + step) % 16` and `(start - step + 16) % 16`,
 * each drawn to its next point outward; when both coincide past step 0 (step
 * 8) the step is the beam instead (.c:140699, `v19 == v21 && v15`).
 */
export function diskLaserStep(start: number, step: number): DiskLaserStep {
    const ahead = (start + step) % RING_POINT_COUNT;
    const behind = (start - step + RING_POINT_COUNT) % RING_POINT_COUNT;
    if (ahead === behind && step) {
        return { kind: 'beam', from: RING_POINTS[ahead] };
    }
    return {
        kind: 'ring',
        halves: [
            { from: RING_POINTS[ahead], to: RING_POINTS[(ahead + 1) % RING_POINT_COUNT] },
            { from: RING_POINTS[behind], to: RING_POINTS[(behind + RING_POINT_COUNT - 1) % RING_POINT_COUNT] },
        ],
        durationTicks: SWEEP_STEPS - step,
    };
}
