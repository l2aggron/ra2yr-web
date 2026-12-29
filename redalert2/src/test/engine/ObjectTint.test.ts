import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { computeObjectTint, isNeutralTint } from '@/engine/renderable/entity/unit/ObjectTint';
import { ExtraLightHelper } from '@/engine/renderable/entity/unit/ExtraLightHelper';

// Task yr-object-tints-retail (yr-port 5.4t). One tint per object per frame:
// a brightness ratio (the Iron Curtain curve @0x70E380, then the airstrike
// curve @0x70E4B0) and the bitwise OR of the [ColorAdd] entries the object's
// own draw reads:
//
//   building  (BuildingClass::Draw, asm:110845-110955)  LaserTargetColor under an
//             airstrike mark, ForceShieldColor under a Force Shield;
//   vehicle   (UnitClass voxel draw, asm:1424479-1424616) IronCurtainColor under
//             the curtain, BerserkColor in berserk;
//   infantry  (InfantryClass::Draw, asm:499760-499775)  BerserkColor only;
//   aircraft  (AircraftClass::Draw, asm:38121-38591)    nothing at all.

// rulesmd.ini:3411-3424, in declaration order.
const COLOR_ADD = [
    [0, 0, 0], [31, 0, 0], [0, 63, 0], [0, 0, 31], [24, 0, 0], [0, 56, 0], [0, 0, 24],
    [31, 63, 31], [7, 7, 7], [24, 56, 24], [14, 28, 14], [15, 0, 15], [24, 56, 0], [16, 32, 0],
];
const HIGH_RED = [24, 0, 0];
const HIGH_BLUE = [0, 0, 24];

// rulesmd.ini:625-628.
function makeRules(audioVisual: Partial<{ ironCurtainColor: number; berserkColor: number; forceShieldColor: number }> = {}): any {
    return {
        audioVisual: { ironCurtainColor: 0, berserkColor: 4, forceShieldColor: 6, ...audioVisual },
        colorAdd: COLOR_ADD,
    };
}

type Kind = 'building' | 'vehicle' | 'infantry' | 'aircraft';
function makeObject(kind: Kind, state: {
    curtain?: { tintStage: number; tintTicks: number; forceShielded?: boolean };
    berserk?: boolean;
    mark?: any;
} = {}): any {
    return {
        isBuilding: () => kind === 'building',
        isVehicle: () => kind === 'vehicle',
        isInfantry: () => kind === 'infantry',
        isAircraft: () => kind === 'aircraft',
        invulnerableTrait: {
            isActive: () => !!state.curtain,
            tintStage: state.curtain?.tintStage ?? 0,
            tintTicks: state.curtain?.tintTicks ?? 0,
            forceShielded: !!state.curtain?.forceShielded,
        },
        berserkTrait: state.berserk === undefined ? undefined : { isActive: () => state.berserk },
        airstrikeMark: state.mark,
    };
}

describe('computeObjectTint - the colour', () => {
    test('an object in no special state has the neutral tint', () => {
        for (const kind of ['building', 'vehicle', 'infantry', 'aircraft'] as Kind[]) {
            const tint = computeObjectTint(makeObject(kind), makeRules());
            expect(tint).toEqual({ ratio: 1, color: [0, 0, 0], capped: false });
            expect(isNeutralTint(tint)).toBe(true);
        }
    });

    test('AC-10 a building under the Force Shield carries ForceShieldColor', () => {
        const building = makeObject('building', { curtain: { tintStage: 6, tintTicks: 0, forceShielded: true } });
        expect(computeObjectTint(building, makeRules()).color).toEqual(HIGH_BLUE);
    });

    test('AC-10 a building under the plain Iron Curtain carries no colour, whatever IronCurtainColor says', () => {
        const building = makeObject('building', { curtain: { tintStage: 6, tintTicks: 0 } });
        expect(computeObjectTint(building, makeRules({ ironCurtainColor: 4 })).color).toEqual([0, 0, 0]);
    });

    test('a building ORs LaserTargetColor and ForceShieldColor', () => {
        const building = makeObject('building', {
            curtain: { tintStage: 6, tintTicks: 0, forceShielded: true },
            mark: { color: HIGH_RED, tintStage: 6, tintTicks: 0 },
        });
        expect(computeObjectTint(building, makeRules()).color).toEqual([24, 0, 24]);
    });

    test('AC-11 a berserk vehicle carries BerserkColor', () => {
        const vehicle = makeObject('vehicle', { berserk: true });
        const tint = computeObjectTint(vehicle, makeRules());
        expect(tint.color).toEqual(HIGH_RED);
        expect(tint.ratio).toBe(1);
        expect(isNeutralTint(tint)).toBe(false);
    });

    test('a vehicle under the curtain carries IronCurtainColor: none in stock rules, the entry when a mod names one', () => {
        const vehicle = makeObject('vehicle', { curtain: { tintStage: 6, tintTicks: 0 } });
        expect(computeObjectTint(vehicle, makeRules()).color).toEqual([0, 0, 0]);
        expect(computeObjectTint(vehicle, makeRules({ ironCurtainColor: 5 })).color).toEqual([0, 56, 0]);
    });

    test('a vehicle ORs IronCurtainColor and BerserkColor bit by bit', () => {
        const vehicle = makeObject('vehicle', { curtain: { tintStage: 6, tintTicks: 0 }, berserk: true });
        // MidWhite 14,28,14 | HighRed 24,0,0 = 30,28,14 - an OR, not a sum (38) and not a max (24).
        expect(computeObjectTint(vehicle, makeRules({ ironCurtainColor: 10 })).color).toEqual([30, 28, 14]);
    });

    test('a vehicle under a Force Shield flag still reads IronCurtainColor, never ForceShieldColor', () => {
        const vehicle = makeObject('vehicle', { curtain: { tintStage: 6, tintTicks: 0, forceShielded: true } });
        expect(computeObjectTint(vehicle, makeRules()).color).toEqual([0, 0, 0]);
    });

    test('AC-12 a berserk infantryman carries BerserkColor', () => {
        const infantry = makeObject('infantry', { berserk: true });
        expect(computeObjectTint(infantry, makeRules()).color).toEqual(HIGH_RED);
    });

    test('infantry reads no other colour', () => {
        const infantry = makeObject('infantry', { curtain: { tintStage: 6, tintTicks: 0, forceShielded: true } });
        expect(computeObjectTint(infantry, makeRules({ ironCurtainColor: 4 })).color).toEqual([0, 0, 0]);
    });

    test('an aircraft is never tinted', () => {
        const aircraft = makeObject('aircraft', { curtain: { tintStage: 6, tintTicks: 0 }, berserk: true });
        expect(computeObjectTint(aircraft, makeRules({ ironCurtainColor: 4 }))).toEqual({ ratio: 1, color: [0, 0, 0], capped: false });
    });

    test('edition AC-5 an empty table contributes no colour', () => {
        const obj = makeObject('vehicle', { berserk: true });
        expect(computeObjectTint(obj, { ...makeRules({ berserkColor: 4 }), colorAdd: [] }).color).toEqual([0, 0, 0]);
    });

    test('AC-13 a colour index with no [ColorAdd] entry throws', () => {
        const berserk = makeObject('vehicle', { berserk: true });
        expect(() => computeObjectTint(berserk, makeRules({ berserkColor: 14 }))).toThrow(/BerserkColor=14/);
        const curtained = makeObject('vehicle', { curtain: { tintStage: 6, tintTicks: 0 } });
        expect(() => computeObjectTint(curtained, makeRules({ ironCurtainColor: -1 }))).toThrow(/IronCurtainColor=-1/);
        const shielded = makeObject('building', { curtain: { tintStage: 6, tintTicks: 0, forceShielded: true } });
        expect(() => computeObjectTint(shielded, makeRules({ forceShieldColor: 99 }))).toThrow(/ForceShieldColor=99/);
        const infantry = makeObject('infantry', { berserk: true });
        expect(() => computeObjectTint(infantry, makeRules({ berserkColor: 14 }))).toThrow(/BerserkColor=14/);
    });

    test('AC-13 an index the object does not read is not looked up', () => {
        const idle = makeObject('vehicle');
        expect(() => computeObjectTint(idle, makeRules({ berserkColor: 99, ironCurtainColor: 99 }))).not.toThrow();
    });
});

describe('computeObjectTint - the brightness ratio', () => {
    test('a curtained vehicle follows the Iron Curtain curve', () => {
        const dark = makeObject('vehicle', { curtain: { tintStage: 6, tintTicks: 0 } });
        expect(computeObjectTint(dark, makeRules()).ratio).toBe(51 / 256);
        const flash = makeObject('vehicle', { curtain: { tintStage: 2, tintTicks: 3 } });
        expect(computeObjectTint(flash, makeRules()).ratio).toBe(2);
        const pulse = makeObject('vehicle', { curtain: { tintStage: 5, tintTicks: 16 } });
        expect(computeObjectTint(pulse, makeRules()).ratio).toBe(128 / 256);
    });

    test('stage 0 and stage 10 leave the brightness alone', () => {
        for (const tintStage of [0, 10]) {
            const vehicle = makeObject('vehicle', { curtain: { tintStage, tintTicks: 0 } });
            expect(computeObjectTint(vehicle, makeRules()).ratio).toBe(1);
        }
    });

    test('a curtained infantryman and a curtained building follow the same curve', () => {
        for (const kind of ['infantry', 'building'] as Kind[]) {
            const object = makeObject(kind, { curtain: { tintStage: 4, tintTicks: 8 } });
            expect(computeObjectTint(object, makeRules()).ratio).toBe(51 / 256);
        }
    });
});

describe('ExtraLightHelper.applyObjectTint', () => {
    test('the ratio multiplies the voxel light and the sprite light alike', () => {
        const vxl = new THREE.Vector3(1, 0.8, 0.5);
        const shp = new THREE.Vector3(0, -0.2, -0.5);
        const tint = { ratio: 51 / 256, color: [0, 0, 0], capped: true };
        ExtraLightHelper.applyObjectTintVxl(vxl, tint);
        ExtraLightHelper.applyObjectTintShp(shp, tint);
        expect(vxl.x).toBeCloseTo(51 / 256);
        expect(vxl.y).toBeCloseTo(0.8 * 51 / 256);
        expect(vxl.z).toBeCloseTo(0.5 * 51 / 256);
        // The sprite extra light is a delta around 0: the shader draws colour * (1 + e).
        expect(1 + shp.x).toBeCloseTo(51 / 256);
        expect(1 + shp.y).toBeCloseTo(0.8 * 51 / 256);
        expect(1 + shp.z).toBeCloseTo(0.5 * 51 / 256);
    });

    test('a brightening ratio stops at twice the normal light (retail ceiling 2000 of 1000)', () => {
        const vxl = new THREE.Vector3(1.2, 1, 0.5);
        const shp = new THREE.Vector3(0.2, 0, -0.5);
        const tint = { ratio: 2, color: [0, 0, 0], capped: true };
        ExtraLightHelper.applyObjectTintVxl(vxl, tint);
        ExtraLightHelper.applyObjectTintShp(shp, tint);
        expect(vxl.toArray()).toEqual([2, 2, 1]);
        expect(shp.toArray()).toEqual([1, 1, 0]);
    });

    test('outside the curve stages a light already above the ceiling is not clipped', () => {
        const vxl = new THREE.Vector3(2.5, 1, 1);
        ExtraLightHelper.applyObjectTintVxl(vxl, { ratio: 1, color: [24, 0, 0], capped: false });
        expect(vxl.x).toBeCloseTo(2.5 * (1 + 24 / 31));
    });

    test('a curve stage in 1..9 stops the light at 2 even where its factor is 256 (airstrike steady stage 6)', () => {
        // gamemd.exe.c:644486-644488: case 6 sets f = 256 and still takes the
        // min(2000, ...) at LABEL_12; only the default case returns untouched.
        const building = makeObject('building', { mark: { color: [0, 0, 0], tintStage: 6, tintTicks: 0 } });
        const tint = computeObjectTint(building, makeRules());
        expect(tint.ratio).toBe(1);
        const vxl = new THREE.Vector3(2.5, 1, 1);
        const shp = new THREE.Vector3(1.5, 0, 0);
        ExtraLightHelper.applyObjectTintVxl(vxl, tint);
        ExtraLightHelper.applyObjectTintShp(shp, tint);
        expect(vxl.toArray()).toEqual([2, 1, 1]);
        expect(shp.toArray()).toEqual([1, 0, 0]);
    });

    test('with no curve stage active a light above 2 is not clamped', () => {
        for (const tintStage of [0, 10]) {
            const building = makeObject('building', { mark: { color: [0, 0, 0], tintStage, tintTicks: 0 } });
            const tint = computeObjectTint(building, makeRules());
            const vxl = new THREE.Vector3(2.5, 1, 1);
            ExtraLightHelper.applyObjectTintVxl(vxl, tint);
            expect(vxl.toArray()).toEqual([2.5, 1, 1]);
        }
    });

    test('the colour scales each channel by (1 + c) in the 5-6-5 domain, after the ratio', () => {
        const vxl = new THREE.Vector3(1, 1, 1);
        const shp = new THREE.Vector3(0, 0, 0);
        const tint = { ratio: 0.5, color: [24, 56, 31], capped: true };
        ExtraLightHelper.applyObjectTintVxl(vxl, tint);
        ExtraLightHelper.applyObjectTintShp(shp, tint);
        expect(vxl.x).toBeCloseTo(0.5 * (1 + 24 / 31));
        expect(vxl.y).toBeCloseTo(0.5 * (1 + 56 / 63));
        expect(vxl.z).toBeCloseTo(0.5 * 2);
        expect(1 + shp.x).toBeCloseTo(0.5 * (1 + 24 / 31));
        expect(1 + shp.y).toBeCloseTo(0.5 * (1 + 56 / 63));
        expect(1 + shp.z).toBeCloseTo(0.5 * 2);
    });

    test('AC-11 a berserk tint reddens: red is raised, green and blue are left alone', () => {
        const vxl = new THREE.Vector3(1, 1, 1);
        ExtraLightHelper.applyObjectTintVxl(vxl, { ratio: 1, color: [24, 0, 0], capped: false });
        expect(vxl.x).toBeGreaterThan(1);
        expect(vxl.y).toBe(1);
        expect(vxl.z).toBe(1);
    });
});
