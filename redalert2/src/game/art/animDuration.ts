import { GameSpeed } from '@/game/GameSpeed';

/**
 * Retail steps an animation through the frame count of its SHP at the art's
 * `Rate=` (a 1/60 unit: Rate=900 is one frame per tick at the base 15 ticks/s).
 * The simulation loads no SHPs. These stock images differ from the 60 frames
 * measured for the other animations the simulation waits on.
 * ceiling: mods replacing images or adding new lengths need their own counts.
 */
export const ASSUMED_ANIM_FRAMES = 60;
const STOCK_ANIM_FRAMES: Record<string, number> = { VIRUSD: 35, PDFXLOC: 21, WCCLOUD1: 59 };

interface AnimArt {
    imageName?: string;
    art: {
        getNumber(key: string, defaultValue: number): number;
    };
}

/**
 * Whole simulation ticks per animation frame. Retail AnimTypeClass::LoadFromINI
 * (gamemd.exe 0x427D00, `mov eax, 384h; cdq; idiv ecx`) divides 900 by `Rate=`
 * once, with a truncating integer division, and the constructor's default is 1
 * (0x427530, the value an absent `Rate` leaves) - SPEC-AFC-1 and SPEC-AFC-6, the
 * renderer's AnimProps.convertRate.
 */
const ticksPerAnimFrame = (anim: AnimArt): number => {
    const rate = anim.art.getNumber("Rate", 900);
    const ticks = rate > 0 ? Math.floor(900 / rate) : 0;
    if (ticks > 0) {
        return ticks;
    }
    // ceiling: retail stores 0 for Rate <= 0 and for Rate > 900, an animation
    // that never advances (SPEC-AFC-5); no stock section declares either, so
    // this steps one frame per tick rather than freezing the effects that wait
    // on the animation's end.
    console.warn(`getAnimDurationTicks: art Rate=${rate} gives 0 ticks per frame, using 1.`);
    return 1;
};

const animFrames = (anim: AnimArt): number =>
    STOCK_ANIM_FRAMES[anim.imageName?.toUpperCase() ?? ""] ?? ASSUMED_ANIM_FRAMES;

// AnimTypeClass::Load2DArt (0x427C62-0x427C6B) stores frames / 2 at +0x298.
export const getAnimMiddleTicks = (anim: AnimArt, framesPast = 0): number =>
    (Math.floor(animFrames(anim) / 2) + framesPast) * ticksPerAnimFrame(anim);

/** How long an animation runs, in simulation ticks. */
export const getAnimDurationTicks = (anim: AnimArt): number => ticksPerAnimFrame(anim) * animFrames(anim);

/**
 * A sim-side frame counter for one animation: the counterpart of retail's
 * AnimClass current frame / frame count, which effects such as the Psychic
 * Dominator poll to pace themselves. An explicit End sets the last
 * frame, otherwise the clock counts the stock image length from Start.
 */
export class AnimFrameClock {
    readonly frameCount: number;
    private readonly ticksPerFrame: number;
    private ticksElapsed = 0;

    constructor(anim: AnimArt) {
        const start = anim.art.getNumber("Start", 0);
        const end = anim.art.getNumber("End", start + animFrames(anim) - 1);
        this.frameCount = Math.max(1, end - start + 1);
        const defaultRate = 60 * GameSpeed.BASE_TICKS_PER_SECOND;
        let rate = anim.art.getNumber("Rate", defaultRate);
        if (rate <= 0) {
            // A non-positive Rate would never advance the frame; retail's own default steps one frame per tick.
            console.warn(`AnimFrameClock: art Rate=${rate} is not positive, using the default ${defaultRate}.`);
            rate = defaultRate;
        }
        this.ticksPerFrame = GameSpeed.BASE_TICKS_PER_SECOND / (rate / 60);
    }

    /** Advance one simulation tick. */
    tick(): void {
        this.ticksElapsed++;
    }

    get currentFrame(): number {
        return Math.min(this.frameCount, Math.floor(this.ticksElapsed / this.ticksPerFrame));
    }

    /** Fraction of the animation played, 0..1. */
    progress(): number {
        return this.currentFrame / this.frameCount;
    }

    framesLeft(): number {
        return this.frameCount - this.currentFrame;
    }
}

export interface DeployAnimArt {
    getNumber(key: string, defaultValue: number): number;
}

/**
 * Retail's `End` for an art section that declares none: the colour half of its
 * SHP. The only stock [Vehicle] DeployingAnim is SCHPDEPL, 22 frames with
 * Shadow=yes (kflow/sources/retail-anim-shadow-half-census.md).
 * ceiling: a mod's animation without End= still gets ASSUMED_ANIM_FRAMES; feed
 * SHP lengths into the simulation's art if one needs it.
 */
const STOCK_DEPLOY_ANIM_END: Record<string, number> = { SCHPDEPL: 11 };

interface AnimRegistry {
    getAnimation(name: string): { art: DeployAnimArt };
}

/**
 * A vehicle/infantry's own art.ini section knows nothing about DeployingAnim
 * (it names a different object, of type Animation); ObjectFactory calls this
 * once at construction to resolve TechnoRules.deployingAnim's own art
 * section, which DeployerTrait then feeds to getDeployTransitionTicks.
 */
export const resolveDeployingAnimArt = (deployingAnimName: string | undefined, art: AnimRegistry): DeployAnimArt | undefined => {
    if (!deployingAnimName) return undefined;
    const section = art.getAnimation(deployingAnimName).art;
    const stockEnd = STOCK_DEPLOY_ANIM_END[deployingAnimName];
    if (stockEnd === undefined) return section;
    return { getNumber: (key, fallback) => section.getNumber(key, key === "End" ? stockEnd : fallback) };
};

/**
 * Retail `UnitClass::Deploy`/`Undeploy`: the transition completes when
 * `Animation.Value` (which starts at `Start` and advances by 1 every
 * `900 / Rate` ticks) reaches `End + Start - offset` - `Start` cancels out, so
 * this is `(End - offset)` anim frames of `900 / Rate` ticks each. `offset` is
 * 1 for deploy, 2 for undeploy.
 */
export const getDeployTransitionTicks = (anim: DeployAnimArt, offset: number): number => {
    const defaultRate = 60 * GameSpeed.BASE_TICKS_PER_SECOND;
    let rate = anim.getNumber("Rate", defaultRate);
    if (rate <= 0) {
        // A non-positive Rate would never advance the frame; retail's own default steps one frame per tick.
        console.warn(`getDeployTransitionTicks: art Rate=${rate} is not positive, using the default ${defaultRate}.`);
        rate = defaultRate;
    }
    const ticksPerFrame = GameSpeed.BASE_TICKS_PER_SECOND / (rate / 60);
    const start = anim.getNumber("Start", 0);
    // Mirrors AnimFrameClock's own fallback when the art declares no End.
    const end = anim.getNumber("End", start + ASSUMED_ANIM_FRAMES - 1);
    return Math.max(0, end - offset) * ticksPerFrame;
};
