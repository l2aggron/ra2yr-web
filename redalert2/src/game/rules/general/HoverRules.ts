export class HoverRules {
    private height: number = 0;
    private dampen: number = 0;
    private bob: number = 0;
    public boost: number = 0;
    public acceleration: number = 0;
    public brake: number = 0;
    readIni(ini: any): HoverRules {
        this.height = ini.getNumber("HoverHeight");
        this.dampen = ini.getNumber("HoverDampen");
        this.bob = ini.getNumber("HoverBob");
        // ceiling: a missing key reads 0 here (IniSection default) and stops a hover
        // unit on every straight run; retail ReadDouble keeps the constructor default.
        // Stock rulesmd.ini sets HoverBoost=150%. Upgrade path: pass the retail default.
        this.boost = ini.getNumber("HoverBoost");
        this.acceleration = ini.getNumber("HoverAcceleration");
        this.brake = ini.getNumber("HoverBrake");
        return this;
    }
}
