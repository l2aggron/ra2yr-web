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
    flash?: 'building' | 'unit';
    ratio: number;
    color: number[];
    capped: boolean;
}

/** The slice of a game object the tint is read from. */
export interface TintedObject {
    flashTicks?: number;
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

const UNIT_FLASH: ObjectTint = Object.freeze({ ...NEUTRAL_TINT, flash: 'unit' });
const BUILDING_FLASH: ObjectTint = Object.freeze({ ...NEUTRAL_TINT, flash: 'building' });

// AircraftClass::Draw calls +0x510 (0x4DAF10), which forwards to the
// shared draw at asm:381032. It calls +0x464 before the curve gates.
export function flashTint(ticks = 0, building = false): ObjectTint {
    return (ticks & 2) ? (building ? BUILDING_FLASH : UNIT_FLASH) : NEUTRAL_TINT;
}

function orColorAdd(color: number[], rules: TintRules, key: "IronCurtainColor" | "BerserkColor" | "ForceShieldColor", index: number): void {
    if (!rules.colorAdd.length) return; // Classic rules have no additive colours.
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
 *    curve and reads no `[ColorAdd]` index, so only the flash applies.
 *
 * A colour index is resolved only when the object's state asks for it, as
 * retail does; a missing entry in a populated table still throws.
 */
export function computeObjectTint(obj: TintedObject, rules: TintRules): ObjectTint {
    const curtain = obj.invulnerableTrait;
    const curtained = curtain.isActive();
    const mark = obj.isBuilding() ? obj.airstrikeMark : undefined;
    const berserk = !!obj.berserkTrait?.isActive();
    if (obj.isAircraft() || (!curtained && !mark && !berserk)) {
        return flashTint(obj.flashTicks, obj.isBuilding());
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
    const tint: ObjectTint = { ratio: intensity / 256, color, capped };
    const flash = flashTint(obj.flashTicks, obj.isBuilding()).flash;
    if (flash) tint.flash = flash;
    return tint;
}

export function isNeutralTint(tint: ObjectTint): boolean {
    return !tint.flash && tint.ratio === 1 && !tint.capped && !(tint.color[0] | tint.color[1] | tint.color[2]);
}
