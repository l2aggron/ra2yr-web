import { getAirstrikeTintIntensity } from "@/game/gameobject/trait/AirstrikeTintPulse";
import { getIronTintIntensity } from "@/game/gameobject/trait/IronTintPulse";

/**
 * What retail hands a techno's blit beside the image: a brightness and a
 * 16-bit tint word.
 *
 * `ratio` is the brightness after both pulses over the brightness before
 * them. `color` is the tint word as its three 5-6-5 fields (r 0..31, g 0..63,
 * b 0..31), the bitwise OR of every `[ColorAdd]` entry the object's draw
 * picks up. `capped` says that either curve is in a stage 1..9: each such
 * stage ends in `min(2000, ...)`, even where its factor is 256, so the light
 * then stops at the ceiling whatever the ratio (`gamemd.exe.c:644433-644435`,
 * `:644486-644488`).
 */
export interface ObjectTint {
    ratio: number;
    color: number[];
    capped: boolean;
}

/** The slice of a game object the tint is read from. */
export interface TintedObject {
    isBuilding(): boolean;
    isVehicle(): boolean;
    isInfantry(): boolean;
    isAircraft(): boolean;
    invulnerableTrait: {
        isActive(): boolean;
        tintStage: number;
        tintTicks: number;
        forceShielded: boolean;
    };
    berserkTrait?: { isActive(): boolean };
    airstrikeMark?: { color: number[]; tintStage: number; tintTicks: number };
}

export interface TintRules {
    audioVisual: { ironCurtainColor: number; berserkColor: number; forceShieldColor: number };
    colorAdd: number[][];
}

/** No tint. Shared and frozen: the common case allocates nothing per frame. */
const NEUTRAL_TINT: ObjectTint = Object.freeze({ ratio: 1, capped: false, color: Object.freeze([0, 0, 0]) as unknown as number[] });

function orColorAdd(color: number[], rules: TintRules, key: "IronCurtainColor" | "BerserkColor" | "ForceShieldColor", index: number): void {
    const entry = rules.colorAdd[index];
    if (!entry) {
        throw new Error(`[ObjectTint] [AudioVisual] ${key}=${index} has no [ColorAdd] entry`);
    }
    orTriple(color, entry);
}

/** A stage in which retail's curve applies its factor and its ceiling. */
function isCurveStage(stage: number): boolean {
    return stage >= 1 && stage <= 9;
}

function orTriple(color: number[], entry: number[]): void {
    color[0] |= entry[0];
    color[1] |= entry[1];
    color[2] |= entry[2];
}

/**
 * The tint of one object for one frame.
 *
 * Brightness (`gamemd.exe.c:638143-638152`, and @0x70E360 for voxels): the
 * draw's intensity goes through the Iron Curtain curve @0x70E380 and then the
 * airstrike curve @0x70E4B0. A curve whose stage is idle returns its input,
 * so the two are simply chained. The base fed in is 256, which makes the
 * result the factor in retail's own 1/256 units; the ceiling of 2000 is
 * applied where the light is known (`ExtraLightHelper.applyObjectTint*`).
 *
 * Colour, by the class whose draw reads it:
 *  - building (`BuildingClass::Draw`, asm:110845-110955): `LaserTargetColor`
 *    under an airstrike mark, `ForceShieldColor` when curtained with the
 *    Force Shield flag. `IronCurtainColor` is not read.
 *  - vehicle (the `UnitClass` voxel draw, asm:1424479-1424616):
 *    `IronCurtainColor` when curtained, `BerserkColor` when berserk.
 *  - infantry (`InfantryClass::Draw`, asm:499760-499775): `BerserkColor`.
 *  - aircraft (`AircraftClass::Draw`, asm:38121-38591): the draw calls neither
 *    curve and reads no `[ColorAdd]` index, so an aircraft is never tinted.
 *
 * A colour index is resolved only when the object's state asks for it, as
 * retail does; an index outside `[ColorAdd]` throws there.
 */
export function computeObjectTint(obj: TintedObject, rules: TintRules): ObjectTint {
    const curtain = obj.invulnerableTrait;
    const curtained = curtain.isActive();
    const mark = obj.isBuilding() ? obj.airstrikeMark : undefined;
    const berserk = !!obj.berserkTrait?.isActive();
    if (obj.isAircraft() || (!curtained && !mark && !berserk)) {
        return NEUTRAL_TINT;
    }
    const color = [0, 0, 0];
    let intensity = 256;
    const capped = (curtained && isCurveStage(curtain.tintStage)) || (!!mark && isCurveStage(mark.tintStage));
    if (curtained) {
        intensity = getIronTintIntensity(curtain.tintStage, curtain.tintTicks, intensity);
    }
    if (mark) {
        intensity = getAirstrikeTintIntensity(mark.tintStage, mark.tintTicks, intensity);
    }
    if (obj.isBuilding()) {
        if (mark) {
            // The mark carries its own copy of the LaserTargetColor entry
            // (AirstrikeTrait resolves it when it paints the building).
            orTriple(color, mark.color);
        }
        if (curtained && curtain.forceShielded) {
            orColorAdd(color, rules, "ForceShieldColor", rules.audioVisual.forceShieldColor);
        }
    }
    else if (obj.isVehicle()) {
        if (curtained) {
            orColorAdd(color, rules, "IronCurtainColor", rules.audioVisual.ironCurtainColor);
        }
        if (berserk) {
            orColorAdd(color, rules, "BerserkColor", rules.audioVisual.berserkColor);
        }
    }
    else if (obj.isInfantry() && berserk) {
        orColorAdd(color, rules, "BerserkColor", rules.audioVisual.berserkColor);
    }
    return { ratio: intensity / 256, color, capped };
}

export function isNeutralTint(tint: ObjectTint): boolean {
    return tint.ratio === 1 && !tint.capped && !(tint.color[0] | tint.color[1] | tint.color[2]);
}
