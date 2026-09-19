// ceiling: retail's WindTableX/Y (gamemd.exe 0x836664 / 0x836684) were read
// only by address, not by value (kflow/wiki/hypothesis-gas-cloud-particles.md
// :484-490) - every retail gas particle is WindEffect=0, so the table is
// never exercised in stock play and its 8 lepton vectors were never
// extracted from the binary. This is a stand-in 8-point compass table (one
// lepton per axis step) so WindEffect>0 particle types have a real,
// direction-dependent displacement; upgrade path is a byte-level read of the
// two addresses above once someone needs the exact retail magnitudes.
const WIND_VECTORS: ReadonlyArray<{ x: number; y: number }> = [
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
    { x: -1, y: 1 },
    { x: -1, y: 0 },
    { x: -1, y: -1 },
    { x: 0, y: -1 },
    { x: 1, y: -1 },
];
export function getWindVector(direction: number): { x: number; y: number } {
    const index = ((direction % WIND_VECTORS.length) + WIND_VECTORS.length) % WIND_VECTORS.length;
    return WIND_VECTORS[index];
}
