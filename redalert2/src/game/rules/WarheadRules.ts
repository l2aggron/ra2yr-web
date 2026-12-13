import { X87Chop } from "@/game/math/X87Chop";
import { InfDeathType } from '../gameobject/infantry/InfDeathType';
export class WarheadRules {
    private rules: any;
    private verses: Map<number, number>;
    public affectsAllies!: boolean;
    public airstrike!: boolean;
    public psychedelic!: boolean;
    public animList!: string[];
    public bombDisarm!: boolean;
    public bullets!: boolean;
    public causesDelayKill!: boolean;
    public cellSpread!: number;
    public conventional!: boolean;
    public culling!: boolean;
    public delayKillAtMax!: number;
    public delayKillFrames!: number;
    public electricAssault!: boolean;
    public emEffect!: boolean;
    public isLocomotor!: boolean;
    public infDeath!: InfDeathType;
    public ivanBomb!: boolean;
    public makesDisguise!: boolean;
    public mindControl!: boolean;
    public nukeMaker!: boolean;
    public paralyzes!: number;
    public parasite!: boolean;
    // Retail WarheadTypeClass+0x146. rulesmd.ini states the rule on the key
    // itself: "If shot at a bunkered tank, no means the bunker gets the damage,
    // yes means the unit does". Stock sets it on [DroneJump], [Super], [Crush],
    // [ORCAAP] and [DiskWH].
    public penetratesBunker!: boolean;
    public percentAtMax!: number;
    public poison!: boolean;
    public proneDamage!: number;
    public psychicDamage!: boolean;
    public radiation!: boolean;
    public rocker!: boolean;
    public sonic!: boolean;
    public temporal!: boolean;
    public wallAbsoluteDestroyer!: boolean;
    public wall!: boolean;
    public wood!: boolean;
    // Retail WarheadTypeClass+328. DamageArea 0x489280 (gamemd.exe.c:110101)
    // needs it only to wear down a Tiberium=yes overlay that also has
    // ChainReaction=yes; stock ore has none, so in stock it reduces nothing.
    public tiberium!: boolean;
    constructor(rules: any) {
        this.rules = rules;
        this.verses = new Map();
        this.parse();
    }
    get name(): string {
        return this.rules.name;
    }
    private parse(): void {
        this.affectsAllies = this.rules.getBool("AffectsAllies", true);
        this.airstrike = this.rules.getBool("Airstrike");
        this.psychedelic = this.rules.getBool("Psychedelic");
        this.animList = this.rules.getArray("AnimList");
        this.bombDisarm = this.rules.getBool("BombDisarm");
        this.bullets = this.rules.getBool("Bullets");
        this.causesDelayKill = this.rules.getBool("CausesDelayKill");
        this.cellSpread = X87Chop.toFloat32(this.rules.getDouble("CellSpread"));
        this.conventional = this.rules.getBool("Conventional");
        this.culling = this.rules.getBool("Culling");
        this.delayKillAtMax = X87Chop.toFloat32(this.rules.getDouble("DelayKillAtMax"));
        this.delayKillFrames = this.rules.getNumber("DelayKillFrames");
        this.electricAssault = this.rules.getBool("ElectricAssault");
        this.emEffect = this.rules.getBool("EMEffect");
        this.isLocomotor = this.rules.getBool("IsLocomotor");
        this.infDeath = this.rules.getEnumNumeric("InfDeath", InfDeathType, InfDeathType.None);
        this.ivanBomb = this.rules.getBool("IvanBomb");
        this.makesDisguise = this.rules.getBool("MakesDisguise");
        this.mindControl = this.rules.getBool("MindControl");
        this.nukeMaker = this.rules.getBool("NukeMaker");
        this.paralyzes = this.rules.getNumber("Paralyzes");
        this.parasite = this.rules.getBool("Parasite");
        this.penetratesBunker = this.rules.getBool("PenetratesBunker");
        this.percentAtMax = X87Chop.toFloat32(this.rules.getDouble("PercentAtMax", Math.fround(1)));
        this.poison = this.rules.getBool("Poison");
        this.proneDamage = this.rules.getDouble("ProneDamage", 1);
        this.psychicDamage = this.rules.getBool("PsychicDamage");
        this.radiation = this.rules.getBool("Radiation");
        this.rocker = this.rules.getBool("Rocker");
        this.sonic = this.rules.getBool("Sonic");
        this.temporal = this.rules.getBool("Temporal");
        // Retail WarheadTypeClass::LoadFromINI 0x75D3A0 stores eleven doubles at +0xA0, one per
        // ArmorType in enum order; an absent key reads the default text, so all eleven are 1.0.
        this.rules.getRetailVerses("Verses").forEach((value: number, index: number) => this.verses.set(index, value));
        this.wallAbsoluteDestroyer = this.rules.getBool("WallAbsoluteDestroyer");
        this.wall = this.rules.getBool("Wall");
        this.wood = this.rules.getBool("Wood");
        this.tiberium = this.rules.getBool("Tiberium");
    }
}
