const FIRST_WAVE = 6;

interface Band {
    readonly sortingOrigin: { x: number; y: number; z: number };
}

// Equal keys retain registration order, so each band still has its own rank.
export function waveDrawSlot(band: Band, waves: Iterable<Band>): number {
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
    return FIRST_WAVE + rank;
}

export function airDrawSlot(layer: 'Top' | 'Air', key: number, height: number,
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
    // Half a slot leaves room for both voxel passes before the body.
    return exposed ? FIRST_WAVE + count - 0.5 : undefined;
}
