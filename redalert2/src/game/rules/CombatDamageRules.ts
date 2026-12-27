import { X87Chop } from "@/game/math/X87Chop";
import { ObjectRules } from './ObjectRules';
export class CombatDamageRules {
    public defaultSparkSystem!: string;
    private ballisticScatter: number = 0;
    // Retail Rules+0x1740, [CombatDamage] BridgeStrength, stock 1500: the top
    // of the per-blast bridge roll in MapClass::DamageArea 0x489280. Absent
    // key: RulesClass::Constructor 0x665650 stores 1000 (`mov dword ptr
    // [esi+1740h], 3E8h`, gamemd.exe.asm:1062893) and Rules__ReadCombatINI
    // keeps it as the read default (asm:1070140-1070148).
    public bridgeStrength: number = 1000;
    private c4Delay: number = 0;
    private c4Warhead: string = '';
    // Retail keeps the crush warhead in [CombatDamage] beside C4Warhead
    // (CrushWarhead=Crush): absolute damage versus every armour, spent by a
    // crushing vehicle and by the landing of a Magnetron drop
    // (FootClass/UnitClass::LocomotorFallDamage 0x41BC30 / 0x746100).
    public crushWarhead: string = '';
    // Also [CombatDamage], not [General] (rulesmd.ini:863-864). The damage a
    // dropped unit DOES is FallingDamageMultiplier x (CurrentStrengthDamage ?
    // current hit points : type Strength); stock is 1.0 and yes.
    public fallingDamageMultiplier: number = 1;
    public currentStrengthDamage: boolean = false;
    // Retail Rules+0x17ED, read from [CombatDamage] (Rules__ReadCombatINI):
    // whether a human house's units scatter of their own accord. Stock no.
    // InfantryClass::Scatter (0x51D0D0) reads it for a moving infantryman.
    public playerScatter: boolean = false;
    // Retail Rules+0x16C0, `Incoming` (rulesmd.ini:905) through 0x474810, stock 10
    // = 25. An infantryman whose primary weapon's Speed byte is strictly below
    // it scatters the target cell after a shot (FireTechnoAtTarget 0x5206B0).
    public incoming: number = 0;
    // Retail Rules+0x1728, `Crush` (rulesmd.ini:890, "if this close (cells) to
    // crushable target, then crush instead of firing upon it (computer only)"):
    // read by ReadCoord as trunc(value x 256) leptons, constructor default 1.5
    // cells = 384, stock 1.8 = 460. UnitClass::ShouldCrashIt (0x7438F0) compares
    // the truncated 3D distance to the attacker against it.
    public crush: number = 384;
    // Retail Rules+0x17EB, `PlayerAutoCrush` (rulesmd.ini:898), default and stock
    // no. ShouldCrashIt reads it for a human house only, a branch its one caller
    // (UnitClass::ReceiveDamage 0x737C90 at 0x738583) never reaches.
    public playerAutoCrush: boolean = false;
    // Retail Rules+0xFC0 / +0xFC4, read from [CombatDamage] beside the V3 and
    // DMisl pairs: the warheads a cruise missile detonates with.
    public cMislEliteWarhead: string = '';
    public cMislWarhead: string = '';
    private deathWeapon: string = '';
    public dMislEliteWarhead: string = '';
    public dMislWarhead: string = '';
    private flameDamage: string = '';
    private ironCurtainDuration: number = 0;
    private ivanDamage: number = 0;
    private ivanIconFlickerRate: number = 0;
    private ivanTimedDelay: number = 0;
    private ivanWarhead: string = '';
    // Retail Tank Bunker modifiers, all three in [CombatDamage] and all three
    // applied to the dug-in vehicle (RulesClass +0xF4C / +0xF50 / +0xF54).
    // Damage multiplies, ROF - a frame delay - divides, and the range bonus is
    // additive whole cells.
    // Rules+0x16C8, [CombatDamage] MaxDamage (stock 10000, rulesmd.ini:896): the
    // ceiling MapClass::GetTotalDamage 0x489180 clamps one hit to, after falloff
    // and Verses. The berserk duration shares it (BerserkGates). Absent key:
    // RulesClass::Constructor 0x665650 stores 1000 (`mov dword ptr
    // [esi+16C8h], 3E8h`, gamemd.exe.asm:1062865) and Rules__ReadCombatINI
    // keeps it as the read default (gamemd.exe.c:516549). The decompile's
    // `this->MaxDamage = 0` at :511684 is a mislabelled field.
    public maxDamage: number = 1000;
    public bunkerDamageMultiplier: number = 1;
    public bunkerROFMultiplier: number = 1;
    public bunkerWeaponRangeBonus: number = 2;
    public openToppedRangeBonus: number = 1;
    public openToppedDamageMultiplier: number = 1;
    // Retail: a Chrono Legionnaire inside a moving transport lets go past this many tiles.
    public openToppedWarpDistance: number = 7;
    // Urban combat: retail keeps the three Occupy* keys in [CombatDamage] as
    // well (rulesmd.ini:836-838). The RulesClass constructor defaults are 1.0f,
    // 1.0f and 5 (gamemd.exe.asm:1062441-1062444). The two multipliers are held
    // as float32 in retail. For an integer damage the float32 rounding changes
    // nothing (30 x 1.2 is 36 in JS doubles as well); it matters on the ROF
    // side, e.g. trunc(20 / fround(1.2)). The reader stores both as float32
    // (fstp dword, Rules__ReadCombatINI asm 1069590-1069604; SPEC-RULES-20).
    public occupyDamageMultiplier: number = 1;
    public occupyRofMultiplier: number = 1;
    public occupyWeaponRange: number = 5;
    // Floating Disc drain: credits moved from a drained refinery every drainMoneyFrameDelay ticks.
    public drainMoneyAmount: number = 0;
    public drainMoneyFrameDelay: number = 0;
    public drainAnimationType: string = '';
    // Retail rulesmd.ini keeps the MasterMind overload block in [CombatDamage],
    // right under the drain block - not in [General]. Parallel lists: a
    // controller holding N units falls into the first tier whose count >= N and
    // takes damage[tier] raw hit points every frames[tier] ticks.
    public mindControlOverload: { count: number[]; damage: number[]; frames: number[] } = { count: [], damage: [], frames: [] };
    // The animation retail attaches to a captured unit (CaptureUnit @0x471D40)
    // and to a permanently dominated one (Psychic Dominator blast @0x53B080).
    public controlledAnimationType: string = '';
    public permaControlledAnimationType: string = '';
    // rulesmd.ini:853, [CombatDamage]: "how long to draw the act of mind
    // controlling regardless of selection state". It is the per-node
    // LinkDrawTimer CaptureManagerClass::DrawLinks @0x472160 reads beside the
    // controller's and the victim's IsSelected flags.
    public mindControlAttackLineFrames: number = 0;
    // Retail RulesClass+0xFEC (rulesmd.ini:876), the Psychic Reveal's shroud-clear radius.
    public psychicRevealRadius: number = 10;
    private splashList: string[] = [];
    public v3EliteWarhead: string = '';
    public v3Warhead: string = '';
    readIni(ini: any): CombatDamageRules {
        this.defaultSparkSystem = ini.getString("DefaultSparkSystem");
        this.ballisticScatter = ini.getDouble("BallisticScatter");
        this.bridgeStrength = ini.getNumber("BridgeStrength", 1000);
        this.c4Delay = ini.getDouble("C4Delay");
        this.c4Warhead = ini.getString("C4Warhead");
        this.crushWarhead = ini.getString("CrushWarhead");
        this.fallingDamageMultiplier = X87Chop.toFloat32(ini.getDouble("FallingDamageMultiplier", Math.fround(1)));
        this.currentStrengthDamage = ini.getBool("CurrentStrengthDamage");
        this.playerScatter = ini.getBool("PlayerScatter");
        this.incoming = ObjectRules.iniSpeedToRetailByte(ini.getNumber("Incoming"));
        this.crush = Math.trunc(ini.getDouble("Crush", 1.5) * 256);
        this.playerAutoCrush = ini.getBool("PlayerAutoCrush");
        this.maxDamage = ini.getNumber("MaxDamage", 1000);
        this.cMislEliteWarhead = ini.getString("CMislEliteWarhead");
        this.cMislWarhead = ini.getString("CMislWarhead");
        this.deathWeapon = ini.getString("DeathWeapon");
        this.dMislEliteWarhead = ini.getString("DMislEliteWarhead");
        this.dMislWarhead = ini.getString("DMislWarhead");
        this.flameDamage = ini.getString("FlameDamage");
        this.ironCurtainDuration = ini.getNumber("IronCurtainDuration");
        this.ivanDamage = ini.getNumber("IvanDamage");
        this.ivanIconFlickerRate = ini.getNumber("IvanIconFlickerRate");
        this.ivanTimedDelay = ini.getNumber("IvanTimedDelay");
        this.ivanWarhead = ini.getString("IvanWarhead");
        // Rules+0xF4C/+0xF50 are float32; RulesClass::RulesClass stores 1.0 in both
        // (`mov [esi+0F4Ch], eax` with eax = 3F800000h, asm:1062439-1062447).
        this.bunkerDamageMultiplier = X87Chop.toFloat32(ini.getDouble("BunkerDamageMultiplier", Math.fround(1)));
        this.bunkerROFMultiplier = X87Chop.toFloat32(ini.getDouble("BunkerROFMultiplier", Math.fround(1)));
        this.bunkerWeaponRangeBonus = ini.getNumber("BunkerWeaponRangeBonus", 2);
        // Retail rulesmd.ini keeps OpenToppedRangeBonus in [CombatDamage], not [General]
        this.openToppedRangeBonus = ini.getNumber("OpenToppedRangeBonus", 1);
        this.openToppedDamageMultiplier = X87Chop.toFloat32(ini.getDouble("OpenToppedDamageMultiplier", Math.fround(1)));
        this.openToppedWarpDistance = ini.getNumber("OpenToppedWarpDistance", 7);
        this.occupyDamageMultiplier = X87Chop.toFloat32(ini.getDouble("OccupyDamageMultiplier", Math.fround(1)));
        this.occupyRofMultiplier = X87Chop.toFloat32(ini.getDouble("OccupyROFMultiplier", Math.fround(1)));
        this.occupyWeaponRange = ini.getNumber("OccupyWeaponRange", 5);
        this.drainMoneyAmount = ini.getNumber("DrainMoneyAmount");
        this.drainMoneyFrameDelay = ini.getNumber("DrainMoneyFrameDelay");
        this.drainAnimationType = ini.getString("DrainAnimationType");
        this.mindControlOverload = {
            count: ini.getNumberArray("OverloadCount"),
            damage: ini.getNumberArray("OverloadDamage"),
            frames: ini.getNumberArray("OverloadFrames"),
        };
        this.controlledAnimationType = ini.getString("ControlledAnimationType");
        this.permaControlledAnimationType = ini.getString("PermaControlledAnimationType");
        this.mindControlAttackLineFrames = ini.getNumber("MindControlAttackLineFrames", 0);
        this.psychicRevealRadius = ini.getNumber("PsychicRevealRadius", 10);
        this.splashList = ini.getArray("SplashList");
        this.v3EliteWarhead = ini.getString("V3EliteWarhead");
        this.v3Warhead = ini.getString("V3Warhead");
        return this;
    }
}
