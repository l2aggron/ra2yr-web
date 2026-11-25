/**
 * The five weights of retail TechnoClass::ThreatCoefficients @0x70CD10, in
 * the order the function loads them (TechnoTypeClass+0x2C8..+0x2E8, or
 * RulesClass+0x1068..+0x1088 for the Dumb set).
 */
export interface ThreatCoefficients {
    myEffectiveness: number;
    targetEffectiveness: number;
    targetSpecialThreat: number;
    targetStrength: number;
    targetDistance: number;
}
export class ThreatRules {
    // RulesClass+0x1040..+0x1060. Retail never reads these at scoring time:
    // they are only the defaults the per-type keys are read with
    // (TechnoTypeClass::LoadFromINI @0x712170, gamemd.exe.asm:1357938-1358093).
    public myEffectivenessCoefficientDefault: number = 0;
    public targetEffectivenessCoefficientDefault: number = 0;
    public targetSpecialThreatCoefficientDefault: number = 0;
    public targetStrengthCoefficientDefault: number = 0;
    public targetDistanceCoefficientDefault: number = 0;
    /** RulesClass+0x1068..+0x1088: the set of a house without the threat-node flag. */
    public dumb: ThreatCoefficients = {
        myEffectiveness: 0,
        targetEffectiveness: 0,
        targetSpecialThreat: 0,
        targetStrength: 0,
        targetDistance: 0,
    };
    /** RulesClass+0x1090, see the ceiling in AttackTrait.computeThreat. */
    public enemyHouseThreatBonus: number = 0;
    readIni(ini: any): ThreatRules {
        // All eleven are INIClass::ReadDouble reads, which keep a float32
        // (SPEC-RULES-20); IniSection.getDouble does the rounding.
        this.myEffectivenessCoefficientDefault = ini.getDouble("MyEffectivenessCoefficientDefault");
        this.targetEffectivenessCoefficientDefault = ini.getDouble("TargetEffectivenessCoefficientDefault");
        this.targetSpecialThreatCoefficientDefault = ini.getDouble("TargetSpecialThreatCoefficientDefault");
        this.targetStrengthCoefficientDefault = ini.getDouble("TargetStrengthCoefficientDefault");
        this.targetDistanceCoefficientDefault = ini.getDouble("TargetDistanceCoefficientDefault");
        this.dumb = {
            myEffectiveness: ini.getDouble("DumbMyEffectivenessCoefficient"),
            targetEffectiveness: ini.getDouble("DumbTargetEffectivenessCoefficient"),
            targetSpecialThreat: ini.getDouble("DumbTargetSpecialThreatCoefficient"),
            targetStrength: ini.getDouble("DumbTargetStrengthCoefficient"),
            targetDistance: ini.getDouble("DumbTargetDistanceCoefficient"),
        };
        this.enemyHouseThreatBonus = ini.getDouble("EnemyHouseThreatBonus");
        return this;
    }
}
