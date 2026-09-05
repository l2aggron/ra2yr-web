import { GameSpeed } from '@/game/GameSpeed';

/**
 * Retail steps an animation through the frame count of its SHP at the art's
 * `Rate=` (a 1/60 unit: Rate=900 is one frame per tick at the base 15 ticks/s).
 * The simulation has no SHP loaded - images belong to the renderer - so the
 * frame count is the 60 this engine already assumed for the Weather Control
 * clouds. `Rate=` is the part that varies between animations and is read.
 */
export const ASSUMED_ANIM_FRAMES = 60;

interface AnimArt {
    art: {
        getNumber(key: string, defaultValue: number): number;
    };
}

/** How long an animation runs, in simulation ticks. */
export const getAnimDurationTicks = (anim: AnimArt): number => {
    const rate = anim.art.getNumber("Rate", 60 * GameSpeed.BASE_TICKS_PER_SECOND) / 60;
    return Math.floor((GameSpeed.BASE_TICKS_PER_SECOND / rate) * ASSUMED_ANIM_FRAMES);
};

/**
 * A sim-side frame counter for one animation: the counterpart of retail's
 * AnimClass current frame / frame count, which effects such as the Psychic
 * Dominator poll to pace themselves. The frame count is an approximation
 * (D-pd3): the simulation loads no SHP, so it is `End - Start + 1` from the art
 * when the art says so, and ASSUMED_ANIM_FRAMES from `Start` otherwise.
 */
export class AnimFrameClock {
    readonly frameCount: number;
    private readonly ticksPerFrame: number;
    private ticksElapsed = 0;

    constructor(anim: AnimArt) {
        const start = anim.art.getNumber("Start", 0);
        const end = anim.art.getNumber("End", start + ASSUMED_ANIM_FRAMES - 1);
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
