export class AudioVisualRules {
    private ini: any;
    private ambientChangeRate: number = 0;
    private ambientChangeStep: number = 0;
    private behind: string = '';
    private bridgeExplosions: string[] = [];
    private chronoBeamColor: number[] = [];
    // Retail YR [AudioVisual] MagnaBeamColor=255,200,255 - the Magnetron's beam colour.
    public magnaBeamColor: number[] = [];
    // Retail YR [AudioVisual] LaserTargetColor=4 - the [ColorAdd] index a laser
    // designator's airstrike target is tinted with (AirstrikeClass::SpawnAircraft
    // @0x41D860 reads RulesClass' ColorAdd table at that index).
    public laserTargetColor: number = 0;
    // The three other `[ColorAdd]` indices the object draws read, each a plain
    // integer that defaults to 0 = `None` (RulesClass ctor zeroes +0x18A4..
    // +0x18B0, ReadMiscINI re-reads each with its old value as the default,
    // asm:1068350-1068390). Stock rulesmd.ini:626-628 has IronCurtainColor=0,
    // BerserkColor=4 (HighRed), ForceShieldColor=6 (HighBlue).
    //  - IronCurtainColor (+0x18A8): a vehicle under the Iron Curtain.
    //  - BerserkColor (+0x18AC): a berserk vehicle or infantryman.
    //  - ForceShieldColor (+0x18B0): a building under the Force Shield.
    public ironCurtainColor: number = 0;
    public berserkColor: number = 0;
    public forceShieldColor: number = 0;
    // [AudioVisual] AirstrikeAttackVoice / AirstrikeAbortSound - played on launch
    // (@0x41D860) and when the strike's target vanishes (@0x41D540).
    public airstrikeAttackVoice: string = '';
    public airstrikeAbortSound: string = '';
    // [AudioVisual] SpyPlaneCameraFrames / SpyPlaneCamera - the ticks between
    // the Spy Plane's approach camera flashes, and the sound each one plays
    // (AircraftClass_Mission_SpyPlaneApproach_0x4155F0). Retail rules.ini
    // omits SpyPlaneCameraFrames; the exe hardcodes 16 when the key is absent.
    public spyPlaneCameraFrames: number = 16;
    /** [AudioVisual] DeployDir, 0..7 clockwise from north: the facing a simple deployer lands with (Rules+0x48, asm:1065260-1065272). */
    public deployDir: number = 0;
    public spyPlaneCamera: string = '';
    private chronoBlast: string = '';
    private chronoBlastDest: string = '';
    private chronoPlacement: string = '';
    private chronoSparkle1: string = '';
    public conditionRed: number = 0;
    private conditionYellow: number = 0;
    private creditTicks: string[] = [];
    private extraAircraftLight: number = 0;
    private extraInfantryLight: number = 0;
    private extraUnitLight: number = 0;
    private fireNames: string[] = [];
    private flyerHelper: string = '';
    private gravity: number = 0;
    /** [AudioVisual] IdleActionFrequency, the raw double at Rules+0x1710 (asm:1068072-1068076); IdleActionTrait scales it. */
    private idleActionFrequency: number = 0;
    private impactLandSound?: string;
    private impactWaterSound?: string;
    public yuriMindControlSound: string = '';
    public mindClearedSound: string = '';
    public masterMindOverloadDeathSound: string = '';
    /** [AudioVisual] DiskLaserChargeUp: plays as a DiskLaser link takes its first ring step (DiskLaserClass::Update 0x4A7340, Rules+0x28C). */
    public diskLaserChargeUp: string = '';
    /** Played at the target cell by SuperClass::Launch case 9 (SuperClass_Launch_0x6CC390.c:797). */
    public geneticMutatorActivateSound: string = '';
    /** SuperClass::Launch case 7 (asm:1238341-354, Rules+0x24C): plays at the target cell centre, whatever MuteSWLaunches says. */
    public psychicDominatorActivateSound: string = '';
    /** SuperClass::Launch case 11 (asm:1239156-165, Rules+0x254): plays at the target cell centre. */
    public psychicRevealActivateSound: string = '';
    /** MutateAll 0x6B0AE0, Rules+0x234: plays once at one freed slave. */
    public slavesFreeSound: string = '';
    /** InfantryClass::Mission_Enter 0x519630 (asm:500591-604, Rules+0x268): an infantryman walks into a Grinding building. */
    public enterGrinderSound: string = '';
    /** InfantryClass::Mission_Enter 0x519630 (asm:501551-564, Rules+0x270): an infantryman walks into an InfantryAbsorb building. */
    public enterBioReactorSound: string = '';
    public bunkerWallsUpSound: string = '';
    public bunkerWallsDownSound: string = '';
    public leaveBioReactorSound: string = '';
    /**
     * [AudioVisual] GateUp / GateDown: Rules::ReadMiscINI reads them into Rules+0x404 and +0x408
     * (asm 1066941-1066983). Mission_Open 0x44E440 plays +0x408 (GateDown) when the door starts
     * to open (asm 136561) and +0x404 (GateUp) when it starts to close (asm 136622) - the
     * reverse of ModEnc. Stock rulesmd.ini:675-676 sets both to Dummy. SPEC-GATE-8.
     */
    public gateUp?: string;
    public gateDown?: string;
    private ironCurtainInvokeAnim: string = '';
    /** SuperClass::Launch case 10 (0x6CC390): plays at the target cell centre. rulesmd [AudioVisual] ForceShieldInvokeAnim=FORCSHLD. */
    public forceShieldInvokeAnim: string = '';
    // [AudioVisual] MessageDelay, in minutes (rulesmd.ini:758 MessageDelay=.6;
    // RulesClass+0x14C0, asm:1068082-1068086). Each AddMessage call site sets
    // a timeout of RoundToInt(MessageDelay x 900) ticks of 16 ms wall time
    // (asm:1266618-1266622): 540 ticks = 8640 ms. See MessageList.ts.
    // ceiling: the exe's own default for a missing key was not read; 0.6 is the
    // stock rulesmd.ini value. Upgrade path: read RulesClass ctor +0x14C0.
    public messageDelay: number = 0.6;
    // [AudioVisual] SavourDelay, in minutes (asm:1068113, rulesmd.ini:761
    // SavourDelay=.1). Flag_To_Win 0x4FC9E0 sets the end timer to
    // RoundToInt(SavourDelay x 900) frames (c:213655-213661). SPEC-END-22.
    // ceiling: the exe's default for a missing key was not read; 0.1 is the
    // stock rulesmd.ini value. Upgrade path: read RulesClass ctor +0x14C8.
    public savourDelay: number = 0.1;
    private metallicDebris: string[] = [];
    private nukeTakeOff: string = '';
    private deadBodies: string[] = [];
    private wake: string = '';
    private parachute: string = '';
    private moveFlash: string = '';
    private warpOut: string = '';
    private warpAway: string = '';
    private weaponNullifyAnim: string = '';
    private weatherConClouds: string[] = [];
    private weatherConBoltExplosion: string = '';
    private weatherConBolts: string[] = [];
    readIni(ini: any): AudioVisualRules {
        this.ini = ini;
        // YR's rulesmd.ini omits many [AudioVisual] keys that RA2's rules.ini
        // defines — the original YR binary hardcodes their defaults. Every
        // fallback below is the exact value from retail RA2 rules.ini; without
        // them, code paths like the move-order flash crash on an empty name.
        const str = (key: string, fallback = ''): string => ini.getString(key) || fallback;
        const arr = (key: string, fallback: string[] = []): string[] => {
            const value = ini.getArray(key);
            return value && value.length ? value : fallback;
        };
        this.ambientChangeRate = ini.getDouble("AmbientChangeRate");
        this.ambientChangeStep = ini.getDouble("AmbientChangeStep");
        this.behind = str("Behind", "BEHIND");
        this.bridgeExplosions = arr("BridgeExplosions", ["TWLT026", "TWLT036", "TWLT050", "TWLT070"]);
        this.chronoBeamColor = ini.getNumberArray("ChronoBeamColor");
        this.magnaBeamColor = ini.getNumberArray("MagnaBeamColor");
        this.laserTargetColor = ini.getNumber("LaserTargetColor");
        this.ironCurtainColor = ini.getNumber("IronCurtainColor");
        this.berserkColor = ini.getNumber("BerserkColor");
        this.forceShieldColor = ini.getNumber("ForceShieldColor");
        this.airstrikeAttackVoice = str("AirstrikeAttackVoice");
        this.airstrikeAbortSound = str("AirstrikeAbortSound");
        this.spyPlaneCameraFrames = ini.getNumber("SpyPlaneCameraFrames", 16);
        this.deployDir = ini.getNumber("DeployDir");
        this.spyPlaneCamera = str("SpyPlaneCamera");
        this.chronoBlast = str("ChronoBlast", "CHRONOFD");
        this.chronoBlastDest = str("ChronoBlastDest", "CHRONOTG");
        this.chronoPlacement = str("ChronoPlacement", "CHRONOAR");
        this.chronoSparkle1 = str("ChronoSparkle1", "CHRONOSK");
        this.conditionRed = ini.getDouble("ConditionRed");
        this.conditionYellow = ini.getDouble("ConditionYellow");
        this.creditTicks = ini.getArray("CreditTicks");
        this.extraAircraftLight = ini.getDouble("ExtraAircraftLight");
        this.extraInfantryLight = ini.getDouble("ExtraInfantryLight");
        this.extraUnitLight = ini.getDouble("ExtraUnitLight");
        const damageFireTypes = str("DamageFireTypes", "FIRE01,FIRE02,FIRE03");
        this.fireNames = damageFireTypes.split(/\.|,/).filter((e) => e !== "");
        this.flyerHelper = ini.getString("FlyerHelper");
        this.gravity = ini.getNumber("Gravity");
        this.idleActionFrequency = ini.getDouble("IdleActionFrequency");
        this.impactLandSound = ini.getString("ImpactLandSound") || undefined;
        this.impactWaterSound = ini.getString("ImpactWaterSound") || undefined;
        this.yuriMindControlSound = str("YuriMindControlSound");
        this.mindClearedSound = str("MindClearedSound");
        this.masterMindOverloadDeathSound = str("MasterMindOverloadDeathSound");
        this.diskLaserChargeUp = str("DiskLaserChargeUp");
        this.geneticMutatorActivateSound = str("GeneticMutatorActivateSound");
        this.psychicDominatorActivateSound = str("PsychicDominatorActivateSound");
        this.psychicRevealActivateSound = str("PsychicRevealActivateSound");
        this.slavesFreeSound = str("SlavesFreeSound");
        this.enterGrinderSound = str("EnterGrinderSound");
        this.gateUp = ini.getString("GateUp") || undefined;
        this.gateDown = ini.getString("GateDown") || undefined;
        this.enterBioReactorSound = str("EnterBioReactorSound");
        this.bunkerWallsUpSound = str("BunkerWallsUpSound");
        this.bunkerWallsDownSound = str("BunkerWallsDownSound");
        this.leaveBioReactorSound = str("LeaveBioReactorSound");
        this.ironCurtainInvokeAnim = str("IronCurtainInvokeAnim", "IRONBLST");
        this.forceShieldInvokeAnim = str("ForceShieldInvokeAnim", "FORCSHLD");
        this.messageDelay = ini.getDouble("MessageDelay", 0.6);
        this.savourDelay = ini.getDouble("SavourDelay", 0.1);
        this.metallicDebris = arr("MetallicDebris", ["DBRIS1LG", "DBRIS2LG", "DBRIS3LG", "DBRIS4LG", "DBRIS5LG", "DBRIS6LG", "DBRIS7LG", "DBRIS8LG", "DBRIS9LG", "DBRS10LG", "DBRIS1SM", "DBRIS2SM", "DBRIS3SM", "DBRIS4SM", "DBRIS5SM", "DBRIS6SM", "DBRIS7SM", "DBRIS8SM", "DBRIS9SM", "DBRS10SM"]);
        this.nukeTakeOff = str("NukeTakeOff", "NUKETO");
        this.deadBodies = arr("DeadBodies", ["DEATH_A", "DEATH_B", "DEATH_C", "DEATH_D", "DEATH_E", "DEATH_F"]);
        this.wake = str("Wake", "WAKE1");
        this.parachute = str("Parachute", "PARACH");
        this.moveFlash = str("MoveFlash", "RING");
        this.warpOut = str("WarpOut", "WARPOUT");
        this.warpAway = str("WarpAway", "WARPAWAY");
        this.weaponNullifyAnim = str("WeaponNullifyAnim", "IRONFX");
        this.weatherConClouds = arr("WeatherConClouds", ["WCCLOUD1", "WCCLOUD2", "WCCLOUD3"]);
        this.weatherConBoltExplosion = str("WeatherConBoltExplosion", "EXPLOLB");
        this.weatherConBolts = arr("WeatherConBolts", ["WCLBOLT1", "WCLBOLT2", "WCLBOLT3"]);
        return this;
    }
}
