import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
// Settles the MoveTask <-> harvester-task import cycle before Building's graph
// pulls it in; without this the module never finishes evaluating.
import '@/game/gameobject/trait/HarvesterTrait';

const {
    AnimationType,
    animHidesBuildingBody,
    animReplacesBuildingSprite,
    factoryDoorAnimFor,
    factoryDoorFrame,
    factoryDoorLayerDepth,
} = await import('@/engine/renderable/entity/building/AnimationType');
const { Building } = await import('@/engine/renderable/entity/Building');
const { FactoryDoorStage, FactoryStatus, FactoryTrait } = await import('@/game/gameobject/trait/FactoryTrait');
const { MissionControlRules } = await import('@/game/rules/MissionControlRules');
const { BuildStatus } = await import('@/game/gameobject/Building');
const { FactoryType } = await import('@/game/rules/TechnoRules');
const { NotifyTick } = await import('@/game/gameobject/trait/interface/NotifyTick');
const { AnimProps } = await import('@/engine/AnimProps');
const { Animation } = await import('@/engine/Animation');
const { BoxedVar } = await import('@/util/BoxedVar');

// Task yr-factory-exit-texture-artifacts, round 3 (AC-7, AC-9).
//
// Retail BuildingClass::DrawIt (0x43D290) draws a war factory on Mission_Unload
// with DeployingAnim (or RoofDeployingAnim for a JumpJet/BalloonHover unit) IN
// PLACE of the body shape, then UnderDoorAnim / UnderRoofDoorAnim over the bib.
// Every door SHP has four frames: healthy, damaged, and their two shadows.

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
        gameObject: { healthTrait: { health: 100 }, buildStatus: BuildStatus.Ready },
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
    return { building, mainObject3d, bibObject3d, animObjects, started };
}

const visibilities = (animObjects: Map<number, any[]>, type: number) =>
    animObjects.get(type)!.map((slot) => slot.get3DObject().visible);

describe('war factory door replaces the body shape (0x43D290)', () => {
    for (const type of [AnimationType.FACTORY_DEPLOYING, AnimationType.FACTORY_ROOF_DEPLOYING]) {
        test(`${AnimationType[type]} hides the body and keeps the bib`, () => {
            const { building, mainObject3d, bibObject3d, animObjects } = makeFactoryRenderable();
            building.setAnimation(type, 0);
            expect(building.currentAnimType).toBe(type);
            expect(visibilities(animObjects, type)).toEqual([true, true]);
            expect(mainObject3d.visible).toBe(false);
            expect(bibObject3d.visible).toBe(true);
        });
    }

    test('Buildup still hides body, bib and turret', () => {
        const { building, mainObject3d, bibObject3d } = makeFactoryRenderable();
        building.setAnimation(AnimationType.BUILDUP, 0);
        expect(mainObject3d.visible).toBe(false);
        expect(bibObject3d.visible).toBe(false);
        expect(building.turret.visible).toBe(false);
    });

    test('the closed look comes back when the factory goes idle', () => {
        const { building, mainObject3d, animObjects } = makeFactoryRenderable();
        building.setAnimation(AnimationType.FACTORY_DEPLOYING, 0);
        building.setAnimation(AnimationType.IDLE, 0);
        expect(visibilities(animObjects, AnimationType.FACTORY_DEPLOYING)).toEqual([false, false]);
        expect(visibilities(animObjects, AnimationType.FACTORY_ROOF_DEPLOYING)).toEqual([false, false]);
        expect(mainObject3d.visible).toBe(true);
    });

    test('which anim types hide what', () => {
        for (const type of ANIM_TYPES) {
            const buildup = type === AnimationType.BUILDUP || type === AnimationType.UNBUILD;
            const door = type === AnimationType.FACTORY_DEPLOYING || type === AnimationType.FACTORY_ROOF_DEPLOYING;
            expect(animReplacesBuildingSprite(type)).toBe(buildup);
            expect(animHidesBuildingBody(type)).toBe(buildup || door);
        }
    });
});

describe('door frame and door choice', () => {
    test('a four-frame door shows 0 healthy and 1 damaged', () => {
        expect(factoryDoorFrame(4, false)).toBe(0);
        expect(factoryDoorFrame(4, true)).toBe(1);
    });

    test('the frame is capped at half the strip, as 0x43D290 caps it', () => {
        expect(factoryDoorFrame(1, true)).toBe(0);
        expect(factoryDoorFrame(2, true)).toBe(1);
    });

    test('JumpJet and BalloonHover take the roof, anything else the front', () => {
        expect(factoryDoorAnimFor({ balloonHover: true })).toBe(AnimationType.FACTORY_ROOF_DEPLOYING);
        expect(factoryDoorAnimFor({ jumpJet: true })).toBe(AnimationType.FACTORY_ROOF_DEPLOYING);
        // ConsideredAircraft alone is not what retail reads (+0xD94 / +0xD6A).
        expect(factoryDoorAnimFor({ consideredAircraft: true })).toBe(AnimationType.FACTORY_DEPLOYING);
        expect(factoryDoorAnimFor({})).toBe(AnimationType.FACTORY_DEPLOYING);
        expect(factoryDoorAnimFor(undefined)).toBe(AnimationType.FACTORY_DEPLOYING);
    });

    test('a pinned door layer stays on its frame while the animation runs', () => {
        const art: any = {
            getBool: () => false,
            getNumber: (key: string, fallback?: number) =>
                ({ LoopStart: 0, LoopEnd: 9, LoopCount: -1, Rate: 400 } as any)[key] ?? fallback ?? 0,
            getNumberArray: () => [],
        };
        const props = new AnimProps(art, 4);
        const building: any = Object.create(Building.prototype);
        building.pinFactoryDoorFrame(props, { numImages: 4 }, true);
        const animation = new Animation(props, new BoxedVar(1));
        animation.start(0);
        const seen = new Set<number>();
        for (let time = 0; time < 20000; time += 100) {
            animation.update(time);
            seen.add(animation.getCurrentFrame());
        }
        expect([...seen]).toEqual([1]);
    });
});

describe('the door look is re-read on every draw (0x43D348)', () => {
    const disc = { rules: { balloonHover: true } };
    const door = (deliveringUnit?: any, open = true) => ({ deliveringUnit, isDoorOpen: () => open });

    test('a roof delivery holds the roof door until the release, then closes through the front pair', () => {
        const { building, animObjects } = makeFactoryRenderable();
        building.updateFactoryDoorAnim(door(disc), 0);
        expect(building.currentAnimType).toBe(AnimationType.FACTORY_ROOF_DEPLOYING);
        building.updateFactoryDoorAnim(door(disc), 1);
        expect(building.currentAnimType).toBe(AnimationType.FACTORY_ROOF_DEPLOYING);
        building.updateFactoryDoorAnim(door(undefined), 2);
        expect(building.currentAnimType).toBe(AnimationType.FACTORY_DEPLOYING);
        expect(visibilities(animObjects, AnimationType.FACTORY_ROOF_DEPLOYING)).toEqual([false, false]);
        expect(visibilities(animObjects, AnimationType.FACTORY_DEPLOYING)).toEqual([true, true]);
    });

    test('the closed door brings the body back', () => {
        const { building, mainObject3d } = makeFactoryRenderable();
        building.updateFactoryDoorAnim(door({ rules: {} }), 0);
        expect(mainObject3d.visible).toBe(false);
        building.updateFactoryDoorAnim(door(undefined, false), 1);
        expect(building.currentAnimType).toBe(AnimationType.IDLE);
        expect(mainObject3d.visible).toBe(true);
    });

    test('a door that expires during a sale leaves the Unbuild running', () => {
        const { building, mainObject3d, started } = makeFactoryRenderable();
        building.updateFactoryDoorAnim(door({ rules: {} }), 0);
        building.gameObject.buildStatus = BuildStatus.BuildDown;
        building.setAnimation(AnimationType.UNBUILD, 1);
        const startsBefore = started.length;
        building.updateFactoryDoorAnim(door(undefined), 2);
        building.updateFactoryDoorAnim(door(undefined, false), 3);
        expect(building.currentAnimType).toBe(AnimationType.UNBUILD);
        expect(mainObject3d.visible).toBe(false);
        expect(started.length).toBe(startsBefore);
    });

    test('a delivery that starts during a sale does not take the Unbuild over', () => {
        const { building, started } = makeFactoryRenderable();
        building.gameObject.buildStatus = BuildStatus.BuildDown;
        building.setAnimation(AnimationType.UNBUILD, 0);
        const startsBefore = started.length;
        building.updateFactoryDoorAnim(door({ rules: {} }), 1);
        expect(building.currentAnimType).toBe(AnimationType.UNBUILD);
        expect(started.length).toBe(startsBefore);
    });

    test('a roof-only factory shows its body again at the release and after the close', () => {
        const { building, mainObject3d, animObjects } = makeFactoryRenderable();
        animObjects.set(AnimationType.FACTORY_DEPLOYING, []);
        building.updateFactoryDoorAnim(door(disc), 0);
        expect(building.currentAnimType).toBe(AnimationType.FACTORY_ROOF_DEPLOYING);
        expect(mainObject3d.visible).toBe(false);
        building.updateFactoryDoorAnim(door(undefined), 1);
        expect(building.currentAnimType).toBe(AnimationType.IDLE);
        expect(mainObject3d.visible).toBe(true);
        building.updateFactoryDoorAnim(door(undefined, false), 2);
        expect(mainObject3d.visible).toBe(true);
    });
});

describe('door layer depth: floor < unit < door (0x43D290, 0x704350)', () => {
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1);
    camera.rotation.set(-Math.PI / 6, Math.PI / 4, 0, 'YXZ');
    const depthAfter = (type: number, flat: boolean, depthRank: number) => {
        const object = new THREE.Object3D();
        const building: any = Object.create(Building.prototype);
        Object.assign(building, { camera, objectRules: { bunker: false }, gameObject: {} });
        building.applyAnimDepth({ get3DObject: () => object, getShadowMesh: () => undefined }, { type, flat, depthRank });
        return object.position.length();
    };

    test('the floor layer stays on the ground whatever rank its art key built', () => {
        expect(factoryDoorLayerDepth(AnimationType.FACTORY_DEPLOYING, true)).toBe(0);
        expect(factoryDoorLayerDepth(AnimationType.FACTORY_ROOF_DEPLOYING, true)).toBe(0);
        expect(depthAfter(AnimationType.FACTORY_DEPLOYING, true, 2)).toBe(0);
    });

    test('the roof door sits twice as far towards the camera as the front door', () => {
        const front = factoryDoorLayerDepth(AnimationType.FACTORY_DEPLOYING, false);
        expect(front).toBeGreaterThan(0);
        expect(factoryDoorLayerDepth(AnimationType.FACTORY_ROOF_DEPLOYING, false)).toBeCloseTo(front * 2, 6);
        expect(depthAfter(AnimationType.FACTORY_DEPLOYING, false, 1)).toBeGreaterThan(0);
    });
});

describe('the door stays open for the closing time (0x44D880 stages 3 and 4)', () => {
    const building = { rules: { deployTime: 0.044, weaponsFactory: true }, owner: {} };
    const worldWith = (draw: number, rate = 0.016) => {
        const unload = new MissionControlRules();
        unload.rate = rate;
        return { currentTick: 0, rules: { missionControl: () => unload }, generateRandomInt: () => draw };
    };
    /**
     * A war factory whose unit has just cleared: Mission_Unload stage 3 with
     * the link dropped. Returns the ticks the door look stays up, and checks
     * that the link stays dropped, so the close draws the front pair.
     */
    const openTicks = (world: any) => {
        const factory: any = new FactoryTrait(FactoryType.UnitType);
        factory.status = FactoryStatus.Delivering;
        factory.doorStage = FactoryDoorStage.AwaitClear;
        expect(factory.isDoorOpen()).toBe(true);
        let open = 0;
        for (;;) {
            factory[NotifyTick.onTick](building, world);
            if (!factory.isDoorOpen()) break;
            expect(factory.deliveringUnit).toBeUndefined();
            open++;
            world.currentTick++;
            if (open > 200) throw new Error('never closed');
        }
        expect(factory.status).toBe(FactoryStatus.Idle);
        return open;
    };

    test('the door closes on the first poll past DeployTime after stage 3: 42 to 48 ticks', () => {
        // Stage 3 polls at tick 0 and arms trunc(.044 x 900) = 39 ticks; the
        // polls every 14 (all draws 0) or 16 (all draws 2) ticks find it run
        // out on the third.
        expect(openTicks(worldWith(0))).toBe(42);
        expect(openTicks(worldWith(2))).toBe(48);
    });

    test('the poll comes from [Unload] Rate', () => {
        // Rate .032: trunc(28.8) = 28 a poll, so the second poll is past 39.
        expect(openTicks(worldWith(0, 0.032))).toBe(56);
    });

    test('an idle factory that never delivered has a shut door', () => {
        expect(new FactoryTrait(FactoryType.UnitType).isDoorOpen()).toBe(false);
    });
});
