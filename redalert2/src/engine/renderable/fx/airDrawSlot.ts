import * as THREE from 'three';

/**
 * Above the ground layers (MapTileLayer -2, MapSurface 5) and below overlay
 * lines and shroud. SPEC-MAG-90 protects later Air and Top hulls by stencil.
 * ceiling: these still rely on the depth plane alone: animations, projectiles
 * and the tree of a disguised Mirage, which VehicleDisguisePlugin draws. Give
 * each its own stencil ref if one shows. A translucent object in front of a
 * late hull inherits its mark, so the band skips it there. In the frame a band
 * ends, a hull and another band can disagree on the rank.
 */
export const FIRST_WAVE = 6;

interface Band {
    readonly sortingOrigin: { x: number; y: number; z: number };
}

// Equal keys retain registration order, so each band still has its own rank.
export function waveRank(band: Band, waves: Iterable<Band>): number {
    const near = band.sortingOrigin;
    const key = Math.round(near.x + near.z);
    let rank = 0;
    let before = true;
    for (const wave of waves) {
        if (wave === band) {
            before = false;
            continue;
        }
        const { x, z } = wave.sortingOrigin;
        const other = Math.round(x + z);
        if (other < key || (before && other === key)) rank++;
    }
    return rank;
}

export function airStencilRef(layer: 'Top' | 'Air', key: number, height: number,
    waves: Iterable<Band>, bias: number): number | undefined {
    let count = 0;
    let exposed = false;
    for (const wave of waves) {
        const { x, y, z } = wave.sortingOrigin;
        if (layer === 'Air' && key <= Math.round(x + z)) continue;
        count++;
        if (height < y + bias) exposed = true;
    }
    // Count every preceding band, even those already masked by depth.
    return exposed ? count : undefined;
}

// Draw late opaque hulls after all ordinary depth writers. A nearer object
// then makes the hull fail depth, leaving that pixel available to the band.
export const LATE_HULL_ORDER = Number.MAX_SAFE_INTEGER;

// Only for a fresh cache entry or a material private to one hull.
export function setHullStencil(material: THREE.Material, ref: number): void {
    material.stencilWrite = ref > 0;
    material.stencilRef = ref;
    material.stencilFunc = THREE.AlwaysStencilFunc;
    material.stencilFail = material.stencilZFail = THREE.KeepStencilOp;
    material.stencilZPass = ref ? THREE.ReplaceStencilOp : THREE.KeepStencilOp;
}
