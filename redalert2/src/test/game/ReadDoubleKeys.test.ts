import { describe, expect, test } from 'bun:test';
// Projectile sits in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { readFileSync } from 'fs';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { X87Chop } from '@/game/math/X87Chop';
import { Projectile } from '@/game/gameobject/Projectile';
import { WeaponType } from '@/game/WeaponType';
import { CombatDamageRules } from '@/game/rules/CombatDamageRules';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { VeteranRules } from '@/game/rules/general/VeteranRules';
import { RepairRules } from '@/game/rules/general/RepairRules';

// Task yr-readdouble-float32-keys (yr-port 5.4y), SPEC-RULES-20.
//
// Every key retail gamemd.exe reads through INIClass::ReadDouble 0x5283D0 (ReSource
// INIClass__ReadDouble_Overwrite, asm:525937), one row per (key, section class). How the list
// was made, over kflow/sources/gamemd-decompile/RA2YR_ReSource/decompile-results/gamemd.exe.asm:
// - 306 `call INIClass__ReadDouble_Overwrite`. The key is the second-to-last push before the call
//   (the last is the section); 15 calls push the key before a helper call, so the key is the
//   nearest `push offset a...` within 12 lines back. `off_825478` is the string "ROF" and
//   `off_820538` the string "Red" (mislabelled as pointers).
// - The section is the `mov reg, ds:off_... ; "Section"` that feeds the last push, else the type
//   the enclosing proc loads (ReSource mislabels: ObjectTypeClass__LoadExtras = TechnoType,
//   BuildingTypeClass__LoadVoxel = BuildingType, Voxel_Section__Draw = WarheadType,
//   RulesClass__readDifficulty = [JumpjetControls], MissionClass "Sleep" = every [<Mission>]).
// - One of the 306 calls is INIClass::ReadCoord (asm:197056): ReadDouble, x 256, RoundToInt. Its
//   22 callers add the "coord" rows below (asm line 197069 for all of them).
// - Duplicate (key, section) pairs fold into one row: EngineerCaptureLevel (read twice) and the
//   seven [<Land>] speed keys (read, then re-read when below 1.0, else 1.0 is loaded).
// The store column is what retail does with the value: "f32" = fstp dword (a float32 field), "f64"
// = fstp qword, "coord" = ReadCoord leptons, "derived" = multiplied, compared or rounded to an int
// first. The file column is our reader for that section; null = we do not read the key.
// Pairs, never a bare key: Damage, Cost, ROF, Range, Size, Acceleration are ints elsewhere.

type Store = 'f32' | 'f64' | 'coord' | 'derived';
type Row = [key: string, section: string, store: Store, asmLine: number, file: string | null,
    extra?: { source?: string; exempt?: string }];

const ROWS: Row[] = [
    ["Damage", "AnimType", "f64", 71749, "game/rules/DebrisRules.ts", { exempt: "VoxelAnimType reads Damage with ReadInt through the same DebrisRules reader" }],
    ["Elasticity", "AnimType", "f64", 71873, "game/rules/DebrisRules.ts"],
    ["MaxXYVel", "AnimType", "f64", 71882, "game/rules/DebrisRules.ts"],
    ["MinZVel", "AnimType", "f64", 71891, "game/rules/DebrisRules.ts"],
    ["InfantryCostBonus", "BuildingType", "f32", 165216, "game/rules/TechnoRules.ts"],
    ["UnitsCostBonus", "BuildingType", "f32", 165224, "game/rules/TechnoRules.ts"],
    ["AircraftCostBonus", "BuildingType", "f32", 165232, "game/rules/TechnoRules.ts"],
    ["BuildingsCostBonus", "BuildingType", "f32", 165240, "game/rules/TechnoRules.ts"],
    ["DefensesCostBonus", "BuildingType", "f32", 165248, "game/rules/TechnoRules.ts"],
    ["ChargedAnimTime", "BuildingType", "f32", 165585, "game/rules/TechnoRules.ts"],
    ["LightIntensity", "BuildingType", "derived", 165668, "game/rules/TechnoRules.ts"],
    ["LightRedTint", "BuildingType", "derived", 165687, "game/rules/TechnoRules.ts"],
    ["LightGreenTint", "BuildingType", "derived", 165706, "game/rules/TechnoRules.ts"],
    ["LightBlueTint", "BuildingType", "derived", 165725, "game/rules/TechnoRules.ts"],
    ["GateCloseDelay", "BuildingType", "f64", 165737, "game/rules/TechnoRules.ts"],
    ["Elasticity", "BulletType", "f64", 181909, "game/rules/ProjectileRules.ts"],
    ["Firepower", "HouseType", "f64", 486924, "game/rules/CountryRules.ts"],
    ["Groundspeed", "HouseType", "f64", 486933, null],
    ["Airspeed", "HouseType", "f64", 486942, null],
    ["Armor", "HouseType", "f64", 486951, null],
    ["ROF", "HouseType", "f64", 486960, "game/rules/CountryRules.ts"],
    ["Cost", "HouseType", "f64", 486969, null],
    ["BuildTime", "HouseType", "f64", 486978, null],
    ["ArmorInfantryMult", "HouseType", "f32", 487014, null],
    ["ArmorUnitsMult", "HouseType", "f32", 487022, null],
    ["ArmorAircraftMult", "HouseType", "f32", 487030, null],
    ["ArmorBuildingsMult", "HouseType", "f32", 487038, null],
    ["ArmorDefensesMult", "HouseType", "f32", 487046, null],
    ["CostInfantryMult", "HouseType", "f32", 487054, null],
    ["CostUnitsMult", "HouseType", "f32", 487062, null],
    ["CostAircraftMult", "HouseType", "f32", 487070, null],
    ["CostBuildingsMult", "HouseType", "f32", 487078, null],
    ["CostDefensesMult", "HouseType", "f32", 487086, null],
    ["SpeedInfantryMult", "HouseType", "f32", 487094, null],
    ["SpeedUnitsMult", "HouseType", "f32", 487102, null],
    ["SpeedAircraftMult", "HouseType", "f32", 487110, null],
    ["BuildTimeInfantryMult", "HouseType", "f32", 487118, null],
    ["BuildTimeUnitsMult", "HouseType", "f32", 487126, null],
    ["BuildTimeAircraftMult", "HouseType", "f32", 487134, null],
    ["BuildTimeBuildingsMult", "HouseType", "f32", 487142, null],
    ["BuildTimeDefensesMult", "HouseType", "f32", 487150, null],
    ["IncomeMult", "HouseType", "f32", 487158, null],
    ["Rate", "Mission", "f64", 754736, "game/rules/MissionControlRules.ts"],
    ["AARate", "Mission", "f64", 754754, "game/rules/MissionControlRules.ts"],
    ["SoundVolume", "Audio", "derived", 881654, null],
    ["VoiceVolume", "Audio", "derived", 881680, null],
    ["ScoreVolume", "Audio", "derived", 881711, null],
    ["Slowdown", "ParticleSystemType", "f32", 1005045, null],
    ["SpawnCutoff", "ParticleSystemType", "f32", 1005053, null],
    ["SpawnTranslucencyCutoff", "ParticleSystemType", "f32", 1005061, null],
    ["ParticlesPerCoord", "ParticleSystemType", "f64", 1005124, null],
    ["SpiralDeltaPerCoord", "ParticleSystemType", "f64", 1005133, null],
    ["SpiralRadius", "ParticleSystemType", "f64", 1005142, null],
    ["PositionPerturbationCoefficient", "ParticleSystemType", "f64", 1005151, null],
    ["MovementPerturbationCoefficient", "ParticleSystemType", "f64", 1005160, null],
    ["VelocityPerturbationCoefficient", "ParticleSystemType", "f64", 1005169, null],
    ["SpawnSparkPercentage", "ParticleSystemType", "f64", 1005218, "game/rules/ParticleSystemRules.ts"],
    ["Velocity", "ParticleType", "f32", 1006358, "game/rules/ParticleRules.ts"],
    ["Deacc", "ParticleType", "f32", 1006366, "game/rules/ParticleRules.ts"],
    ["ColorSpeed", "ParticleType", "f64", 1006433, "game/rules/ParticleRules.ts"],
    ["ScrollMultiplier", "AudioVisual", "f64", 1067000, null],
    ["ConditionRed", "AudioVisual", "f64", 1068031, "game/rules/AudioVisualRules.ts"],
    ["ConditionYellow", "AudioVisual", "f64", 1068041, "game/rules/AudioVisualRules.ts"],
    ["IdleActionFrequency", "AudioVisual", "f64", 1068075, "game/rules/AudioVisualRules.ts"],
    ["MessageDelay", "AudioVisual", "f64", 1068085, "game/rules/AudioVisualRules.ts"],
    ["MovieTime", "AudioVisual", "f64", 1068095, null],
    ["SavourDelay", "AudioVisual", "f64", 1068113, "game/rules/AudioVisualRules.ts"],
    ["ShroudRate", "AudioVisual", "f64", 1068123, null],
    ["FogRate", "AudioVisual", "f64", 1068133, null],
    ["VeinGrowthRate", "AudioVisual", "f64", 1068143, null],
    ["IceGrowthRate", "AudioVisual", "f64", 1068153, null],
    ["AmbientChangeRate", "AudioVisual", "f64", 1068210, "game/rules/AudioVisualRules.ts"],
    ["AmbientChangeStep", "AudioVisual", "f64", 1068220, "game/rules/AudioVisualRules.ts"],
    ["SpeakDelay", "AudioVisual", "f64", 1068230, null],
    ["TimerWarning", "AudioVisual", "f64", 1068240, null],
    ["ExtraUnitLight", "AudioVisual", "derived", 1068257, "game/rules/AudioVisualRules.ts"],
    ["ExtraInfantryLight", "AudioVisual", "derived", 1068276, "game/rules/AudioVisualRules.ts"],
    ["ExtraAircraftLight", "AudioVisual", "derived", 1068295, "game/rules/AudioVisualRules.ts"],
    ["DirectRockingCoefficient", "AudioVisual", "f32", 1068398, null],
    ["FallBackCoefficient", "AudioVisual", "f32", 1068408, null],
    ["CrateRegen", "CrateRules", "f64", 1068581, "game/rules/CrateRules.ts"],
    ["OccupyDamageMultiplier", "CombatDamage", "f32", 1069592, "game/rules/CombatDamageRules.ts"],
    ["OccupyROFMultiplier", "CombatDamage", "f32", 1069601, "game/rules/CombatDamageRules.ts"],
    ["BunkerDamageMultiplier", "CombatDamage", "f32", 1069618, "game/rules/CombatDamageRules.ts"],
    ["BunkerROFMultiplier", "CombatDamage", "f32", 1069627, "game/rules/CombatDamageRules.ts"],
    ["OpenToppedDamageMultiplier", "CombatDamage", "f32", 1069644, "game/rules/CombatDamageRules.ts"],
    ["FallingDamageMultiplier", "CombatDamage", "f32", 1069832, "game/rules/CombatDamageRules.ts"],
    ["TurboBoost", "CombatDamage", "f64", 1070122, null],
    ["C4Delay", "CombatDamage", "f64", 1070156, "game/rules/CombatDamageRules.ts"],
    ["ExpSpread", "CombatDamage", "f64", 1070174, null],
    ["RadLevelFactor", "Radiation", "f64", 1070358, "game/rules/RadiationRules.ts"],
    ["RadLightFactor", "Radiation", "f64", 1070368, "game/rules/RadiationRules.ts"],
    ["RadTintFactor", "Radiation", "f64", 1070378, "game/rules/RadiationRules.ts"],
    ["ElevationIncrementBonus", "ElevationModel", "f64", 1070474, "game/rules/ElevationModelRules.ts"],
    ["ElevationBonusCap", "ElevationModel", "f64", 1070484, "game/rules/ElevationModelRules.ts"],
    ["WallPenetratorThreshold", "WallModel", "f64", 1070538, null],
    ["FirePower", "Difficulty", "f64", 1070583, "game/rules/DifficultyRules.ts"],
    ["Groundspeed", "Difficulty", "f64", 1070590, "game/rules/DifficultyRules.ts"],
    ["Airspeed", "Difficulty", "f64", 1070597, "game/rules/DifficultyRules.ts"],
    ["Armor", "Difficulty", "f64", 1070604, "game/rules/DifficultyRules.ts"],
    ["ROF", "Difficulty", "f64", 1070611, "game/rules/DifficultyRules.ts"],
    ["Cost", "Difficulty", "f64", 1070618, "game/rules/DifficultyRules.ts"],
    ["RepairDelay", "Difficulty", "f64", 1070625, "game/rules/DifficultyRules.ts"],
    ["BuildDelay", "Difficulty", "f64", 1070632, "game/rules/DifficultyRules.ts"],
    ["BuildTime", "Difficulty", "f64", 1070645, "game/rules/DifficultyRules.ts"],
    ["TiberiumHeal", "General", "f64", 1072445, null],
    ["ZoomInFactor", "General", "f64", 1072752, null],
    ["MinLowPowerProductionSpeed", "General", "f32", 1072785, "game/rules/GeneralRules.ts"],
    ["MaxLowPowerProductionSpeed", "General", "f32", 1072794, "game/rules/GeneralRules.ts"],
    ["LowPowerPenaltyModifier", "General", "f32", 1072803, "game/rules/GeneralRules.ts"],
    ["MultipleFactory", "General", "f32", 1072812, "game/rules/GeneralRules.ts"],
    ["TreeFlammability", "General", "f64", 1072830, null],
    ["MissileROTVar", "General", "f64", 1072840, null],
    ["MissileSpeedVar", "General", "f64", 1072858, null],
    ["DropPodAngle", "General", "f64", 1072906, null],
    ["CrewEscape", "General", "f64", 1072944, "game/rules/general/CrewRules.ts"],
    ["TunnelSpeed", "General", "f64", 1072954, null],
    ["HoverDampen", "General", "f64", 1072964, "game/rules/general/HoverRules.ts"],
    ["HoverBob", "General", "f64", 1072974, "game/rules/general/HoverRules.ts"],
    ["HoverBoost", "General", "f64", 1072992, "game/rules/general/HoverRules.ts"],
    ["HoverAcceleration", "General", "f64", 1073002, "game/rules/general/HoverRules.ts"],
    ["HoverBrake", "General", "f64", 1073012, "game/rules/general/HoverRules.ts"],
    ["VeteranRatio", "General", "f64", 1073022, "game/rules/general/VeteranRules.ts"],
    ["VeteranCombat", "General", "f64", 1073032, "game/rules/general/VeteranRules.ts"],
    ["VeteranSpeed", "General", "f64", 1073042, "game/rules/general/VeteranRules.ts"],
    ["VeteranSight", "General", "f64", 1073052, "game/rules/general/VeteranRules.ts"],
    ["VeteranArmor", "General", "f64", 1073062, "game/rules/general/VeteranRules.ts"],
    ["VeteranROF", "General", "f64", 1073072, "game/rules/general/VeteranRules.ts"],
    ["VeteranCap", "General", "f64", 1073082, "game/rules/general/VeteranRules.ts"],
    ["ShipSinkingWeight", "General", "f64", 1073240, "game/rules/GeneralRules.ts"],
    ["IceCrackingWeight", "General", "f64", 1073250, null],
    ["IceBreakingWeight", "General", "f64", 1073260, null],
    ["PlacementDelay", "General", "f64", 1073278, "game/rules/GeneralRules.ts"],
    ["TrackedUphill", "General", "f64", 1073288, "game/rules/GeneralRules.ts"],
    ["TrackedDownhill", "General", "f64", 1073298, "game/rules/GeneralRules.ts"],
    ["WheeledUphill", "General", "f64", 1073308, "game/rules/GeneralRules.ts"],
    ["WheeledDownhill", "General", "f64", 1073318, "game/rules/GeneralRules.ts"],
    ["SpyMoneyStealPercent", "General", "f32", 1074085, "game/rules/GeneralRules.ts"],
    ["PurifierBonus", "General", "f32", 1074102, "game/rules/GeneralRules.ts"],
    ["AIUseTurbineUpgradeProbability", "General", "f64", 1074212, null],
    ["AIMinorSuperReadyPercent", "General", "f32", 1074329, "game/rules/GeneralRules.ts"],
    ["AICaptureWoundedMark", "General", "f32", 1074693, "game/rules/GeneralRules.ts"],
    ["CloakDelay", "General", "f64", 1075142, "game/rules/GeneralRules.ts"],
    ["GameSpeedBias", "General", "f64", 1075152, null],
    ["BaseBias", "General", "f64", 1075162, null],
    ["BaseDefenseDelay", "General", "f64", 1075180, "game/rules/GeneralRules.ts"],
    ["SuspendDelay", "General", "f64", 1075198, "game/rules/GeneralRules.ts"],
    ["SurvivorRate", "General", "f64", 1075208, "game/rules/general/CrewRules.ts"],
    ["ReloadRate", "General", "f64", 1075242, "game/rules/general/RepairRules.ts"],
    ["BuildupTime", "General", "f64", 1075252, "game/rules/GeneralRules.ts"],
    ["HarvesterDumpRate", "General", "f64", 1075262, "game/rules/GeneralRules.ts"],
    ["BuildSpeed", "General", "f64", 1075280, "game/rules/GeneralRules.ts"],
    ["DamageDelay", "General", "f64", 1075290, null],
    ["GrowthRate", "General", "f64", 1075300, null],
    ["RefundPercent", "General", "f64", 1075310, "game/rules/GeneralRules.ts"],
    ["RepairPercent", "General", "f64", 1075320, "game/rules/general/RepairRules.ts"],
    ["RepairRate", "General", "f64", 1075346, "game/rules/general/RepairRules.ts"],
    ["URepairRate", "General", "f64", 1075356, "game/rules/general/RepairRules.ts"],
    ["IRepairRate", "General", "f64", 1075366, "game/rules/general/RepairRules.ts"],
    ["PrismSupportModifier", "General", "derived", 1075557, "game/rules/general/PrismRules.ts"],
    ["V3RocketPitchInitial", "General", "f32", 1075616, "game/rules/general/MissileRules.ts", { source: "PitchInitial" }],
    ["V3RocketPitchFinal", "General", "f32", 1075625, "game/rules/general/MissileRules.ts", { source: "PitchFinal" }],
    ["V3RocketTurnRate", "General", "f32", 1075634, "game/rules/general/MissileRules.ts", { source: "TurnRate" }],
    ["V3RocketRaiseRate", "General", "derived", 1075643, "game/rules/general/MissileRules.ts", { source: "RaiseRate" }],
    ["V3RocketAcceleration", "General", "f32", 1075653, "game/rules/general/MissileRules.ts", { source: "Acceleration" }],
    ["DMislPitchInitial", "General", "f32", 1075725, "game/rules/general/MissileRules.ts", { source: "PitchInitial" }],
    ["DMislPitchFinal", "General", "f32", 1075734, "game/rules/general/MissileRules.ts", { source: "PitchFinal" }],
    ["DMislTurnRate", "General", "f32", 1075743, "game/rules/general/MissileRules.ts", { source: "TurnRate" }],
    ["DMislRaiseRate", "General", "derived", 1075752, "game/rules/general/MissileRules.ts", { source: "RaiseRate" }],
    ["DMislAcceleration", "General", "f32", 1075762, "game/rules/general/MissileRules.ts", { source: "Acceleration" }],
    ["CMislPitchInitial", "General", "f32", 1075834, "game/rules/general/MissileRules.ts", { source: "PitchInitial" }],
    ["CMislPitchFinal", "General", "f32", 1075843, "game/rules/general/MissileRules.ts", { source: "PitchFinal" }],
    ["CMislTurnRate", "General", "f32", 1075852, "game/rules/general/MissileRules.ts", { source: "TurnRate" }],
    ["CMislRaiseRate", "General", "derived", 1075861, "game/rules/general/MissileRules.ts", { source: "RaiseRate" }],
    ["CMislAcceleration", "General", "f32", 1075871, "game/rules/general/MissileRules.ts", { source: "Acceleration" }],
    ["SpotlightSpeed", "General", "f64", 1075952, null],
    ["SpotlightAcceleration", "General", "f64", 1075962, null],
    ["SpotlightAngle", "General", "f64", 1075972, null],
    ["ChargeToDrainRatio", "General", "f64", 1075998, null],
    ["WallBuildSpeedCoefficient", "General", "f64", 1076008, "game/rules/GeneralRules.ts"],
    ["ConditionYellowSparkingProbability", "General", "f64", 1076018, null],
    ["ConditionRedSparkingProbability", "General", "f64", 1076028, null],
    ["AITriggerSuccessWeightDelta", "General", "f64", 1076038, "game/rules/GeneralRules.ts"],
    ["AITriggerFailureWeightDelta", "General", "f64", 1076048, "game/rules/GeneralRules.ts"],
    ["AITriggerTrackRecordCoefficient", "General", "f64", 1076058, "game/rules/GeneralRules.ts"],
    ["RadarEventSpeed", "General", "f32", 1076091, "game/rules/general/RadarRules.ts"],
    ["RadarEventRotationSpeed", "General", "f32", 1076100, "game/rules/general/RadarRules.ts"],
    ["RadarEventColorSpeed", "General", "f32", 1076168, "game/rules/general/RadarRules.ts"],
    ["MyEffectivenessCoefficientDefault", "General", "f64", 1076178, "game/rules/general/ThreatRules.ts"],
    ["TargetEffectivenessCoefficientDefault", "General", "f64", 1076188, "game/rules/general/ThreatRules.ts"],
    ["TargetSpecialThreatCoefficientDefault", "General", "f64", 1076198, "game/rules/general/ThreatRules.ts"],
    ["TargetStrengthCoefficientDefault", "General", "f64", 1076208, "game/rules/general/ThreatRules.ts"],
    ["TargetDistanceCoefficientDefault", "General", "f64", 1076218, "game/rules/general/ThreatRules.ts"],
    ["DumbMyEffectivenessCoefficient", "General", "f64", 1076228, "game/rules/general/ThreatRules.ts"],
    ["DumbTargetEffectivenessCoefficient", "General", "f64", 1076238, "game/rules/general/ThreatRules.ts"],
    ["DumbTargetSpecialThreatCoefficient", "General", "f64", 1076248, "game/rules/general/ThreatRules.ts"],
    ["DumbTargetStrengthCoefficient", "General", "f64", 1076258, "game/rules/general/ThreatRules.ts"],
    ["DumbTargetDistanceCoefficient", "General", "f64", 1076268, "game/rules/general/ThreatRules.ts"],
    ["EnemyHouseThreatBonus", "General", "f64", 1076278, "game/rules/general/ThreatRules.ts"],
    ["EngineerCaptureLevel", "General", "f32", 1076379, "game/rules/GeneralRules.ts"],
    ["TalkBubbleTime", "General", "derived", 1076402, null],
    ["AttackInterval", "AI", "f64", 1079058, null],
    ["AttackDelay", "AI", "f64", 1079068, null],
    ["PatrolScan", "AI", "f64", 1079078, "game/rules/AiRules.ts"],
    ["PathDelay", "AI", "f64", 1079096, "game/rules/AiRules.ts"],
    ["AutocreateTime", "AI", "f64", 1079114, null],
    ["RefineryRatio", "AI", "f64", 1079156, null],
    ["BarracksRatio", "AI", "f64", 1079174, null],
    ["WarRatio", "AI", "f64", 1079192, null],
    ["DefenseRatio", "AI", "f64", 1079210, null],
    ["AARatio", "AI", "f64", 1079228, null],
    ["TeslaRatio", "AI", "f64", 1079246, null],
    ["HelipadRatio", "AI", "f64", 1079264, null],
    ["AirstripRatio", "AI", "f64", 1079282, null],
    ["PowerEmergency", "AI", "f64", 1079316, null],
    ["GDIWallDefense", "AI", "f64", 1079334, null],
    ["GDIWallDefenseCoefficient", "AI", "f64", 1079344, null],
    ["NodBaseDefenseCoefficient", "AI", "f64", 1079354, null],
    ["GDIBaseDefenseCoefficient", "AI", "f64", 1079364, null],
    ["Hover", "Land", "f32", 1079584, "game/rules/LandRules.ts", { source: "*" }],
    ["Foot", "Land", "f32", 1079610, "game/rules/LandRules.ts", { source: "*" }],
    ["Track", "Land", "f32", 1079636, "game/rules/LandRules.ts", { source: "*" }],
    ["Wheel", "Land", "f32", 1079662, "game/rules/LandRules.ts", { source: "*" }],
    ["Float", "Land", "f32", 1079689, "game/rules/LandRules.ts", { source: "*" }],
    ["Amphibious", "Land", "f32", 1079715, "game/rules/LandRules.ts", { source: "*" }],
    ["FloatBeach", "Land", "f32", 1079741, "game/rules/LandRules.ts", { source: "*" }],
    ["Climb", "JumpjetControls", "f64", 1079952, null],
    ["Acceleration", "JumpjetControls", "f64", 1079970, null],
    ["WobblesPerSecond", "JumpjetControls", "f64", 1079980, null],
    ["CarryOverMoney", "Basic", "f64", 1118793, "data/map/MapBasic.ts"],
    ["Ambient", "Lighting", "derived", 1119349, "data/map/MapLighting.ts", { source: "Ambient" }],
    ["Red", "Lighting", "derived", 1119363, "data/map/MapLighting.ts", { source: "Red" }],
    ["Green", "Lighting", "derived", 1119375, "data/map/MapLighting.ts", { source: "Green" }],
    ["Blue", "Lighting", "derived", 1119387, "data/map/MapLighting.ts", { source: "Blue" }],
    ["Ground", "Lighting", "derived", 1119399, "data/map/MapLighting.ts", { source: "Ground" }],
    ["Level", "Lighting", "derived", 1119411, "data/map/MapLighting.ts", { source: "Level" }],
    ["IonAmbient", "Lighting", "derived", 1119423, "data/map/MapLighting.ts", { source: "Ambient" }],
    ["IonRed", "Lighting", "derived", 1119435, "data/map/MapLighting.ts", { source: "Red" }],
    ["IonGreen", "Lighting", "derived", 1119447, "data/map/MapLighting.ts", { source: "Green" }],
    ["IonBlue", "Lighting", "derived", 1119459, "data/map/MapLighting.ts", { source: "Blue" }],
    ["IonGround", "Lighting", "derived", 1119471, "data/map/MapLighting.ts", { source: "Ground" }],
    ["IonLevel", "Lighting", "derived", 1119483, "data/map/MapLighting.ts", { source: "Level" }],
    ["NukeAmbientChangeRate", "Lighting", "derived", 1119494, null],
    ["DominatorAmbient", "Lighting", "derived", 1119504, null],
    ["DominatorRed", "Lighting", "derived", 1119516, null],
    ["DominatorGreen", "Lighting", "derived", 1119528, null],
    ["DominatorBlue", "Lighting", "derived", 1119540, null],
    ["DominatorGround", "Lighting", "derived", 1119552, null],
    ["DominatorLevel", "Lighting", "derived", 1119564, null],
    ["DominatorAmbientChangeRate", "Lighting", "derived", 1119576, null],
    ["Range", "SuperWeaponType", "f32", 1241230, "game/rules/SuperWeaponRules.ts"],
    ["RechargeTime", "SuperWeaponType", "derived", 1241367, "game/rules/SuperWeaponRules.ts"],
    ["DeathWeaponDamageModifier", "TechnoType", "f32", 1354016, "game/rules/TechnoRules.ts"],
    ["PitchAngle", "TechnoType", "derived", 1354037, null],
    ["RollAngle", "TechnoType", "derived", 1354056, null],
    ["PitchSpeed", "TechnoType", "f64", 1354077, "game/rules/TechnoRules.ts"],
    ["ThreatAvoidanceCoefficient", "TechnoType", "f64", 1354119, null],
    ["DeaccelerationFactor", "TechnoType", "f64", 1354135, "game/rules/TechnoRules.ts"],
    ["AccelerationFactor", "TechnoType", "f64", 1354144, "game/rules/TechnoRules.ts"],
    ["Weight", "TechnoType", "f64", 1354153, "game/rules/TechnoRules.ts"],
    ["PhysicalSize", "TechnoType", "f64", 1354162, null],
    ["Size", "TechnoType", "f64", 1354171, "game/rules/TechnoRules.ts"],
    ["SizeLimit", "TechnoType", "f64", 1354180, "game/rules/TechnoRules.ts"],
    ["BuildTimeMultiplier", "TechnoType", "f32", 1356671, "game/rules/TechnoRules.ts"],
    ["ReadinessReductionMultiplier", "TechnoType", "f32", 1357076, null],
    ["DeployTime", "TechnoType", "f64", 1357261, "game/rules/TechnoRules.ts"],
    ["JumpjetClimb", "TechnoType", "f32", 1357640, "game/rules/TechnoRules.ts"],
    ["JumpjetCrash", "TechnoType", "f32", 1357650, "game/rules/TechnoRules.ts"],
    ["JumpjetAccel", "TechnoType", "f32", 1357669, "game/rules/TechnoRules.ts"],
    ["JumpjetWobbles", "TechnoType", "f32", 1357679, "game/rules/TechnoRules.ts"],
    ["MyEffectivenessCoefficient", "TechnoType", "f64", 1357968, "game/rules/TechnoRules.ts"],
    ["TargetEffectivenessCoefficient", "TechnoType", "f64", 1357999, "game/rules/TechnoRules.ts"],
    ["TargetSpecialThreatCoefficient", "TechnoType", "f64", 1358030, "game/rules/TechnoRules.ts"],
    ["TargetStrengthCoefficient", "TechnoType", "f64", 1358061, "game/rules/TechnoRules.ts"],
    ["TargetDistanceCoefficient", "TechnoType", "f64", 1358092, "game/rules/TechnoRules.ts"],
    ["SpecialThreatValue", "TechnoType", "f64", 1358103, "game/rules/TechnoRules.ts"],
    ["AnimationProbability", "TerrainType", "f32", 1372563, "game/rules/TerrainRules.ts"],
    ["SpreadPercentage", "Tiberium", "f64", 1379527, null],
    ["GrowthPercentage", "Tiberium", "f64", 1379543, null],
    ["Elasticity", "VoxelAnimType", "f64", 1448527, "game/rules/DebrisRules.ts"],
    ["MinAngularVelocity", "VoxelAnimType", "derived", 1448534, "game/rules/DebrisRules.ts"],
    ["MaxAngularVelocity", "VoxelAnimType", "derived", 1448553, "game/rules/DebrisRules.ts"],
    ["MinZVel", "VoxelAnimType", "f64", 1448581, "game/rules/DebrisRules.ts"],
    ["MaxZVel", "VoxelAnimType", "f64", 1448590, "game/rules/DebrisRules.ts"],
    ["MaxXYVel", "VoxelAnimType", "f64", 1448599, "game/rules/DebrisRules.ts"],
    ["Volume", "Voc", "derived", 1457971, "engine/sound/SoundSpec.ts"],
    ["MinVolume", "Voc", "derived", 1458033, "engine/sound/SoundSpec.ts"],
    ["Volume", "Defaults", "f32", 1459377, "engine/sound/SoundSpecs.ts"],
    ["MinVolume", "Defaults", "f32", 1459385, "engine/sound/SoundSpecs.ts"],
    ["Volume", "AudioEvent", "f32", 1462837, null],
    ["CellSpread", "WarheadType", "f32", 1480364, "game/rules/WarheadRules.ts"],
    ["CellInset", "WarheadType", "f32", 1480372, null],
    ["PercentAtMax", "WarheadType", "f32", 1480380, "game/rules/WarheadRules.ts"],
    ["DelayKillAtMax", "WarheadType", "f32", 1480402, "game/rules/WarheadRules.ts"],
    ["CombatLightSize", "WarheadType", "f32", 1480410, null],
    ["Deform", "WarheadType", "f64", 1480639, null],
    ["ProneDamage", "WarheadType", "f64", 1480786, "game/rules/WarheadRules.ts"],
    ["DropZoneRadius", "AudioVisual", "coord", 197069, null],
    ["CrateRadius", "CrateRules", "coord", 197069, "game/rules/CrateRules.ts"],
    ["BallisticScatter", "CombatDamage", "coord", 197069, "game/rules/CombatDamageRules.ts"],
    ["Crush", "CombatDamage", "coord", 197069, "game/rules/CombatDamageRules.ts"],
    ["FireSupress", "CombatDamage", "coord", 197069, null],
    ["HomingScatter", "CombatDamage", "coord", 197069, null],
    ["CameraRange", "General", "coord", 197069, null],
    ["TiberiumShortScan", "General", "coord", 197069, "game/rules/GeneralRules.ts"],
    ["TiberiumLongScan", "General", "coord", 197069, "game/rules/GeneralRules.ts"],
    ["SlaveMinerShortScan", "General", "coord", 197069, "game/rules/GeneralRules.ts"],
    ["SlaveMinerSlaveScan", "General", "coord", 197069, "game/rules/GeneralRules.ts"],
    ["SlaveMinerLongScan", "General", "coord", 197069, "game/rules/GeneralRules.ts"],
    ["SlaveMinerScanCorrection", "General", "coord", 197069, "game/rules/GeneralRules.ts"],
    ["AISuperDefenseDistance", "General", "coord", 197069, "game/rules/GeneralRules.ts"],
    ["Stray", "General", "coord", 197069, "game/rules/GeneralRules.ts"],
    ["RelaxedStray", "General", "coord", 197069, "game/rules/GeneralRules.ts"],
    ["GuardModeStray", "General", "coord", 197069, "game/rules/GeneralRules.ts"],
    ["CloseEnough", "General", "coord", 197069, "game/rules/GeneralRules.ts"],
    ["GuardRange", "TechnoType", "coord", 197069, "game/rules/TechnoRules.ts"],
    ["AirRangeBonus", "TechnoType", "coord", 197069, "game/rules/TechnoRules.ts"],
    ["Range", "WeaponType", "coord", 197069, "game/rules/WeaponRules.ts"],
    ["MinimumRange", "WeaponType", "coord", 197069, "game/rules/WeaponRules.ts"],
];

/** A non-ReadDouble read of a key that is a ReadDouble key in another section. */
const OTHER_SECTION_READS: Record<string, string> = {
    'game/rules/ProjectileRules.ts:Acceleration': 'BulletType Acceleration is ReadInt',
    'game/rules/general/MissileRules.ts:Acceleration': 'the <prefix>Acceleration row of [General]',
    'game/rules/TechnoRules.ts:Cost': 'TechnoType Cost is ReadInt',
    'game/rules/WeaponRules.ts:ROF': 'WeaponType ROF is ReadInt',
};

const read = (file: string) => readFileSync(`src/${file}`, 'utf8');
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Every `get<Kind>(<optional prefix +> "key"` read of the key, with its kind and offset. */
function reads(source: string, key: string): { kind: string; index: number }[] {
    const pattern = new RegExp(`\\.get(Number|Fixed|Double)\\(\\s*(?:\\w+\\s*\\+\\s*)?["'\`]${escape(key)}["'\`]`, 'g');
    return [...source.matchAll(pattern)].map((m) => ({ kind: m[1], index: m.index! }));
}
const listed = ROWS.filter(([, , , , file, extra]) => file !== null && !extra?.exempt);

describe('retail ReadDouble key fixture', () => {
    test('covers the 306 calls and the 22 ReadCoord callers', () => {
        const count = (store: Store, isRead: boolean) =>
            ROWS.filter((row) => row[2] === store && (row[4] !== null) === isRead).length;
        expect(ROWS.length).toBe(319);
        expect(new Set(ROWS.map(([key, section]) => `${section}:${key}`)).size).toBe(319);
        expect([count('f32', true), count('f64', true), count('coord', true), count('derived', true)]).toEqual([58, 103, 18, 28]);
        expect([count('f32', false), count('f64', false), count('coord', false), count('derived', false)]).toEqual([28, 66, 4, 14]);
    });

    test('AC-5: no listed key is read by getNumber or getFixed', () => {
        const offenders: string[] = [];
        for (const [key, section, , , file, extra] of listed) {
            const source = read(file!);
            if (extra?.source === '*') {
                // [<Land>] <SpeedType>= is read by iterating the section's keys.
                if (!/\.getDouble\(key[,)]/.test(source) || /\.get(Number|Fixed)\(key[,)]/.test(source)) {
                    offenders.push(`${file} [${section}] ${key}`);
                }
                continue;
            }
            const found = reads(source, extra?.source ?? key);
            if (found.length === 0 || found.some((r) => r.kind !== 'Double')) {
                offenders.push(`${file} [${section}] ${key}: ${found.map((r) => r.kind).join(',') || 'not found'}`);
            }
        }
        expect(offenders).toEqual([]);
        expect(read('data/IniSection.ts')).not.toMatch(/\bgetFixed\(/);
    });

    test('AC-9: a key retail stores to a float32 field is wrapped in X87Chop.toFloat32', () => {
        const offenders: string[] = [];
        for (const [key, section, store, , file, extra] of listed) {
            if (store !== 'f32') continue;
            const source = read(file!);
            // [<Land>] <SpeedType>= is read by iterating the section's keys: the `.getDouble(key, 1)` call.
            const found = extra?.source === '*'
                ? [...source.matchAll(/\.getDouble\(key[,)]/g)].map((m) => ({ index: m.index! }))
                : reads(source, extra?.source ?? key);
            if (found.length === 0) {
                offenders.push(`${file} [${section}] ${key}: not found`);
            }
            for (const { index } of found) {
                const start = source.lastIndexOf('\n', index) + 1;
                if (!source.slice(start, index).includes('X87Chop.toFloat32(')) {
                    offenders.push(`${file} [${section}] ${key}`);
                }
            }
        }
        expect(offenders).toEqual([]);
    });

    test('AC-9: a float32 field passes its absent-key default as Math.fround(<literal>)', () => {
        // Retail's default is the constructor's float constant, the nearest float32 of the literal
        // (e.g. JumpjetWobbles: mov dword [esi+0D88h], 3E19999Ah, asm:1352823). toFloat32 of an
        // exact float32 is the identity, so the default must arrive already rounded to nearest.
        const offenders: string[] = [];
        for (const [key, section, store, , file, extra] of listed) {
            if (store !== 'f32' || extra?.source === '*') continue;
            const source = read(file!);
            for (const { index } of reads(source, extra?.source ?? key)) {
                const rest = source.slice(index).replace(/^[^"'`]*["'`][^"'`]*["'`]/, '');
                if (/^\s*,/.test(rest) && !/^\s*,\s*Math\.fround\(/.test(rest)) {
                    offenders.push(`${file} [${section}] ${key}`);
                }
            }
        }
        expect(offenders).toEqual([]);
    });

    test('a key marked "not read" has no reader in the source', () => {
        const sources = [...new Bun.Glob('**/*.ts').scanSync('src')]
            .map((f) => f.replace(/\\/g, '/'))
            .filter((f) => !f.startsWith('test/'))
            .map((f) => [f, readFileSync(`src/${f}`, 'utf8')] as const);
        const readPairs = new Set(ROWS.filter((row) => row[4] !== null).map(([key, , , , file]) => `${file}:${key}`));
        const offenders: string[] = [];
        for (const [key, section, , , file] of ROWS) {
            if (file !== null) continue;
            for (const [path, source] of sources) {
                const pair = `${path}:${key}`;
                if (reads(source, key).length && !readPairs.has(pair) && !(pair in OTHER_SECTION_READS)) {
                    offenders.push(`${path} reads [${section}] ${key}`);
                }
            }
        }
        expect(offenders).toEqual([]);
        // Reads every source file: a cold disk under a parallel run took 5.5 s (laptop, 2026-12-25).
    }, 30_000);
});

describe('stock ReadDouble keys hold float32 (AC-6)', () => {
    // Verbatim excerpt of kflow/sources/gamemd-decompile/cache/rulesmd.ini:14-21 and :27.
    const GENERAL = new IniFile(`[General]
; veteran factors ;gs checked up on these since Armor was broken.  Now they are all multipliers.
VeteranRatio=3.0       ; must destroy this multiple of self-value to become a veteran [per level]
VeteranCombat=1.1       ; multiplier to damage
VeteranSpeed=1.2        ; multiplier to max speed
VeteranSight=0.0        ; multiplier to sight !!!going past ten is a hard code Vegas crash!!!
VeteranArmor=1.5        ; For armor, think of it as max strength being multiplied by the number (in reality, damage is divided by this
VeteranROF=0.6          ; ROF delay multiplier
VeteranCap=2            ; maximum veteran level that can be obtained
RepairPercent=15%       ; percent cost to fully repair as ratio of full cost
`).getSection('General') as any;

    test('stock ReadDouble keys hold float32', () => {
        const veteran: any = new VeteranRules().readIni(GENERAL);
        // RulesClass stores each by fstp qword (asm 1073022-1073082): the float32 of the text.
        expect(veteran.veteranROF).toBe(Math.fround(0.6));
        expect(veteran.veteranROF).not.toBe(0.6);
        expect(veteran.veteranCombat).toBe(Math.fround(1.1));
        expect(veteran.veteranSpeed).toBe(Math.fround(1.2));
        expect(veteran.veteranArmor).toBe(1.5);
        // 15%: float32(15) x 0.01 under chop (asm:526125-526131).
        expect(new RepairRules().readIni(GENERAL).repairPercent).toBe(X87Chop.mul(15, 0.01));
    });
});

describe('bunker shot uses float32 1.3 (AC-8)', () => {
    test('bunker shot uses float32 1.3', () => {
        // Verbatim line of cache/rulesmd.ini [CombatDamage].
        const combatDamage = new CombatDamageRules()
            .readIni(new IniFile('[CombatDamage]\nBunkerDamageMultiplier=1.3;1.5\n').getSection('CombatDamage'));
        const multiplier = combatDamage.bunkerDamageMultiplier;
        expect(multiplier).toBe(Math.fround(1.3));
        // Retail TechnoClass::Fire, block loc_6FE40B (asm 1322183-1322198), for a tank in a bunker:
        //   fild damage; fmul dword [Rules+0xF4C]; call Math__RoundToInt (_ftol, truncation)
        // so 100 x float32(1.3) = 129.99999523 (exact, 31 bits) -> 129, where the double 1.3 gave 130.
        const retail = Math.trunc(X87Chop.mul(100, multiplier));
        expect(retail).toBe(129);
        // Our chain: Weapon.fire puts the multiplier on the projectile, computeBaseDamage multiplies.
        const shot: any = Object.create(Projectile.prototype);
        shot.fromWeapon = { damage: 100, type: WeaponType.Primary, warhead: { rules: {} } };
        shot.baseDamageMultiplier = multiplier;
        shot.veteranDamageMult = 1;
        shot.fromObject = undefined;
        expect(Math.trunc(shot.computeBaseDamage({ rules: { combatDamage } }))).toBe(retail);
    });
});

describe('InfantryCostBonus=90% chops to float32 (AC-9)', () => {
    const rulesOf = (text: string) =>
        new TechnoRules(ObjectType.Building, new IniFile(`[GAWEAP]\n${text}\n`).getSection('GAWEAP') as any, 0, {} as any);

    test('InfantryCostBonus=90% chops to float32', () => {
        // ReadDouble gives float32(90) x 0.01 under chop = 0.8999999999999999; the BuildingType
        // field is a float32 (fstp dword, asm 165216), so the stored value is that double chopped.
        const value = X87Chop.mul(90, 0.01);
        const rules = rulesOf('InfantryCostBonus=90%');
        expect(rules.infantryCostBonus).toBe(X87Chop.toFloat32(value));
        expect(rules.infantryCostBonus).not.toBe(value);
        // 5% is the smallest percent whose chopped float32 differs from the nearest one.
        const five = X87Chop.mul(5, 0.01);
        expect(rulesOf('InfantryCostBonus=5%').infantryCostBonus).toBe(X87Chop.toFloat32(five));
        expect(X87Chop.toFloat32(five)).not.toBe(Math.fround(five));
    });
});

describe('an absent float32 key takes the constructor constant (AC-9)', () => {
    test('JumpjetWobbles absent is float32 0x3E19999A', () => {
        // TechnoTypeClass ctor: mov dword ptr [esi+0D88h], 3E19999Ah (asm:1352823), the nearest
        // float32 of 0.15. Chopping the double 0.15 would give 0x3E199999 instead.
        const rules = new TechnoRules(ObjectType.Vehicle, new IniFile('[JJ]\nStrength=100\n').getSection('JJ') as any, 0, {} as any);
        const bits = new DataView(new ArrayBuffer(4));
        bits.setFloat32(0, rules.jumpjetWobbles);
        expect(Math.fround(rules.jumpjetWobbles)).toBe(rules.jumpjetWobbles);
        expect(bits.getUint32(0).toString(16)).toBe('3e19999a');
    });
});
