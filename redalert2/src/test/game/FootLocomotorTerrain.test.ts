import { describe, expect, test } from 'bun:test';
import { FootLocomotor } from '@/game/gameobject/locomotor/FootLocomotor';
import { StanceType } from '@/game/gameobject/infantry/StanceType';
import { SpeedType } from '@/game/type/SpeedType';
import { Vector2 } from '@/game/math/Vector2';
import { Vector3 } from '@/game/math/Vector3';

// Retail WalkLocomotionClass (gamemd.exe 0x75AEC0) sets
// SetSpeedPercentage(1.0) and never reads the land speed table: infantry
// crosses ore, weeds and ice at full speed even though [Tiberium] Foot=90%.
function makeInfantry(baseSpeed: number, opts: { panicked?: boolean; prone?: boolean } = {}) {
    const start = new Vector2(1000, 1000);
    return {
        moveTrait: { baseSpeed, velocity: new Vector3(), lastTileSpeed: undefined as number | undefined },
        position: { getMapPosition: () => start.clone() },
        direction: 0,
        stance: opts.prone ? StanceType.Prone : StanceType.None,
        art: { crawls: true },
        isPanicked: !!opts.panicked,
        tile: { rx: 4, ry: 4 },
        rules: { speedType: SpeedType.Foot },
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

function advanceOneTick(tileSpeed: number, baseSpeed: number, opts?: { panicked?: boolean; prone?: boolean }): number {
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
        expect(advanceOneTick(0.5, 12.7, { panicked: true })).toBe(24);
        expect(advanceOneTick(0.5, 12.7, { prone: true })).toBe(6);
    });
});
