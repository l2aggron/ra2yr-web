import { X87Chop } from '@/game/math/X87Chop';
import type { ObjectArt } from '@/game/art/ObjectArt';

/**
 * Colour frames of the stock build-up strips that do not have 25. The simulation
 * loads no SHPs; BuildupFrames.test.ts compares the table with their headers.
 * ceiling: a mod that replaces a strip with one of another length needs its own count,
 * and NATBNKMK has 11 frames in three theaters (40 ticks, not 45): key it by theater then.
 */
const DEFAULT_FRAMES = 25;
const STOCK_FRAMES: Record<string, number> = {
    CAHOSP: 4,
    GAPILLMK: 8, GAPRISMK: 8, NASAMMK: 8,
    GAGAPMK: 9, NAFLAKMK: 9,
    NATBNKMK: 10,
    GTGCANMK: 12, NALASRMK: 12,
    YAGGUNMK: 13,
    YAREFNMK: 17,
    GAROBOMK: 20,
    YAPOWRMK: 23,
    NAPSISMK: 24, YAPPETMK: 24,
    NAINDPMK: 26, NAMISLMK: 26, NAPOWRMK: 26, NAREFNMK: 26, YAGNTCMK: 26,
    YACNSTMK: 27,
    GACNSTMK: 29,
    NARADRMK: 30, YAGRNDMK: 30,
    NACNSTMK: 31, YAPSYTMK: 31,
};

/** Colour frames of the building's build-up strip; 0 when the art names none. */
export function buildupFrames(art: ObjectArt, isGate: boolean): number {
    if (isGate) {
        return art.gateStages + 1;
    }
    const strip = art.art.getString('Buildup');
    return strip ? STOCK_FRAMES[strip.toUpperCase()] ?? DEFAULT_FRAMES : 0;
}

/**
 * Whole ticks per frame of a build-up strip: `_ftol(BuildupTime * 900 / frames)`
 * under the x87 chop mode, at least 1 (BuildingTypeClass, gamemd.exe.c:80201).
 */
export function buildupTicksPerFrame(frames: number, buildupTimeMinutes: number): number {
    return Math.max(1, Math.trunc(X87Chop.div(X87Chop.mul(buildupTimeMinutes, 900), frames)));
}

/**
 * Ticks from the start of the strip to its last frame, where retail ends the
 * mission (BuildingClass::Update sets +0x6DD at stage == count - 1, c:68857).
 */
export function buildupTicks(frames: number, buildupTimeMinutes: number): number {
    return frames > 1 ? (frames - 1) * buildupTicksPerFrame(frames, buildupTimeMinutes) : 0;
}
