import { describe, expect, test } from 'bun:test';
// PanicTrait -> scatterContent sits in an import cycle with the task registry;
// loading HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { FootLocomotor } from '@/game/gameobject/locomotor/FootLocomotor';
import { StanceType } from '@/game/gameobject/infantry/StanceType';
import { SpeedType } from '@/game/type/SpeedType';
import { Vector2 } from '@/game/math/Vector2';
import { Vector3 } from '@/game/math/Vector3';
import { PanicTrait } from '@/game/gameobject/trait/PanicTrait';
import { PANIC_SEQUENCE_FRAMES } from '@/game/gameobject/unit/crush';

// Retail WalkLocomotionClass (gamemd.exe 0x75AEC0) sets
// SetSpeedPercentage(1.0) and never reads the land speed table: infantry
// crosses ore, weeds and ice at full speed even though [Tiberium] Foot=90%.
function makeInfantry(baseSpeed: number, opts: { panicked?: boolean; prone?: boolean; fraidycat?: boolean } = {}) {
    const start = new Vector2(1000, 1000);
    return {
        moveTrait: { baseSpeed, velocity: new Vector3(), lastTileSpeed: undefined as number | undefined },
        position: { getMapPosition: () => start.clone() },
        direction: 0,
        stance: opts.prone ? StanceType.Prone : StanceType.None,
        art: { crawls: true },
        isPanicked: !!opts.panicked,
        tile: { rx: 4, ry: 4 },
        rules: { speedType: SpeedType.Foot, fraidycat: !!opts.fraidycat },
        isInfantry: () => true,
        onBridge: false,
        start,
    };
}

function makeGame(tileSpeed: number) {
    const calls: number[] = [];
    return {
        calls,
        map: {
            terrain: {
                getPassableSpeed: () => {
                    calls.push(tileSpeed);
                    return tileSpeed;
                },
            },
        },
    };
}

function advanceOneTick(tileSpeed: number, baseSpeed: number, opts?: { panicked?: boolean; prone?: boolean; fraidycat?: boolean }): number {
    const game = makeGame(tileSpeed);
    // FootLocomotor takes no game today; the stub is still handed in, so a
    // change that makes it read the terrain again sees the 0.5 tile and fails.
    const loco: FootLocomotor = new (FootLocomotor as any)(game);
    const obj = makeInfantry(baseSpeed, opts);
    // A waypoint far beyond one tick's reach along +x.
    const target = new Vector2(obj.start.x + 1000, obj.start.y);
    loco.onNewWaypoint(obj as any, target);
    const { distance } = loco.tick(obj as any, target, obj.start.clone());
    return distance.length();
}

describe('FootLocomotor ignores the land speed percent (retail Walk 0x75AEC0)', () => {
    test('AC-8: on a 0.5 tile a tick advances floor(baseSpeed)', () => {
        expect(advanceOneTick(0.5, 12.7)).toBe(12);
        expect(advanceOneTick(1, 12.7)).toBe(12);
    });

    test('AC-8: the other speed modifiers still apply on a 0.5 tile', () => {
        expect(advanceOneTick(0.5, 12.7, { panicked: true, fraidycat: true })).toBe(24);
        // 5.5cm: retail crawl speed is speed - trunc(speed / 3): 12 -> 8.
        expect(advanceOneTick(0.5, 12.7, { prone: true })).toBe(8);
    });
});

// D11 (crush.md Known gaps): the panic doubling has no retail source and stays
// where it was before task 5.3zz, on Fraidycat infantry. The panic counter
// (PanicTrait) now runs on every infantryman, so isPanicked alone would hand
// the doubling to all of them.
describe('FootLocomotor doubles a panicked walk only for a Fraidycat (D11)', () => {
    // isPanicked read as Infantry.isPanicked reads it: from a PanicTrait
    // whose counter sits at the Panic-sequence threshold.
    const panickedAt200 = () => {
        const panic = new PanicTrait();
        panic.frames = PANIC_SEQUENCE_FRAMES;
        expect(PANIC_SEQUENCE_FRAMES).toBe(200);
        return panic.isPanicked;
    };

    test('a non-Fraidycat infantryman with the counter at 200 walks at base speed', () => {
        expect(advanceOneTick(1, 12.7, { panicked: panickedAt200(), fraidycat: false })).toBe(12);
    });

    test('a Fraidycat with the counter at 200 walks at double speed', () => {
        expect(advanceOneTick(1, 12.7, { panicked: panickedAt200(), fraidycat: true })).toBe(24);
    });
});
