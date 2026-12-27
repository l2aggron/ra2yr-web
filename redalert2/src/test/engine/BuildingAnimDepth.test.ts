import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { AnimationType } from '@/engine/renderable/entity/building/AnimationType';
import { Coords } from '@/game/Coords';
import {
    ANIM_DEPTH_STEP,
    BuildingAnimArtProps,
    animDepthOffset,
    animSortKey,
} from '@/engine/renderable/entity/building/BuildingAnimArtProps';

// Task yr-building-anims-missing: every building anim slot was being placed
// with the tank bunker's occupant-relative depth, which pushed it half a
// foundation BEHIND the building body - 170 of the 175 anim slots in artmd.ini
// - so power plants, radars, the cloning vats and the grinder looked dead.

/** Verbatim `kflow/sources/gamemd-decompile/cache/artmd.ini` excerpts. */
const ART = new IniFile(
    // no YSort at all, the case that hides an anim behind the body for good
    '[NAPOWR]\nFoundation=3x2\n' +
    'ActiveAnim=NAPOWR_A\nActiveAnimDamaged=NAPOWR_AD\nActiveAnimZAdjust=-5\n' +
    '[NANRCT]\nFoundation=4x4\n' +
    'ActiveAnim=NANRCT_A\nActiveAnimDamaged=NANRCT_AD\nActiveAnimZAdjust=-10\n' +
    '[NACLON]\nFoundation=2x2\n' +
    'ActiveAnim=NACLON_A\nActiveAnimDamaged=NACLON_AD\nActiveAnimZAdjust=-5\n' +
    // YSort present, still buried once the occupant plane is subtracted
    '[YAPOWR]\nFoundation=2x2\n' +
    'ActiveAnim=YAPOWR_A\nActiveAnimDamaged=YAPOWR_AD\nActiveAnimZAdjust=-20\nActiveAnimYSort=362\n' +
    'ActiveAnimTwo=YAPOWR_B\nActiveAnimTwoZAdjust=-20\nActiveAnimTwoYSort=362\n' +
    'IdleAnim=YAPOWR_C\nIdleAnimZAdjust=-150\nIdleAnimYSort=362\n' +
    '[GAPOWR]\nFoundation=2x2\n' +
    'ActiveAnim=GAPOWR_A\nActiveAnimZAdjust=-32\nActiveAnimYSort=362\n' +
    '[NAPSIS]\nFoundation=2x2\n' +
    'ActiveAnim=NAPSIS_A\nActiveAnimZAdjust=-5\nActiveAnimYSort=100\n' +
    '[NARADR]\nFoundation=2x2\n' +
    'ActiveAnim=NARADR_A\nActiveAnimZAdjust=-50\nActiveAnimYSort=360\n' +
    // the shipyard, whose idle layer must run without power
    '[GAYARD]\nFoundation=4x4\n' +
    'IdleAnim=GAYARD_A\nIdleAnimZAdjust=-77\nIdleAnimYSort=543\nIdleAnimPowered=no\n' +
    // three layers on one building, the order the user saw inverted
    '[YACNST]\nFoundation=4x4\n' +
    'ActiveAnim=YACNST_A\nActiveAnimZAdjust=-130\nActiveAnimYSort=650\n' +
    'ProductionAnim=YACNST_B\nProductionAnimZAdjust=-15\nProductionAnimYSort=650\n' +
    'IdleAnim=YACNST_C\nIdleAnimZAdjust=-135\nIdleAnimYSort=650\n' +
    // the only IdleAnimTwo in the game; retail never reads that key (SPEC-BAL-14)
    '[YAGRND]\nFoundation=3x3\n' +
    'ActiveAnim=YAGRND_D\nActiveAnimZAdjust=-30\n' +
    'SpecialAnim=YAGRND_B\nSpecialAnimZAdjust=-30\n' +
    'IdleAnim=YAGRND_A\nIdleAnimZAdjust=-50\n' +
    'IdleAnimTwo=YAGRND_C\nIdleAnimTwoZAdjust=-30\n' +
    // deployed slave miner: no keys at all
    '[YAREFN]\nFoundation=2x2\nIdleAnim=YAREFN_A\nIdleAnimZAdjust=0\n' +
    // the one building whose layer is authored BEHIND its own body
    '[CAAIRP]\nFoundation=3x3\nActiveAnim=CAAIRP_A\nActiveAnimZAdjust=5\n' +
    // the tank bunker, whose four slots sandwich a real occupant
    '[NATBNK]\nFoundation=2x2\n' +
    'SpecialAnim=NATBNK_A\nSpecialAnimZAdjust=10\nSpecialAnimYSort=750\n' +
    'SpecialAnimTwo=NATBNK_B\nSpecialAnimTwoZAdjust=-10\n' +
    'SpecialAnimThree=NATBNK_A2\nSpecialAnimThreeZAdjust=-500\nSpecialAnimThreeYSort=750\n' +
    'SpecialAnimFour=NATBNK_B2\nSpecialAnimFourZAdjust=0\n',
);

const objectManager = {
    hasObject: () => true,
    getObject: (name: string) => ({ art: new IniFile(`[${name}]\n`).getSection(name) }),
};

const propsFor = (section: string) => {
    const props = new BuildingAnimArtProps();
    props.read(ART.getSection(section) as any, objectManager);
    return props;
};

const foundationCenterOffset = (w: number, h: number) => ({ x: (w / 2) * 256, y: (h / 2) * 256 });

/** Depth of a slot as Building.applyAnimDepth computes it for a plain building. */
const depthOf = (props: BuildingAnimArtProps, type: AnimationType, index = 0) =>
    animDepthOffset(props.getByType(type)[index]);

describe('a building anim layer is drawn in front of the building body', () => {
    // Every one of these looked static to the user; the body sits at depth 0,
    // so anything <= 0 is behind it and never seen.
    const cases: Array<[string, AnimationType]> = [
        ['NAPOWR', AnimationType.ACTIVE],
        ['NANRCT', AnimationType.ACTIVE],
        ['NACLON', AnimationType.ACTIVE],
        ['GAPOWR', AnimationType.ACTIVE],
        ['YAPOWR', AnimationType.ACTIVE],
        ['NAPSIS', AnimationType.ACTIVE],
        ['NARADR', AnimationType.ACTIVE],
        ['GAYARD', AnimationType.IDLE],
        ['YAGRND', AnimationType.ACTIVE],
        ['YAGRND', AnimationType.IDLE],
        ['YAREFN', AnimationType.IDLE],
        ['YACNST', AnimationType.ACTIVE],
    ];
    for (const [name, type] of cases) {
        test(`[${name}] ${AnimationType[type]} draws in front of its body`, () => {
            expect(depthOf(propsFor(name), type)).toBeGreaterThan(0);
        });
    }

    test('the offset stays small enough not to outsort a unit in front of the building', () => {
        // A tile of view depth is ~157 world units (measured on a 2x2 [NATBNK]:
        // anchor 113384, occupant two tiles away at 113698). A layer must never
        // reach that far or it draws over infantry standing in front of it.
        const props = propsFor('YACNST');
        const deepest = Math.max(
            depthOf(props, AnimationType.ACTIVE),
            depthOf(props, AnimationType.IDLE),
            depthOf(props, AnimationType.PRODUCTION),
        );
        expect(deepest).toBeLessThan(157);
    });
});

describe('layers of one building keep the order the art asks for', () => {
    for (const [name, types] of [
        ['YACNST', [AnimationType.IDLE, AnimationType.ACTIVE, AnimationType.PRODUCTION]],
        ['YAGRND', [AnimationType.IDLE, AnimationType.ACTIVE, AnimationType.SPECIAL]],
        ['YAPOWR', [AnimationType.IDLE, AnimationType.ACTIVE]],
    ] as const) {
        test(`AC-R2 [${name}] equal YSort follows creation order, including every ACTIVE slot`, () => {
            const props = propsFor(name);
            const slots = types.flatMap(type => props.getByType(type));
            expect(slots.length).toBe(3);
            expect(slots.map(slot => animDepthOffset(slot))).toEqual([1, 2, 3].map(n => n * ANIM_DEPTH_STEP));
            expect(slots.map(slot => animDepthOffset(slot, undefined, true))).toEqual([3, 1, 2].map(n => n * ANIM_DEPTH_STEP));
        });
    }

    test('AC-R1 YSort wins over both ZAdjust and creation order on either side', () => {
        const props = new BuildingAnimArtProps();
        props.read(new IniFile('[TEST]\nIdleAnim=I\nIdleAnimYSort=5\nActiveAnim=A\nActiveAnimZAdjust=-10\n' +
            'SpecialAnim=S\nSpecialAnimYSort=-1\nSpecialAnimZAdjust=10\nSuperAnim=U\nSuperAnimYSort=-2\n')
            .getSection('TEST') as any, objectManager);
        for (const replayed of [false, true]) {
            expect([AnimationType.SUPER, AnimationType.SPECIAL, AnimationType.ACTIVE, AnimationType.IDLE]
                .map(type => animDepthOffset(props.getByType(type)[0], undefined, replayed)))
                .toEqual([-2, -1, 1, 2].map(n => n * ANIM_DEPTH_STEP));
        }
    });

    test('[CAAIRP] a positive ZAdjust puts the layer behind the body, as retail asks', () => {
        // ccmaps-net stable-sorts body-then-anims by YSort - ZAdjust
        // (BuildingDrawable.cs:330), so a key below the body's 0 draws first.
        expect(depthOf(propsFor('CAAIRP'), AnimationType.ACTIVE)).toBeLessThan(0);
    });

    test('a negative ZAdjust reads as nearer the viewer, as everywhere else in the engine', () => {
        expect(animSortKey({ zAdjust: -50, ySort: 360 })).toBe(410);
        expect(animSortKey({ zAdjust: 10, ySort: 750 })).toBe(740);
        expect(animSortKey({})).toBe(0);
    });
});

describe('the tank bunker still sandwiches its occupant', () => {
    // The only building that sorts its layers against a world object, so the
    // only one whose raw lepton keys are real depths.
    const occupant = foundationCenterOffset(2, 2);
    const depth = (index: number) =>
        animDepthOffset(propsFor('NATBNK').getByType(AnimationType.SPECIAL)[index], occupant);
    // The occupant plane in the units animDepthOffset returns. It is NOT the
    // -314 this constant used to hold: that number was a live VIEW depth, which
    // already carries the camera's cos(beta) from
    // MathUtils.translateTowardsCamera, while animDepthOffset returns leptons
    // times COS_ISO_CAMERA_ALPHA only. Comparing the two mixed units by a factor
    // of cos(beta) and left 129 units of slack, which is where NATBNK_B hid: it
    // sat 8.7 units IN FRONT of the occupant and the test still called it behind.
    // Derived rather than written out so it cannot drift from the function again.
    const OCCUPANT_DEPTH = -(occupant.x + occupant.y) * Coords.COS_ISO_CAMERA_ALPHA;

    test('the two "in front" slots draw over the tank', () => {
        expect(depth(0)).toBeGreaterThan(OCCUPANT_DEPTH);
        expect(depth(2)).toBeGreaterThan(OCCUPANT_DEPTH);
    });

    test('the "behind" slot draws under the tank', () => {
        // [NATBNK] SpecialAnimTwoZAdjust=-10, retail's "anim behind".
        expect(depth(1)).toBeLessThan(OCCUPANT_DEPTH);
    });

    test('the closing back half declares no keys, so it lands ON the occupant plane', () => {
        // [NATBNK] SpecialAnimFour has neither ZAdjust nor YSort, and the keys
        // are offsets FROM the occupant, so zero keys mean zero offset. It is
        // coplanar rather than behind, and that is harmless: the closing pair
        // only ever plays after the release, when there is no occupant left to
        // sort against (bunkerAnimState: Open -> Closing happens on release).
        expect(depth(3)).toBe(OCCUPANT_DEPTH);
    });
});

describe('every anim slot retail declares is read', () => {
    test('[YAGRND] yields its one IdleAnim slot: retail reads no IdleAnimTwo (SPEC-BAL-14)', () => {
        const idle = propsFor('YAGRND').getByType(AnimationType.IDLE);
        expect(idle.map((anim: any) => anim.name)).toEqual(['YAGRND_A']);
    });

    test('[GAYARD] IdleAnimPowered=no leaves the yard layer running unpowered', () => {
        const [idle]: any = propsFor('GAYARD').getByType(AnimationType.IDLE);
        expect(idle.pauseWhenUnpowered).toBe(false);
    });

    test('a <Prop>Damaged key becomes the damaged art the ConditionYellow swap needs', () => {
        // updateImage() swaps art -> damagedArt as soon as computeDamageType
        // leaves NORMAL, and warns instead when damagedArt is missing.
        const [active]: any = propsFor('NAPOWR').getByType(AnimationType.ACTIVE);
        expect(active.art.name).toBe('NAPOWR_A');
        expect(active.damagedArt.name).toBe('NAPOWR_AD');
    });
});
