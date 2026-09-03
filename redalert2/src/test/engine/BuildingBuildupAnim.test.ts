import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { AnimProps } from '@/engine/AnimProps';
import { GameSpeed } from '@/game/GameSpeed';
import { AnimationType } from '@/engine/renderable/entity/building/AnimationType';
import {
    BuildingAnimArtProps,
    animDepthOffset,
    buildupAnimRate,
} from '@/engine/renderable/entity/building/BuildingAnimArtProps';

// Task yr-shipyard-buildup: the buildup sprite REPLACES the building body, so
// it must be drawn exactly where the body would have been. Giving it the tank
// bunker's occupant-relative depth put it half a foundation behind the ground
// it stands on -- the shipyard came up with the terrain grid drawn through it
// and the Bio Reactor came up see-through.

/** Verbatim `kflow/sources/gamemd-decompile/cache/artmd.ini` excerpts. */
const ART = new IniFile(
    // 4x4 on water, the yard the user reported
    '[GAYARD]\nFoundation=4x4\nBuildup=GAYARDMK\nDemandLoadBuildup=true\n' +
    'IdleAnim=GAYARD_A\nIdleAnimZAdjust=-77\nIdleAnimYSort=543\nIdleAnimPowered=no\n' +
    // 2x2, NewTheater, the Bio Reactor the user reported
    '[YAPOWR]\nFoundation=2x2\nBuildup=YAPOWRMK\nDemandLoadBuildup=true\n' +
    'FreeBuildup=true\nNewTheater=yes\n' +
    'ActiveAnim=YAPOWR_A\nActiveAnimZAdjust=-20\nActiveAnimYSort=362\n' +
    'IdleAnim=YAPOWR_C\nIdleAnimZAdjust=-150\nIdleAnimYSort=362\n' +
    // the ONLY Bunker=yes building in rulesmd.ini, and it has a buildup too
    '[NATBNK]\nFoundation=2x2\nBuildup=NATBNKMK\n' +
    'SpecialAnim=NATBNK_A\nSpecialAnimZAdjust=10\nSpecialAnimYSort=750\n' +
    'SpecialAnimTwo=NATBNK_B\nSpecialAnimTwoZAdjust=-10\n',
);

// Retail declares no [<name>MK] animation section for a buildup, so
// BuildingAnimArtProps synthesises one; the ACTIVE/SPECIAL slots do have one.
const objectManager = {
    hasObject: (name: string) => !/MK$/.test(name),
    getObject: (name: string) => ({ art: new IniFile(`[${name}]\n`).getSection(name) }),
};

const propsFor = (section: string) => {
    const props = new BuildingAnimArtProps();
    props.read(ART.getSection(section) as any, objectManager);
    return props;
};

const slot = (section: string, type: AnimationType, index = 0) =>
    propsFor(section).getByType(type)[index];

/** What Building.getFoundationCenterOffset() returns, in leptons. */
const occupantPlane = (w: number, h: number) => ({ x: (w / 2) * 256, y: (h / 2) * 256 });

/** A shadowed buildup strip: `frames` colour frames followed by `frames` shadows. */
const buildupShp = (frames: number) => ({ numImages: 2 * frames });

describe('a buildup sprite is drawn at the depth of the body it replaces', () => {
    for (const [name, type] of [
        ['GAYARD', AnimationType.BUILDUP],
        ['GAYARD', AnimationType.UNBUILD],
        ['YAPOWR', AnimationType.BUILDUP],
        ['YAPOWR', AnimationType.UNBUILD],
    ] as Array<[string, AnimationType]>) {
        test(`[${name}] ${AnimationType[type]} sits at the body's own depth`, () => {
            expect(animDepthOffset(slot(name, type))).toBe(0);
        });
    }

    // The bunker is the one building that passes an occupant plane at all
    // (Building.applyAnimDepth gates it on rules.bunker). Its buildup runs
    // while the bunker is still empty, so the plane must not reach it.
    test('[NATBNK] BUILDUP ignores the occupant plane it is the only user of', () => {
        expect(animDepthOffset(slot('NATBNK', AnimationType.BUILDUP), occupantPlane(2, 2))).toBe(0);
    });

    test('[NATBNK] UNBUILD ignores the occupant plane', () => {
        expect(animDepthOffset(slot('NATBNK', AnimationType.UNBUILD), occupantPlane(2, 2))).toBe(0);
    });

    test('[NATBNK] SPECIAL still sorts against its dug-in tank', () => {
        const front = animDepthOffset(slot('NATBNK', AnimationType.SPECIAL, 0), occupantPlane(2, 2));
        const behind = animDepthOffset(slot('NATBNK', AnimationType.SPECIAL, 1), occupantPlane(2, 2));
        expect(front).toBeGreaterThan(behind);
        expect(behind).toBeLessThan(0);
    });

    test('no buildup slot is ranked among the layers that draw over the body', () => {
        const props = propsFor('YAPOWR');
        expect(props.getByType(AnimationType.BUILDUP)[0].depthRank).toBeUndefined();
        expect(props.getByType(AnimationType.UNBUILD)[0].depthRank).toBeUndefined();
        expect(props.getByType(AnimationType.IDLE)[0].depthRank).toBeGreaterThan(0);
    });
});

describe('a buildup strip plays its colour half, once, forwards', () => {
    const artFor = (section: string, type: AnimationType) => slot(section, type).art;

    test('the synthesised buildup art turns shadow frames on', () => {
        // Every one of the 78 Buildup= SHPs in the retail mixes has an even
        // frame count whose second half is shadow data (palette index 1 only),
        // so Shadow=yes is right for all of them; without it the shadow frames
        // would be played as colour, doubling the sequence.
        const props = new AnimProps(artFor('GAYARD', AnimationType.BUILDUP), buildupShp(25) as any);
        expect(props.shadow).toBe(true);
        expect(props.frameCount).toBe(25);
        expect(props.start).toBe(0);
        expect(props.end).toBe(24);
        expect(props.reverse).toBe(false);
        expect(props.loopCount).toBe(1);
    });

    test('the unbuild slot is the same strip run backwards', () => {
        const props = new AnimProps(artFor('GAYARD', AnimationType.UNBUILD), buildupShp(25) as any);
        expect(props.reverse).toBe(true);
        expect(props.frameCount).toBe(25);
    });
});

describe('the buildup sequence ends when the building goes Ready', () => {
    // Sim side: WaitForBuildUpTask -> WaitMinutesTask(BuildupTime), which is
    // floor(BASE_TICKS_PER_SECOND * minutes * 60) ticks run at
    // BASE_TICKS_PER_SECOND * speed ticks per second.
    const simSeconds = (minutes: number, speed: number) =>
        Math.floor(GameSpeed.BASE_TICKS_PER_SECOND * minutes * 60) /
        (GameSpeed.BASE_TICKS_PER_SECOND * speed);
    // Render side: Animation.update advances props.rate * speed frames/second.
    const animSeconds = (frames: number, minutes: number, speed: number) =>
        frames / (buildupAnimRate(frames, minutes) * speed);

    const BUILDUP_TIME = 0.06; // [General] BuildupTime, rulesmd.ini

    for (const setting of [1, 2, 3, 4, 5, 6]) {
        test(`speed setting ${setting}: the strip and the wait last the same time`, () => {
            const speed = GameSpeed.computeGameSpeed(setting);
            const tick = 1 / (GameSpeed.BASE_TICKS_PER_SECOND * speed);
            // Within one tick: WaitMinutesTask floors 15 * 0.06 * 60 to 53
            // rather than 54, because 15 * 0.06 is 0.8999999999999999 in
            // binary64. Anything larger than that means one of the two sides
            // has lost the game-speed multiplier - the whole point of this
            // check, since the strip would then finish before or long after
            // the building goes Ready.
            expect(Math.abs(animSeconds(25, BUILDUP_TIME, speed) - simSeconds(BUILDUP_TIME, speed)))
                .toBeLessThanOrEqual(tick);
        });
    }

    test('a strip that ignored the game speed would drift by whole seconds', () => {
        const speed = GameSpeed.computeGameSpeed(6);
        const unscaled = 25 / buildupAnimRate(25, BUILDUP_TIME);
        expect(unscaled - simSeconds(BUILDUP_TIME, speed)).toBeGreaterThan(2);
    });

    test('the rate scales with the frame count, not with the strip length on disk', () => {
        // gtyardmk.shp is 50 images = 25 colour + 25 shadow; feeding the raw
        // image count in would run the yard's buildup at double speed.
        expect(buildupAnimRate(25, BUILDUP_TIME)).toBeCloseTo(25 / 3.6, 10);
        expect(buildupAnimRate(50, BUILDUP_TIME)).toBeCloseTo(2 * buildupAnimRate(25, BUILDUP_TIME), 10);
    });
});
