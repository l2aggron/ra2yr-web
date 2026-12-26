import type { TechnoRules } from "@/game/rules/TechnoRules";
import type { MindControllerTrait } from "@/game/gameobject/trait/MindControllerTrait";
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

export interface Pip {
    frame: number;
    slot: number;
}

export interface PipSource {
    isBuilding(): boolean;
    isInfantry(): boolean;
    rules: Pick<TechnoRules, "pipScale" | "pipWrap" | "pipsDrawForAll" | "passengers" | "gunner"
        | "storage" | "spawnsNumber" | "maxNumberOccupants">;
    ammo?: number;
    airSpawnTrait?: { availableSpawns: number };
    transportTrait?: { units: ReadonlyArray<{ isVehicle(): boolean; rules: Pick<TechnoRules, "size" | "pip"> }> };
    harvesterTrait?: { gems: number; ore: number };
    mindControllerTrait?: Pick<MindControllerTrait, "capacity" | "controlledCount" | "overloadFlash">;
    garrisonTrait?: { units: ReadonlyArray<{ rules: { occupyPip: number } }> };
    absorbTrait?: { units: { length: number } };
}

// ShpFile skips empty frame 12 in pips.shp and pips2.shp, so retail frame 13 is image 12.
export const AMMO_IMAGE = 12;

export function selectionPips(object: PipSource, opaque: boolean): Pip[] {
    const { rules, garrisonTrait, absorbTrait, mindControllerTrait, harvesterTrait } = object;
    const row: Pip[] = [];
    if (opaque && !(object.isBuilding() && rules.pipsDrawForAll)) return row;
    for (let slot = 0; slot < rules.spawnsNumber; slot++) {
        row.push({ slot, frame: slot < (object.airSpawnTrait?.availableSpawns ?? 0) ? 1 : 0 });
    }
    if (garrisonTrait || absorbTrait) {
        const count = (garrisonTrait ?? absorbTrait)!.units.length;
        if (count) {
            const frames = garrisonTrait
                ? garrisonPipFrames(garrisonTrait.units, rules.maxNumberOccupants)
                : absorberPipFrames(count, rules.passengers);
            frames.forEach((frame, slot) => row.push({ frame, slot }));
        }
    } else if (rules.passengers > 0) {
        let seat = 0;
        const add = (frame: number) => {
            row.push({ frame, slot: rules.gunner && seat > 0 ? seat + 1 : seat });
            seat++;
        };
        for (const unit of object.transportTrait?.units ?? []) {
            if (seat >= rules.passengers) break;
            add(unit.isVehicle() ? 5 : unit.rules.pip + 1);
            for (let i = 1; i < unit.rules.size && seat < rules.passengers; i++) add(3);
        }
        while (seat < rules.passengers) add(0);
    } else if (rules.pipScale === "MindControl" && mindControllerTrait) {
        const { controlledCount, capacity } = mindControllerTrait;
        for (let slot = 0; slot < capacity; slot++) {
            row.push({ slot, frame: slot < controlledCount ? 1 : 0 });
        }
        if (controlledCount > capacity) {
            row.push({ slot: capacity, frame: mindControllerTrait.overloadFlash ? 3 : 4 });
        }
    } else if (rules.pipScale === "Tiberium" && !object.isBuilding() && harvesterTrait && rules.storage > 0) {
        const slots = object.isInfantry() ? 3 : 5;
        const gems = Math.round(harvesterTrait.gems * slots / rules.storage);
        const ore = Math.round(harvesterTrait.ore * slots / rules.storage);
        for (let slot = 0; slot < slots; slot++) {
            row.push({ slot, frame: slot < gems ? 5 : slot < gems + ore ? 2 : 0 });
        }
    } else if (rules.pipScale === "Ammo" && !rules.pipWrap) {
        for (let slot = 0; slot < (object.ammo ?? 0); slot++) row.push({ slot, frame: AMMO_IMAGE });
    }
    return row;
}
