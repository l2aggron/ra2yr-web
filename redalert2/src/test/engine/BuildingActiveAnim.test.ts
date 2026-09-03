import { describe, expect, test } from 'bun:test';
// Settles the MoveTask <-> harvester-task import cycle before Building's graph
// pulls it in; without this the module never finishes evaluating.
import '@/game/gameobject/trait/HarvesterTrait';

const { AnimationType } = await import('@/engine/renderable/entity/building/AnimationType');
const { refineryOreGaugeSlot } = await import('@/engine/renderable/entity/building/BuildingAnimArtProps');
const { Building } = await import('@/engine/renderable/entity/Building');

// Task yr-building-art-gaps, cluster C4.
//
// setActiveAnimationVisible used to truncate the ACTIVE family to [e[0]] for
// any refinery-flagged building, because Yuri's Slave Miner is refinery-flagged
// with an empty family and [e[0]] would have yielded [undefined]. The
// truncation left slots 1..3 of a real refinery never passed to
// setAnimationVisibility at all, so whatever state they were last left in
// stuck: [GAREFN]/[NAREFN] declare GAREFNL1..L4 / NAREFNL1..L4, the four steps
// of one ore gauge, and after a buildup (which hides all of ACTIVE) they stayed
// hidden forever.
//
// Retail draws exactly one of the four: BuildingClass::UpdateAnimations
// @0x4509D0, in the branch gated on BuildingTypeClass+0x16BB (Refinery), clears
// the slot it was on and plays slot 4 * storedOre / Storage.

const emptyArt = { getString: () => '', getBool: () => false, getNumber: () => 0 };

/** A Building with only what setActiveAnimationVisible touches. */
function makeBuilding(options: {
    refinery: boolean;
    slotCount: number;
    powered?: boolean;
    showWhenUnpowered?: boolean;
    initiallyVisible?: boolean;
}) {
    const animObjects = new Map<number, any[]>();
    const animations = new Map<any, any>();
    const slots = Array.from({ length: options.slotCount }, () => {
        const object3d = { visible: options.initiallyVisible ?? true };
        const renderable = { get3DObject: () => object3d };
        animations.set(renderable, { props: { getArt: () => emptyArt } });
        return renderable;
    });
    animObjects.set(AnimationType.ACTIVE, slots);
    const building: any = Object.create(Building.prototype);
    Object.assign(building, {
        gameObject: { healthTrait: { health: 100 } },
        objectRules: { refinery: options.refinery, storage: options.refinery ? 200 : 0 },
        animObjects,
        animations,
        animSounds: new Map(),
        animArtProps: {
            getByType: () => slots.map(() => ({
                showWhenUnpowered: options.showWhenUnpowered ?? true,
            })),
        },
        powered: options.powered ?? true,
        worldSound: undefined,
    });
    return { building, animObjects };
}

const visibilities = (animObjects: Map<number, any[]>) =>
    animObjects.get(AnimationType.ACTIVE)!.map((slot) => slot.get3DObject().visible);

describe('refinery ore gauge (AC-4)', () => {
    test('a refinery shows exactly one of its four ACTIVE lamps', () => {
        const { building, animObjects } = makeBuilding({ refinery: true, slotCount: 4 });
        building.setActiveAnimationVisible();
        expect(visibilities(animObjects)).toEqual([true, false, false, false]);
    });

    test('an unpowered refinery whose lamps need power hides all four', () => {
        const { building, animObjects } = makeBuilding({
            refinery: true,
            slotCount: 4,
            powered: false,
            showWhenUnpowered: false,
        });
        building.setActiveAnimationVisible();
        expect(visibilities(animObjects)).toEqual([false, false, false, false]);
    });

    test('a refinery-flagged building with no ACTIVE family is left alone (Slave Miner)', () => {
        const { building, animObjects } = makeBuilding({ refinery: true, slotCount: 0 });
        expect(() => building.setActiveAnimationVisible()).not.toThrow();
        expect(visibilities(animObjects)).toEqual([]);
    });

    test('a non-refinery shows its whole ACTIVE family (war factory, shipyard)', () => {
        const { building, animObjects } = makeBuilding({
            refinery: false,
            slotCount: 2,
            initiallyVisible: false,
        });
        building.setActiveAnimationVisible();
        expect(visibilities(animObjects)).toEqual([true, true]);
    });
});

describe('refineryOreGaugeSlot (AC-5)', () => {
    const STORAGE = 200; // [GAREFN]/[NAREFN] Storage

    test('an empty refinery sits on the first lamp', () => {
        expect(refineryOreGaugeSlot(0, STORAGE, 4)).toBe(0);
    });

    test('the lamp steps once per quarter of Storage', () => {
        expect(refineryOreGaugeSlot(49, STORAGE, 4)).toBe(0);
        expect(refineryOreGaugeSlot(50, STORAGE, 4)).toBe(1);
        expect(refineryOreGaugeSlot(100, STORAGE, 4)).toBe(2);
        expect(refineryOreGaugeSlot(150, STORAGE, 4)).toBe(3);
    });

    test('a full or over-full refinery stays on the last lamp', () => {
        expect(refineryOreGaugeSlot(200, STORAGE, 4)).toBe(3);
        expect(refineryOreGaugeSlot(1000, STORAGE, 4)).toBe(3);
    });

    test('fewer declared lamps than levels clamps to the last declared one', () => {
        expect(refineryOreGaugeSlot(200, STORAGE, 2)).toBe(1);
        expect(refineryOreGaugeSlot(200, STORAGE, 1)).toBe(0);
    });

    test('a refinery with no Storage cannot be read as full', () => {
        expect(refineryOreGaugeSlot(100, 0, 4)).toBe(0);
    });
});
