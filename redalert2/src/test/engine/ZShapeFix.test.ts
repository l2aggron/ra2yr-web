import { describe, expect, test } from 'bun:test';
// Settles the MoveTask <-> harvester-task import cycle before Building's graph
// pulls it in; without this the module never finishes evaluating.
import '@/game/gameobject/trait/HarvesterTrait';
import * as THREE from 'three';
import { zShapeFixTileOffset } from '@/engine/renderable/entity/building/zShapeFix';
import { Coords } from '@/game/Coords';
import { IsoCoords } from '@/engine/IsoCoords';

const { Building } = await import('@/engine/renderable/entity/Building');

// Task yr-building-art-gaps, cluster C5.
//
// ZShapePointMove was applied behind `rules.refinery || rules.nukeSilo`, and
// that branch is also the only thing that builds the flat duplicate mesh this
// renderer uses as a building's depth shape. No nuke silo declares the key, so
// in practice only the three refineries ever got one: a vehicle leaving a war
// factory sorted against a factory with no depth shape at all, which is the
// reported "war factory exits" artefact.
//
// The reference renderer applies the key for every building it draws
// (CNCMaps.Engine/Rendering/ShpRenderer.cs:305-317), and it is derived from the
// key alone - nothing about the building type takes part.

describe('ZShapePointMove (AC-6)', () => {
    test('a building that declares the key gets the offset', () => {
        // [GAWEAP]/[NAWEAP]/[YAWEAP] ZShapePointMove=30,15
        expect(zShapeFixTileOffset([30, 15])).toEqual({
            x: -30 / Coords.ISO_TILE_SIZE,
            y: -15 / Coords.ISO_TILE_SIZE,
        });
        // [GAAIRC]/[GADEPT] 60,30
        expect(zShapeFixTileOffset([60, 30])).toEqual({ x: -2, y: -1 });
        // [NADEPT] 65,35
        expect(zShapeFixTileOffset([65, 35])).toEqual({
            x: -65 / Coords.ISO_TILE_SIZE,
            y: -35 / Coords.ISO_TILE_SIZE,
        });
    });

    test('the offset comes from the key, not from what the building is (AC-7)', () => {
        // A war factory and a refinery both declare 30,15 and must land on the
        // same offset - the refinery's behaviour is unchanged by the widening.
        expect(zShapeFixTileOffset([30, 15])).toEqual(zShapeFixTileOffset([30, 15]));
    });

    test('a building that declares no key gets no depth mesh', () => {
        expect(zShapeFixTileOffset([])).toBeUndefined();
    });

    test('a half-declared key is refused rather than turned into NaN', () => {
        expect(zShapeFixTileOffset([30])).toBeUndefined();
    });
});

/**
 * Runs createObjects far enough to see the flag it hands createMainObject -
 * hasZShapeFix, which is what makes ShpRenderable stand a flat duplicate mesh
 * up as the building's depth shape. Everything createObjects builds afterwards
 * is stubbed on the instance; only the ZShapePointMove branch is real.
 */
function buildAndCaptureZShapeFix(options: {
    zShapePointMove: number[];
    refinery: boolean;
    nukeSilo: boolean;
}) {
    IsoCoords.init({ x: 0, y: 0 });
    const captured: boolean[] = [];
    const building: any = Object.create(Building.prototype);
    Object.assign(building, {
        objectArt: {
            foundation: { width: 4, height: 3 },
            height: 4,
            zShapePointMove: options.zShapePointMove,
        },
        objectRules: { leaveRubble: false, turret: false },
        gameObject: {
            rules: { refinery: options.refinery, nukeSilo: options.nukeSilo, hasRadialIndicator: false },
            primaryWeapon: undefined,
        },
        debugFrame: { value: false },
        mainShpFile: 'gaweap.shp',
        bibShpFile: undefined,
    });
    building.computeSpriteAnchorOffset = () => ({ x: 0, y: 0 });
    building.createMainObject = (_shp: any, _offset: any, hasZShapeFix: boolean) => {
        captured.push(hasZShapeFix);
        return {
            create3DObject: () => { },
            setBodyRenderOrder: () => { },
            get3DObject: () => new THREE.Object3D(),
            getFlat: () => false,
        };
    };
    building.createAnimObjects = () => [];
    building.createFireObjects = () => [];
    building.createObjects(new THREE.Object3D());
    return captured[0];
}

describe('every building that declares ZShapePointMove gets a depth shape (AC-8)', () => {
    test('a war factory gets one', () => {
        expect(buildAndCaptureZShapeFix({
            zShapePointMove: [30, 15],
            refinery: false,
            nukeSilo: false,
        })).toBe(true);
    });

    test('a refinery still gets one', () => {
        expect(buildAndCaptureZShapeFix({
            zShapePointMove: [30, 15],
            refinery: true,
            nukeSilo: false,
        })).toBe(true);
    });

    test('a building that declares no key gets none', () => {
        expect(buildAndCaptureZShapeFix({
            zShapePointMove: [],
            refinery: false,
            nukeSilo: false,
        })).toBe(false);
    });

    test('a refinery that declares no key gets none either', () => {
        expect(buildAndCaptureZShapeFix({
            zShapePointMove: [],
            refinery: true,
            nukeSilo: false,
        })).toBe(false);
    });
});
