import { ObjectRules } from './ObjectRules';
export class WeaponRules {
    public attachedParticleSystem!: string;
    private rules: any;
    public ambientDamage!: number;
    public anim!: string[];
    public areaFire!: boolean;
    public burst!: number;
    public cellRangefinding!: boolean;
    public damage!: number;
    public decloakToFire!: boolean;
    // Retail DisguiseFakeBlinkTime (WeaponTypeClass+0x13C, an int; absent = 0):
    // UnitClass::Fire 0x741340 starts the firer's DisguiseBlinkTimer (+0x1EC)
    // for this many frames (gamemd.exe.asm:1432622-1432637). Stock [MirageGun]
    // 15, [MirageGunE] 5. SPEC-DIS-26.
    public disguiseFakeBlinkTime!: number;
    public fireOnce!: boolean;
    public isAlternateColor!: boolean;
    public isElectricBolt!: boolean;
    public isHouseColor!: boolean;
    public isLaser!: boolean;
    // Retail YR DiskLaser=yes (WeaponTypeClass+0x1A9): the Floating Disc's beam.
    // A separate draw path from IsLaser — TechnoClass::FireWeapon builds a
    // DiskLaserClass (0x4A71D0) instead of a LaserDrawClass. [DiskLaser] itself
    // carries DiskLaser=yes with IsLaser commented out, so a renderer that only
    // watches IsLaser draws nothing for the disc.
    public diskLaser!: boolean;
    // Retail LaserInnerColor / LaserOuterColor (WeaponTypeClass+0x50/+0x54).
    // Empty when the weapon declares neither.
    public laserInnerColor!: number[];
    public laserOuterColor!: number[];
    public isRadBeam!: boolean;
    // Retail YR IsMagBeam=yes: the Magnetron's beam art. [MagneticBeam] and
    // [MagneShake] carry it; the beam is drawn in [AudioVisual] MagnaBeamColor.
    public isMagBeam!: boolean;
    public isSonic!: boolean;
    public laserDuration!: number;
    public limboLaunch!: boolean;
    // Retail YR [DiskDrain] DrainWeapon=yes: links to a Drainable building instead of shooting.
    public drainWeapon!: boolean;
    // Retail YR FireInTransport=no: this weapon cannot be fired from inside an OpenTopped transport.
    public fireInTransport!: boolean;
    // Retail YR InfiniteMindControl=yes: the controller this weapon builds holds
    // any number of units (CaptureManager::CanCapture) and is the only kind that
    // overloads (HandleOverload returns at once without it).
    public infiniteMindControl!: boolean;
    // Retail YR OpenToppedAnim: the muzzle anim to use when this weapon is fired
    // from inside an OpenTopped transport AND the weapon has no Anim of its own.
    public openToppedAnim!: string;
    public minimumRange!: number;
    public name!: string;
    public neverUse!: boolean;
    public omniFire!: boolean;
    public projectile!: string;
    public radLevel!: number;
    public range!: number;
    public report!: string[];
    public revealOnFire!: boolean;
    public rof!: number;
    public migAttackCursor!: boolean;
    public sabotageCursor!: boolean;
    public spawner!: boolean;
    public iniSpeed!: number;
    public speed!: number;
    // The Speed key through 0x474810, an absent key 0: retail WeaponType+0xA8
    // as read. CalculateSpeed 0x7729F0 then overwrites it for a weapon whose
    // projectile has ROT 0; ObjectRules.retailWeaponSpeedByte gives the final
    // byte that the infantry Incoming scatter compares with Incoming.
    public speedByte!: number;
    public suicide!: boolean;
    public useSparkParticles!: boolean;
    public warhead!: string;
    constructor(rules: any) {
        this.rules = rules;
        this.parse();
    }
    private parse(): void {
        this.attachedParticleSystem = this.rules.getString("AttachedParticleSystem");
        this.ambientDamage = this.rules.getNumber("AmbientDamage");
        this.anim = this.rules.getArray("Anim");
        this.areaFire = this.rules.getBool("AreaFire");
        this.burst = this.rules.getNumber("Burst", 1);
        this.cellRangefinding = this.rules.getBool("CellRangefinding");
        this.damage = this.rules.getNumber("Damage");
        this.decloakToFire = this.rules.getBool("DecloakToFire", true);
        this.disguiseFakeBlinkTime = Math.trunc(this.rules.getNumber("DisguiseFakeBlinkTime", 0));
        this.fireOnce = this.rules.getBool("FireOnce");
        this.isAlternateColor = this.rules.getBool("IsAlternateColor");
        this.isElectricBolt = this.rules.getBool("IsElectricBolt");
        this.isHouseColor = this.rules.getBool("IsHouseColor");
        this.isLaser = this.rules.getBool("IsLaser");
        this.diskLaser = this.rules.getBool("DiskLaser");
        this.laserInnerColor = this.rules.getNumberArray("LaserInnerColor");
        this.laserOuterColor = this.rules.getNumberArray("LaserOuterColor");
        this.isRadBeam = this.rules.getBool("IsRadBeam");
        this.isMagBeam = this.rules.getBool("IsMagBeam");
        this.isSonic = this.rules.getBool("IsSonic");
        this.laserDuration = this.rules.getNumber("LaserDuration");
        this.limboLaunch = this.rules.getBool("LimboLaunch");
        this.drainWeapon = this.rules.getBool("DrainWeapon");
        this.fireInTransport = this.rules.getBool("FireInTransport", true);
        this.infiniteMindControl = this.rules.getBool("InfiniteMindControl");
        this.openToppedAnim = this.rules.getString("OpenToppedAnim");
        this.minimumRange = this.rules.getDouble("MinimumRange");
        this.name = this.rules.name;
        this.neverUse = this.rules.getBool("NeverUse");
        this.omniFire = this.rules.getBool("OmniFire");
        this.projectile = this.rules.getString("Projectile");
        this.radLevel = this.rules.getNumber("RadLevel");
        this.range = this.rules.getDouble("Range");
        if (this.range === -2) {
            this.range = Number.POSITIVE_INFINITY;
        }
        this.report = this.rules.getArray("Report");
        this.revealOnFire = this.rules.getBool("RevealOnFire", true);
        this.rof = this.rules.getNumber("ROF");
        this.migAttackCursor = this.rules.getBool("MigAttackCursor");
        this.sabotageCursor = this.rules.getBool("SabotageCursor");
        this.spawner = this.rules.getBool("Spawner");
        const speed = this.rules.getNumber("Speed");
        this.iniSpeed = speed;
        this.speedByte = ObjectRules.iniSpeedToRetailByte(speed);
        this.speed = ObjectRules.iniSpeedToLeptonsPerTick(speed, 100);
        this.suicide = this.rules.getBool("Suicide");
        this.useSparkParticles = this.rules.getBool("UseSparkParticles");
        this.warhead = this.rules.getString("Warhead");
    }
}
