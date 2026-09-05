import * as THREE from "three";
const BERSERK_TINT = 0.4;
export class ExtraLightHelper {
    static multiplyShp(target: THREE.Color, source: THREE.Color, intensity: number): void {
        target.copy(source).add(source.clone().addScalar(1).multiplyScalar(intensity));
    }
    static multiplyVxl(target: THREE.Color, source: THREE.Color, intensity: number, radius: number): void {
        target.copy(source).multiplyScalar(Math.max(0, 1 + radius));
    }
    // Iron curtain shimmer: retail pulses invulnerable objects toward red-hot,
    // not plain white. v is the anim value (0..1).
    static ironCurtainVxl(target: any, source: any, v: number): void {
        target.x = source.x * (1 + v);
        target.y = source.y * (1 - 0.35 * v);
        target.z = source.z * (1 - 0.5 * v);
    }
    static ironCurtainShp(target: any, source: any, v: number): void {
        target.x = (source.x + 1) * (1 + v) - 1;
        target.y = (source.y + 1) * (1 - 0.35 * v) - 1;
        target.z = (source.z + 1) * (1 - 0.5 * v) - 1;
    }
    // Airstrike target mark: a steady [ColorAdd] tint (LaserTargetColor). The
    // triple is in rulesmd.ini's 5-6-5 domain (r,b 0..31; g 0..63); normalised
    // to 0..1 it is applied the way the Iron Curtain's red is at its peak
    // (`ironCurtainVxl/Shp` with v = 1): each channel scaled by (1 + c).
    static colorAddVxl(target: any, source: any, colorAdd: number[]): void {
        const [r, g, b] = ExtraLightHelper.normaliseColorAdd(colorAdd);
        target.x = source.x * (1 + r);
        target.y = source.y * (1 + g);
        target.z = source.z * (1 + b);
    }
    static colorAddShp(target: any, source: any, colorAdd: number[]): void {
        const [r, g, b] = ExtraLightHelper.normaliseColorAdd(colorAdd);
        target.x = (source.x + 1) * (1 + r) - 1;
        target.y = (source.y + 1) * (1 + g) - 1;
        target.z = (source.z + 1) * (1 + b) - 1;
    }
    private static normaliseColorAdd(colorAdd: number[]): [number, number, number] {
        return [
            (colorAdd[0] ?? 0) / 31,
            (colorAdd[1] ?? 0) / 63,
            (colorAdd[2] ?? 0) / 31,
        ];
    }
    // Berserk (Chaos gas) tint: steady deep red.
    // Shp extraLight is applied in the shader as color * (1 + extraLight),
    // so scale green/blue in that domain to end up multiplied by the tint.
    static tintShpRed(target: THREE.Vector3): void {
        target.y = (1 + target.y) * BERSERK_TINT - 1;
        target.z = (1 + target.z) * BERSERK_TINT - 1;
    }
    // Vxl extraLight is a direct per-channel cell-light multiplier.
    static tintVxlRed(target: THREE.Vector3): void {
        target.y *= BERSERK_TINT;
        target.z *= BERSERK_TINT;
    }
}
