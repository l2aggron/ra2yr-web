import { describe, expect, test } from 'bun:test';
// Settles the MoveTask <-> harvester-task import cycle before Building's graph
// pulls it in; without this the module never finishes evaluating.
import '@/game/gameobject/trait/HarvesterTrait';

const { AnimationType } = await import('@/engine/renderable/entity/building/AnimationType');
const { Building } = await import('@/engine/renderable/entity/Building');
const { GrinderTrait } = await import('@/game/gameobject/trait/GrinderTrait');
const { EnterRecyclerTask } = await import('@/game/gameobject/task/EnterRecyclerTask');

// Task yr-building-art-gaps, cluster C3.
//
// [YAGRND] is the only building in artmd that declares a SpecialAnim without
// being a refinery, a unit-repair bay or a base defence, and those three flags
// were the only ways into a SPECIAL slot. YAGRND_B - "plays while grinding" -
// was created, sat at visible:false for the whole match and never played.
//
// Retail: a unit fed into a Grinding=yes building runs ClearAnims(Active) then
// PlayNthAnim(Special) (@0x519630 for infantry, @0x739EC0 for a vehicle), and
// replays the ActiveAnim when that one pass expires ([YAGRND_B] LoopCount=1,
// BuildingClass @0x44E8F0).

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
function makeGrinderRenderable(overrides: { grinding?: boolean } = {}) {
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
    const building: any = Object.create(Building.prototype);
    Object.assign(building, {
        gameObject: { healthTrait: { health: 100 } },
        objectRules: {
            grinding: overrides.grinding ?? true,
            factory: false,
            refinery: false,
            storage: 0,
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
        mainObj: { get3DObject: () => ({ visible: true }) },
        bib: undefined,
        turret: undefined,
        worldSound: undefined,
    });
    return { building, animObjects, started };
}

const visibilities = (animObjects: Map<number, any[]>, type: number) =>
    animObjects.get(type)!.map((slot) => slot.get3DObject().visible);

describe('grinding animation (AC-1)', () => {
    test('SPECIAL_GRINDING resolves to the first SPECIAL slot', () => {
        const { building } = makeGrinderRenderable();
        expect(building.getNormalizedAnimType(AnimationType.SPECIAL_GRINDING))
            .toEqual([AnimationType.SPECIAL, 0]);
    });

    test('a grind shows SpecialAnim and stops the ActiveAnim', () => {
        const { building, animObjects, started } = makeGrinderRenderable();
        building.setAnimation(AnimationType.SPECIAL_GRINDING, 0);
        expect(building.currentAnimType).toBe(AnimationType.SPECIAL_GRINDING);
        expect(visibilities(animObjects, AnimationType.SPECIAL)).toEqual([true, false]);
        expect(visibilities(animObjects, AnimationType.ACTIVE)).toEqual([false, false]);
        expect(visibilities(animObjects, AnimationType.IDLE)).toEqual([false, false]);
        expect(started).toContain(AnimationType.SPECIAL);
    });

    test('the pass ending brings the ActiveAnim back and drops the SpecialAnim', () => {
        const { building, animObjects } = makeGrinderRenderable();
        building.setAnimation(AnimationType.SPECIAL_GRINDING, 0);
        building.setAnimation(AnimationType.IDLE, 0);
        expect(visibilities(animObjects, AnimationType.SPECIAL)).toEqual([false, false]);
        expect(visibilities(animObjects, AnimationType.ACTIVE)).toEqual([true, true]);
    });

    test('a building that is not a Grinder falls through to IDLE (AC-2)', () => {
        const { building, animObjects } = makeGrinderRenderable({ grinding: false });
        building.setAnimation(AnimationType.SPECIAL_GRINDING, 0);
        expect(building.currentAnimType).toBe(AnimationType.IDLE);
        expect(visibilities(animObjects, AnimationType.SPECIAL)).toEqual([false, false]);
        expect(visibilities(animObjects, AnimationType.IDLE)).toEqual([true, true]);
    });
});

describe('GrinderTrait (AC-3)', () => {
    test('the count moves once per unit ground', () => {
        const trait = new GrinderTrait();
        expect(trait.getUnitsGround()).toBe(0);
        trait.notifyUnitGround();
        trait.notifyUnitGround();
        expect(trait.getUnitsGround()).toBe(2);
        expect(trait.getHash()).toBe(2);
    });

    test('EnterRecyclerTask reports the grind to the building it enters', () => {
        const grinderTrait = new GrinderTrait();
        const sold: any[] = [];
        const dispatched: any[] = [];
        const game: any = {
            sellTrait: { sell: (unit: any) => sold.push(unit) },
            events: { dispatch: (event: any) => dispatched.push(event) },
        };
        const target: any = { grinderTrait };
        const unit = { name: 'GGI' };
        new EnterRecyclerTask(game, target).onEnter(unit);
        expect(sold).toEqual([unit]);
        expect(dispatched.length).toBe(1);
        expect(grinderTrait.getUnitsGround()).toBe(1);
    });

    test('a Cloning Vats entry grinds nothing (no trait, no throw)', () => {
        const game: any = {
            sellTrait: { sell: () => { } },
            events: { dispatch: () => { } },
        };
        expect(() => new EnterRecyclerTask(game, {} as any).onEnter({})).not.toThrow();
    });
});
