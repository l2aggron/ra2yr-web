import { X87Chop } from "@/game/math/X87Chop";
import { RadarRules } from './general/RadarRules';
import { RepairRules } from './general/RepairRules';
import { VeteranRules } from './general/VeteranRules';
import { CrewRules } from './general/CrewRules';
import { PrismRules } from './general/PrismRules';
import { ThreatRules } from './general/ThreatRules';
import { ParadropRules } from './general/ParadropRules';
import { LightningStormRules } from './general/LightningStormRules';
import { MissileRules } from './general/MissileRules';
import { HoverRules } from './general/HoverRules';
import { clamp } from '@/util/math';
export enum PrereqCategory {
    Power = 0,
    Factory = 1,
    Barracks = 2,
    Radar = 3,
    Tech = 4,
    Proc = 5
}
interface IniReader {
    getNumber(key: string, defaultValue?: number): number;
    getString(key: string): string;
    getArray(key: string): string[];
    getNumberArray(key: string): number[];
    getDouble(key: string, defaultValue?: number): number;
    getBool(key: string, defaultValue?: boolean): boolean;
    has(key: string): boolean;
}
const prereqCategoryMap = new Map<PrereqCategory, string>([
    [PrereqCategory.Power, 'PrerequisitePower'],
    [PrereqCategory.Factory, 'PrerequisiteFactory'],
    [PrereqCategory.Barracks, 'PrerequisiteBarracks'],
    [PrereqCategory.Radar, 'PrerequisiteRadar'],
    [PrereqCategory.Tech, 'PrerequisiteTech'],
    [PrereqCategory.Proc, 'PrerequisiteProc']
]);
// The vector data pointers start at Rules int 1126, stride 7 (asm:1074914-1075124).
const ionClasses = [
    'ConYard', 'WarFactory', 'Power', 'TechCenter', 'Engineer', 'Thief', 'Harvester',
    'MCV', 'APC', 'BaseDefense', 'Plug', 'Helipad', 'Temple',
] as const;
export type IonClass = typeof ionClasses[number];

export class GeneralRules {
    public ionValues = new Map<IonClass, number[]>();
    public aiSuperDefenseProbability: number[] = [];
    public aiSuperDefenseFrames = 0;
    public aiSuperDefenseDistance = 0;
    // ceiling: stock rules supply these lists and the switch. Trace constructor defaults for mods.
    public aiHateDelays = [30, 50, 70];
    public multiplayerAICM = [400, 0, 0];
    public aiAlternateProductionCreditCutoff = 1000;
    public aiAutoDeployFrameDelay = [15, 25, 100];
    public teamDelays = [2000, 2500, 3500];
    public totalAITeamCap = [30, 30, 30];
    public minimumAIDefensiveTeams = [1, 1, 1];
    public maximumAIDefensiveTeams = [2, 2, 2];
    public useMinDefenseRule = true;
    public aiTriggerSuccessWeightDelta = 1;
    public aiTriggerFailureWeightDelta = -1;
    public aiTriggerTrackRecordCoefficient = 1;
    public aiMinorSuperReadyPercent = 0.8;
    // ceiling: stock values until the constructor defaults are traced.
    public fillEarliestTeamProbability = [100, 100, 100];
    public baseDefenseDelay = .25;
    public suspendDelay = 2;
    public suspendPriority = 1;
    public placementDelay = 0.05;
    public prereqCategories = new Map<PrereqCategory, string[]>();
    // Retail [General] PrerequisiteProcAlternate: unit types that satisfy a
    // PROC prerequisite without being buildings -- YR lists SMIN, the
    // undeployed Slave Miner.
    public prerequisiteProcAlternate: string[] = [];
    // Retail [General] Secret Lab section: the three candidate pools a Secret
    // Lab draws its bonus from, concatenated into one index space by
    // SecretLab_PickProduction (gamemd.exe @0x68C050).
    public secretInfantry: string[] = [];
    public secretUnits: string[] = [];
    public secretBuildings: string[] = [];
    // [General] AICapture*: the fate tables CaptureManagerClass::DecideUnitFate
    // 0x4723B0 rolls for a unit an AI house captures or gets back
    // (captureFate.ts). Read by INIClass::ReadIntList into Rules+0xE4C Normal,
    // +0xE68 Wounded, +0xE84 LowPower, +0xEA0 LowMoney (gamemd.exe.asm:
    // 1074610-1074676); a missing key leaves an empty table.
    public aiCaptureNormal: number[] = [];
    public aiCaptureWounded: number[] = [];
    public aiCaptureLowPower: number[] = [];
    public aiCaptureLowMoney: number[] = [];
    public aiCaptureLowMoneyMark: number = 0;
    public aiCaptureWoundedMark: number = 0;
    // [General] CampaignMoneyDeltaEasy / CampaignMoneyDeltaHard: added to the start credits of a
    // PlayerControl campaign house at slider 0 / 2 (MapHouses.readMapHouse). Read by ReadInt into
    // Rules+0xDFC / +0xE00, gamemd.exe.asm:1074442-1074457. ReadInt defaults to the field's current
    // value, which the RulesClass ctor sets to 5000 / -5000 (gamemd.exe.asm:1062361-1062362); stock
    // rulesmd.ini:302-303 sets both keys to 0.
    public campaignMoneyDeltaEasy: number = 5000;
    public campaignMoneyDeltaHard: number = -5000;
    // [General] DissolveUnfilledTeamDelay, Rules+0x1190: the frames after which a never-full empty
    // team dissolves outside a campaign (TeamClass::Update 0x6E9140 c:617641, SPEC-TEAM-20). ReadInt
    // (asm:1074306-1074313) over the ctor's 5000 (asm:1062594).
    public dissolveUnfilledTeamDelay: number = 5000;
    public aircraftFogReveal!: number;
    public flightLevel!: number;
    public alliedDisguise!: string;
    public sovietDisguise!: string;
    public thirdDisguise!: string;
    public defaultMirageDisguises!: string[];
    public cloakDelay!: number;
    public cloakingStages!: number;
    public infantryBlinkDisguiseTime!: number;
    public baseUnit!: string[];
    public buildSpeed!: number;
    public buildupTime!: number;
    public wallBuildSpeedCoefficient!: number;
    public multipleFactory!: number;
    public maximumQueuedObjects!: number;
    public lowPowerPenaltyModifier!: number;
    public minLowPowerProductionSpeed!: number;
    public maxLowPowerProductionSpeed!: number;
    public chronoDelay!: number;
    public chronoDistanceFactor!: number;
    public chronoHarvTooFarDistance!: number;
    public chronoMinimumDelay!: number;
    public chronoRangeMinimum!: number;
    public chronoTrigger!: boolean;
    public bridgeVoxelMax!: number;
    public cliffBackImpassability!: number;
    public closeEnough!: number;
    // [General] CloseEnough, Stray, RelaxedStray as retail holds them: INIClass::ReadCoord
    // (asm:197056-197080: ReadDouble, x 256, RoundToInt, which chops) into Rules+0x1718 / +0x171C /
    // +0x1720 (asm:1075368-1075400), over the ctor's 0x280 / 0x200 / 0x200 (asm:1062884-1062886).
    // Leptons. UpdateMembers 0x6EBAD0 reads them (SPEC-TEAM-84..86); `closeEnough` above keeps
    // the cell value for its other readers.
    public closeEnoughLeptons: number = 0x280;
    public stray: number = 0x200;
    /** [General] GuardModeStray, leptons (Rules+0x1724, asm:1075391-1075399). */
    public guardModeStray: number = 0x200;
    public aiSafeDistance = 8; // Rules+0xD74, asm:1062327,1074314-1074321
    public relaxedStray: number = 0x200;
    public maxWaypointPathLength!: number;
    // Retail [General] TrackedUphill / TrackedDownhill / WheeledUphill /
    // WheeledDownhill (Rules+0x768 / +0x770 / +0x778 / +0x780, ReadDouble,
    // gamemd.exe.asm:1073281-1073319): the slope factors of the Drive and Ship
    // speed target, see DriveLocomotor.computeSpeedTarget. Default 1.0.
    public trackedUphill!: number;
    public trackedDownhill!: number;
    public wheeledUphill!: number;
    public wheeledDownhill!: number;
    public engineer!: string;
    public engineerCaptureLevel!: number;
    public technician!: string;
    public harvesterTooFarDistance!: number;
    // Retail [General] HarvesterLoadRate (Rules+0x1520, ReadInt, asm 1075267-1075271):
    // the bale stage rate, 9 steps per bale (UnitClass::ProcessResourceHarvesting
    // 0x73D450). Not in rulesmd.ini; RulesClass ctor default 2 (asm 1062761, 1062827).
    public harvesterLoadRate!: number;
    // Retail [General] HarvesterDumpRate (Rules+0x1528, a double, ReadDouble, asm
    // 1075259-1075263): one ore type is dumped once the dock stage reaches
    // HarvesterDumpRate x 900 (UnitClass::Mission_Unload 0x73D630). Not in
    // rulesmd.ini; ctor default 0.016 (qword 3F90624D:D2F1A9FC, asm 1062829-1062831).
    public harvesterDumpRate!: number;
    // Retail [General] TiberiumShortScan / TiberiumLongScan: the ring counts of
    // the harvester ore scan (FootClass::FindMoveTarget 0x4DD0A0). Retail reads
    // them with ReadCoord into Rules+0x1778 / +0x177C (.text:0067028C-006702C5)
    // and every caller divides by 256, so they are whole cells. Constructor
    // defaults 6 and 32 (.text:00667638 / 00667642).
    public tiberiumShortScan!: number;
    public tiberiumLongScan!: number;
    public slaveMinerShortScan!: number;
    public slaveMinerLongScan!: number;
    public slaveMinerScanCorrection!: number;
    public slaveMinerKickFrameDelay!: number;
    public approachTargetResetMultiplier!: number;
    public slaveMinerSlaveScan!: number;
    public harvesterUnit!: string[];
    public harvestersPerRefinery: number[] = [];
    public aiExtraRefineries: number[] = [];
    public aiPickWallDefensePercent: number[] = [];
    public wallTower = '';
    public baseDefenseCounts: number[][] = [];
    public maximumBuildingPlacementFailures = 3;
    public aiRestrictReplaceTime = 400;
    public aiNavalYardAdjacency = 20;
    public shipyard: string[] = [];
    public aiSlaveMinerNumber: number[] = [];
    public guardAreaTargetingDelay!: number;
    public normalTargetingDelay!: number;
    // Retail [General]ThreatPerOccupant: the threat an occupied building gains
    // per occupant, read into Rules+0xDF4 and multiplied by the occupant count
    // in TechnoClass::GetThreatValue @0x708B40. Hardcoded default 5.
    public threatPerOccupant!: number;
    public revealTriggerRadius!: number;
    public padAircraft!: string[];
    public parachuteMaxFallRate!: number;
    public dropPodWeapon!: string;
    public refundPercent!: number;
    public returnStructures!: boolean;
    public unitsUnsellable!: boolean;
    public purifierBonus!: number;
    // [General] AIVirtualPurifiers, Rules+0x1320 (ReadIntList, asm:1074718),
    // stock 4,2,0: the purifiers a computer house counts on top of its own,
    // indexed by its difficulty index (SPEC-DIFF-7).
    public aiVirtualPurifiers!: number[];
    // [General] DisabledDisguiseDetectionPercent, Rules+0xE10 (ReadIntList,
    // asm:1074478-1074490), stock 15,5,2: a scanner that is not human-controlled
    // accepts a fake-blinking Mirage when Random::Range(0,99) is at most the
    // entry at its house's difficulty index (EvaluateTarget,
    // asm:1312616-1312656). SPEC-DIS-7.
    public disabledDisguiseDetectionPercent!: number[];
    public maximumCheerRate!: number;
    public spyMoneyStealPercent!: number;
    public spyPowerBlackout!: number;
    public shipSinkingWeight!: number;
    // Retail [General] SelfHeal{Infantry,Unit}{Frames,Amount} (Rules+0x30..0x3C,
    // 50/20/75/5): the cadence and the per-building step of the house-wide Tech
    // Hospital / Machine Shop heal. Nothing to do with SelfHealing= -- see
    // HouseSelfHealTrait.
    public selfHealInfantryFrames!: number;
    public selfHealInfantryAmount!: number;
    public selfHealUnitFrames!: number;
    public selfHealUnitAmount!: number;
    public treeStrength!: number;
    // Retail [General] infantry death animations (RulesClass+0x9C..0xB4,
    // rulesmd.ini:555-561). They live in [General], not [AudioVisual], and are
    // selected by the killing warhead's InfDeath= in
    // InfantryClass::ReceiveDamage @0x517FA0. The first four default to the
    // values rulesmd.ini states, so a rules file without the key still draws
    // them - an engine choice: whether RulesClass's constructor seeds them was
    // not read. The three YR additions get no default, so an absent key means
    // "no anim".
    public infantryExplode!: string;
    public flamingInfantry!: string;
    public infantryHeadPop!: string;
    public infantryNuked!: string;
    public infantryVirus!: string;
    public infantryBrute!: string;
    public infantryMutate!: string;
    // Retail [General] AnimToInfantry=BRUTE (RulesClass+0xCE8 Items /
    // +0xCF4 Count): the list an animation's MakeInfantry= indexes into when it
    // finishes (AnimClass::Update @0x423AC0).
    public animToInfantry!: string[];
    // Retail [General] MutateExplosion (RulesClass+0x17C8), stock `yes`: which
    // branch SuperClass::Launch @0x6CD7E7 takes for the Genetic Mutator - a
    // MutateExplosionWarhead blast, or a manual 3x3 sweep with MutateWarhead.
    public mutateExplosion!: boolean;
    // Retail [General] IonBlast=RING1 (RulesClass+0x298): the animation the
    // Genetic Mutator puts on its target cell as it fires. Despite the name it
    // is not the airstrike's.
    public ionBlast!: string;
    // Retail [General] Dominator* keys (PsyDom::Start / PsyDom::Fire): the two
    // animations that pace the strike, the percentage of the first one at
    // which it fires, the warhead and damage of the blast (its own CellSpread
    // and Verses decide the radius and who is hit), and the separate capture
    // radius in cells.
    public dominatorWarhead!: string;
    public dominatorDamage!: number;
    public dominatorCaptureRange!: number;
    public dominatorFirstAnim!: string;
    public dominatorSecondAnim!: string;
    public dominatorFireAtPercentage!: number;
    public crew!: CrewRules;
    public cMisl!: MissileRules;
    public dMisl!: MissileRules;
    public hover!: HoverRules;
    public lightningStorm!: LightningStormRules;
    public paradrop!: ParadropRules;
    public prism!: PrismRules;
    public radar!: RadarRules;
    public repair!: RepairRules;
    public threat!: ThreatRules;
    public v3Rocket!: MissileRules;
    public veteran!: VeteranRules;
    // Retail [General] WindDirection (Rules+0x7AC): the index into the gas
    // particle mover's WindTableX/Y (0x836664 / 0x836684) - see
    // redalert2/src/game/gas/windTable.ts.
    public windDirection!: number;
    public readIni(ini: IniReader): void {
        this.aiAlternateProductionCreditCutoff = ini.getNumber('AIAlternateProductionCreditCutoff', 1000);
        const delays = ini.getNumberArray('AIAutoDeployFrameDelay');
        if (delays.length) this.aiAutoDeployFrameDelay = delays.map(Math.trunc);
        const hate = ini.getNumberArray('AIHateDelays');
        const money = ini.getNumberArray('MultiplayerAICM');
        if (hate.length) this.aiHateDelays = hate.map(Math.trunc);
        if (money.length) this.multiplayerAICM = money;
        for (const key of ['teamDelays', 'totalAITeamCap', 'minimumAIDefensiveTeams', 'maximumAIDefensiveTeams'] as const) {
            const values = ini.getNumberArray(key[0].toUpperCase() + key.slice(1));
            if (values.length) this[key] = values.map(Math.trunc);
        }
        this.useMinDefenseRule = ini.getBool('UseMinDefenseRule', true);
        this.aiTriggerSuccessWeightDelta = ini.getDouble('AITriggerSuccessWeightDelta', 1);
        this.aiTriggerFailureWeightDelta = ini.getDouble('AITriggerFailureWeightDelta', -1);
        this.aiTriggerTrackRecordCoefficient = ini.getDouble('AITriggerTrackRecordCoefficient', 1);
        this.aiMinorSuperReadyPercent = X87Chop.toFloat32(ini.getDouble('AIMinorSuperReadyPercent', Math.fround(0.8)));
        const probability = ini.getNumberArray('FillEarliestTeamProbability');
        if (probability.length) this.fillEarliestTeamProbability = probability.map(Math.trunc);
        this.baseDefenseDelay = ini.getDouble('BaseDefenseDelay', this.baseDefenseDelay);
        this.suspendDelay = ini.getDouble('SuspendDelay', this.suspendDelay);
        this.suspendPriority = ini.getNumber('SuspendPriority', this.suspendPriority);
        this.placementDelay = ini.getDouble('PlacementDelay', this.placementDelay);
        for (const key of ionClasses) {
            this.ionValues.set(key, ini.getNumberArray('AIIonCannon' + key + 'Value').map(Math.trunc));
        }
        this.aiSuperDefenseProbability = ini.getNumberArray('AISuperDefenseProbability').map(Math.trunc);
        this.aiSuperDefenseFrames = ini.getNumber('AISuperDefenseFrames');
        this.aiSuperDefenseDistance = Math.trunc(ini.getDouble('AISuperDefenseDistance') * 256);
        this.aiCaptureNormal = ini.getNumberArray('AICaptureNormal').map(Math.trunc);
        this.aiCaptureWounded = ini.getNumberArray('AICaptureWounded').map(Math.trunc);
        this.aiCaptureLowPower = ini.getNumberArray('AICaptureLowPower').map(Math.trunc);
        this.aiCaptureLowMoney = ini.getNumberArray('AICaptureLowMoney').map(Math.trunc);
        // Rules+0xEBC is an int (ReadInt); +0xEC0 a float32 (ReadDouble, then
        // fstp dword; asm 1074678-1074694). The RulesClass ctor zeroes both
        // (asm 161687-161688), which is the default for a missing key.
        this.aiCaptureLowMoneyMark = Math.trunc(ini.getNumber('AICaptureLowMoneyMark', 0));
        this.aiCaptureWoundedMark = X87Chop.toFloat32(ini.getDouble('AICaptureWoundedMark', Math.fround(0)));
        this.campaignMoneyDeltaEasy = Math.trunc(ini.getNumber('CampaignMoneyDeltaEasy', 5000));
        this.campaignMoneyDeltaHard = Math.trunc(ini.getNumber('CampaignMoneyDeltaHard', -5000));
        this.dissolveUnfilledTeamDelay = Math.trunc(ini.getNumber('DissolveUnfilledTeamDelay', 5000));
        this.aircraftFogReveal = ini.getNumber('AircraftFogReveal');
        this.alliedDisguise = ini.getString('AlliedDisguise');
        this.thirdDisguise = ini.getString('ThirdDisguise');
        this.baseUnit = ini.getArray('BaseUnit');
        this.bridgeVoxelMax = ini.getNumber('BridgeVoxelMax');
        // INIClass::ReadDouble 0x5283D0 (parse block 0x528540) parses with sscanf("%f") and loads the result as a dword, so
        // every key it reads holds the nearest float32 of the ini text, even where the rules field is
        // a double (BuildSpeed, +0x1748). IniSection.getDouble reads it that way (SPEC-RULES-20).
        this.buildSpeed = ini.getDouble('BuildSpeed');
        this.buildupTime = ini.getDouble('BuildupTime');
        this.chronoDelay = ini.getNumber('ChronoDelay');
        this.chronoDistanceFactor = ini.getNumber('ChronoDistanceFactor', 32);
        this.chronoHarvTooFarDistance = ini.getNumber('ChronoHarvTooFarDistance');
        this.chronoMinimumDelay = ini.getNumber('ChronoMinimumDelay');
        this.chronoRangeMinimum = ini.getNumber('ChronoRangeMinimum');
        this.chronoTrigger = ini.getBool('ChronoTrigger', true);
        this.cliffBackImpassability = ini.getNumber('CliffBackImpassability', 2);
        this.cloakDelay = ini.getDouble('CloakDelay');
        // Rules+0x628 (store 0x66F153): the scale of the cloak stage counter.
        // Retail [General] CloakingStages=9.
        this.cloakingStages = ini.getNumber('CloakingStages', 9);
        this.closeEnough = ini.getDouble('CloseEnough');
        this.closeEnoughLeptons = Math.trunc(ini.getDouble('CloseEnough', 2.5) * 256);
        this.stray = Math.trunc(ini.getDouble('Stray', 2) * 256);
        this.aiSafeDistance = Math.trunc(ini.getNumber('AISafeDistance', 8));
        this.relaxedStray = Math.trunc(ini.getDouble('RelaxedStray', 2) * 256);
        this.guardModeStray = Math.trunc(ini.getDouble('GuardModeStray', 2) * 256);
        this.cMisl = new MissileRules('CMisl').readIni(ini);
        this.crew = new CrewRules().readIni(ini);
        this.defaultMirageDisguises = ini.getArray('DefaultMirageDisguises');
        this.dMisl = new MissileRules('DMisl').readIni(ini);
        this.dropPodWeapon = ini.getString('DropPodWeapon');
        this.engineer = ini.getString('Engineer');
        // Rules+0x17F8, default 1.0 (RulesClass ctor, gamemd.exe.asm:1062952).
        this.engineerCaptureLevel = X87Chop.toFloat32(ini.getDouble('EngineerCaptureLevel', Math.fround(1.0)));
        this.flightLevel = ini.getNumber('FlightLevel');
        this.guardAreaTargetingDelay = ini.getNumber('GuardAreaTargetingDelay');
        this.harvesterTooFarDistance = ini.getNumber('HarvesterTooFarDistance');
        this.harvesterLoadRate = Math.trunc(ini.getNumber('HarvesterLoadRate', 2));
        this.harvesterDumpRate = ini.getDouble('HarvesterDumpRate', 0.016);
        // ReadCoord stores value x 256 truncated; the callers' /256 truncates again.
        this.tiberiumShortScan = Math.trunc(Math.trunc(ini.getDouble('TiberiumShortScan', 6) * 256) / 256);
        this.tiberiumLongScan = Math.trunc(Math.trunc(ini.getDouble('TiberiumLongScan', 32) * 256) / 256);
        this.slaveMinerShortScan = ini.getDouble('SlaveMinerShortScan', 8);
        this.slaveMinerLongScan = ini.getDouble('SlaveMinerLongScan', 48);
        this.slaveMinerScanCorrection = ini.getDouble('SlaveMinerScanCorrection', 3);
        this.slaveMinerKickFrameDelay = ini.getNumber('SlaveMinerKickFrameDelay', 150);
        // Rules+0xDF8, in cells.
        this.approachTargetResetMultiplier = ini.getDouble('ApproachTargetResetMultiplier', 1.5);
        // Rules+0x1784, ReadCoord like the Tiberium scans; ProcessSlaves divides
        // by 256 (gamemd.exe.c:569837-569845), so whole cells. Stock 14.
        this.slaveMinerSlaveScan = Math.trunc(Math.trunc(ini.getDouble('SlaveMinerSlaveScan', 14) * 256) / 256);
        this.harvesterUnit = ini.getArray('HarvesterUnit');
        this.harvestersPerRefinery = ini.getNumberArray('HarvestersPerRefinery').map(Math.trunc);
        this.aiExtraRefineries = ini.getNumberArray('AIExtraRefineries').map(Math.trunc);
        this.aiPickWallDefensePercent = ini.getNumberArray('AIPickWallDefensePercent').map(Math.trunc);
        this.wallTower = ini.getString('WallTower');
        this.baseDefenseCounts = ['Allied', 'Soviet', 'Third'].map(side =>
            ini.getNumberArray(side + 'BaseDefenseCounts').map(Math.trunc));
        this.maximumBuildingPlacementFailures = ini.getNumber('MaximumBuildingPlacementFailures', 3);
        this.aiRestrictReplaceTime = ini.getNumber('AIRestrictReplaceTime', 400);
        this.aiNavalYardAdjacency = ini.getNumber('AINavalYardAdjacency', 20);
        this.shipyard = ini.getArray('Shipyard');
        this.aiSlaveMinerNumber = ini.getNumberArray('AISlaveMinerNumber').map(Math.trunc);
        this.hover = new HoverRules().readIni(ini);
        this.infantryBlinkDisguiseTime = ini.getNumber('InfantryBlinkDisguiseTime');
        this.lightningStorm = new LightningStormRules().readIni(ini);
        // Rules+0x578/0x570/0x574 are float32 (ReadDouble, then fstp dword; asm 1072783-1072805).
        // Constructor defaults: +0x570 = 3F000000h (0.5), +0x574 = 3F666666h (float32 0.9),
        // +0x578 = +0x57C = 3F800000h (1.0) (asm:1061777-1061781).
        this.lowPowerPenaltyModifier = X87Chop.toFloat32(ini.getDouble('LowPowerPenaltyModifier', Math.fround(1)));
        this.minLowPowerProductionSpeed = X87Chop.toFloat32(ini.getDouble('MinLowPowerProductionSpeed', Math.fround(0.5)));
        this.maxLowPowerProductionSpeed = X87Chop.toFloat32(ini.getDouble('MaxLowPowerProductionSpeed', Math.fround(0.9)));
        this.maximumCheerRate = ini.getNumber('MaximumCheerRate');
        this.maximumQueuedObjects = ini.getNumber('MaximumQueuedObjects');
        this.maxWaypointPathLength = ini.getNumber('MaxWaypointPathLength');
        // ReadDouble keeps the float32 of the ini text (see BuildSpeed above); the fields are doubles.
        this.trackedUphill = ini.getDouble('TrackedUphill', 1);
        this.trackedDownhill = ini.getDouble('TrackedDownhill', 1);
        this.wheeledUphill = ini.getDouble('WheeledUphill', 1);
        this.wheeledDownhill = ini.getDouble('WheeledDownhill', 1);
        // Rules+0x57C is a float32 (ReadDouble, then fstp dword; asm 1072810-1072813).
        this.multipleFactory = X87Chop.toFloat32(ini.getDouble('MultipleFactory', Math.fround(1)));
        this.normalTargetingDelay = ini.getNumber('NormalTargetingDelay');
        this.padAircraft = ini.getArray('PadAircraft');
        this.parachuteMaxFallRate = ini.getNumber('ParachuteMaxFallRate');
        this.paradrop = new ParadropRules().readIni(ini);
        this.prism = new PrismRules().readIni(ini);
        this.purifierBonus = X87Chop.toFloat32(ini.getDouble('PurifierBonus'));
        this.aiVirtualPurifiers = ini.getNumberArray('AIVirtualPurifiers');
        this.disabledDisguiseDetectionPercent = ini.getNumberArray('DisabledDisguiseDetectionPercent').map(Math.trunc);
        this.radar = new RadarRules().readIni(ini);
        this.refundPercent = clamp(ini.getDouble('RefundPercent'), 0, 1);
        this.repair = new RepairRules().readIni(ini);
        this.returnStructures = ini.getBool('ReturnStructures');
        this.revealTriggerRadius = Math.min(10, ini.getNumber('RevealTriggerRadius'));
        this.shipSinkingWeight = ini.getDouble('ShipSinkingWeight');
        // Retail reads these four as ints, with the RulesClass ctor defaults
        // (0x665650) when the key is absent: frames 1000, amounts 1.
        this.selfHealInfantryFrames = Math.trunc(ini.getNumber('SelfHealInfantryFrames', 1000));
        this.selfHealInfantryAmount = Math.trunc(ini.getNumber('SelfHealInfantryAmount', 1));
        this.selfHealUnitFrames = Math.trunc(ini.getNumber('SelfHealUnitFrames', 1000));
        this.selfHealUnitAmount = Math.trunc(ini.getNumber('SelfHealUnitAmount', 1));
        this.sovietDisguise = ini.getString('SovietDisguise');
        this.spyMoneyStealPercent = X87Chop.toFloat32(ini.getDouble('SpyMoneyStealPercent'));
        this.spyPowerBlackout = ini.getNumber('SpyPowerBlackout');
        this.technician = ini.getString('Technician');
        this.threat = new ThreatRules().readIni(ini);
        this.threatPerOccupant = ini.getNumber('ThreatPerOccupant', 5);
        this.treeStrength = ini.getNumber('TreeStrength');
        this.infantryExplode = ini.getString('InfantryExplode') || 'S_BANG34';
        this.flamingInfantry = ini.getString('FlamingInfantry') || 'FLAMEGUY';
        this.infantryHeadPop = ini.getString('InfantryHeadPop') || 'YURIDIE';
        this.infantryNuked = ini.getString('InfantryNuked') || 'NUKEDIE';
        this.infantryVirus = ini.getString('InfantryVirus');
        this.infantryBrute = ini.getString('InfantryBrute');
        this.infantryMutate = ini.getString('InfantryMutate');
        this.animToInfantry = ini.getArray('AnimToInfantry');
        this.mutateExplosion = ini.getBool('MutateExplosion');
        this.ionBlast = ini.getString('IonBlast');
        this.dominatorWarhead = ini.getString('DominatorWarhead');
        this.dominatorDamage = ini.getNumber('DominatorDamage', 1000);
        this.dominatorCaptureRange = ini.getNumber('DominatorCaptureRange', 1);
        this.dominatorFirstAnim = ini.getString('DominatorFirstAnim');
        this.dominatorSecondAnim = ini.getString('DominatorSecondAnim');
        this.dominatorFireAtPercentage = ini.getNumber('DominatorFireAtPercentage', 20);
        this.unitsUnsellable = ini.getBool('UnitsUnsellable');
        this.v3Rocket = new MissileRules('V3Rocket').readIni(ini);
        this.veteran = new VeteranRules().readIni(ini);
        this.windDirection = ini.getNumber('WindDirection');
        // Rules+0x758 is a double holding ReadDouble's float32 value (asm 1076005-1076009).
        this.wallBuildSpeedCoefficient = ini.getDouble('WallBuildSpeedCoefficient');
        this.readPrereqCategories(ini);
        this.readSecretLabLists(ini);
    }
    private readSecretLabLists(ini: IniReader): void {
        this.secretInfantry = ini.getArray('SecretInfantry');
        this.secretUnits = ini.getArray('SecretUnits');
        this.secretBuildings = ini.getArray('SecretBuildings');
    }
    private readPrereqCategories(ini: IniReader): void {
        for (const [category, key] of prereqCategoryMap) {
            if (!ini.has(key)) {
                throw new Error(`Missing prerequisite category ${key} in [General] section`);
            }
            this.prereqCategories.set(category, ini.getArray(key));
        }
        this.prerequisiteProcAlternate = ini.getArray('PrerequisiteProcAlternate');
    }
    /**
     * Retail repeats this three-way chain on the missile's own AircraftTypeClass
     * at every site that needs a RocketStruct (RocketLocomotionClass::Process
     * @0x6622C0:57-66, Move_To @0x6632E0:9-16, Explode @0x663030:24-45): V3Rocket,
     * then CMisl, and DMisl for everything else. DMisl is the fallback, not an
     * equal third case - an unknown missile type flies on the DMisl numbers.
     */
    public getMissileRules(type: string): MissileRules {
        switch (type) {
            case this.v3Rocket.type:
                return this.v3Rocket;
            case this.cMisl.type:
                return this.cMisl;
            default:
                return this.dMisl;
        }
    }
}
