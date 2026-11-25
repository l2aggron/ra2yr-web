/**
 * The six [General] Prism keys, read by retail RulesClass::LoadFromINI 0x66D530
 * (gamemd.exe.asm:1075546-1075595). Defaults are the RulesClass constructor's:
 * Delay 100, Duration 15, Max 8, Height 300.
 */
export class PrismRules {
    public type: string = '';
    public supportHeight: number = 0;
    public supportMax: number = 0;
    public supportModifier: number = 1;
    /** Rules+0x4A4: frames a tower stays offline after its support beam. */
    public supportDelay: number = 100;
    /** Rules+0x4A8: frames a support beam stays on screen. */
    public supportDuration: number = 15;
    readIni(ini: any): PrismRules {
        this.type = ini.getString("PrismType");
        this.supportHeight = ini.getNumber("PrismSupportHeight");
        this.supportMax = ini.getNumber("PrismSupportMax");
        // ceiling: retail stores PrismSupportModifier as an int percent: ReadDouble, fmul
        // dbl_7E2AC0 (100.0), Math::RoundToInt (truncation) into Rules+0x49C (asm:1075557-1075560).
        // We keep the double factor. Upgrade path: store Math.trunc(X87Chop.mul(value, 100)) and
        // have the support-beam damage read the percent as retail does.
        this.supportModifier = ini.getDouble("PrismSupportModifier", 1);
        this.supportDelay = ini.getNumber("PrismSupportDelay", 100);
        this.supportDuration = ini.getNumber("PrismSupportDuration", 15);
        return this;
    }
}
