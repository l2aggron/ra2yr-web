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
