import type { Color } from 'three';

// three.meshline writes gl_FragColor without output encoding. Keep the
// original linear colour for comparisons and three's built-in materials.
export function meshLineColor(color: Color): Color {
    return color.clone().convertLinearToSRGB();
}
