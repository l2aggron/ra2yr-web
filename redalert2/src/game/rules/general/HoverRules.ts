/**
 * The [General] hover keys. `RulesClass::LoadFromINI` (ReSource asm 1072956-1073013) reads
 * every key but HoverHeight through `INIClass::ReadDouble` 0x5283D0 and stores it to a
 * double field (`fstp qword`), so each holds the reader's value as it is: the nearest
 * float32 of the text, or for a `%` text that float32 x 0.01 under chop (SPEC-RULES-20,
 * -20a). No float32 store follows, so SPEC-RULES-20c does not apply. Stock HoverDampen=40%
 * is therefore 0.39999999999999997, not 0.4f.
 */
export class HoverRules {
    /** HoverHeight, `ReadInt` to the int Rules+0x5CC (asm 1072983). */
    public height: number = 0;
    /** HoverDampen, Rules+0x5F0 (`fstp qword`, asm 1072965; `fmul qword`, asm 491738). */
    public dampen: number = 0;
    /** HoverBob, Rules+0x5D0 (`fstp qword`, asm 1072975; `fmul qword`, asm 491652). */
    public bob: number = 0;
    /** HoverBoost, Rules+0x5D8 (`fstp qword`, asm 1072993). */
    public boost: number = 0;
    /** HoverAcceleration, Rules+0x5E0 (`fstp qword`, asm 1073003; `fld qword`, asm 494973). */
    public acceleration: number = 0;
    /** HoverBrake, Rules+0x5E8 (`fstp qword`, asm 1073013; `fld qword`, asm 494994). */
    public brake: number = 0;
    readIni(ini: any): HoverRules {
        this.height = ini.getNumber("HoverHeight");
        this.dampen = ini.getDouble("HoverDampen");
        this.bob = ini.getDouble("HoverBob");
        // ceiling: a missing key reads 0 here (IniSection default) and stops a hover
        // unit on every straight run; retail ReadDouble keeps the constructor default.
        // Stock rulesmd.ini sets HoverBoost=150%. Upgrade path: pass the retail default.
        this.boost = ini.getDouble("HoverBoost");
        this.acceleration = ini.getDouble("HoverAcceleration");
        this.brake = ini.getDouble("HoverBrake");
        return this;
    }
}
