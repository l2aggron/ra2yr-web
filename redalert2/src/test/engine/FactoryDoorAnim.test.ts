import { describe, expect, test } from 'bun:test';
// Settles the MoveTask <-> harvester-task import cycle before Building's graph
// pulls it in; without this the module never finishes evaluating.
import '@/game/gameobject/trait/HarvesterTrait';

const { AnimationType, animReplacesBuildingSprite } = await import('@/engine/renderable/entity/building/AnimationType');
const { Building } = await import('@/engine/renderable/entity/Building');

// Task yr-factory-exit-artifacts.
//
// A war factory delivering a vehicle switches to FACTORY_DEPLOYING (or
// FACTORY_ROOF_DEPLOYING for a flyer). setAnimation used to hide the building's
// own sprite for those, the way it does for Buildup. DeployingAnim is not a
// replacement image though: measured live, GAWEAP_2/NAWEAP_2/YAWEAP_2 frame 0
// draws the roof and front wall and omits the base platform and the gate, so
// the factory rendered as a floating fragment for the whole exit.

const ANIM_TYPES = [
    AnimationType.IDLE,
    AnimationType.PRODUCTION,
    AnimationType.ACTIVE,
    AnimationType.SPECIAL,
    AnimationType.SUPER,
    AnimationType.BUILDUP,
    AnimationType.UNBUILD,
    AnimationType.FACTORY_DEPLOYING,
    AnimationType.FACTORY_ROOF_DEPLOYING,
];

const emptyArt = { getString: () => '', getBool: () => false, getNumber: () => 0 };

/** A Building with only what setAnimation touches, on the real prototype. */
function makeFactoryRenderable() {
    const animObjects = new Map<number, any[]>();
    const animations = new Map<any, any>();
    const started: number[] = [];
    for (const type of ANIM_TYPES) {
        const slots = [0, 1].map(() => {
            const object3d = { visible: false };
            const renderable = { get3DObject: () => object3d };
            animations.set(renderable, {
                props: { getArt: () => emptyArt },
                start: () => started.push(type),
            });
            return renderable;
        });
        animObjects.set(type, slots);
    }
    const mainObject3d = { visible: true };
    const bibObject3d = { visible: true };
    const building: any = Object.create(Building.prototype);
    Object.assign(building, {
        gameObject: { healthTrait: { health: 100 } },
        objectRules: {
            factory: true,
            refinery: false,
            superWeapon: false,
            bunker: false,
            isBaseDefense: false,
            unitRepair: false,
        },
        animObjects,
        animations,
        animSounds: new Map(),
        animArtProps: {
            getByType: () => [
                { showWhenUnpowered: true },
                { showWhenUnpowered: true },
            ],
        },
        powered: true,
        currentAnimType: AnimationType.IDLE,
        mainObj: { get3DObject: () => mainObject3d },
        bib: { get3DObject: () => bibObject3d },
        turret: { visible: true },
        worldSound: undefined,
    });
    return { building, mainObject3d, bibObject3d, animObjects };
}

const visibilities = (animObjects: Map<number, any[]>, type: number) =>
    animObjects.get(type)!.map((slot) => slot.get3DObject().visible);

describe('war factory door animation (AC-1)', () => {
    for (const type of [AnimationType.FACTORY_DEPLOYING, AnimationType.FACTORY_ROOF_DEPLOYING]) {
        test(`${AnimationType[type]} keeps the building sprite drawn`, () => {
            const { building, mainObject3d, bibObject3d, animObjects } = makeFactoryRenderable();
            building.setAnimation(type, 0);
            expect(building.currentAnimType).toBe(type);
            // the door overlay is up...
            expect(visibilities(animObjects, type)).toEqual([true, true]);
            // ...and the building it draws over is still there
            expect(mainObject3d.visible).toBe(true);
            expect(bibObject3d.visible).toBe(true);
            expect(building.turret.visible).toBe(true);
        });
    }

    test('Buildup still replaces the building sprite (AC-2)', () => {
        const { building, mainObject3d, bibObject3d } = makeFactoryRenderable();
        building.setAnimation(AnimationType.BUILDUP, 0);
        expect(mainObject3d.visible).toBe(false);
        expect(bibObject3d.visible).toBe(false);
        expect(building.turret.visible).toBe(false);
    });

    test('the door overlay is dropped again when the factory goes idle (AC-3)', () => {
        const { building, mainObject3d, animObjects } = makeFactoryRenderable();
        building.setAnimation(AnimationType.FACTORY_DEPLOYING, 0);
        building.setAnimation(AnimationType.IDLE, 0);
        expect(visibilities(animObjects, AnimationType.FACTORY_DEPLOYING)).toEqual([false, false]);
        expect(visibilities(animObjects, AnimationType.FACTORY_ROOF_DEPLOYING)).toEqual([false, false]);
        expect(mainObject3d.visible).toBe(true);
    });
});

describe('animReplacesBuildingSprite (AC-4)', () => {
    test('only the buildup pair replaces the sprite', () => {
        expect(animReplacesBuildingSprite(AnimationType.BUILDUP)).toBe(true);
        expect(animReplacesBuildingSprite(AnimationType.UNBUILD)).toBe(true);
        for (const type of ANIM_TYPES.filter((t) => t !== AnimationType.BUILDUP && t !== AnimationType.UNBUILD)) {
            expect(animReplacesBuildingSprite(type)).toBe(false);
        }
    });
});
