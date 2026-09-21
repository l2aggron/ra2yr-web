import { describe, expect, test } from 'bun:test';
// Settles the MoveTask <-> harvester-task import cycle before Building's graph
// is loaded, the way the app's own entry point does.
import '@/game/gameobject/trait/HarvesterTrait';
import * as THREE from 'three';

const { Building } = await import('@/engine/renderable/entity/Building');
const { ExtraLightHelper } = await import('@/engine/renderable/entity/unit/ExtraLightHelper');

// Task yr-boris-airstrike-retail, fix 5. A building painted by Boris' laser
// carries Techno.airstrikeMark with the [ColorAdd] triple named by
// LaserTargetColor (HighRed=24,0,0 in the 5-6-5 domain). The renderable tints
// the building with that colour, scaled every frame by the mark's tint-stage
// curve; tintStage 6 is the curve's steady middle (f = 256, ratio 1.0). The
// Iron Curtain keeps precedence; the base light comes back when the mark clears.

const HIGH_RED = [24, 0, 0];

function makeBuilding(mark?: any) {
    const building: any = Object.create(Building.prototype);
    Object.assign(building, {
        gameObject: { airstrikeMark: mark },
        baseVxlExtraLight: new THREE.Vector3(1, 1, 1),
        baseShpExtraLight: new THREE.Vector3(0, 0, 0),
        vxlExtraLight: new THREE.Vector3(1, 1, 1),
        shpExtraLight: new THREE.Vector3(0, 0, 0),
        objectArt: { lightingType: 0 },
        lighting: { compute: () => new THREE.Vector3(1, 1, 1) },
        plugins: [],
    });
    return building;
}

describe('airstrike target mark tint', () => {
    test('a marked building is tinted red at tint stage 6, the curve\'s steady middle', () => {
        const building = makeBuilding({ color: HIGH_RED, tintStage: 6, tintTicks: 1 });
        building.updateAirstrikeTint(false, false);
        expect(building.vxlExtraLight.x).toBeGreaterThan(1);
        expect(building.vxlExtraLight.y).toBe(1);
        expect(building.vxlExtraLight.z).toBe(1);
        expect(building.shpExtraLight.x).toBeGreaterThan(0);
        expect(building.shpExtraLight.y).toBe(0);
        expect(building.shpExtraLight.z).toBe(0);
        // The tint is the ColorAdd triple scaled the way the Iron Curtain's red is.
        const expectedVxl = new THREE.Vector3(1, 1, 1);
        ExtraLightHelper.colorAddVxl(expectedVxl, new THREE.Vector3(1, 1, 1), HIGH_RED);
        expect(building.vxlExtraLight.x).toBeCloseTo(expectedVxl.x);
    });

    test('recomputing an unchanged mark is idempotent', () => {
        const building = makeBuilding({ color: HIGH_RED, tintStage: 6, tintTicks: 1 });
        building.updateAirstrikeTint(false, false);
        const once = building.vxlExtraLight.x;
        building.updateAirstrikeTint(false, false);
        expect(building.vxlExtraLight.x).toBe(once);
    });

    test('the base light comes back when the mark clears', () => {
        const building = makeBuilding({ color: HIGH_RED, tintStage: 6, tintTicks: 1 });
        building.updateAirstrikeTint(false, false);
        building.gameObject.airstrikeMark = undefined;
        building.updateAirstrikeTint(false, false);
        expect(building.vxlExtraLight.toArray()).toEqual([1, 1, 1]);
        expect(building.shpExtraLight.toArray()).toEqual([0, 0, 0]);
    });

    test('the tint is re-applied after another light write in the same frame', () => {
        const building = makeBuilding({ color: HIGH_RED, tintStage: 6, tintTicks: 1 });
        building.updateAirstrikeTint(false, false);
        building.vxlExtraLight.set(1, 1, 1);
        building.updateAirstrikeTint(false, true);
        expect(building.vxlExtraLight.x).toBeGreaterThan(1);
    });

    test('a global lighting change does not erase a standing mark (F3)', () => {
        const building = makeBuilding({ color: HIGH_RED, tintStage: 6, tintTicks: 1 });
        building.updateAirstrikeTint(false, false);
        building.updateLighting();
        building.updateAirstrikeTint(false, false);
        expect(building.vxlExtraLight.x).toBeGreaterThan(1);
        expect(building.shpExtraLight.x).toBeGreaterThan(0);
    });

    test('an Iron-Curtained building keeps its Iron Curtain tint', () => {
        const building = makeBuilding({ color: HIGH_RED, tintStage: 6, tintTicks: 1 });
        building.vxlExtraLight.set(2, 0.65, 0.5);
        building.updateAirstrikeTint(true, true);
        expect(building.vxlExtraLight.toArray()).toEqual([2, 0.65, 0.5]);
    });

    // Task yr-airstrike-tint-pulse. The intensity curve TechnoClass::
    // GetAirstrikeTintIntensity @0x70E4B0 scales the [ColorAdd] tint by a
    // per-stage multiplier f, in 1/256ths (256 = 1.0x): stage 6 (the pulse's
    // steady middle) is exactly today's constant tint; stage 2 doubles it.
    test('AC-16 the tint scales with the stage multiplier f/256', () => {
        const stageSix = makeBuilding({ color: HIGH_RED, tintStage: 6, tintTicks: 1 });
        stageSix.updateAirstrikeTint(false, false);
        const baseline = new THREE.Vector3(1, 1, 1);
        ExtraLightHelper.colorAddVxl(baseline, new THREE.Vector3(1, 1, 1), HIGH_RED);
        // f(stage 6) = 256 -> ratio 1: the same tint the constant mark gives today.
        expect(stageSix.vxlExtraLight.x).toBeCloseTo(baseline.x);

        const stageTwo = makeBuilding({ color: HIGH_RED, tintStage: 2, tintTicks: 1 });
        stageTwo.updateAirstrikeTint(false, false);
        // f(stage 2) = 512 -> ratio 2: twice the extra light over the base.
        const deltaSix = stageSix.vxlExtraLight.x - 1;
        const deltaTwo = stageTwo.vxlExtraLight.x - 1;
        expect(deltaTwo).toBeCloseTo(2 * deltaSix);
    });

    test('AC-17 the tint is recomputed every frame, not cached against the mark identity', () => {
        const mark = { color: HIGH_RED, tintStage: 1, tintTicks: 1 };
        const building = makeBuilding(mark);
        building.updateAirstrikeTint(false, false);
        const atTintTicksOne = building.vxlExtraLight.x;
        // Same mark object, same stage, only the pulse's own remainder moves -
        // exactly what a real tick does without swapping the mark reference.
        mark.tintTicks = 6;
        building.updateAirstrikeTint(false, false);
        expect(building.vxlExtraLight.x).not.toBeCloseTo(atTintTicksOne, 5);
    });
});
