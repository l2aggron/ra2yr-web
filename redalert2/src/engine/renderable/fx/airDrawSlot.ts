// One lepton separates adjacent Air keys by more than both voxel pass offsets.
// Top clears every map coordinate but stays below the overlays at 999995.
export function airDrawSlot(layer: 'Wave', key: number): number;
export function airDrawSlot(layer: 'Top' | 'Air', key: number, waveKeys: Iterable<number>): number | undefined;
export function airDrawSlot(layer: 'Top' | 'Air' | 'Wave', key: number, waveKeys: Iterable<number> = []): number | undefined {
    const order = 6 + key / 4;
    if (layer === 'Wave') return order;
    for (const near of waveKeys) {
        if (layer === 'Top') return 999994;
        // Equal keys include the wave's own victim, protected by its depth plane.
        if (key > near) return order;
    }
    return undefined;
}
