import { PERSON_EMPTY_PIP } from "@/game/type/PipIndex";

/**
 * pips.shp frame per slot of a garrisoned building, retail
 * TechnoClass::DrawPips 0x709A90: slot i shows the OccupyPip of the i-th
 * occupant (entry order), a slot with no occupant shows the hollow man.
 */
export function garrisonPipFrames(
    occupants: ReadonlyArray<{ rules: { occupyPip: number } }>,
    maxSlots: number,
): number[] {
    const frames: number[] = [];
    for (let i = 0; i < maxSlots; i++) {
        frames.push(i < occupants.length ? occupants[i].rules.occupyPip : PERSON_EMPTY_PIP);
    }
    return frames;
}

/** Bio Reactor pips (SPEC-BIOR-21): occupied slot frame 7, empty slot frame 6. */
export function absorberPipFrames(count: number, maxSlots: number): number[] {
    return Array.from({ length: maxSlots }, (_, i) => (i < count ? 7 : PERSON_EMPTY_PIP));
}

/** Redraw key of a garrison: changes when any slot's frame changes. */
export function garrisonPipsKey(
    occupants: ReadonlyArray<{ rules: { occupyPip: number } }>,
    maxSlots: number,
): string | number {
    // Empty garrison: the count alone decides, no string per frame.
    return occupants.length ? garrisonPipFrames(occupants, maxSlots).join() : 0;
}
