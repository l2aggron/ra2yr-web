import { describe, expect, test } from 'bun:test';
// Settles the MoveTask <-> harvester-task import cycle before Building's graph
// is loaded, the way the app's own entry point does.
import '@/game/gameobject/trait/HarvesterTrait';
import * as THREE from 'three';

const { Building } = await import('@/engine/renderable/entity/Building');

// A building's tint, as BuildingClass::Draw builds it (asm:110845-110955) and
// the shape draw scales it (gamemd.exe.c:638143-638152):
//
//  - brightness: the draw's intensity goes through the Iron Curtain curve
//    @0x70E380 and then the airstrike curve @0x70E4B0. Neither state has
//    precedence - a building that is both marked and curtained gets both.
//  - colour: LaserTargetColor under an airstrike mark, ForceShieldColor under
//    a Force Shield, OR-ed. The plain Iron Curtain adds no colour.
//
// Task yr-boris-airstrike-retail introduced the mark; task
// yr-object-tints-retail (yr-port 5.4t) replaced the colour-scaling pulse
// with retail's brightness pulse and removed the Iron Curtain's precedence.

const HIGH_RED = [24, 0, 0];
const HIGH_BLUE = [0, 0, 24];
const RED_GAIN = 1 + 24 / 31;
const COLOR_ADD = [[0, 0, 0], [31, 0, 0], [0, 63, 0], [0, 0, 31], [24, 0, 0], [0, 56, 0], [0, 0, 24]];

function makeBuilding(state: { mark?: any; curtain?: { tintStage: number; tintTicks: number; forceShielded?: boolean } } = {}) {
    const building: any = Object.create(Building.prototype);
    Object.assign(building, {
        gameObject: {
            isBuilding: () => true,
            isVehicle: () => false,
            isInfantry: () => false,
            isAircraft: () => false,
            airstrikeMark: state.mark,
            invulnerableTrait: {
                isActive: () => !!state.curtain,
                tintStage: state.curtain?.tintStage ?? 0,
                tintTicks: state.curtain?.tintTicks ?? 0,
                forceShielded: !!state.curtain?.forceShielded,
            },
        },
        rules: {
            audioVisual: { ironCurtainColor: 0, berserkColor: 4, forceShieldColor: 6 },
            colorAdd: COLOR_ADD,
        },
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

describe('building object tint', () => {
    test('a marked building is reddened at tint stage 6, the airstrike curve\'s steady middle', () => {
        const building = makeBuilding({ mark: { color: HIGH_RED, tintStage: 6, tintTicks: 1 } });
        building.updateObjectTint(false);
        // Ratio 1 (f = 256): only the colour moves the light.
        expect(building.vxlExtraLight.x).toBeCloseTo(RED_GAIN);
        expect(building.vxlExtraLight.y).toBe(1);
        expect(building.vxlExtraLight.z).toBe(1);
        expect(building.shpExtraLight.x).toBeCloseTo(RED_GAIN - 1);
        expect(building.shpExtraLight.y).toBe(0);
        expect(building.shpExtraLight.z).toBe(0);
    });

    test('recomputing an unchanged tint is idempotent', () => {
        const building = makeBuilding({ mark: { color: HIGH_RED, tintStage: 2, tintTicks: 1 } });
        building.updateObjectTint(false);
        const once = building.vxlExtraLight.toArray();
        building.updateObjectTint(false);
        expect(building.vxlExtraLight.toArray()).toEqual(once);
    });

    test('the base light comes back when the mark clears', () => {
        const building = makeBuilding({ mark: { color: HIGH_RED, tintStage: 6, tintTicks: 1 } });
        building.updateObjectTint(false);
        building.gameObject.airstrikeMark = undefined;
        building.updateObjectTint(false);
        expect(building.vxlExtraLight.toArray()).toEqual([1, 1, 1]);
        expect(building.shpExtraLight.toArray()).toEqual([0, 0, 0]);
    });

    test('an untinted building\'s light is not touched', () => {
        const building = makeBuilding();
        building.vxlExtraLight.set(1.3, 1.3, 1.3);
        building.updateObjectTint(false);
        expect(building.vxlExtraLight.toArray()).toEqual([1.3, 1.3, 1.3]);
    });

    test('the tint is laid over a highlight written in the same frame', () => {
        const building = makeBuilding({ mark: { color: HIGH_RED, tintStage: 6, tintTicks: 1 } });
        // The highlight block just wrote base x 1.2.
        building.vxlExtraLight.set(1.2, 1.2, 1.2);
        building.shpExtraLight.set(0.2, 0.2, 0.2);
        building.updateObjectTint(true);
        expect(building.vxlExtraLight.x).toBeCloseTo(1.2 * RED_GAIN);
        expect(building.vxlExtraLight.y).toBeCloseTo(1.2);
        expect(1 + building.shpExtraLight.x).toBeCloseTo(1.2 * RED_GAIN);
    });

    test('a global lighting change does not erase a standing tint (F3)', () => {
        const building = makeBuilding({ mark: { color: HIGH_RED, tintStage: 6, tintTicks: 1 } });
        building.updateObjectTint(false);
        building.updateLighting();
        building.updateObjectTint(false);
        expect(building.vxlExtraLight.x).toBeCloseTo(RED_GAIN);
        expect(building.shpExtraLight.x).toBeCloseTo(RED_GAIN - 1);
    });

    // The airstrike curve @0x70E4B0 scales the brightness, not the colour:
    // stage 2 is f = 512, twice the light on every channel.
    test('the airstrike pulse scales the brightness with the stage multiplier f/256', () => {
        const stageTwo = makeBuilding({ mark: { color: HIGH_RED, tintStage: 2, tintTicks: 1 } });
        stageTwo.updateObjectTint(false);
        expect(stageTwo.vxlExtraLight.y).toBe(2);
        expect(stageTwo.vxlExtraLight.z).toBe(2);
        expect(1 + stageTwo.shpExtraLight.y).toBe(2);
        expect(stageTwo.vxlExtraLight.x).toBeCloseTo(2 * RED_GAIN);
    });

    test('the tint is recomputed every frame, not cached against the mark identity', () => {
        const mark = { color: HIGH_RED, tintStage: 1, tintTicks: 1 };
        const building = makeBuilding({ mark });
        building.updateObjectTint(false);
        const atTintTicksOne = building.vxlExtraLight.y;
        // Same mark object, same stage, only the pulse's own remainder moves -
        // exactly what a real tick does without swapping the mark reference.
        mark.tintTicks = 6;
        building.updateObjectTint(false);
        expect(building.vxlExtraLight.y).not.toBeCloseTo(atTintTicksOne, 5);
    });

    test('AC-9 a marked building under the Iron Curtain has the ratio air(iron(256))/256', () => {
        // iron stage 6: f = 51 -> iron(256) = 51. air stage 2: f = 512 ->
        // air(51) = (51 * 512) >> 8 = 102. Ratio 102/256.
        const building = makeBuilding({
            mark: { color: HIGH_RED, tintStage: 2, tintTicks: 1 },
            curtain: { tintStage: 6, tintTicks: 0 },
        });
        building.updateObjectTint(false);
        expect(building.vxlExtraLight.y).toBe(102 / 256);
        expect(building.vxlExtraLight.z).toBe(102 / 256);
        expect(1 + building.shpExtraLight.y).toBeCloseTo(102 / 256);
        // The mark's colour is still there: the curtain does not cancel it.
        expect(building.vxlExtraLight.x).toBeCloseTo((102 / 256) * RED_GAIN);
    });

    test('AC-9 the two curves compound, and the light stops at twice normal', () => {
        // iron stage 2 (512) then air stage 2 (512): ratio 4; retail caps the
        // intensity at 2000 against a normal 1000.
        const building = makeBuilding({
            mark: { color: [0, 0, 0], tintStage: 2, tintTicks: 1 },
            curtain: { tintStage: 2, tintTicks: 2 },
        });
        building.updateObjectTint(false);
        expect(building.vxlExtraLight.toArray()).toEqual([2, 2, 2]);
        expect(building.shpExtraLight.toArray()).toEqual([1, 1, 1]);
    });

    test('a curtained building with no mark only changes brightness', () => {
        const building = makeBuilding({ curtain: { tintStage: 6, tintTicks: 0 } });
        building.updateObjectTint(false);
        expect(building.vxlExtraLight.toArray()).toEqual([51 / 256, 51 / 256, 51 / 256]);
    });

    test('AC-10 a Force-Shielded building is tinted with ForceShieldColor over the curtain\'s brightness', () => {
        const building = makeBuilding({ curtain: { tintStage: 6, tintTicks: 0, forceShielded: true } });
        building.updateObjectTint(false);
        expect(building.vxlExtraLight.x).toBe(51 / 256);
        expect(building.vxlExtraLight.z).toBeCloseTo((51 / 256) * (1 + HIGH_BLUE[2] / 31));
    });

    test('the base light comes back when the curtain ends', () => {
        const state = { curtain: { tintStage: 6, tintTicks: 0 } as any };
        const building = makeBuilding(state);
        building.updateObjectTint(false);
        building.gameObject.invulnerableTrait = { isActive: () => false, tintStage: 0, tintTicks: 0, forceShielded: false };
        building.updateObjectTint(false);
        expect(building.vxlExtraLight.toArray()).toEqual([1, 1, 1]);
        expect(building.shpExtraLight.toArray()).toEqual([0, 0, 0]);
    });
});
