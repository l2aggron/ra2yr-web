import { ObjectType } from "@/engine/type/ObjectType";
export class ObjectRules {
    static readonly IMAGE_NONE = "none";
    public type: ObjectType;
    protected ini: any;
    public index: number;
    protected generalRules: any;
    private alphaImage?: string;
    private alternateArcticArt: boolean = false;
    private crushable: boolean = false;
    private crushSound?: string;
    private dontScore: boolean = false;
    private insignificant: boolean = false;
    private legalTarget: boolean = true;
    private noShadow: boolean = false;
    private uiName: string = "";
    static iniSpeedToLeptonsPerTick(speed: number, frameRate: number): number {
        return Math.min(256, (256 * speed) / frameRate);
    }
    /**
     * Retail reader 0x474810 (gamemd.exe.asm:197316-197352), shared by
     * [CombatDamage] Incoming and a weapon's Speed: atoi, clamp to 0..100,
     * trunc(v x 256 / 100), at most 255. An absent key is the caller's default.
     */
    static iniSpeedToRetailByte(speed: number): number {
        const clamped = Math.min(100, Math.max(0, Math.trunc(speed)));
        return Math.min(255, Math.trunc((clamped * 256) / 100));
    }
    /**
     * Retail WeaponType+0xA8 after load. WeaponTypeClass::CalculateSpeed
     * 0x7729F0 (gamemd.exe.asm:1517124-1517154, called once per weapon from
     * SideClass__LoadAllFromINI+17C) overwrites the Speed byte when the weapon
     * has a projectile whose ROT (BulletType+0x2DC) is 0:
     *   +0xA8 = trunc(sqrt(|RangeLeptons x g x 1.2|))
     * g is [AudioVisual] Gravity (Rules+0x16B8), halved for a Floater
     * projectile (BulletType+0x295, RulesClass::GetFiringDistance 0x48ACF0).
     * RangeLeptons is trunc(Range x 256) (INIClass::ReadCoord 0x474630), so
     * Range=-2 is -512 leptons. The callee 0x48AB90 (mislabelled
     * TechnoClass::ComputeScanRange) multiplies by dbl_7E5190 = 1.2, calls
     * Math__Sqrt 0x4CAC40 (which negates a negative argument) and truncates
     * through _ftol (control word 0xE7F, round toward zero).
     * Otherwise the byte stays `speedByte`, the Speed key through 0x474810.
     * ceiling: Math.sqrt is exact; retail's Math__Sqrt is a table lookup on a
     * float (dword_8650BC, about 13 bits of mantissa), so a root within about
     * 0.01 of an integer can truncate one lower or higher. Upgrade path: port
     * the table.
     */
    static retailWeaponSpeedByte(
        weapon: { speedByte: number; range: number },
        projectile: { iniRot: number; floater?: boolean } | undefined,
        gravity: number,
    ): number {
        if (!projectile || projectile.iniRot !== 0) {
            return weapon.speedByte;
        }
        // WeaponRules maps Range=-2 to +Infinity; retail keeps the raw -2.
        const range = Number.isFinite(weapon.range) ? weapon.range : -2;
        const rangeLeptons = Math.trunc(range * 256);
        const g = projectile.floater ? gravity * 0.5 : gravity;
        return Math.trunc(Math.fround(Math.sqrt(Math.fround(Math.abs(rangeLeptons * g * 1.2)))));
    }
    static iniRotToDegsPerTick(rotation: number): number {
        return (rotation / 256) * 360;
    }
    constructor(type: ObjectType, ini: any, index: number = -1, generalRules?: any) {
        this.type = type;
        this.ini = ini;
        this.index = index;
        this.generalRules = generalRules || {};
        this.parse();
    }
    protected parse(): void {
        this.alphaImage = this.ini.getString("AlphaImage") || undefined;
        this.alternateArcticArt = this.ini.getBool("AlternateArcticArt");
        this.crushable = this.ini.getBool("Crushable", this.type === ObjectType.Infantry);
        this.crushSound = this.ini.getString("CrushSound") || undefined;
        this.dontScore = this.ini.getBool("DontScore");
        this.insignificant = this.ini.getBool("Insignificant");
        this.legalTarget = this.ini.getBool("LegalTarget", true);
        this.noShadow = this.ini.getBool("NoShadow");
        this.uiName = this.ini.getString("UIName");
    }
    get name(): string {
        return this.ini.name;
    }
    get imageName(): string {
        let image = this.ini.getString("Image");
        return (image && image !== "null") ? image : this.name;
    }
}
