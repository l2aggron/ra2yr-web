import { OverlayTibType } from '@/engine/type/OverlayTibType';
// Overlay windows of the retail TiberiumClass ini reader (Image= jump table 0x721CF8):
// Riparius TIB01 +20, Cruentus GEM01 +12, Vinifera TIB2_01 +20, Aboreus TIB3_01 +20.
// 122..126 (LOBRDGE1..4, DUMMYOLD) belong to no tiberium.
export class OreOverlayTypes {
    static minIdRiparius = 102;
    // ceiling: 122..126 are no longer tiberium, so Terrain.isBlockerObject
    // falls through to `return true` and an overlay there blocks every ground
    // unit, while retail LOBRDGE1..4 are Land=Road (passable). No stock map
    // places them: a scan of the 336 maps in gameres-export (.mmx, .yro and the
    // mixes, 2026-12-06) found 0 cells with ids 122..126. Upgrade path, when a
    // map does: exempt an overlay from blocking by its rules (OverlayRules.land
    // already reads Land=; Road/Clear passable), not by a hard-coded id range.
    static maxIdRiparius = 121;
    static minIdCruentus = 27;
    static maxIdCruentus = 38;
    static minIdVinifera = 127;
    static maxIdVinifera = 146;
    static minIdAboreus = 147;
    static maxIdAboreus = 166;
    static getOverlayTibType(id: number): OverlayTibType {
        return this.isRiparius(id)
            ? OverlayTibType.Riparius
            : this.isCruentus(id)
                ? OverlayTibType.Cruentus
                : this.isVinifera(id)
                    ? OverlayTibType.Vinifera
                    : this.isAboreus(id)
                        ? OverlayTibType.Aboreus
                        : OverlayTibType.NotSpecial;
    }
    static isRiparius(id: number): boolean {
        return id >= this.minIdRiparius && id <= this.maxIdRiparius;
    }
    static isCruentus(id: number): boolean {
        return id >= this.minIdCruentus && id <= this.maxIdCruentus;
    }
    static isVinifera(id: number): boolean {
        return id >= this.minIdVinifera && id <= this.maxIdVinifera;
    }
    static isAboreus(id: number): boolean {
        return id >= this.minIdAboreus && id <= this.maxIdAboreus;
    }
}
