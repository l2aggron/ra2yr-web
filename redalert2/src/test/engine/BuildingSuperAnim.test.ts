import { describe, expect, test } from 'bun:test';
// Settles the MoveTask <-> harvester-task import cycle before Building's graph
// pulls it in; without this the module never finishes evaluating.
import { BuildStatus } from '@/game/gameobject/BuildStatus';
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { Camera, Object3D, Vector3 } from 'three';

const { AnimationType } = await import('@/engine/renderable/entity/building/AnimationType');
const { BuildingAnimArtProps } = await import('@/engine/renderable/entity/building/BuildingAnimArtProps');
const { Building } = await import('@/engine/renderable/entity/Building');

// Task yr-dominator-animation-missing, the BUILDING half of the report.
//
// A superweapon building's SUPER family is artmd's four-slot dish sequence --
// [YAPPET] SuperAnim=YAPPET_E (shut), SuperAnimTwo=YAPPET_F (rising),
// SuperAnimThree=YAPPET_G (the ready loop), SuperAnimFour=YAPPET_H (lowering) --
// which Building.ts maps onto SUPER_CHARGE_START / _LOOP / _END, slots 1/2/3.
//
// Two behaviours are pinned here.
//
// D2, the charge arm with no super weapon. ModEnc, ChargedAnimTime: "this timer
// does not actually check whether the super weapon exists ... if there is no
// super weapon from the start, the building will directly enter the
// SuperAnimThree phase immediately after finishing buildup." Reachable for a
// captured YAPPET and for every superweapon building in a superweapons-off
// lobby (SuperWeaponTrait.addSuperWeaponToPlayerIfNeeded grants nothing there),
// and reading it the other way freezes the dish shut for the whole match --
// which is exactly "the Dominator has no animation".
//
// D1, the brownout arm. [YAPPET] sets no ActiveAnimPowered, which ModEnc
// (ActiveAnim) defaults to yes, so BuildingAnimArtProps gives the slot
// pauseWhenUnpowered=true and an unpowered Dominator must stop its blinking
// light like any other building. The SUPER branch of setPowered must not
// swallow that -- it pauses the charge loop, which is a different slot family.

const animObjectManager = {
    hasObject: () => true,
    getObject: (name: string) => ({
        art: new IniFile(`[${name}]\nLoopCount=-1\n`).getSection(name),
        translucent: false,
        translucency: 0,
    }),
};

const artPropsFor = (iniText: string, section: string) => {
    const props = new BuildingAnimArtProps();
    props.read(new IniFile(iniText).getSection(section) as any, animObjectManager as any);
    return props;
};

/** A Building carrying only what setPowered and the charge arm touch. */
function makeBuilding(options: {
    superWeapon?: { timerSeconds: number } | null;
    chargedAnimTime?: number;
    currentAnimType?: number;
    activeSlots?: { pauseWhenUnpowered: boolean }[];
    superSlots?: number;
    powered?: boolean;
    /** The edge-detection state a building carries once it has run a frame;
     *  `undefined` is a building on its very first update. */
    almostCharged?: boolean;
}) {
    const animObjects = new Map<number, any[]>();
    const animations = new Map<any, any>();
    const makeSlots = (count: number) =>
        Array.from({ length: count }, () => {
            const object3d = { visible: true };
            const renderable = { get3DObject: () => object3d };
            animations.set(renderable, {
                paused: false,
                pause() { this.paused = true; },
                unpause() { this.paused = false; },
            });
            return renderable;
        });
    const activeSlots = options.activeSlots ?? [{ pauseWhenUnpowered: true }];
    animObjects.set(AnimationType.ACTIVE, makeSlots(activeSlots.length));
    animObjects.set(AnimationType.SUPER, makeSlots(options.superSlots ?? 4));
    const byType = new Map<number, any[]>([
        [AnimationType.ACTIVE, activeSlots.map((slot) => ({
            showWhenUnpowered: true,
            pauseWhenUnpowered: slot.pauseWhenUnpowered,
            hideOnSpecialPowerLoss: false,
        }))],
    ]);
    const superWeapon = options.superWeapon
        ? { getTimerSeconds: () => options.superWeapon!.timerSeconds }
        : undefined;
    const calls: { setAnimation: number[]; endCurrentAnimation: number } =
        { setAnimation: [], endCurrentAnimation: 0 };
    const building: any = Object.create(Building.prototype);
    Object.assign(building, {
        gameObject: {
            healthTrait: { health: 100 },
            isDestroyed: false,
            superWeaponTrait: { getSuperWeapon: () => superWeapon },
        },
        objectRules: {
            refinery: false, storage: 0, poweredSpecial: false, superWeapon: 'PsychicDominatorSpecial',
            chargedAnimTime: options.chargedAnimTime ?? 1,
        },
        currentAnimType: options.currentAnimType ?? AnimationType.IDLE,
        lastSuperWeaponAlmostCharged: 'almostCharged' in options ? options.almostCharged : false,
        animObjects,
        animations,
        animSounds: new Map(),
        animArtProps: { getByType: (type: number) => byType.get(type) ?? [] },
        powered: options.powered ?? true,
        specialPowerOnline: true,
        worldSound: undefined,
        // The two anim moves are the observable: what they do to the slots is
        // setAnimation's own business, pinned by BuildingActiveAnim/GrinderAnim.
        setAnimation(type: number) {
            calls.setAnimation.push(type);
            this.currentAnimType = type;
        },
        endCurrentAnimation() { calls.endCurrentAnimation++; },
        // setActiveAnimationVisible is the visibility half and has its own suite
        // (BuildingSpecialPowerAnim); these tests are about pause/unpause.
        setActiveAnimationVisible() {},
    });
    const paused = (type: number) =>
        animObjects.get(type)!.map((slot) => animations.get(slot).paused);
    return { building, paused, calls };
}

describe('artmd defaults the Dominator reads', () => {
    test('[YAPPET] declares no ActiveAnimPowered, so its light stops in a brownout', () => {
        // The stock section, minus the keys these tests do not read.
        const props = artPropsFor(
            '[YAPPET]\nActiveAnim=YAPPET_A\nActiveAnimDamaged=YAPPET_AD\nActiveAnimZAdjust=-5000\n'
            + 'SuperAnim=YAPPET_E\nSuperAnimTwo=YAPPET_F\nSuperAnimThree=YAPPET_G\nSuperAnimFour=YAPPET_H\n',
            'YAPPET');
        expect(props.getByType(AnimationType.ACTIVE).map((anim: any) => anim.pauseWhenUnpowered))
            .toEqual([true]);
        expect(props.getByType(AnimationType.SUPER).length).toBe(4);
    });
});

describe('an unpowered superweapon building stops its ActiveAnim (D1)', () => {
    test('the brownout pauses the light as well as the charge loop', () => {
        const { building, paused } = makeBuilding({ superWeapon: { timerSeconds: 300 } });
        building.setPowered(false);
        expect(paused(AnimationType.ACTIVE)).toEqual([true]);
        // The SUPER branch's own job, unchanged: slot 2 is the ready loop.
        expect(paused(AnimationType.SUPER)[2]).toBe(true);
    });

    test('and power coming back starts it again', () => {
        const { building, paused } = makeBuilding({ superWeapon: { timerSeconds: 300 } });
        building.setPowered(false);
        building.setPowered(true);
        expect(paused(AnimationType.ACTIVE)).toEqual([false]);
        expect(paused(AnimationType.SUPER)[2]).toBe(false);
    });

    test('a slot carrying ActiveAnimPowered=false keeps running unpowered', () => {
        const { building, paused } = makeBuilding({
            superWeapon: { timerSeconds: 300 },
            activeSlots: [{ pauseWhenUnpowered: false }],
        });
        building.setPowered(false);
        expect(paused(AnimationType.ACTIVE)).toEqual([false]);
    });
});

describe('the charge arm with no super weapon (D2)', () => {
    test('a building holding no weapon plays the ready loop, not the shut dish', () => {
        const { building, calls } = makeBuilding({ superWeapon: null, almostCharged: undefined });
        building.updateSuperWeaponChargeAnim(0);
        expect(calls.setAnimation).toEqual([AnimationType.SUPER_CHARGE_LOOP]);
    });

    test('and it is entered once, not restarted every frame', () => {
        const { building, calls } = makeBuilding({ superWeapon: null });
        building.updateSuperWeaponChargeAnim(0);
        building.updateSuperWeaponChargeAnim(0);
        building.updateSuperWeaponChargeAnim(0);
        expect(calls.setAnimation).toEqual([AnimationType.SUPER_CHARGE_LOOP]);
    });

    test('it waits for the buildup to finish (the anim move happens from IDLE)', () => {
        const { building, calls } = makeBuilding({
            superWeapon: null, currentAnimType: AnimationType.BUILDUP,
        });
        building.updateSuperWeaponChargeAnim(0);
        expect(calls.setAnimation).toEqual([]);
    });

    test('a weapon appearing later ends the loop, so the dish lowers and shuts', () => {
        const { building, calls } = makeBuilding({ superWeapon: null });
        building.updateSuperWeaponChargeAnim(0);
        building.gameObject.superWeaponTrait.getSuperWeapon = () => ({ getTimerSeconds: () => 300 });
        building.updateSuperWeaponChargeAnim(0);
        expect(calls.setAnimation).toEqual([AnimationType.SUPER_CHARGE_LOOP]);
        expect(calls.endCurrentAnimation).toBe(1);
    });
});

describe('the charge arm with a super weapon is unchanged', () => {
    test('above 60 * ChargedAnimTime seconds nothing moves', () => {
        const { building, calls } = makeBuilding({ superWeapon: { timerSeconds: 61 } });
        building.updateSuperWeaponChargeAnim(0);
        expect(calls.setAnimation).toEqual([]);
        expect(calls.endCurrentAnimation).toBe(0);
    });

    test('crossing into the window raises the dish', () => {
        const weapon = { timerSeconds: 300 };
        const { building, calls } = makeBuilding({ superWeapon: weapon });
        building.updateSuperWeaponChargeAnim(0);
        weapon.timerSeconds = 59;
        building.updateSuperWeaponChargeAnim(0);
        expect(calls.setAnimation).toEqual([AnimationType.SUPER_CHARGE_START]);
    });

    test('and the shot leaving the window ends it', () => {
        const weapon = { timerSeconds: 59 };
        const { building, calls } = makeBuilding({ superWeapon: weapon });
        building.updateSuperWeaponChargeAnim(0);
        weapon.timerSeconds = 600;
        building.updateSuperWeaponChargeAnim(0);
        expect(calls.setAnimation).toEqual([AnimationType.SUPER_CHARGE_START]);
        expect(calls.endCurrentAnimation).toBe(1);
    });

    test('ChargedAnimTime scales the window (a building setting 2 opens at 120 s)', () => {
        const { building, calls } = makeBuilding({
            superWeapon: { timerSeconds: 119 }, chargedAnimTime: 2,
        });
        building.updateSuperWeaponChargeAnim(0);
        expect(calls.setAnimation).toEqual([AnimationType.SUPER_CHARGE_START]);
    });
});

// ---------------------------------------------------------------------------
// D2, the persistence half: the transition table under real `Animation`s.
//
// The fixture above stubs `setAnimation`, so the finished-anim table never
// runs. It is the table that decides whether the weaponless dish STAYS open:
// `SUPER_CHARGE_LOOP -> SUPER_CHARGE_END -> IDLE` fires whenever slot 2's
// `Animation` reaches STOPPED (Building.updateFinishedAnimTransition), and the
// weaponless arm latches `lastSuperWeaponAlmostCharged = true`, so a dish that
// once shuts can never re-open. What keeps that unreachable is the art:
// `LoopCount=-1` on every stock SuperAnimThree, re-read out of retail's
// artmd.ini on 2026-09-05 -- [GACSPH_G] (:18152), [GAWETH_G] (:18374, and
// [GAWEAT] carries Image=GAWETH so it has no _G of its own), [NAIRON_G]
// (:2375), [NAMISL_G] (:18471), [YAGNTC_G] (:2211), [YAPPET_G] (:18277), the
// line numbers being that key's line in
// `kflow/sources/gamemd-decompile/cache/artmd.ini`.
//
// So the tests below drive real `Animation`s through the real `setAnimation`
// and the real table: one per building pins the stock behaviour over that
// building's own four artmd sections, and one pins the ceiling the comment in
// Building.updateSuperWeaponChargeAnim names.

const { Animation, AnimationState } = await import('@/engine/Animation');
const { AnimProps } = await import('@/engine/AnimProps');
const { BoxedVar } = await import('@/util/BoxedVar');
const { GameSpeed } = await import('@/game/GameSpeed');

/** Every stock superweapon building's four SUPER slots, verbatim from retail
 *  artmd.ini (`kflow/sources/gamemd-decompile/cache/artmd.ini`, extracted from
 *  ra2md.mix), re-read 2026-09-05. Slot order is SuperAnim / SuperAnimTwo /
 *  SuperAnimThree / SuperAnimFour, i.e. shut / rising / ready loop / lowering,
 *  which is the order Building.ts reads AnimationType.SUPER in.
 *
 *  Every one of the six SuperAnimThree sections carries `LoopCount=-1`; that is
 *  the art fact the weaponless charge arm's latch rests on, so all six are
 *  driven through the transition table below rather than YAPPET alone. */
const SUPERWEAPON_ART: { building: string; loopSection: string; sections: string[] }[] = [
    // Chronosphere.
    // SuperAnimThree = [GACSPH_G], artmd.ini:18147.
    {
        building: 'GACSPH',
        loopSection: 'GACSPH_G',
        sections: [
            `[GACSPH_E]
Normalized=yes
Start=0
;LoopStart=0
;LoopEnd=0
;End=0
;LoopCount=-1
Rate=0
Layer=ground
NewTheater=yes
Shadow=yes
`,
            `[GACSPH_F]
Normalized=yes
Start=0
End=11
Rate=200
Layer=ground
NewTheater=yes
Shadow=yes
StartSound=ChronosphereOpen
`,
            `[GACSPH_G]
Normalized=yes
Start=0
LoopStart=0
LoopEnd=5
LoopCount=-1
Rate=200
Layer=ground
NewTheater=yes
Shadow=yes
StartSound=ChronosphereReadyLoop
`,
            `[GACSPH_H]
Normalized=yes
Start=0
End=14
Rate=200
Layer=ground
NewTheater=yes
Shadow=yes
`,
        ],
    },
    // Weather Controller -- [GAWEAT] carries Image=GAWETH, so this is its art too.
    // SuperAnimThree = [GAWETH_G], artmd.ini:18369.
    {
        building: 'GAWETH',
        loopSection: 'GAWETH_G',
        sections: [
            `[GAWETH_E]
Normalized=yes
Start=0
LoopStart=0
LoopEnd=1
LoopCount=-1
Rate=200
Layer=ground
NewTheater=yes
Shadow=yes
`,
            `[GAWETH_F]
Normalized=yes
Start=0
End=11
Rate=200
Layer=ground
NewTheater=yes
Shadow=yes
StartSound=WeatherControlReady
`,
            `[GAWETH_G]
Normalized=yes
Start=0
LoopStart=0
LoopEnd=11
LoopCount=-1
Rate=200
Layer=ground
NewTheater=yes
Shadow=yes
StartSound=WeatherControlReadyLoop
`,
            `[GAWETH_H]
Normalized=yes
Start=0
End=11
Rate=200
Layer=ground
NewTheater=yes
Shadow=yes
`,
        ],
    },
    // Iron Curtain -- SuperAnim=NAIRON_A, not _E ("changed from E, which is blank").
    // SuperAnimThree = [NAIRON_G], artmd.ini:2368.
    {
        building: 'NAIRON',
        loopSection: 'NAIRON_G',
        sections: [
            `[NAIRON_A]
Image=NAIRON_A
NewTheater=yes
Normalized=yes
LoopStart=0
LoopEnd=10
LoopCount=-1
Rate=200
Layer=ground
`,
            `[NAIRON_F]
Image=NAIRON_F
NewTheater=yes
Normalized=yes
Start=0
End=10
Rate=200
Layer=ground
StartSound=IronCurtainReady
`,
            `[NAIRON_G]
Image=NAIRON_F
NewTheater=yes
Normalized=yes
Start=11
LoopStart=11
LoopEnd=20
LoopCount=-1
Rate=200
Layer=ground
StartSound=IronCurtainReadyLoop
`,
            `[NAIRON_H]
Image=NAIRON_H
NewTheater=yes
Normalized=yes
Start=0
End=11
Rate=200
Layer=ground
`,
        ],
    },
    // Nuclear Missile Silo.
    // SuperAnimThree = [NAMISL_G], artmd.ini:18467.
    {
        building: 'NAMISL',
        loopSection: 'NAMISL_G',
        sections: [
            `[NAMISL_E]
Normalized=yes
LoopStart=0
LoopEnd=1
LoopCount=-1
Rate=200
Layer=ground
NewTheater=yes
Shadow=yes
`,
            `[NAMISL_F]
Normalized=yes
Start=0
End=15
Rate=200
Layer=ground
NewTheater=yes
Shadow=yes
StartSound=NuclearSiloReady
`,
            `[NAMISL_G]
Normalized=yes
LoopStart=0
LoopEnd=1
LoopCount=-1
Rate=200
Layer=ground
NewTheater=yes
Shadow=yes
`,
            `[NAMISL_H]
Normalized=yes
Start=0
End=15
Rate=200
Layer=ground
NewTheater=yes
Shadow=yes
`,
        ],
    },
    // Genetic Mutator.
    // SuperAnimThree = [YAGNTC_G], artmd.ini:2204.
    {
        building: 'YAGNTC',
        loopSection: 'YAGNTC_G',
        sections: [
            `[YAGNTC_E]
Normalized=yes
Start=0
LoopStart=0
LoopEnd=1
LoopCount=-1
Rate=200
Layer=ground
NewTheater=yes
Shadow=yes
`,
            `[YAGNTC_F]
Image=YAGNTC_F
NewTheater=yes
Normalized=yes
Start=0
End=31
Rate=200
Layer=ground
StartSound=GeneticMutatorOpen
Shadow=yes
`,
            `[YAGNTC_G]
Image=YAGNTC_F
NewTheater=yes
Normalized=yes
Start=15
LoopStart=15
LoopEnd=31
LoopCount=-1
Rate=400
Layer=ground
StartSound=GeneticMutatorReadyLoop
Shadow=yes
`,
            `[YAGNTC_H]
Image=YAGNTC_H
NewTheater=yes
Normalized=yes
Start=0
End=31
Rate=200
Layer=ground
Shadow=yes
`,
        ],
    },
    // Psychic Dominator.
    // SuperAnimThree = [YAPPET_G], artmd.ini:18272.
    {
        building: 'YAPPET',
        loopSection: 'YAPPET_G',
        sections: [
            `[YAPPET_E]
Normalized=yes
Start=0
LoopStart=0
LoopEnd=1
LoopCount=-1
Rate=200
Layer=ground
NewTheater=yes
Shadow=yes
`,
            `[YAPPET_F]
Normalized=yes
Start=0
End=19
Rate=200
Layer=ground
NewTheater=yes
Shadow=yes
StartSound=PsychicDominatorOpen
`,
            `[YAPPET_G]
Normalized=yes
Start=0
LoopStart=0
LoopEnd=8
LoopCount=-1
Rate=200
Layer=ground
NewTheater=yes
Shadow=yes
StartSound=PsychicDominatorReadyLoop
`,
            `[YAPPET_H]
Normalized=yes
Start=0
End=19
Rate=200
Layer=ground
NewTheater=yes
Shadow=yes
`,
        ],
    },
];

/** The SHP frame count a section implies: `AnimProps` defaults `End` to
 *  frameCount - 1, so a count covering the highest frame the section names
 *  leaves every explicit Start/End/LoopEnd untouched. Commented-out keys
 *  (`;LoopEnd=0` in [GACSPH_E]) do not match -- they are not at line start. */
const framesOf = (iniText: string) => {
    const num = (key: string) => {
        const match = iniText.match(new RegExp(`^${key}=(-?\\d+)`, 'm'));
        return match ? Number(match[1]) : undefined;
    };
    return Math.max(1, (num('End') ?? -1) + 1, (num('LoopEnd') ?? -1) + 1,
        (num('Start') ?? -1) + 1);
};

/**
 * A weaponless superweapon building whose anim slots are real `Animation`s over
 * the real artmd sections, wired to the real `setAnimation`.
 *
 * `loopThree` overrides only the SuperAnimThree section's LoopCount, which is
 * the one value the persistence of the weaponless phase rests on.
 */
function makeRealBuilding(
    art: typeof SUPERWEAPON_ART[number] = SUPERWEAPON_ART.find((entry) => entry.building === 'YAPPET')!,
    loopThree: number = -1,
) {
    const speed = new BoxedVar(GameSpeed.computeGameSpeed(6));
    const animObjects = new Map<number, any[]>();
    const animations = new Map<any, any>();
    const slot = (iniText: string) => {
        const section = iniText.slice(1, iniText.indexOf(']'));
        const object3d = { visible: false };
        const renderable = { get3DObject: () => object3d };
        animations.set(renderable, new Animation(
            new AnimProps(new IniFile(iniText).getSection(section) as any, framesOf(iniText)), speed));
        return renderable;
    };
    animObjects.set(AnimationType.SUPER, art.sections.map((ini, index) =>
        slot(index === 2 ? ini.replace(/^LoopCount=-1$/m, `LoopCount=${loopThree}`) : ini)));
    animObjects.set(AnimationType.ACTIVE, [slot('[YAPPET_A]\nLoopCount=-1\nRate=200\nEnd=3\n')]);
    for (const type of [AnimationType.IDLE, AnimationType.SPECIAL, AnimationType.PRODUCTION,
        AnimationType.BUILDUP, AnimationType.UNBUILD, AnimationType.FACTORY_DEPLOYING,
        AnimationType.FACTORY_ROOF_DEPLOYING]) {
        animObjects.set(type, []);
    }
    const building: any = Object.create(Building.prototype);
    Object.assign(building, {
        gameObject: {
            healthTrait: { health: 100 },
            isDestroyed: false,
            // The e2e lobby's state: Superweapons off, so the house was granted none.
            superWeaponTrait: { getSuperWeapon: () => undefined },
        },
        objectRules: {
            refinery: false, storage: 0, poweredSpecial: false, bunker: false,
            factory: false, grinding: false, isBaseDefense: false, unitRepair: false,
            superWeapon: 'PsychicDominatorSpecial', chargedAnimTime: 1,
        },
        currentAnimType: AnimationType.IDLE,
        lastSuperWeaponAlmostCharged: undefined,
        animObjects,
        animations,
        animSounds: new Map(),
        animArtProps: {
            getByType: (type: number) => type === AnimationType.ACTIVE
                ? [{ showWhenUnpowered: true, pauseWhenUnpowered: true, hideOnSpecialPowerLoss: false }]
                : [],
        },
        powered: true,
        specialPowerOnline: true,
        worldSound: undefined,
    });
    const dish = (index: number) => animations.get(animObjects.get(AnimationType.SUPER)![index]);
    const dishVisible = (index: number) =>
        animObjects.get(AnimationType.SUPER)![index].get3DObject().visible;
    /** One frame of the render loop, the two clauses that matter here:
     *  every anim advances, then the finished-anim table gets its say. */
    const frame = (time: number) => {
        for (const animation of animations.values()) animation.update(time);
        building.updateFinishedAnimTransition(time);
    };
    return { building, dish, dishVisible, frame };
}

describe('building layer replay', () => {
    const A = AnimationType;
    function fixture(stock?: string) {
        const { building } = makeRealBuilding();
        const props = new BuildingAnimArtProps();
        const art = new IniFile(stock ?? '[TEST]\nIdleAnim=I\nActiveAnim=A\nProductionAnim=P\nSpecialAnim=S\nSuperAnim=U\nSuperAnimTwo=V\n');
        props.read(art.getSection('TEST') as any, {
            hasObject: () => true,
            getObject: (name: string) => ({ art: art.getSection(name) ?? new IniFile(`[${name}]\nLoopCount=-1\n`).getSection(name) }),
        });
        Object.assign(building, {
            animArtProps: props, camera: new Camera(), plugins: [], fireObjects: [],
            highlightAnimRunner: { shouldUpdate: () => false }, updateObjectTint() {},
            selectionModel: { isSelected: () => false }, toggleRangeCircleVisibility() {},
            updateMainObjFrame() {}, lastWarpedOut: false, layersReplayed: false,
            rules: { audioVisual: { conditionYellow: 0.5, conditionRed: 0.25 } },
        });
        building.gameObject = { owner: {}, warpedOutTrait: { isActive: () => false }, healthTrait: {} };
        building.objectRules = {};
        building.animations.clear();
        const speed = new BoxedVar(GameSpeed.computeGameSpeed(6));
        const build = (data: any) => {
            const root = new Object3D(), shadow = new Object3D();
            root.add(shadow);
            const slot = { get3DObject: () => root, getShadowMesh: () => shadow, setFrame() {} };
            if (!stock) data.damagedArt = data.art;
            building.animations.set(slot, new Animation(new AnimProps(data.art, stock ? 128 : 3), speed));
            building.applyAnimDepth(slot, data);
            return slot;
        };
        props.getAll().forEach((slots, type) => building.animObjects.set(type, slots.map(build)));
        const frame = (health: number) => {
            building.gameObject.healthTrait.health = health;
            building.update(1);
        };
        const depths = () => [A.IDLE, A.ACTIVE, A.PRODUCTION, A.SPECIAL, A.SUPER].map(type => {
            const slot = building.animObjects.get(type)[0];
            expect(slot.getShadowMesh().getWorldPosition(new Vector3()).z).toBe(0);
            return slot.get3DObject().position.z;
        });
        return { building, frame, depths, lateIdle: () => build(props.getByType(A.IDLE)[0]) };
    }

    // Relevant artmd.ini keys and frame ranges from [YAGNTC] and [CAWASH19].
    const mutator = `[TEST]
Buildup=YAGNTCMK
SuperAnim=YAGNTC_E
SuperAnimTwo=YAGNTC_F
SuperAnimThree=YAGNTC_G
SuperAnimFour=YAGNTC_H
SuperAnimPowered=false
SuperAnimTwoPowered=false
SuperAnimThreePowered=false
SuperAnimFourPowered=false
SuperAnimThreePoweredEffect=true
SuperLowPower=YAGNTC_P
SuperLowPowerDamaged=YAGNTC_PD
SuperLowPowerPowered=false
[YAGNTC_P]
Start=15
LoopStart=15
LoopEnd=16
LoopCount=-1
Rate=400
[YAGNTC_PD]
Start=47
LoopStart=47
LoopEnd=48
LoopCount=-1
Rate=400
`;
    function weapon(stock = mutator) {
        const { building } = fixture(stock);
        building.objectRules = { superWeapon: true, powered: true, power: -200 };
        building.gameObject.healthTrait.health = 100;
        const slot = (type: number, i = 0) => building.animObjects.get(type)?.[i];
        const visible = (type: number, i = 0) => slot(type, i)?.get3DObject().visible;
        const anim = (type: number, i = 0) => building.animations.get(slot(type, i));
        return { building, visible, anim };
    }

    test('AC-1/2 power loss replaces the ready loop until power returns', () => {
        const { building, visible, anim } = weapon();
        building.setAnimation(A.SUPER_CHARGE_LOOP, 0);
        building.setPowered(false);
        expect(visible(A.SUPER, 2)).toBe(false);
        expect(visible(A.SUPER_LOW_POWER)).toBe(true);
        const low = anim(A.SUPER_LOW_POWER);
        expect(low.getCurrentFrame()).toBe(15);
        building.updateFinishedAnimTransition(1);
        expect(building.currentAnimType).toBe(A.SUPER_CHARGE_LOOP);
        building.updateImage(building.computeDamageType(50));
        expect(low.getCurrentFrame()).toBe(47);
        building.setPowered(true);
        expect(visible(A.SUPER_LOW_POWER)).toBe(false);
        expect(low.getState()).toBe(AnimationState.STOPPED);
        expect(visible(A.SUPER, 2)).toBe(true);
        expect(anim(A.SUPER, 2).getState()).toBe(AnimationState.RUNNING);
    });

    test('AC-1 only the ready phase plays SuperLowPower during a blackout', () => {
        const { building, visible, anim } = weapon();
        building.setPowered(false);
        for (const phase of [A.IDLE, A.SUPER_CHARGE_START, A.SUPER_CHARGE_END, A.BUILDUP, A.UNBUILD]) {
            building.setAnimation(A.SUPER_CHARGE_LOOP, 0);
            expect(visible(A.SUPER_LOW_POWER)).toBe(true);
            building.setAnimation(phase, 1);
            expect(visible(A.SUPER_LOW_POWER)).toBe(false);
            expect(anim(A.SUPER_LOW_POWER).getState()).toBe(AnimationState.STOPPED);
        }
        building.setAnimation(A.SUPER_CHARGE_LOOP, 2);
        building.updateImage(building.computeDamageType(0));
        expect(visible(A.SUPER_LOW_POWER)).toBe(false);
        expect(anim(A.SUPER_LOW_POWER).getState()).toBe(AnimationState.STOPPED);
    });

    test('AC-3 YAPPET pauses its ready loop while YAGNTC requires a power drain', () => {
        const dominator = weapon('[TEST]\nSuperAnim=YAPPET_E\nSuperAnimTwo=YAPPET_F\nSuperAnimThree=YAPPET_G\n');
        const producer = weapon();
        producer.building.objectRules.power = 100;
        for (const { building, visible } of [dominator, producer]) {
            building.setAnimation(A.SUPER_CHARGE_LOOP, 0);
            building.setPowered(false);
            expect(visible(A.SUPER, 2)).toBe(true);
        }
        expect(dominator.anim(A.SUPER, 2).getState()).toBe(AnimationState.PAUSED);
        expect(producer.anim(A.SUPER, 2).getState()).toBe(AnimationState.RUNNING);
        const paused = weapon(mutator.replace('ThreePowered=false', 'ThreePowered=true'));
        paused.building.setPowered(false);
        paused.building.setAnimation(A.SUPER_CHARGE_LOOP, 1);
        expect(paused.visible(A.SUPER, 2)).toBe(true);
        expect(paused.anim(A.SUPER, 2).getState()).toBe(AnimationState.PAUSED);
    });

    test('AC-4/5/6 CAWASH19 uses damage before occupancy and restores empty art', () => {
        const { building, frame } = fixture(`[TEST]
ActiveAnim=CAWA19_A
ActiveAnimDamaged=CAWA19_AD
ActiveAnimGarrisoned=CAWA19_AG
[CAWA19_A]
LoopStart=1
LoopEnd=16
[CAWA19_AD]
Start=17
LoopStart=17
LoopEnd=32
[CAWA19_AG]
Start=33
LoopStart=33
LoopEnd=48
`);
        let occupied = true;
        building.gameObject.garrisonTrait = { isOccupied: () => occupied };
        const active = building.animations.get(building.animObjects.get(A.ACTIVE)[0]);
        frame(51);
        expect(active.getCurrentFrame()).toBe(33);
        frame(50);
        expect(active.getCurrentFrame()).toBe(17);
        occupied = false;
        frame(50);
        expect(active.getCurrentFrame()).toBe(17);
        occupied = true;
        frame(100);
        expect(active.getCurrentFrame()).toBe(33);
        occupied = false;
        frame(100);
        expect(active.getCurrentFrame()).toBe(0);
    });

    test('AC-R2 the sprite geometry adds no second ordering by slot index', () => {
        const { building } = fixture();
        const offsets: number[] = [];
        building.animShpFiles = new Map(building.animArtProps.getByType(A.SUPER)
            .map((slot: unknown) => [slot, {}]));
        building.createAnimObject = (_data: unknown, _file: unknown, _origin: unknown, depth: number) => {
            offsets.push(depth);
            return { get3DObject: () => new Object3D() };
        };
        building.createAnimObjects({ x: 0, y: 0 }, false);
        expect(offsets).toEqual([1, 1]);
    });

    test('AC-R3 damaged placement keeps Idle first until repair, including a late layer', () => {
        const { frame, depths, lateIdle } = fixture();
        frame(40);
        expect(depths()).toEqual([1, 2, 3, 4, 5]);
        frame(100);
        expect(depths()).toEqual([6, 1, 2, 3, 4]);
        expect(lateIdle().get3DObject().position.z).toBe(6);
    });

    // 0x445F80 places Idle first; 0x44E8F0 makes Active again after a grind pass and Idle again
    // after a production pass; 0x451B40 makes Idle after a repair.
    for (const [type, expected] of [
        [A.BUILDUP, [1, 2, 3, 4, 5]],
        [A.SPECIAL_GRINDING, [1, 2, 3, 4, 5]],
        [A.PRODUCTION, [6, 1, 2, 3, 4]],
        [A.SPECIAL_REPAIR_END, [6, 1, 2, 3, 4]],
    ] as const) {
        for (const flips of [false, true]) {
            test(`AC-R4 ${A[type]} hands over to Idle, damage flip during it: ${flips}`, () => {
                const { building, frame, depths } = fixture();
                frame(100);
                building.currentAnimType = type;
                if (type === A.BUILDUP) building.gameObject.buildStatus = BuildStatus.BuildUp;
                if (flips) frame(40);
                building.setAnimation(A.IDLE, 3);
                expect(depths()).toEqual([...expected]);
            });
        }
    }

    test('AC-R10 a Bio Reactor swaps its Active slot, which comes out above Idle', () => {
        const { building, frame, depths } = fixture();
        let men = 0;
        building.gameObject.absorbTrait = { isOccupied: () => men > 0, getPassengerCount: () => men };
        building.objectRules = { infantryAbsorb: true, extraPower: 100 };
        building.absorbSwapsActive = () => building.objectRules.infantryAbsorb;
        frame(100);
        frame(40);
        expect(depths()).toEqual([6, 1, 2, 3, 4]);
        men = 1;
        frame(40);
        expect(depths()).toEqual([1, 2, 3, 4, 5]);
        frame(100);
        expect(depths()).toEqual([6, 1, 2, 3, 4]);
        building.objectRules.infantryAbsorb = false;
        men = 0;
        frame(100);
        expect(depths()).toEqual([6, 1, 2, 3, 4]);
    });

    test('damage fires stay in front of the highest layer of either order', () => {
        const props = new BuildingAnimArtProps();
        const names = ['IdleAnim', 'ActiveAnim', 'ActiveAnimTwo', 'ProductionAnim', 'SpecialAnim', 'SpecialAnimTwo', 'SuperAnim'];
        props.read(new IniFile(`[T]\n${names.map((name, i) => `${name}=X${i}`).join('\n')}\n`).getSection('T') as any, {
            hasObject: () => true,
            getObject: (name: string) => ({ art: new IniFile(`[${name}]\n`).getSection(name) }),
        } as any);
        const ranks = [...props.getAll().values()].flat().flatMap((slot: any) => [slot.depthRank, slot.depthRankReplayed]);
        expect(Math.max(...ranks)).toBe(names.length);
        expect(props.getFireDepth()).toBeGreaterThan(Math.max(...ranks));
    });

    for (const type of [A.PRODUCTION, A.SPECIAL_GRINDING, A.SUPER_CHARGE_START]) {
        test(`AC-R4 ${A[type]} restores placement depths only on start`, () => {
            const { building, frame, depths } = fixture();
            frame(100);
            frame(40);
            building.setAnimation(A.SPECIAL_REPAIR_START, 2);
            expect(depths()).toEqual([6, 1, 2, 3, 4]);
            building.objectRules.grinding = type === A.SPECIAL_GRINDING;
            building.objectRules.superWeapon = type === A.SUPER_CHARGE_START;
            building.setAnimation(type, 3);
            expect(depths()).toEqual([1, 2, 3, 4, 5]);
        });
    }
});

describe('the weaponless dish under the real transition table (D2)', () => {
    for (const art of SUPERWEAPON_ART) {
        test(`[${art.loopSection}] loops forever, so ${art.building}'s weaponless dish never leaves it`, () => {
            // The stock art: LoopCount=-1 on SuperAnimThree, so slot 2's
            // `Animation` never reaches STOPPED and the transition table's
            // SUPER_CHARGE_LOOP -> _END -> IDLE arm is unreachable.
            expect(art.sections[2]).toContain('\nLoopCount=-1\n');
            const { building, dish, dishVisible, frame } = makeRealBuilding(art);
            building.updateSuperWeaponChargeAnim(0);
            expect(building.currentAnimType).toBe(AnimationType.SUPER_CHARGE_LOOP);
            expect(dishVisible(2)).toBe(true);
            // 30 s at speed 6 -- the slowest of the six ([NAMISL_G], Rate=200 ->
            // floor(900/200) = 4 ticks/frame -> 15 fps over 2 frames) passes its
            // loop ~225 times, and every one of the six is far past a full
            // SuperAnimFour (<= 32 frames).
            const seen = new Set<number>();
            for (let time = 100; time <= 30000; time += 100) {
                frame(time);
                seen.add(building.currentAnimType);
            }
            expect([...seen]).toEqual([AnimationType.SUPER_CHARGE_LOOP]);
            expect(dish(2).getState()).not.toBe(AnimationState.STOPPED);
            expect(dishVisible(2)).toBe(true);
            // The shut dish (SuperAnim, slot 0) never comes back on.
            expect(dishVisible(0)).toBe(false);
        });
    }

    test('ceiling: a modded finite LoopCount on SuperAnimThree shuts it for good', () => {
        // Not stock art -- this is the assumption the arm rests on, pinned so
        // that dropping the latch (the upgrade path named in Building.ts) shows
        // up here rather than in a match.
        const { building, dishVisible, frame } = makeRealBuilding(undefined, 1);
        building.updateSuperWeaponChargeAnim(0);
        expect(building.currentAnimType).toBe(AnimationType.SUPER_CHARGE_LOOP);
        for (let time = 100; time <= 30000; time += 100) {
            frame(time);
            // The arm runs every frame in the real update loop, and the latch
            // is what stops it from re-opening the dish.
            building.updateSuperWeaponChargeAnim(time);
        }
        expect(building.currentAnimType).toBe(AnimationType.IDLE);
        expect(dishVisible(2)).toBe(false);
        expect(dishVisible(0)).toBe(true);
    });
});

// ---------------------------------------------------------------------------
// Task yr-anim-rate-truncation, AC-4.
//
// [GACSPH_E] above -- the shut-dish state every SUPERWEAPON_ART entry's slot 0
// plays -- carries `Rate=0`. A real render loop must never let that slot reach
// STOPPED: retail's `AnimClass::Update` (gamemd.exe 0x423AC0) takes the
// `test eax, eax; jz loc_424560` branch straight to its epilogue whenever the
// converted ticks-per-frame is 0, never touching the sequence-end code that
// would otherwise decrement `RemainingIterations` and mark the object for
// removal. The section here has the same shape as [GACSPH_E] (Rate=0, ground
// layer, shadowed) but with more than one frame, so a converted rate that
// wrongly comes out non-zero would show up by actually leaving frame 0 below.
describe('AC-4 Rate=0 never reaches STOPPED, even inside a real building render loop', () => {
    test('a frozen dish animation stays RUNNING on its start frame forever', () => {
        const iniText = `[FROZEN_DISH]
Start=0
End=5
LoopStart=0
LoopEnd=5
LoopCount=-1
Rate=0
Layer=ground
NewTheater=yes
Shadow=yes
`;
        const props = new AnimProps(new IniFile(iniText).getSection('FROZEN_DISH') as any, 6);
        const speed = new BoxedVar(GameSpeed.computeGameSpeed(6));
        const animation = new Animation(props, speed);
        animation.start(0);
        const start = animation.getCurrentFrame();

        for (let time = 100; time <= 30000; time += 100) {
            animation.update(time);
            expect(animation.getState()).not.toBe(AnimationState.STOPPED);
            expect(animation.getCurrentFrame()).toBe(start);
        }
        expect(animation.getState()).toBe(AnimationState.RUNNING);
    });
});
