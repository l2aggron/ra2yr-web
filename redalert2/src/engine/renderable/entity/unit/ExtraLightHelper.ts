import * as THREE from "three";
import { ObjectTint } from "@/engine/renderable/entity/unit/ObjectTint";

// Retail caps a pulsed brightness at 2000 against a normal 1000
// (@0x70E380 / @0x70E4B0): the blitter's brightness table ends there.
const TINT_LIGHT_CEILING = 2;

export class ExtraLightHelper {
    static multiplyShp(target: THREE.Color, source: THREE.Color, intensity: number): void {
        target.copy(source).add(source.clone().addScalar(1).multiplyScalar(intensity));
    }
    static multiplyVxl(target: THREE.Color, source: THREE.Color, intensity: number, radius: number): void {
        target.copy(source).multiplyScalar(Math.max(0, 1 + radius));
    }
    /**
     * Lays an object tint (`ObjectTint.ts`) over a voxel light, in place. The
     * voxel extra light is the per-channel light multiplier itself.
     */
    static applyObjectTintVxl(target: THREE.Vector3, tint: ObjectTint): void {
        target.x = ExtraLightHelper.tintChannel(target.x, tint, tint.color[0] / 31);
        target.y = ExtraLightHelper.tintChannel(target.y, tint, tint.color[1] / 63);
        target.z = ExtraLightHelper.tintChannel(target.z, tint, tint.color[2] / 31);
    }
    /**
     * The same for a sprite light. The sprite extra light is a delta around 0:
     * the shader draws colour * (1 + extraLight).
     */
    static applyObjectTintShp(target: THREE.Vector3, tint: ObjectTint): void {
        target.x = ExtraLightHelper.tintChannel(1 + target.x, tint, tint.color[0] / 31) - 1;
        target.y = ExtraLightHelper.tintChannel(1 + target.y, tint, tint.color[1] / 63) - 1;
        target.z = ExtraLightHelper.tintChannel(1 + target.z, tint, tint.color[2] / 31) - 1;
    }
    /**
     * One channel of light under a tint. The ratio scales the light the way
     * retail scales the draw's intensity. While either curve is in a stage
     * 1..9 (`capped`) the light stops at the ceiling, whatever the ratio:
     * every such stage ends in `min(2000, ...)`, the f = 256 stages included.
     * Outside them the curves return their input, so a light above the
     * ceiling is left alone.
     *
     * ceiling: the colour is a gain of (1 + c) on its channel, with c the
     * [ColorAdd] field as a 0..1 fraction. Retail does not scale: the blitter
     * ORs the 5-6-5 tint word into every finished pixel
     * (`*dest = tint | palette[...]`), so HighRed lifts the red of even a
     * black pixel to 24/31, and it does so after the lighting. A gain cannot
     * lift black and dims with the light. The upgrade is a tint uniform and a
     * per-instance attribute that the palette shaders OR in at their output
     * (paletteShaderLib.ts, the three Palette*Material files, BatchedMesh,
     * InstancedMesh, MergedSpriteMesh); `ObjectTint.color` already carries the
     * exact word for it.
     */
    private static tintChannel(light: number, tint: ObjectTint, colour: number): number {
        // +0x464 precedes both curves (asm:1334781-1334817, 1424474-1424484).
        // ceiling: the port has RGB light, so each channel takes the
        // threshold independently instead of retail's single intensity.
        if (tint.flash === 'building') {
            light += light > 1.5 ? -0.5 : 0.5;
        }
        else if (tint.flash === 'unit') {
            light = light > 1.5 ? 0.5 : 2;
        }
        let lit = light * tint.ratio;
        if (tint.capped) {
            lit = Math.min(TINT_LIGHT_CEILING, lit);
        }
        return lit * (1 + colour);
    }
}
