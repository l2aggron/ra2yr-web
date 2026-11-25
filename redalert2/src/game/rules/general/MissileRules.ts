import { X87Chop } from "@/game/math/X87Chop";
interface IniReader {
    getNumber(key: string, defaultValue?: number): number;
    getDouble(key: string, defaultValue?: number): number;
    getString(key: string): string;
    getBool(key: string, defaultValue?: boolean): boolean;
}

/**
 * One of retail's three inline RocketStructs (RulesClass +0x4B0 V3Rocket,
 * +0x4E4 DMisl, +0x518 CMisl). All three read the same 13 [General] keys under
 * their own prefix, so one class parameterised by that prefix covers them.
 */
export class MissileRules {
    public readonly iniPrefix: string;
    public pauseFrames: number = 0;
    public tiltFrames: number = 0;
    public pitchInitial: number = 0;
    public pitchFinal: number = 0;
    public turnRate: number = 0;
    // Leptons the missile rises per frame while it sits on the launcher.
    // Only the cruise missile's vertical-lift state (RocketLocomotionClass
    // state 6) reads it; retail declares the key for all three prefixes.
    public raiseRate: number = 0;
    public acceleration: number = 0;
    public altitude: number = 0;
    public damage: number = 0;
    public eliteDamage: number = 0;
    public bodyLength: number = 0;
    public lazyCurve: boolean = false;
    public type: string = '';
    constructor(iniPrefix: string) {
        this.iniPrefix = iniPrefix;
    }
    readIni(ini: IniReader): this {
        const prefix = this.iniPrefix;
        this.pauseFrames = ini.getNumber(prefix + "PauseFrames");
        this.tiltFrames = ini.getNumber(prefix + "TiltFrames");
        this.pitchInitial = X87Chop.toFloat32(ini.getDouble(prefix + "PitchInitial"));
        this.pitchFinal = X87Chop.toFloat32(ini.getDouble(prefix + "PitchFinal"));
        this.turnRate = X87Chop.toFloat32(ini.getDouble(prefix + "TurnRate"));
        // ceiling: retail stores <prefix>RaiseRate as an int: ReadDouble, then Math::RoundToInt
        // (truncation) into Rules+0x4C4 (asm:1075643-1075645). We keep the double. Upgrade path:
        // Math.trunc here once the missile flight reads the int field the way retail does.
        this.raiseRate = ini.getDouble(prefix + "RaiseRate");
        this.acceleration = X87Chop.toFloat32(ini.getDouble(prefix + "Acceleration"));
        this.altitude = ini.getNumber(prefix + "Altitude");
        this.damage = ini.getNumber(prefix + "Damage");
        this.eliteDamage = ini.getNumber(prefix + "EliteDamage");
        this.bodyLength = ini.getNumber(prefix + "BodyLength");
        this.lazyCurve = ini.getBool(prefix + "LazyCurve");
        this.type = ini.getString(prefix + "Type");
        return this;
    }
}
