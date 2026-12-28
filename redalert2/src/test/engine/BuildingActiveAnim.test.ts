import { describe, expect, test } from 'bun:test';
// Settles the MoveTask <-> harvester-task import cycle before Building's graph
// pulls it in; without this the module never finishes evaluating.
import '@/game/gameobject/trait/HarvesterTrait';

const { AnimationType } = await import('@/engine/renderable/entity/building/AnimationType');
const { refineryOreGaugeSlot, absorbActiveSlot } = await import('@/engine/renderable/entity/building/BuildingAnimArtProps');
const { Building } = await import('@/engine/renderable/entity/Building');
const { AnimationState } = await import('@/engine/Animation');
const { BuildStatus } = await import('@/game/gameobject/Building');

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
    infantryAbsorb?: boolean;
    extraPower?: number;
    passengers?: number;
}) {
    const animObjects = new Map<number, any[]>();
    const animations = new Map<any, any>();
    const slots = Array.from({ length: options.slotCount }, () => {
        const object3d = { visible: options.initiallyVisible ?? true };
        const renderable = { get3DObject: () => object3d };
        animations.set(renderable, {
            props: { getArt: () => emptyArt, setArt: () => {} },
            getState: () => AnimationState.STOPPED,
            rewind: () => {},
        });
        return renderable;
    });
    animObjects.set(AnimationType.ACTIVE, slots);
    const building: any = Object.create(Building.prototype);
    Object.assign(building, {
        gameObject: {
            healthTrait: { health: 100 },
            absorbTrait: options.infantryAbsorb
                ? {
                    units: Array.from({ length: options.passengers ?? 0 }, () => ({})),
                    isOccupied() { return this.units.length > 0; },
                    getPassengerCount() { return this.units.length; },
                }
                : undefined,
        },
        objectRules: {
            refinery: options.refinery,
            storage: options.refinery ? 200 : 0,
            infantryAbsorb: options.infantryAbsorb ?? false,
            extraPower: options.extraPower ?? 0,
        },
        animObjects,
        animations,
        animSounds: new Map(),
        animArtProps: {
            getByType: () => slots.map(() => ({
                showWhenUnpowered: options.showWhenUnpowered ?? true,
                art: emptyArt,
                damagedArt: emptyArt,
            })),
        },
        powered: options.powered ?? true,
        worldSound: undefined,
    });
    return { building, animObjects };
}

const visibilities = (animObjects: Map<number, any[]>) =>
    animObjects.get(AnimationType.ACTIVE)!.map((slot) => slot.get3DObject().visible);

describe('refinery ore gauge (yr-building-art-gaps AC-2)', () => {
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

describe('refineryOreGaugeSlot (yr-building-art-gaps AC-2)', () => {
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

// Task yr-unload-animation-missing.
//
// [YAPOWR] (InfantryAbsorb=yes, ExtraPower=100) declares ActiveAnim=YAPOWR_A
// and ActiveAnimTwo=YAPOWR_B: the empty reactor and the garrisoned one, and
// retail draws exactly ONE of the two. BuildingClass::UpdateAnimations
// @0x4509D0:59-73 -- for ExtraPower > 0 && InfantryAbsorb, passenger count < 1
// destroys slot 4 (ActiveTwo) and plays slot 3 (Active), count >= 1 does the
// reverse. Our port drew both members at once, so deploying the reactor and
// walking the five men out changed nothing on screen.

describe('absorbActiveSlot (yr-unload-animation-missing AC-3)', () => {
    test('an empty absorber sits on the first ACTIVE slot', () => {
        expect(absorbActiveSlot(0, 2)).toBe(0);
    });

    test('any passenger at all moves it to the second slot', () => {
        expect(absorbActiveSlot(1, 2)).toBe(1);
        expect(absorbActiveSlot(5, 2)).toBe(1);
    });

    test('a one-slot ACTIVE family stays on slot 0 either way', () => {
        expect(absorbActiveSlot(0, 1)).toBe(0);
        expect(absorbActiveSlot(5, 1)).toBe(0);
    });

    test('an empty ACTIVE family yields no negative index', () => {
        expect(absorbActiveSlot(0, 0)).toBe(0);
        expect(absorbActiveSlot(5, 0)).toBe(0);
    });
});

describe('Bio Reactor occupancy anim (yr-unload-animation-missing AC-3)', () => {
    test('an empty absorber draws only its first ACTIVE slot', () => {
        const { building, animObjects } = makeBuilding({
            refinery: false,
            slotCount: 2,
            infantryAbsorb: true,
            extraPower: 100,
            passengers: 0,
        });
        building.setActiveAnimationVisible();
        expect(visibilities(animObjects)).toEqual([true, false]);
    });

    test('an occupied absorber draws only its second ACTIVE slot', () => {
        const { building, animObjects } = makeBuilding({
            refinery: false,
            slotCount: 2,
            infantryAbsorb: true,
            extraPower: 100,
            passengers: 5,
        });
        building.setActiveAnimationVisible();
        expect(visibilities(animObjects)).toEqual([false, true]);
    });

    test('one man is already enough to switch the look', () => {
        const { building, animObjects } = makeBuilding({
            refinery: false,
            slotCount: 2,
            infantryAbsorb: true,
            extraPower: 100,
            passengers: 1,
        });
        building.setActiveAnimationVisible();
        expect(visibilities(animObjects)).toEqual([false, true]);
    });

    test('an absorber with no ExtraPower keeps the whole-family behaviour', () => {
        const { building, animObjects } = makeBuilding({
            refinery: false,
            slotCount: 2,
            infantryAbsorb: true,
            extraPower: 0,
            passengers: 0,
            initiallyVisible: false,
        });
        building.setActiveAnimationVisible();
        expect(visibilities(animObjects)).toEqual([true, true]);
    });

    test('a single-slot absorber draws that slot whether or not it is occupied', () => {
        for (const passengers of [0, 3]) {
            const { building, animObjects } = makeBuilding({
                refinery: false,
                slotCount: 1,
                infantryAbsorb: true,
                extraPower: 100,
                passengers,
                initiallyVisible: false,
            });
            building.setActiveAnimationVisible();
            expect(visibilities(animObjects)).toEqual([true]);
        }
    });
});

/**
 * The same stub, fleshed out until the renderable's real `update()` runs on it
 * -- the occupancy latch lives in `update`, and a test that calls
 * `setActiveAnimationVisible()` by hand cannot see the latch at all.
 * Everything here is a field `update` reads on the way to the latch, pinned to
 * the value that makes that branch a no-op.
 */
function makeUpdatableBuilding(options: Parameters<typeof makeBuilding>[0] & {
    currentAnimType: number;
}) {
    const { building, animObjects } = makeBuilding(options);
    const idleRunner = {
        shouldUpdate: () => false,
        tick: () => {},
        getValue: () => 0,
        animate: () => {},
    };
    Object.assign(building.gameObject, {
        isDestroyed: false,
        buildStatus: options.currentAnimType === AnimationType.BUILDUP ? BuildStatus.BuildUp : BuildStatus.Ready,
        // The object tint (ObjectTint.ts) reads the class and the curtain.
        isBuilding: () => true,
        isVehicle: () => false,
        isInfantry: () => false,
        isAircraft: () => false,
        invulnerableTrait: { isActive: () => false, tintStage: 0, tintTicks: 0, forceShielded: false },
        warpedOutTrait: { isActive: () => false },
        owner: { color: '#ffffff' },
        rules: { techLevel: 1 },
        showWeaponRange: false,
    });
    Object.assign(building, {
        currentAnimType: options.currentAnimType,
        plugins: [],
        highlightAnimRunner: idleRunner,
        lastWarpedOut: false,
        lastOwnerColor: '#ffffff',
        lastAttackState: undefined,
        lastOccupiedState: undefined,
        // Pinned so the health and wall latches never fire: this test is
        // about the occupancy one.
        lastHealth: 100,
        lastWallType: undefined,
        rules: { audioVisual: { conditionYellow: 0.5, conditionRed: 0.25 } },
        mainObj: undefined,
        bib: undefined,
        turret: undefined,
        rubbleObj: undefined,
        fireObjects: [],
        selectionModel: { isSelected: () => false },
    });
    /**
     * The destruction tick, as the sim delivers it: health reaches 0,
     * `isDestroyed` is set, and NotifyDestroy has already emptied the holder
     * (AbsorbTrait's onDestroy, GarrisonTrait's onDestroy:189-195) -- so the
     * occupancy latch fires on the same tick the building becomes rubble.
     */
    const destroy = () => {
        building.gameObject.healthTrait.health = 0;
        building.gameObject.isDestroyed = true;
        if (building.gameObject.absorbTrait) {
            building.gameObject.absorbTrait.units.length = 0;
        }
    };
    return { building, animObjects, destroy };
}

const absorberOptions = {
    refinery: false,
    slotCount: 2,
    infantryAbsorb: true,
    extraPower: 100,
};

describe('Bio Reactor occupancy latch (yr-unload-animation-missing AC-8)', () => {
    test('the drawn slot follows the passenger count across update ticks', () => {
        const { building, animObjects } = makeUpdatableBuilding({
            ...absorberOptions,
            passengers: 5,
            currentAnimType: AnimationType.IDLE,
        });
        building.update(0);
        expect(visibilities(animObjects)).toEqual([false, true]);
        // AbsorbTrait.release on the deploy tick: the five men walk out.
        building.gameObject.absorbTrait.units.length = 0;
        building.update(16);
        expect(visibilities(animObjects)).toEqual([true, false]);
    });

    test('men walking back in swaps it back', () => {
        const { building, animObjects } = makeUpdatableBuilding({
            ...absorberOptions,
            passengers: 0,
            currentAnimType: AnimationType.IDLE,
        });
        building.update(0);
        expect(visibilities(animObjects)).toEqual([true, false]);
        building.gameObject.absorbTrait.units.push({});
        building.update(16);
        expect(visibilities(animObjects)).toEqual([false, true]);
    });
});

// Retail's gate is FOUR conditions (@0x4509D0:59-60), and the fourth is
// `CurrentBState != 0` -- not the construction state. Ours is currentAnimType
// === IDLE: while a buildup or an unbuild owns the slots, they stay hidden.
describe('occupancy recompute during buildup/unbuild (yr-unload-animation-missing AC-7)', () => {
    test('a reactor under construction does not draw an ActiveAnim over its buildup', () => {
        const { building, animObjects } = makeUpdatableBuilding({
            ...absorberOptions,
            passengers: 0,
            initiallyVisible: false,
            currentAnimType: AnimationType.BUILDUP,
        });
        building.update(0);
        expect(visibilities(animObjects)).toEqual([false, false]);
    });

    test('a reactor sold while occupied does not draw one over its unbuild', () => {
        const { building, animObjects } = makeUpdatableBuilding({
            ...absorberOptions,
            passengers: 5,
            initiallyVisible: false,
            currentAnimType: AnimationType.UNBUILD,
        });
        // The sell path releases the passengers after setAnimation(UNBUILD).
        building.update(0);
        building.gameObject.absorbTrait.units.length = 0;
        building.update(16);
        expect(visibilities(animObjects)).toEqual([false, false]);
    });

    test('a plain building keeps its ACTIVE family hidden through its buildup', () => {
        const { building, animObjects } = makeUpdatableBuilding({
            refinery: false,
            slotCount: 2,
            initiallyVisible: false,
            currentAnimType: AnimationType.BUILDUP,
        });
        building.update(0);
        expect(visibilities(animObjects)).toEqual([false, false]);
    });
});

// A destroyed building never leaves IDLE -- setAnimation throws on zero health
// and updateFinishedAnimTransition early-returns on isDestroyed -- so the IDLE
// test alone does not keep the latch off the rubble.
describe('occupancy recompute on the destruction tick (yr-unload-animation-missing AC-7)', () => {
    test('a reactor destroyed while occupied draws no ActiveAnim over its rubble', () => {
        const { building, animObjects, destroy } = makeUpdatableBuilding({
            ...absorberOptions,
            passengers: 5,
            currentAnimType: AnimationType.IDLE,
        });
        building.update(0);
        expect(visibilities(animObjects)).toEqual([false, true]);
        destroy();
        building.update(16);
        expect(visibilities(animObjects)).toEqual([false, false]);
    });

    test('a plain building destroyed while its ACTIVE family runs loses it too', () => {
        const { building, animObjects, destroy } = makeUpdatableBuilding({
            refinery: false,
            slotCount: 2,
            currentAnimType: AnimationType.IDLE,
        });
        building.update(0);
        expect(visibilities(animObjects)).toEqual([true, true]);
        destroy();
        building.update(16);
        expect(visibilities(animObjects)).toEqual([false, false]);
    });
});
