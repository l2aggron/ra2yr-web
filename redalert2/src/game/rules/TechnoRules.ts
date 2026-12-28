import { X87Chop } from "@/game/math/X87Chop";
import { ObjectType } from "@/engine/type/ObjectType";
import { SideType } from "@/game/SideType";
import { SpeedType } from "@/game/type/SpeedType";
import { PipColor } from "@/game/type/PipColor";
import { PipIndex } from "@/game/type/PipIndex";
import { LocomotorType } from "@/game/type/LocomotorType";
import { MovementZone } from "@/game/type/MovementZone";
import { ArmorType } from "@/game/type/ArmorType";
import { LandTargeting } from "@/game/type/LandTargeting";
import { NavalTargeting } from "@/game/type/NavalTargeting";
import { ObjectRules } from "@/game/rules/ObjectRules";
import { WeaponType } from "@/game/WeaponType";
import { VeteranAbility } from "@/game/gameobject/unit/VeteranAbility";
import { VhpScan } from "@/game/type/VhpScan";
import { Vector3 } from "@/game/math/Vector3";
import type { ThreatCoefficients } from "@/game/rules/general/ThreatRules";
interface House {
    name: string;
}
export enum BuildCat {
    Combat = 0,
    Tech = 1,
    Resource = 2,
    Power = 3
}
export enum FactoryType {
    None = 0,
    BuildingType = 1,
    InfantryType = 2,
    UnitType = 3,
    NavalUnitType = 4,
    AircraftType = 5
}
export enum PipScale {
    None = "None",
    Passengers = "Passengers",
    MindControl = "MindControl",
    Tiberium = "Tiberium",
    Ammo = "Ammo",
}

export class TechnoRules extends ObjectRules {
    static readonly MAX_SIGHT = 11;
    /**
     * Retail TechnoTypeClass+0x678, the value TechnoClass::GetMaxSpeed
     * (0x70EFE0) returns. The loader reads `Speed` as an integer and stores
     * min(trunc(clamp(Speed, 0, 100) * 256 / 100), 255) (asm 1356875-1356905).
     * Not derived from `speed`: that one is leptons per tick on our own scale.
     */
    static iniSpeedToByte(speed: number): number {
        const clamped = Math.max(0, Math.min(100, Math.trunc(speed)));
        return Math.min(255, Math.trunc((clamped * 256) / 100));
    }
    declare owner: string[];
    declare planningSideRaw: number;
    declare aiBuildThis: boolean;
    declare protectWithWall: boolean;
    declare wantsExtraSpace: boolean;
    declare aiBasePlanningSide?: number;
    declare requiredHouses: string[];
    declare forbiddenHouses: string[];
    declare requiresStolenAlliedTech: boolean;
    declare requiresStolenSovietTech: boolean;
    declare requiresStolenThirdTech: boolean;
    declare techLevel: number;
    declare cost: number;
    declare points: number;
    declare power: number;
    declare powered: boolean;
    /**
     * Retail YR `PoweredSpecial=yes` (BuildingTypeClass+0x1574), carried by the
     * four power plants and nothing else. It is a SECOND power-online test,
     * unrelated to the house's ordinary brownout: BuildingClass::IsPoweredActive
     * @0x4555D0 returns false for such a building while the owner's
     * PowerBlackoutTimer runs or `HouseClass::IsBeingDrained` is set, i.e. while
     * a Floating Disc is draining one of the house's power producers.
     */
    declare poweredSpecial: boolean;
    declare poweredUnit: boolean;
    declare powersUnit?: string;
    declare prerequisite: string[];
    // Retail TechnoTypeClass+0x654: an OR list of building types, any one of
    // which makes this type buildable, skipping Prerequisite AND TechLevel.
    declare prerequisiteOverride: string[];
    // Retail BuildingTypeClass+0x16B0: this building enters the global secret
    // lab vector and is dealt a bonus type at scenario start.
    declare secretLab: boolean;
    declare soylent: number;
    declare crateGoodie: boolean;
    declare buildCat: BuildCat;
    declare adjacent: number;
    declare baseNormal: boolean;
    declare buildLimit: number;
    declare airRangeBonus: number;
    declare guardRange: number;
    declare defaultToGuardArea: boolean;
    declare eligibileForAllyBuilding: boolean;
    declare numberImpassableRows: number;
    declare bridgeRepairHut: boolean;
    declare constructionYard: boolean;
    declare refinery: boolean;
    // Retail YR Drainable=yes: a Floating Disc can hover over and drain this building.
    declare drainable: boolean;
    // Retail YR ResourceDestination=yes: credits are delivered here, so a drain
    // link on it siphons money (TechnoClass::Update on the victim). Stock: the
    // three refineries and the deployed slave miner - Refinery=yes is NOT the
    // same set, [YAREFN] carries only ResourceDestination.
    declare resourceDestination: boolean;
    declare resourceGatherer: boolean;
    declare dockUnload: boolean;
    declare enslaves?: string;
    declare slavesNumber: number;
    declare slaved: boolean;
    declare slaveRegenRate: number;
    declare slaveReloadRate: number;
    declare harvestRate: number;
    declare unitRepair: boolean;
    declare unitReload: boolean;
    declare unitSell: boolean;
    declare toProtect: boolean;
    declare antiAirValue: number;
    declare antiArmorValue: number;
    declare antiInfantryValue: number;
    declare isBaseDefense: boolean;
    // Retail YR Industrial Plant ([NAINDP] FactoryPlant=yes): per-category
    // purchase-price multipliers, default 1, stacking multiplicatively across
    // the owner's plants (HouseClass::CalculateCostMultipliers @0x50BF60).
    declare factoryPlant: boolean;
    declare infantryCostBonus: number;
    declare unitsCostBonus: number;
    declare aircraftCostBonus: number;
    declare buildingsCostBonus: number;
    declare defensesCostBonus: number;
    declare superWeapon?: string;
    declare chargedAnimTime: number;
    declare naval: boolean;
    declare underwater: boolean;
    declare waterBound: boolean;
    declare orePurifier: boolean;
    declare cloning: boolean;
    declare grinding: boolean;
    declare nukeSilo: boolean;
    declare repairable: boolean;
    declare clickRepairable: boolean;
    declare unsellable: boolean;
    declare returnable: boolean;
    declare gdiBarracks: boolean;
    declare nodBarracks: boolean;
    declare yuriBarracks: boolean;
    declare exitCoord: Vector3;
    declare numberOfDocks: number;
    declare factory: FactoryType;
    declare weaponsFactory: boolean;
    declare helipad: boolean;
    declare hospital: boolean;
    declare armory: boolean;
    declare weeder: boolean;
    // Retail [CATHOSP]/[CAHOSP] InfantryGainSelfHeal and [CAMACH]
    // UnitsGainSelfHeal (BuildingTypeClass+0x1564/+0x1568, stock value 1). An
    // int, not a flag: BuildingClass::SetOwningHouse @0x448260 ADDS it to the
    // owner's counter, and HouseClass::Get{Inf,Unit}SelfHealStep multiplies the
    // counter by the [General] amount -- so N buildings heal N steps.
    declare infantryGainSelfHeal: number;
    declare unitsGainSelfHeal: number;
    declare targetLaser: boolean;
    declare landTargeting: LandTargeting;
    declare navalTargeting: NavalTargeting;
    declare tooBigToFitUnderBridge: boolean;
    declare bunker: boolean;
    declare bib: boolean;
    declare canBeOccupied: boolean;
    declare canOccupyFire: boolean;
    declare maxNumberOccupants: number;
    declare infantryAbsorb: boolean;
    declare unitAbsorb: boolean;
    declare extraPower: number;
    declare leaveRubble: boolean;
    declare undeploysInto: string;
    declare deploysInto: string;
    declare deployTime: number;
    declare capturable: boolean;
    declare spyable: boolean;
    declare needsEngineer: boolean;
    declare c4: boolean;
    declare canC4: boolean;
    declare eligibleForDelayKill: boolean;
    declare produceCashStartup: number;
    declare produceCashAmount: number;
    declare produceCashDelay: number;
    declare explosion: string[];
    declare explodes: boolean;
    declare ifvMode: number;
    declare turretIndexesByIfvMode: Map<number, number>;
    // Retail Bunkerable (TechnoTypeClass+0xD2E), the first of the five checks
    // the Tank Bunker gate @0x70FB50 runs. UnitTypeClass' ctor writes 1 and
    // every other type ctor writes 0, which rulesmd.ini spells out on each of
    // its 17 uses: "Units default to yes, others default to no".
    declare bunkerable: boolean;
    declare turret: boolean;
    // Retail YR TurretSpins=yes (TechnoTypeClass+0xD21): the turret never aims,
    // it rotates forever. [DISK] is one big turret driven by this flag.
    declare turretSpins: boolean;
    declare turretRecoil: boolean;
    declare turretTravel: number;
    declare turretCompressFrames: number;
    declare turretHoldFrames: number;
    declare turretRecoverFrames: number;
    declare barrelTravel: number;
    declare barrelCompressFrames: number;
    declare barrelHoldFrames: number;
    declare barrelRecoverFrames: number;
    declare turretCount: number;
    declare turretAnim: string;
    declare turretAnimIsVoxel: boolean;
    declare turretAnimX: number;
    declare turretAnimY: number;
    declare turretAnimZAdjust: number;
    declare isChargeTurret: boolean;
    declare overpowerable: boolean;
    declare freeUnit: string;
    declare primary?: string;
    declare secondary?: string;
    declare elitePrimary?: string;
    declare eliteSecondary?: string;
    declare weaponCount: number;
    declare isGattling: boolean;
    declare weaponStages: number;
    declare weaponStage: number[];
    declare eliteStage: number[];
    declare rateUp: number;
    declare rateDown: number;
    declare deathWeapon?: string;
    declare deathWeaponDamageModifier: number;
    declare occupyWeapon?: string;
    declare eliteOccupyWeapon?: string;
    declare veteranAbilities: Set<VeteranAbility>;
    declare eliteAbilities: Set<VeteranAbility>;
    declare selfHealing: boolean;
    declare wall: boolean;
    declare gate: boolean;
    // [BuildingType] GateCloseDelay, in minutes (BuildingTypeClass+0xE28, a
    // double; the ctor writes 0.0, c:79129-79130). Mission_Open 0x44E440 arms
    // the gate timer with RoundToInt(GateCloseDelay x 900) ticks
    // (c:66661, 66689, 66704). SPEC-GATE-6.
    declare gateCloseDelay: number;
    declare armor: ArmorType;
    declare strength: number;
    declare immune: boolean;
    declare immuneToRadiation: boolean;
    declare immuneToPsionics: boolean;
    declare berserkFriendly: boolean;
    declare immuneToPsionicWeapons: boolean;
    declare immuneToPoison: boolean;
    declare typeImmune: boolean;
    declare warpable: boolean;
    declare isTilter: boolean;
    declare walkRate: number;
    declare idleRate: number;
    declare noSpawnAlt: boolean;
    declare crusher: boolean;
    declare omniCrusher: boolean;
    declare omniCrushResistant: boolean;
    declare tiltsWhenCrushes: boolean;
    declare autoCrush: boolean;
    declare deployedCrushable: boolean;
    declare consideredAircraft: boolean;
    declare crashable: boolean;
    declare landable: boolean;
    declare airportBound: boolean;
    declare balloonHover: boolean;
    /** `JumpJet=`, retail TechnoTypeClass+0xD94 (the ReadBool at 0x7151EC stores there, byte-checked at 0x715200). */
    declare jumpJet: boolean;
    declare hoverAttack: boolean;
    declare omniFire: boolean;
    declare fighter: boolean;
    /** AircraftTypeClass+0xE0B: the plane never throttles down over its destination. */
    declare flyBy: boolean;
    declare flightLevel?: number;
    declare locomotor: LocomotorType;
    declare speedType?: SpeedType;
    declare speed: number;
    declare movementZone: MovementZone;
    declare fearless: boolean;
    declare deployer: boolean;
    // Retail YR TechnoTypeClass+0x8FA, a byte of its own next to Deployer
    // (+0x8F9): [SCHP] carries IsSimpleDeployer=yes with no Deployer key at
    // all. TechnoClass::Mission_Guard @0x6F4A30 ORs the two to decide whether
    // a unit can deploy at all, but they stay separate flags here too, since
    // only IsSimpleDeployer switches the rendered voxel to UnloadingClass.
    declare isSimpleDeployer: boolean;
    // Retail YR TechnoTypeClass+0x8FB: a simple deployer that must be over
    // land (not a bridge or shore tile) to deploy, e.g. the Siege Chopper.
    declare deployToLand: boolean;
    // Retail YR TechnoTypeClass string: the animation played while a simple
    // deployer transitions between its flying and deployed states.
    declare deployingAnim: string;
    declare deployFire: boolean;
    declare deployFireWeapon: number;
    declare openTransportWeapon: number;
    declare undeployDelay: number;
    declare fraidycat: boolean;
    declare isHuman: boolean;
    declare organic: boolean;
    declare occupier: boolean;
    declare vehicleThief: boolean;
    declare isTemple: boolean;
    declare isPlug: boolean;
    declare hoverPad: boolean;
    declare engineer: boolean;
    declare ivan: boolean;
    declare civilian: boolean;
    declare agent: boolean;
    declare infiltrate: boolean;
    declare stupidHunt: boolean;
    declare threatPosed: number;
    declare specialThreatValue: number;
    declare threatCoefficients: ThreatCoefficients;
    declare canPassiveAquire: boolean;
    declare canRetaliate: boolean;
    declare preventAttackMove: boolean;
    declare opportunityFire: boolean;
    declare distributedFire: boolean;
    declare radialFireSegments: number;
    declare attackCursorOnFriendlies: boolean;
    declare bombable: boolean;
    declare bombSight: number;
    declare trainable: boolean;
    declare crewed: boolean;
    declare parasiteable: boolean;
    declare suppressionThreshold: number;
    declare reselectIfLimboed: boolean;
    declare rejoinTeamIfLimboed: boolean;
    declare weight: number;
    declare accelerates: boolean;
    declare accelerationFactor: number;
    declare deaccelerationFactor: number;
    declare slowdownDistance: number;
    declare speedByte: number;
    declare teleporter: boolean;
    declare canDisguise: boolean;
    declare disguiseWhenStill: boolean;
    declare permaDisguise: boolean;
    declare detectDisguise: boolean;
    declare detectDisguiseRange: number;
    declare cloakable: boolean;
    declare cloakingSpeed: number;
    declare sensors: boolean;
    declare sensorArray: boolean;
    declare sensorsSight: number;
    declare cloakRadiusInCells: number;
    declare burstDelay: (number | undefined)[];
    declare vhpScan: VhpScan;
    declare pipScale: PipScale;
    declare pipWrap: number;
    declare pipsDrawForAll: boolean;
    declare pip: PipColor;
    declare occupyPip: PipIndex;
    declare passengers: number;
    declare gunner: boolean;
    declare openTopped: boolean;
    declare ammo: number;
    declare initialAmmo: number;
    declare manualReload: boolean;
    declare storage: number;
    declare spawned: boolean;
    declare spawns: string;
    declare airstrikeTeam: number;
    declare eliteAirstrikeTeam: number;
    declare airstrikeTeamType: string;
    declare eliteAirstrikeTeamType: string;
    declare airstrikeRechargeTime: number;
    declare eliteAirstrikeRechargeTime: number;
    declare spawnsNumber: number;
    declare spawnRegenRate: number;
    declare spawnReloadRate: number;
    declare missileSpawn: boolean;
    declare size: number;
    declare sizeLimit: number;
    declare sight: number;
    declare spySat: boolean;
    declare gapGenerator: boolean;
    declare gapRadiusInCells: number;
    declare psychicDetectionRadius: number;
    declare hasRadialIndicator: boolean;
    declare harvester: boolean;
    declare unloadingClass: string;
    declare dock: string[];
    declare radar: boolean;
    declare radarInvisible: boolean;
    declare revealToAll: boolean;
    declare selectable: boolean;
    declare isSelectableCombatant: boolean;
    declare invisibleInGame: boolean;
    declare moveToShroud: boolean;
    declare leadershipRating: number;
    declare unnatural: boolean;
    declare natural: boolean;
    declare closeRange: boolean;
    declare buildTimeMultiplier: number;
    declare leptonMindControlOffset: number;
    declare mindControlRingOffset: number;
    declare allowedToStartInMultiplayer: boolean;
    declare rot: number;
    declare jumpjetAccel: number;
    declare jumpjetClimb: number;
    declare jumpjetCrash: number;
    declare jumpjetDeviation: number;
    declare jumpjetHeight: number;
    declare jumpjetNoWobbles: boolean;
    declare jumpjetSpeed: number;
    declare jumpjetTurnRate: number;
    declare jumpjetWobbles: number;
    declare pitchSpeed: number;
    declare pitchAngle: number;
    declare damageParticleSystems: string[];
    declare damageSmokeOffset: Vector3;
    declare minDebris: number;
    declare maxDebris: number;
    declare debrisTypes: string[];
    declare debrisAnims: string[];
    declare isLightpost: boolean;
    declare lightVisibility: number;
    declare lightIntensity: number;
    declare lightRedTint: number;
    declare lightGreenTint: number;
    declare lightBlueTint: number;
    declare ambientSound?: string;
    declare createSound?: string;
    declare mindClearedSound?: string;
    declare activateSound?: string;
    declare deactivateSound?: string;
    declare deploySound?: string;
    declare undeploySound?: string;
    declare voiceSelect?: string;
    declare voiceSelectEnslaved?: string;
    /** TechnoTypeClass VoiceSelectDeactivated (Type+0x44C): VoiceSelect 0x708EB0 plays it for an offline unit, after the enslaved check. */
    declare voiceSelectDeactivated?: string;
    /** TechnoTypeClass VoiceDeploy (Type+0x590): VoiceDeploy 0x708E00, from ClickedMission 0x6FFBE0 on a deploy order. */
    declare voiceDeploy?: string;
    declare voiceHarvest?: string;
    declare voiceMove?: string;
    declare voiceAttack?: string;
    declare voicePrimaryWeaponAttack?: string;
    declare voicePrimaryEliteWeaponAttack?: string;
    declare voiceSecondaryWeaponAttack?: string;
    declare voiceSecondaryEliteWeaponAttack?: string;
    declare voiceFeedback: string[];
    declare voiceSpecialAttack?: string;
    declare voiceEnter?: string;
    declare voiceCapture?: string;
    declare voiceCrashing?: string;
    declare crashingSound?: string;
    declare impactLandSound?: string;
    declare auxSound1?: string;
    declare auxSound2?: string;
    declare dieSound?: string;
    declare moveSound?: string;
    declare enterWaterSound?: string;
    declare leaveWaterSound?: string;
    declare turretRotateSound?: string;
    declare workingSound?: string;
    declare notWorkingSound?: string;
    declare chronoInSound?: string;
    declare chronoOutSound?: string;
    declare enterTransportSound?: string;
    declare leaveTransportSound?: string;
    constructor(e: any, t: any, i: any, r: any) {
        super(e, t, i, r);
    }
    parse(): void {
        super.parse();
        this.owner = this.ini.getArray("Owner");
        const aiBasePlanningValue = this.ini.getNumber("AIBasePlanningSide");
        this.planningSideRaw = this.ini.getNumber("AIBasePlanningSide", -1);
        this.aiBuildThis = this.ini.getBool("AIBuildThis");
        this.protectWithWall = this.ini.getBool("ProtectWithWall");
        this.wantsExtraSpace = this.ini.getBool("WantsExtraSpace");
        this.aiBasePlanningSide = (-1 !== aiBasePlanningValue && void 0 !== SideType[aiBasePlanningValue]) ? aiBasePlanningValue : void 0;
        this.requiredHouses = this.ini.getArray("RequiredHouses");
        this.forbiddenHouses = this.ini.getArray("ForbiddenHouses");
        this.requiresStolenAlliedTech = this.ini.getBool("RequiresStolenAlliedTech");
        this.requiresStolenSovietTech = this.ini.getBool("RequiresStolenSovietTech");
        this.requiresStolenThirdTech = this.ini.getBool("RequiresStolenThirdTech");
        this.techLevel = this.ini.getNumber("TechLevel", -1);
        this.cost = this.ini.getNumber("Cost");
        this.factoryPlant = this.ini.getBool("FactoryPlant");
        this.infantryCostBonus = X87Chop.toFloat32(this.ini.getDouble("InfantryCostBonus", Math.fround(1)));
        this.unitsCostBonus = X87Chop.toFloat32(this.ini.getDouble("UnitsCostBonus", Math.fround(1)));
        this.aircraftCostBonus = X87Chop.toFloat32(this.ini.getDouble("AircraftCostBonus", Math.fround(1)));
        this.buildingsCostBonus = X87Chop.toFloat32(this.ini.getDouble("BuildingsCostBonus", Math.fround(1)));
        this.defensesCostBonus = X87Chop.toFloat32(this.ini.getDouble("DefensesCostBonus", Math.fround(1)));
        this.points = this.ini.getNumber("Points");
        this.power = this.ini.getNumber("Power");
        this.powered = this.ini.getBool("Powered");
        this.poweredSpecial = this.ini.getBool("PoweredSpecial");
        // Retail YR: [ROBO] PoweredUnit=yes, [GAROBO] PowersUnit=ROBO.
        this.poweredUnit = this.ini.getBool("PoweredUnit");
        this.powersUnit = this.ini.getString("PowersUnit") || undefined;
        this.prerequisite = this.ini.getArray("Prerequisite");
        this.prerequisiteOverride = this.ini.getArray("PrerequisiteOverride");
        this.secretLab = this.ini.getBool("SecretLab");
        this.soylent = this.ini.getNumber("Soylent");
        this.crateGoodie = this.ini.getBool("CrateGoodie");
        this.buildCat = this.ini.getEnum("BuildCat", BuildCat, BuildCat.Combat);
        this.adjacent = this.ini.getNumber("Adjacent", 1);
        this.baseNormal = this.ini.getBool("BaseNormal", true);
        this.buildLimit = this.ini.getNumber("BuildLimit", Number.POSITIVE_INFINITY);
        this.airRangeBonus = this.ini.getDouble("AirRangeBonus");
        this.guardRange = this.ini.getDouble("GuardRange");
        this.defaultToGuardArea = this.ini.getBool("DefaultToGuardArea");
        this.eligibileForAllyBuilding = this.ini.getBool("EligibileForAllyBuilding");
        // -1 = the key is absent, as BuildingTypeClass seeds it in retail: the whole
        // foundation is impassable. An explicit 0 leaves it fully passable.
        this.numberImpassableRows = this.ini.getNumber("NumberImpassableRows", -1);
        this.bridgeRepairHut = this.ini.getBool("BridgeRepairHut");
        this.constructionYard = this.ini.getBool("ConstructionYard");
        this.refinery = this.ini.getBool("Refinery");
        this.drainable = this.ini.getBool("Drainable");
        this.resourceDestination = this.ini.getBool("ResourceDestination");
        this.resourceGatherer = this.ini.getBool("ResourceGatherer");
        this.unitRepair = this.ini.getBool("UnitRepair");
        this.unitReload = this.ini.getBool("UnitReload");
        this.unitSell = this.ini.getBool("UnitSell");
        this.toProtect = this.ini.getBool("ToProtect");
        this.antiAirValue = this.ini.getNumber("AntiAirValue");
        this.antiArmorValue = this.ini.getNumber("AntiArmorValue");
        this.antiInfantryValue = this.ini.getNumber("AntiInfantryValue");
        this.isBaseDefense = this.ini.getBool("IsBaseDefense");
        this.superWeapon = this.parseWeaponName(this.ini.getString("SuperWeapon"));
        this.chargedAnimTime = X87Chop.toFloat32(this.ini.getDouble("ChargedAnimTime"));
        const naval = this.ini.getBool("Naval");
        this.naval = naval;
        this.underwater = this.ini.getBool("Underwater");
        this.waterBound = this.ini.getBool("WaterBound");
        this.orePurifier = this.ini.getBool("OrePurifier");
        this.cloning = this.ini.getBool("Cloning");
        this.grinding = this.ini.getBool("Grinding");
        this.nukeSilo = this.ini.getBool("NukeSilo");
        this.repairable = this.ini.getBool("Repairable", this.type === ObjectType.Building);
        this.clickRepairable = this.ini.getBool("ClickRepairable", this.type === ObjectType.Building);
        this.unsellable = this.ini.getBool("Unsellable", this.type !== ObjectType.Building && this.generalRules.unitsUnsellable);
        this.returnable = this.ini.getBool("Returnable", this.generalRules.returnStructures);
        // The three *Barracks flags are exit-door tags, not a pairing key: their
        // only gameplay read in retail is BuildingClass::ValidateFoundation
        // @0x44EFB0, which applies ExitCoord on the foundation cell the flag
        // names ((x+1,y+2) GDI, (x+2,y+2) NOD, (x+2,y+1) Yuri). Nothing ties a
        // barracks to a Cloning building - see FactoryTrait for the pairing.
        this.gdiBarracks = this.ini.getBool("GDIBarracks");
        this.nodBarracks = this.ini.getBool("NODBarracks");
        this.yuriBarracks = this.ini.getBool("YuriBarracks");
        // ExitCoord is an ini (x, y, z) lepton offset; stored in world order
        // (x, elevation, y) like DamageSmokeOffset below.
        const exitCoordArray = this.ini.getNumberArray("ExitCoord", undefined, [0, 0, 0]);
        this.exitCoord = new Vector3(exitCoordArray[0], exitCoordArray[2] / Math.SQRT2, exitCoordArray[1]);
        this.numberOfDocks = this.ini.getNumber("NumberOfDocks");
        if (this.unitRepair && !this.numberOfDocks) {
            this.numberOfDocks = 1;
        }
        this.factory = this.ini.getEnum("Factory", FactoryType, FactoryType.None);
        if (this.factory === FactoryType.UnitType && naval) {
            this.factory = FactoryType.NavalUnitType;
        }
        this.weaponsFactory = this.ini.getBool("WeaponsFactory");
        this.helipad = this.ini.getBool("Helipad");
        this.hospital = this.ini.getBool("Hospital");
        this.armory = this.ini.getBool("Armory");
        this.weeder = this.ini.getBool("Weeder");
        this.infantryGainSelfHeal = this.ini.getNumber("InfantryGainSelfHeal");
        this.unitsGainSelfHeal = this.ini.getNumber("UnitsGainSelfHeal");
        this.targetLaser = this.ini.getBool("TargetLaser");
        this.landTargeting = this.ini.getEnumNumeric("LandTargeting", LandTargeting, LandTargeting.LandOk);
        this.navalTargeting = this.ini.getEnumNumeric("NavalTargeting", NavalTargeting, NavalTargeting.UnderwaterNever);
        this.tooBigToFitUnderBridge = this.ini.getBool("TooBigToFitUnderBridge", this.type === ObjectType.Building);
        this.bunker = this.ini.getBool("Bunker");
        this.bib = this.ini.getBool("Bib");
        this.canBeOccupied = this.ini.getBool("CanBeOccupied");
        // Retail BuildingTypeClass ctor leaves CanOccupyFire at 0
        // (gamemd.exe.asm:161764) and reads the key over it, so a garrisonable
        // that never declares it - [CALA05] in stock rules - cannot occupy-fire.
        this.canOccupyFire = this.ini.getBool("CanOccupyFire");
        this.maxNumberOccupants = this.ini.getNumber("MaxNumberOccupants");
        // Absorption (the Bio Reactor's battery), a mechanism of its own and not
        // garrisoning: retail's TechnoClass::IsAbsorbAllowed @0x4598A0 answers off
        // these two flags alone, the entrant becomes a plain limboed passenger
        // (InfantryClass::Mission_Enter @0x519630 opens no radio link), and
        // BuildingClass::GetPowerOutput @0x44E7B0 pays ExtraPower per passenger.
        // Capacity and the per-entrant size cap are the transport keys Passengers
        // and SizeLimit, read for every techno type further down.
        this.infantryAbsorb = this.ini.getBool("InfantryAbsorb");
        this.unitAbsorb = this.ini.getBool("UnitAbsorb");
        this.extraPower = this.ini.getNumber("ExtraPower");
        this.leaveRubble = this.ini.getBool("LeaveRubble");
        this.undeploysInto = this.ini.getString("UndeploysInto");
        this.deploysInto = this.ini.getString("DeploysInto");
        this.deployTime = this.ini.getDouble("DeployTime");
        this.capturable = this.ini.getBool("Capturable");
        this.spyable = this.ini.getBool("Spyable");
        this.needsEngineer = this.ini.getBool("NeedsEngineer");
        this.c4 = this.ini.getBool("C4");
        this.canC4 = this.ini.getBool("CanC4", true);
        this.eligibleForDelayKill = this.ini.getBool("EligibleForDelayKill");
        this.produceCashStartup = this.ini.getNumber("ProduceCashStartup");
        this.produceCashAmount = this.ini.getNumber("ProduceCashAmount");
        this.produceCashDelay = this.ini.getNumber("ProduceCashDelay");
        this.explosion = this.ini.getArray("Explosion");
        this.explodes = this.ini.getBool("Explodes");
        this.ifvMode = this.ini.getNumber("IFVMode");
        this.turretIndexesByIfvMode = this.parseTurretIndexes();
        this.bunkerable = this.ini.getBool("Bunkerable", this.type === ObjectType.Vehicle);
        this.turret = this.ini.getBool("Turret");
        this.turretSpins = this.ini.getBool("TurretSpins");
        this.turretRecoil = this.ini.getBool("TurretRecoil");
        this.turretTravel = this.ini.getNumber("TurretTravel", 2);
        this.turretCompressFrames = this.ini.getNumber("TurretCompressFrames", 1);
        this.turretHoldFrames = this.ini.getNumber("TurretHoldFrames", 1);
        this.turretRecoverFrames = this.ini.getNumber("TurretRecoverFrames", 1);
        this.barrelTravel = this.ini.getNumber("BarrelTravel", 2);
        this.barrelCompressFrames = this.ini.getNumber("BarrelCompressFrames", 1);
        this.barrelHoldFrames = this.ini.getNumber("BarrelHoldFrames", 1);
        this.barrelRecoverFrames = this.ini.getNumber("BarrelRecoverFrames", 1);
        this.turretCount = this.ini.getNumber("TurretCount", this.turret ? 1 : 0);
        this.turretAnim = this.ini.getString("TurretAnim");
        this.turretAnimIsVoxel = this.ini.getBool("TurretAnimIsVoxel");
        this.turretAnimX = this.ini.getNumber("TurretAnimX");
        this.turretAnimY = this.ini.getNumber("TurretAnimY");
        this.turretAnimZAdjust = this.ini.getNumber("TurretAnimZAdjust");
        this.isChargeTurret = this.ini.getBool("IsChargeTurret");
        this.overpowerable = this.ini.getBool("Overpowerable");
        this.freeUnit = this.ini.getString("FreeUnit");
        this.primary = this.parseWeaponName(this.ini.getString("Primary"));
        this.secondary = this.parseWeaponName(this.ini.getString("Secondary"));
        this.elitePrimary = this.parseWeaponName(this.ini.getString("ElitePrimary"));
        this.eliteSecondary = this.parseWeaponName(this.ini.getString("EliteSecondary"));
        this.weaponCount = this.ini.getNumber("WeaponCount");
        // Gattling weapons (YTNK, YAGGUN): WeaponCount slots split into
        // WeaponStages pairs — odd slots anti-ground, even slots anti-air —
        // escalating while firing (RateUp/frame) and spinning down when idle.
        this.isGattling = this.ini.getBool("IsGattling");
        this.weaponStages = this.ini.getNumber("WeaponStages", 1);
        this.rateUp = this.ini.getNumber("RateUp", 1);
        this.rateDown = this.ini.getNumber("RateDown", 50);
        // Stage<n>/EliteStage<n> are the firing-timer thresholds the stage
        // machine steps on, and Stage<WeaponStages> doubles as the timer's
        // ceiling. Retail reads them into a zero-initialised int[6] and only
        // for a gattling, so a missing key is 0 (which reads as "this stage is
        // already reached") — every stock gattling declares the full set.
        this.weaponStage = [];
        this.eliteStage = [];
        if (this.isGattling) {
            for (let n = 1; n <= Math.max(1, this.weaponStages); n++) {
                this.weaponStage.push(this.ini.getNumber("Stage" + n));
                this.eliteStage.push(this.ini.getNumber("EliteStage" + n));
            }
        }
        this.deathWeapon = this.parseWeaponName(this.ini.getString("DeathWeapon"));
        this.deathWeaponDamageModifier = X87Chop.toFloat32(this.ini.getDouble("DeathWeaponDamageModifier", Math.fround(1)));
        this.occupyWeapon = this.parseWeaponName(this.ini.getString("OccupyWeapon"));
        this.eliteOccupyWeapon = this.parseWeaponName(this.ini.getString("EliteOccupyWeapon"));
        this.veteranAbilities = new Set(this.ini.getEnumArray("VeteranAbilities", VeteranAbility));
        this.eliteAbilities = new Set([
            ...this.veteranAbilities,
            ...this.ini.getEnumArray("EliteAbilities", VeteranAbility)
        ]);
        this.selfHealing = this.ini.getBool("SelfHealing");
        this.wall = this.ini.getBool("Wall");
        this.gate = this.ini.getBool("Gate");
        this.gateCloseDelay = this.ini.getDouble("GateCloseDelay");
        this.armor = this.ini.getEnum("Armor", ArmorType, ArmorType.None, true);
        this.strength = Math.floor(this.ini.getNumber("Strength"));
        this.immune = this.ini.getBool("Immune");
        this.immuneToRadiation = this.ini.getBool("ImmuneToRadiation");
        // Two adjacent bytes, two unrelated immunities, both defaulted per type
        // class by BuildingTypeClass::ConstructFull 0x45E4AC
        // (`mov byte ptr [esi+0D35h], 1` / `[esi+0D36h], 1`): yes for buildings,
        // no for infantry, vehicles and aircraft. ImmuneToPsionics (+0xD35)
        // blocks mind control, a Psychedelic warhead and the Psychic Dominator;
        // ImmuneToPsionicWeapons (+0xD36) has exactly one read site and blocks
        // the damage of a PsychicDamage warhead. [BORIS] carries
        // ImmuneToPsionics=yes with ImmuneToPsionicWeapons=no - uncontrollable,
        // but the psi-wave still hurts him - which is why they cannot be one key.
        const psionicDefault = this.type === ObjectType.Building;
        this.immuneToPsionics = this.ini.getBool("ImmuneToPsionics", psionicDefault);
        this.immuneToPsionicWeapons = this.ini.getBool("ImmuneToPsionicWeapons", psionicDefault);
        // TechnoTypeClass+0x690, read by one site only: GetFireError 0x6FC0B0
        // refuses a berserk shooter's shot at a techno of this type (stock:
        // [CAOS] only, so a gassed unit never fires on a Chaos Drone).
        this.berserkFriendly = this.ini.getBool("BerserkFriendly");
        // The same per-damage-type shape as its neighbours ImmuneToRadiation
        // (+0xD37) and ImmuneToPsionicWeapons: a Poison=yes warhead deals 0.
        this.immuneToPoison = this.ini.getBool("ImmuneToPoison");
        this.typeImmune = this.ini.getBool("TypeImmune");
        this.warpable = this.ini.getBool("Warpable", true);
        this.isTilter = this.ini.getBool("IsTilter", true);
        this.walkRate = this.ini.getNumber("WalkRate", 1);
        this.idleRate = this.ini.getNumber("IdleRate", 0);
        this.noSpawnAlt = this.ini.getBool("NoSpawnAlt");
        this.crusher = this.ini.getBool("Crusher");
        // The crush matrix, read from the type's own section as retail does
        // (TechnoTypeClass +0xD29/+0xD2A/+0xD2B, InfantryTypeClass +0xEC9).
        // OmniCrusher opens the wider branch of ObjectClass::IsCrushable
        // (0x5F6CD0), OmniCrushResistant vetoes it, TiltsWhenCrushes gates the
        // rocking on the wall path and defaults to yes, and DeployedCrushable
        // (infantry only, default yes) suppresses the ordinary Crushable branch
        // while the infantry is deployed.
        this.omniCrusher = this.ini.getBool("OmniCrusher");
        this.omniCrushResistant = this.ini.getBool("OmniCrushResistant");
        this.tiltsWhenCrushes = this.ini.getBool("TiltsWhenCrushes", true);
        // TechnoTypeClass+0xD2D, `AutoCrush`, default no; stock yes on [CMIN] and
        // [HARV] only. UnitClass::ShouldCrashIt (0x7438F0) reads it for a human
        // house only, a branch its one caller never reaches.
        this.autoCrush = this.ini.getBool("AutoCrush");
        this.deployedCrushable = this.ini.getBool("DeployedCrushable", true);
        this.consideredAircraft = this.ini.getBool("ConsideredAircraft");
        this.crashable = this.ini.getBool("Crashable");
        const landable = this.ini.getBool("Landable");
        this.landable = landable;
        this.airportBound = this.ini.getBool("AirportBound");
        this.balloonHover = this.ini.getBool("BalloonHover");
        this.jumpJet = this.ini.getBool("JumpJet");
        this.hoverAttack = this.ini.getBool("HoverAttack");
        this.omniFire = this.ini.getBool("OmniFire");
        this.fighter = this.ini.getBool("Fighter");
        this.flyBy = this.ini.getBool("FlyBy");
        this.flightLevel = this.ini.getNumber("FlightLevel") || void 0;
        // ceiling: MovementRestrictedTo= is not read (spec locomotors SPEC-LOCO-28).
        // Retail reads it for unit types only (UnitTypeClass+0xDFC, cell check
        // 0x73F0A0); the stock users HYD and SQD are SpeedType=Float, so stock play
        // is identical. A mod that needs it: parse the land type here and refuse
        // other cells in the Drive/Ship passability check.
        const locomotorString = this.ini.getString("Locomotor");
        let defaultLocomotor = this.type === ObjectType.Building ? LocomotorType.Statue : LocomotorType.Chrono;
        if (locomotorString) {
            const locomotorType = (LocomotorType as any).locomotorTypesByClsId?.get(locomotorString);
            if (locomotorType) {
                this.locomotor = locomotorType;
            }
            else {
                console.warn(`Object rules "${this.name}" has invalid Locomotor "${locomotorString}"`);
                this.locomotor = defaultLocomotor;
            }
        }
        else {
            this.locomotor = defaultLocomotor;
        }
        if (this.locomotor !== LocomotorType.Statue) {
            let defaultSpeed = (LocomotorType as any).defaultSpeedsByLocomotor?.get(this.locomotor);
            if (void 0 === defaultSpeed) {
                if (this.type === ObjectType.Aircraft || this.consideredAircraft) {
                    defaultSpeed = SpeedType.Winged;
                }
                else if (this.type === ObjectType.Vehicle) {
                    defaultSpeed = this.crusher ? SpeedType.Track : SpeedType.Wheel;
                }
                else if (this.type === ObjectType.Infantry) {
                    defaultSpeed = SpeedType.Foot;
                }
            }
            this.speedType = this.ini.getEnum("SpeedType", SpeedType, defaultSpeed, true);
        }
        const speedMultiplier = [
            LocomotorType.Ship,
            LocomotorType.Vehicle,
            LocomotorType.Chrono
        ].includes(this.locomotor) ? 65 : 100;
        this.speed = ObjectRules.iniSpeedToLeptonsPerTick(this.ini.getNumber("Speed"), speedMultiplier);
        this.movementZone = this.ini.getEnum("MovementZone", MovementZone, MovementZone.Normal);
        this.fearless = this.ini.getBool("Fearless");
        this.deployer = this.ini.getBool("Deployer");
        this.isSimpleDeployer = this.ini.getBool("IsSimpleDeployer");
        this.deployToLand = this.ini.getBool("DeployToLand");
        this.deployingAnim = this.ini.getString("DeployingAnim");
        this.deployFire = this.ini.getBool("DeployFire");
        this.deployFireWeapon = this.ini.getNumber("DeployFireWeapon", WeaponType.Secondary);
        this.openTransportWeapon = this.ini.getNumber("OpenTransportWeapon", -1);
        // TechnoTypeClass+0x6C4: the constructor writes -1 (`or ebp,-1` ->
        // `mov [esi+6C4h],ebp`, gamemd.exe.asm:1352615), read at asm:1357263-1357271.
        // A value below 0 means no auto-undeploy; ModEnc's default 0 is wrong.
        this.undeployDelay = this.ini.getNumber("UndeployDelay", -1);
        this.fraidycat = this.ini.getBool("Fraidycat", false);
        this.isHuman = !this.ini.getBool("NotHuman");
        // InfantryTypeClass's ctor sets Organic=1 (gamemd.exe.asm:517274), the
        // other type ctors 0; the ini key overrides (asm 1357578-1357586).
        this.organic = this.ini.getBool("Organic", this.type === ObjectType.Infantry);
        this.occupier = this.ini.getBool("Occupier");
        this.vehicleThief = this.ini.getBool("VehicleThief");
        this.isTemple = this.ini.getBool("IsTemple");
        this.isPlug = this.ini.getBool("IsPlug");
        this.hoverPad = this.ini.getBool("HoverPad");
        this.engineer = this.ini.getBool("Engineer");
        this.ivan = this.ini.getBool("Ivan");
        this.civilian = this.ini.getBool("Civilian");
        this.agent = this.ini.getBool("Agent");
        this.infiltrate = this.ini.getBool("Infiltrate");
        this.stupidHunt = this.ini.getBool("StupidHunt");
        this.threatPosed = this.ini.getNumber("ThreatPosed");
        this.specialThreatValue = this.ini.getDouble("SpecialThreatValue");
        // Retail TechnoTypeClass::LoadFromINI @0x712170 (gamemd.exe.asm:1357938-1358093)
        // reads each of the five keys with the [General] *Default value as its
        // default; ThreatCoefficients @0x70CD10 then reads only these fields
        // (TechnoTypeClass+0x2C8..+0x2E8). INIClass::ReadDouble keeps a float32
        // (SPEC-RULES-20, IniSection.getDouble); the *Default values arrive
        // already rounded the same way.
        const threatDefaults = this.generalRules.threat;
        this.threatCoefficients = {
            myEffectiveness: this.ini.getDouble("MyEffectivenessCoefficient", threatDefaults?.myEffectivenessCoefficientDefault ?? 0),
            targetEffectiveness: this.ini.getDouble("TargetEffectivenessCoefficient", threatDefaults?.targetEffectivenessCoefficientDefault ?? 0),
            targetSpecialThreat: this.ini.getDouble("TargetSpecialThreatCoefficient", threatDefaults?.targetSpecialThreatCoefficientDefault ?? 0),
            targetStrength: this.ini.getDouble("TargetStrengthCoefficient", threatDefaults?.targetStrengthCoefficientDefault ?? 0),
            targetDistance: this.ini.getDouble("TargetDistanceCoefficient", threatDefaults?.targetDistanceCoefficientDefault ?? 0),
        };
        this.canPassiveAquire = this.ini.getBool("CanPassiveAquire", true);
        this.canRetaliate = this.ini.getBool("CanRetaliate", true);
        this.preventAttackMove = this.ini.getBool("PreventAttackMove");
        this.opportunityFire = this.ini.getBool("OpportunityFire");
        this.distributedFire = this.ini.getBool("DistributedFire");
        this.radialFireSegments = this.ini.getNumber("RadialFireSegments");
        this.attackCursorOnFriendlies = this.ini.getBool("AttackCursorOnFriendlies");
        this.bombSight = this.ini.getNumber("BombSight");
        this.bombable = this.ini.getBool("Bombable", true);
        this.trainable = this.ini.getBool("Trainable", this.type !== ObjectType.Building);
        this.crewed = this.ini.getBool("Crewed");
        this.parasiteable = this.ini.getBool("Parasiteable", this.type !== ObjectType.Building);
        this.suppressionThreshold = this.ini.getNumber("SuppressionThreshold");
        this.reselectIfLimboed = this.ini.getBool("ReselectIfLimboed");
        this.rejoinTeamIfLimboed = this.ini.getBool("RejoinTeamIfLimboed");
        this.weight = this.ini.getDouble("Weight");
        this.accelerates = this.ini.getBool("Accelerates", true);
        this.accelerationFactor = this.ini.getDouble("AccelerationFactor", 0.03);
        // TechnoTypeClass+0x300 and +0x2F8: the constructor stores 0.002 and 500
        // (asm 1352357-1352359) and the loader reads both with the current
        // value as the default (asm 1354121-1354136). Read by the Drive
        // (0x4B0F20) and Ship (0x6A05F0) speed fraction step, see DriveLocomotor.
        this.deaccelerationFactor = this.ini.getDouble("DeaccelerationFactor", 0.002);
        this.slowdownDistance = Math.trunc(this.ini.getNumber("SlowdownDistance", 500));
        this.speedByte = TechnoRules.iniSpeedToByte(this.ini.getNumber("Speed"));
        this.teleporter = this.ini.getBool("Teleporter");
        this.canDisguise = this.ini.getBool("CanDisguise");
        this.disguiseWhenStill = this.ini.getBool("DisguiseWhenStill");
        this.permaDisguise = this.ini.getBool("PermaDisguise");
        this.detectDisguise = this.ini.getBool("DetectDisguise");
        this.detectDisguiseRange = this.ini.getNumber("DetectDisguiseRange");
        this.cloakable = this.ini.getBool("Cloakable");
        // TechnoTypeClass+0x310, read at 0x71244C with the current value as the
        // default; the TechnoTypeClass constructor stores 7 there (0x710BEC).
        // Frames per cloak stage: retail DLPH/SUB/BSUB 1, SQD 5.
        this.cloakingSpeed = this.ini.getNumber("CloakingSpeed", 7);
        this.sensors = this.ini.getBool("Sensors");
        this.sensorArray = this.ini.getBool("SensorArray");
        this.sensorsSight = this.ini.getNumber("SensorsSight");
        this.cloakRadiusInCells = this.ini.getNumber("CloakRadiusInCells", 20);
        this.burstDelay = this.parseBurstDelay();
        this.vhpScan = this.ini.getEnum("VHPScan", VhpScan, VhpScan.None, true);
        this.pipScale = this.ini.getEnum("PipScale", PipScale, PipScale.None, true);
        this.pipWrap = this.ini.getNumber("PipWrap");
        this.pipsDrawForAll = this.ini.getBool("PipsDrawForAll");
        this.pip = this.ini.getEnum("Pip", PipColor, PipColor.Green, true);
        // InfantryTypeClass ctor 0x5236A0 stores 7 in +0xE00, but the default is looked up
        // in the pip table by position (asm:197395), where slot 7 is PersonWhite: a
        // keyless man shows frame 9. Reader 0x5240F5. ceiling: retail maps an unknown
        // name to 1 (green dot); we keep 9 and warn - only mods can name one.
        const occupyPip = this.ini.getEnum("OccupyPip", PipIndex, PipIndex.PersonWhite, true);
        // A numeric TS enum also carries reverse keys ("9" -> "PersonWhite"); retail looks up
        // names only, so a digit string is an unknown name.
        if (typeof occupyPip === "number") {
            this.occupyPip = occupyPip;
        } else {
            console.warn(`[TechnoRules] OccupyPip "${this.ini.getString("OccupyPip")}" is not a pip name; using PersonWhite`);
            this.occupyPip = PipIndex.PersonWhite;
        }
        this.passengers = this.ini.getNumber("Passengers");
        this.gunner = this.ini.getBool("Gunner");
        this.openTopped = this.ini.getBool("OpenTopped");
        this.ammo = this.ini.getNumber("Ammo", -1);
        this.initialAmmo = this.ini.getNumber("InitialAmmo", -1);
        this.manualReload = this.ini.getBool("ManualReload", this.type === ObjectType.Aircraft);
        this.storage = this.ini.getNumber("Storage");
        this.spawned = this.ini.getBool("Spawned");
        this.spawns = this.ini.getString("Spawns");
        // Retail ObjectTypeClass::LoadExtras (gamemd.exe.asm:1356813-1356878)
        // reads each key with the current field as its default, and the
        // TechnoTypeClass ctor (gamemd.exe.asm:1352567-1352571) zeroes
        // +0x61C..+0x630 - so every Elite* key falls back to its non-elite twin
        // and an undeclared base key is 0, not 2.
        this.airstrikeTeam = this.ini.getNumber("AirstrikeTeam");
        this.eliteAirstrikeTeam = this.ini.getNumber("EliteAirstrikeTeam", this.airstrikeTeam);
        this.airstrikeTeamType = this.ini.getString("AirstrikeTeamType");
        this.eliteAirstrikeTeamType = this.ini.getString("EliteAirstrikeTeamType") || this.airstrikeTeamType;
        this.airstrikeRechargeTime = this.ini.getNumber("AirstrikeRechargeTime");
        this.eliteAirstrikeRechargeTime = this.ini.getNumber("EliteAirstrikeRechargeTime", this.airstrikeRechargeTime);
        this.spawnsNumber = this.ini.getNumber("SpawnsNumber");
        this.spawnRegenRate = this.ini.getNumber("SpawnRegenRate");
        this.spawnReloadRate = this.ini.getNumber("SpawnReloadRate");
        this.missileSpawn = this.ini.getBool("MissileSpawn");
        this.size = this.ini.getDouble("Size", 1);
        this.sizeLimit = this.ini.getDouble("SizeLimit");
        this.sight = Math.min(TechnoRules.MAX_SIGHT, this.needsEngineer ? 6 : this.ini.getNumber("Sight", 1));
        this.spySat = this.ini.getBool("SpySat");
        this.gapGenerator = this.ini.getBool("GapGenerator");
        this.gapRadiusInCells = this.ini.getNumber("GapRadiusInCells");
        this.psychicDetectionRadius = this.ini.getNumber("PsychicDetectionRadius");
        this.hasRadialIndicator = this.ini.getBool("HasRadialIndicator");
        this.harvester = this.ini.getBool("Harvester");
        this.unloadingClass = this.ini.getString("UnloadingClass");
        this.dock = this.ini.getArray("Dock");
        this.radar = this.ini.getBool("Radar");
        this.radarInvisible = this.ini.getBool("RadarInvisible");
        this.revealToAll = this.ini.getBool("RevealToAll");
        this.selectable = !(this.type === ObjectType.Aircraft && !landable) && this.ini.getBool("Selectable", true);
        this.isSelectableCombatant = this.ini.getBool("IsSelectableCombatant");
        this.invisibleInGame = this.ini.getBool("InvisibleInGame");
        this.moveToShroud = this.ini.getBool("MoveToShroud", this.type !== ObjectType.Aircraft);
        this.leadershipRating = this.ini.getNumber("LeadershipRating", 5);
        this.unnatural = this.ini.getBool("Unnatural");
        this.natural = this.ini.getBool("Natural");
        // TechnoTypeClass+0x695, read at 0x714973 in LoadFromINI 0x712170; the
        // constructor writes 0 at 0x71111C. Stock carriers: BRUTE, DNOA, MUMY.
        // Read by the approach (MoveInWeaponRangeTask, FootClass::Approach_Target
        // 0x4D5690).
        this.closeRange = this.ini.getBool("CloseRange");
        // TechnoTypeClass+0x608 is a float32: ReadDouble's "%f" value stored by fstp dword (asm 1356669-1356674).
        this.buildTimeMultiplier = X87Chop.toFloat32(this.ini.getDouble("BuildTimeMultiplier", Math.fround(1)));
        // TechnoTypeClass+0x3DC (default 0x46 at 0x710D28). CaptureManagerClass::
        // DrawLinks @0x472160 adds it to the victim's Z before drawing the link
        // line. The control ring's own offset is the separate key
        // MindControlRingOffset (+0x60C), read below.
        this.leptonMindControlOffset = this.ini.getNumber("LeptonMindControlOffset", 70);
        // TechnoTypeClass+0x60C, ReadInt at asm:1356658-1356664, default 140 leptons
        // (asm:1352559). CaptureUnit adds it to the ring anim's Z for a non-building.
        this.mindControlRingOffset = this.ini.getNumber("MindControlRingOffset", 140);
        this.allowedToStartInMultiplayer = this.ini.getBool("AllowedToStartInMultiplayer", true);
        this.rot = ObjectRules.iniRotToDegsPerTick(this.ini.getNumber("ROT", 0));
        // Retail keys are 'JumpjetAccel' / 'JumpjetTurnRate' (lower-case j; gamemd.exe.asm
        // :1802999, :1803009), read by ObjectTypeClass::LoadExtras (asm :1357616-1357665).
        // The lookup is case-sensitive (SPEC-RULES-17), so the stock JumpJetAccel=/
        // JumpJetTurnRate= lines are never seen. Defaults are the TechnoTypeClass
        // constructor constants (0x710AF0, gamemd.exe.c:647093-647101: TurnRate 4,
        // Speed 14, Climb/Crash 5.0, Height 500, Accel 2.0, Wobbles 0.15, Deviation 40),
        // not [JumpjetControls]. SPEC-RULES-18.
        this.jumpjetAccel = X87Chop.toFloat32(this.ini.getDouble("JumpjetAccel", Math.fround(2)));
        this.jumpjetClimb = X87Chop.toFloat32(this.ini.getDouble("JumpjetClimb", Math.fround(5)));
        this.jumpjetCrash = X87Chop.toFloat32(this.ini.getDouble("JumpjetCrash", Math.fround(5)));
        this.jumpjetDeviation = this.ini.getNumber("JumpjetDeviation", 40);
        this.jumpjetHeight = this.ini.getNumber("JumpjetHeight", 500);
        this.jumpjetNoWobbles = this.ini.getBool("JumpjetNoWobbles");
        this.jumpjetSpeed = this.ini.getNumber("JumpjetSpeed", 14);
        this.jumpjetTurnRate = ObjectRules.iniRotToDegsPerTick(this.ini.getNumber("JumpjetTurnRate", 4));
        this.jumpjetWobbles = X87Chop.toFloat32(this.ini.getDouble("JumpjetWobbles", Math.fround(0.15)));
        this.pitchSpeed = this.ini.getDouble("PitchSpeed", 0.25);
        this.pitchAngle = this.pitchSpeed >= 1 ? 0 : 20;
        this.damageParticleSystems = this.ini.getArray("DamageParticleSystems");
        const damageSmokeOffsetArray = this.ini.getNumberArray("DamageSmokeOffset", undefined, [0, 0, 0]);
        this.damageSmokeOffset = new Vector3(damageSmokeOffsetArray[0], damageSmokeOffsetArray[2] / Math.SQRT2, damageSmokeOffsetArray[1]);
        this.minDebris = this.ini.getNumber("MinDebris");
        this.maxDebris = this.ini.getNumber("MaxDebris");
        this.debrisTypes = this.ini.getArray("DebrisTypes");
        this.debrisAnims = this.ini.getArray("DebrisAnims");
        // Retail semantics: InvisibleInGame (the IN*LAMP/NEGLAMP light posts)
        // means "never draw this building" — it exists only to cast light.
        // The old imageName === "GALITE" check also swallowed the VISIBLE
        // GALITE street lamp, hiding it incorrectly.
        // invisibleInGame is already read in the shared pass above; reuse it.
        this.isLightpost = this.invisibleInGame;
        this.lightVisibility = this.ini.getNumber("LightVisibility", 5000);
        this.lightIntensity = this.ini.getDouble("LightIntensity");
        this.lightRedTint = this.ini.getDouble("LightRedTint", 1);
        this.lightGreenTint = this.ini.getDouble("LightGreenTint", 1);
        this.lightBlueTint = this.ini.getDouble("LightBlueTint", 1);
        this.ambientSound = this.ini.getString("AmbientSound") || undefined;
        this.createSound = this.ini.getString("CreateSound") || undefined;
        this.mindClearedSound = this.ini.getString("MindClearedSound") || undefined;
        this.activateSound = this.ini.getString("ActivateSound") || undefined;
        this.deactivateSound = this.ini.getString("DeactivateSound") || undefined;
        this.deploySound = this.ini.getString("DeploySound") || undefined;
        this.undeploySound = this.ini.getString("UndeploySound") || undefined;
        this.voiceSelect = this.ini.getString("VoiceSelect") || undefined;
        this.voiceSelectEnslaved = this.ini.getString("VoiceSelectEnslaved") || undefined;
        this.voiceSelectDeactivated = this.ini.getString("VoiceSelectDeactivated") || undefined;
        this.voiceDeploy = this.ini.getString("VoiceDeploy") || undefined;
        this.voiceHarvest = this.ini.getString("VoiceHarvest") || undefined;
        this.voiceMove = this.ini.getString("VoiceMove") || undefined;
        this.voiceAttack = this.ini.getString("VoiceAttack") || undefined;
        // TechnoTypeClass::LoadFromINI: +0x580..+0x58C, read only by TechnoClass::VoiceAttack 0x7090A0.
        this.voicePrimaryWeaponAttack = this.ini.getString("VoicePrimaryWeaponAttack") || undefined;
        this.voicePrimaryEliteWeaponAttack = this.ini.getString("VoicePrimaryEliteWeaponAttack") || undefined;
        this.voiceSecondaryWeaponAttack = this.ini.getString("VoiceSecondaryWeaponAttack") || undefined;
        this.voiceSecondaryEliteWeaponAttack = this.ini.getString("VoiceSecondaryEliteWeaponAttack") || undefined;
        this.voiceFeedback = this.ini.getArray("VoiceFeedback");
        this.voiceSpecialAttack = this.ini.getString("VoiceSpecialAttack") || undefined;
        this.voiceEnter = this.ini.getString("VoiceEnter") || undefined;
        this.voiceCapture = this.ini.getString("VoiceCapture") || undefined;
        this.voiceCrashing = this.ini.getString("VoiceCrashing") || undefined;
        this.crashingSound = this.ini.getString("CrashingSound") || undefined;
        this.impactLandSound = this.ini.getString("ImpactLandSound") || undefined;
        this.auxSound1 = this.ini.getString("AuxSound1") || undefined;
        this.auxSound2 = this.ini.getString("AuxSound2") || undefined;
        this.dieSound = this.ini.getString("DieSound") || undefined;
        this.moveSound = this.ini.getString("MoveSound") || undefined;
        this.enterWaterSound = this.ini.getString("EnterWaterSound") || undefined;
        this.leaveWaterSound = this.ini.getString("LeaveWaterSound") || undefined;
        this.turretRotateSound = this.ini.getString("TurretRotateSound") || undefined;
        this.workingSound = this.ini.getString("WorkingSound") || undefined;
        this.notWorkingSound = this.ini.getString("NotWorkingSound") || undefined;
        this.chronoInSound = this.ini.getString("ChronoInSound") || undefined;
        this.chronoOutSound = this.ini.getString("ChronoOutSound") || undefined;
        this.enterTransportSound = this.ini.getString("EnterTransportSound") || undefined;
        this.leaveTransportSound = this.ini.getString("LeaveTransportSound") || undefined;
        // Yuri's slave miner family. The original engine hardcodes most of the
        // behavior off these two keys, so derive the generic flags it never
        // sets in the ini: a slave (Slaved=yes) IS a harvester, and a slave
        // miner (Enslaves=...) IS a refinery with a dock.
        this.enslaves = this.ini.getString("Enslaves") || undefined;
        this.slavesNumber = this.ini.getNumber("SlavesNumber", 5);
        this.slaved = this.ini.getBool("Slaved");
        this.slaveRegenRate = this.ini.getNumber("SlaveRegenRate", 0);
        // Frames a slave rests after paying its master: master type +0xD4C,
        // copied into the slave manager's +0x34 (ProcessSlaves 0x6AF6C0 state 5,
        // gamemd.exe.c:570003-570013). Stock SMIN/YAREFN 25.
        this.slaveReloadRate = this.ini.getNumber("SlaveReloadRate", 0);
        // Frames between an infantry harvester's bales: InfantryTypeClass+0xEB8
        // (read at asm:518513-518520, constructor default 1 at asm:517170),
        // used by InfantryClass::Mission_Harvest 0x522E70. Stock [SLAV] 150.
        this.harvestRate = this.ini.getNumber("HarvestRate", 1);
        if (this.slaved) {
            this.harvester = true;
        }
        if (this.enslaves) {
            this.refinery = true;
            this.resourceDestination = true;
            this.dockUnload = true;
            if (!this.numberOfDocks) {
                this.numberOfDocks = 1;
            }
        }
    }
    private parseWeaponName(weaponName: string | undefined): string | undefined {
        return weaponName && weaponName.toLowerCase() !== "none" ? weaponName : undefined;
    }
    private parseTurretIndexes(): Map<number, number> {
        const turretIndexMap = new Map<number, number>();
        if (this.ini.getBool("Gunner")) {
            this.ini.entries.forEach((value: string, key: string) => {
                const match = key.match(/^(.*)TurretWeapon$/i);
                if (match) {
                    const turretIndexKey = match[1] + "TurretIndex";
                    if (this.ini.has(turretIndexKey)) {
                        turretIndexMap.set(Number(value), this.ini.getNumber(turretIndexKey));
                    }
                }
            });
        }
        return turretIndexMap;
    }
    private parseBurstDelay(): (number | undefined)[] {
        const burstDelays: (number | undefined)[] = [];
        for (let i = 0; i < 4; i++) {
            const key = "BurstDelay" + i;
            burstDelays.push(this.ini.has(key) ? this.ini.getNumber(key) : undefined);
        }
        return burstDelays;
    }
    public hasOwner(house: House): boolean {
        return this.owner.length > 0 && this.owner.indexOf(house.name) !== -1;
    }
    public isAvailableTo(house: House): boolean {
        const hasRequiredHouse = this.requiredHouses.length === 0 ||
            this.requiredHouses.indexOf(house.name) !== -1;
        const isForbidden = this.forbiddenHouses.indexOf(house.name) !== -1;
        return hasRequiredHouse && !isForbidden;
    }
    public getWeaponAtIndex(index: number): string | undefined {
        return this.parseWeaponName(this.ini.getString("Weapon" + (index + 1)));
    }
    public getEliteWeaponAtIndex(index: number): string | undefined {
        return this.parseWeaponName(this.ini.getString("EliteWeapon" + (index + 1)));
    }
}
