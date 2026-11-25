/**
 * One mission's control section ([Guard], [Attack], ...): retail
 * MissionControlClass, a 0x20-byte record per mission (table at 0xA8E3A8,
 * GetMissionControl asm:754916). Only [Guard] is read so far, for the
 * gattling building's guard pass (SPEC-GAT-21).
 */
export class MissionControlRules {
    // Retail +0x10, `Rate`: minutes between mission AI passes. The constructor
    // (asm:754543, mislabelled MissionClass__FindName) sets .016, and
    // MissionClass::LoadFromINI (asm:754582) reads the key with the current
    // value as its default.
    public rate: number = 0.016;
    // Retail +0x18, `AARate`, in minutes as well. The constructor sets .016;
    // LoadFromINI reads the key with 0 as
    // its default and takes Rate when the result is 0 (asm:754749-754763).
    // BuildingClass::Mission_Guard 0x4496B0 waits trunc(AARate x 900) +
    // Random(0, 2) frames to the next pass (asm:129284-129297).
    public aaRate: number = 0.016;
    readIni(ini: any): this {
        this.rate = ini.getNumber("Rate", this.rate);
        const aaRate = ini.getNumber("AARate", 0);
        this.aaRate = aaRate === 0 ? this.rate : aaRate;
        return this;
    }
}
