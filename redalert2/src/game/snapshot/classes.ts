import { Circle, Quadtree } from '@timohausmann/quadtree-ts';
import { PriorityQueue } from '@datastructures-js/priority-queue';
import { ActivateSuperWeaponAction } from '@/game/action/ActivateSuperWeaponAction';
import { DebugCommand, DebugAction } from '@/game/action/DebugAction';
import { DropPlayerAction } from '@/game/action/DropPlayerAction';
import { NoAction } from '@/game/action/NoAction';
import { ObserveGameAction } from '@/game/action/ObserveGameAction';
import { OrderUnitsAction } from '@/game/action/OrderUnitsAction';
import { PingLocationAction } from '@/game/action/PingLocationAction';
import { PlaceBuildingAction } from '@/game/action/PlaceBuildingAction';
import { ResignGameAction } from '@/game/action/ResignGameAction';
import { SelectUnitsAction } from '@/game/action/SelectUnitsAction';
import { SellObjectAction } from '@/game/action/SellObjectAction';
import { ToggleAllianceAction } from '@/game/action/ToggleAllianceAction';
import { ToggleRepairAction } from '@/game/action/ToggleRepairAction';
import { UpdateQueueAction } from '@/game/action/UpdateQueueAction';
import { DummyBot } from '../bot/DummyBot';
import { BuiltInBot } from '@/game/ai/thirdpartbot/builtIn/bot/bot';
import { AiTriggerDatabase } from '@/game/ai/thirdpartbot/builtIn/bot/logic/ai-ini/aiTriggerDb';
import { MatchAwarenessImpl } from '@/game/ai/thirdpartbot/builtIn/bot/logic/awareness';
import { AntiAirStaticDefence } from '@/game/ai/thirdpartbot/builtIn/bot/logic/building/antiAirStaticDefence';
import { AntiGroundStaticDefence, DualPurposeStaticDefence } from '@/game/ai/thirdpartbot/builtIn/bot/logic/building/antiGroundStaticDefence';
import { ArtilleryUnit } from '@/game/ai/thirdpartbot/builtIn/bot/logic/building/artilleryUnit';
import { BasicAirUnit } from '@/game/ai/thirdpartbot/builtIn/bot/logic/building/basicAirUnit';
import { BasicBuilding } from '@/game/ai/thirdpartbot/builtIn/bot/logic/building/basicBuilding';
import { BasicGroundUnit } from '@/game/ai/thirdpartbot/builtIn/bot/logic/building/basicGroundUnit';
import { Harvester } from '@/game/ai/thirdpartbot/builtIn/bot/logic/building/harvester';
import { PowerPlant } from '@/game/ai/thirdpartbot/builtIn/bot/logic/building/powerPlant';
import { QueueController } from '@/game/ai/thirdpartbot/builtIn/bot/logic/building/queueController';
import { ResourceCollectionBuilding } from '@/game/ai/thirdpartbot/builtIn/bot/logic/building/resourceCollectionBuilding';
import { PrioritisedScoutTarget, ScoutingManager } from '@/game/ai/thirdpartbot/builtIn/bot/logic/common/scout';
import { BuildSpaceCache } from '@/game/ai/thirdpartbot/builtIn/bot/logic/map/buildSpaceCache';
import { BasicIncrementalGridCache, SequentialScanStrategy, StagedScanStrategy } from '@/game/ai/thirdpartbot/builtIn/bot/logic/map/incrementalGridCache';
import { SectorCache } from '@/game/ai/thirdpartbot/builtIn/bot/logic/map/sector';
import { BatchableAction, ActionBatcher } from '@/game/ai/thirdpartbot/builtIn/bot/logic/mission/actionBatcher';
import { MissionController } from '@/game/ai/thirdpartbot/builtIn/bot/logic/mission/missionController';
import { AttackMission, AttackMissionFactory } from '@/game/ai/thirdpartbot/builtIn/bot/logic/mission/missions/attackMission';
import { BaseBuildingMission } from '@/game/ai/thirdpartbot/builtIn/bot/logic/mission/missions/baseBuildingMission';
import { DefenceMission, DefenceMissionFactory } from '@/game/ai/thirdpartbot/builtIn/bot/logic/mission/missions/defenceMission';
import { EngineerMission, EngineerMissionFactory } from '@/game/ai/thirdpartbot/builtIn/bot/logic/mission/missions/engineerMission';
import { ExpansionMission, PackConyardMission, ExpansionMissionFactory } from '@/game/ai/thirdpartbot/builtIn/bot/logic/mission/missions/expansionMission';
import { GarrisonMission, GarrisonMissionFactory } from '@/game/ai/thirdpartbot/builtIn/bot/logic/mission/missions/garrisonMission';
import { RetreatMission } from '@/game/ai/thirdpartbot/builtIn/bot/logic/mission/missions/retreatMission';
import { ScoutingMission, ScoutingMissionFactory } from '@/game/ai/thirdpartbot/builtIn/bot/logic/mission/missions/scoutingMission';
import { SpyMission, SpyMissionFactory } from '@/game/ai/thirdpartbot/builtIn/bot/logic/mission/missions/spyMission';
import { CombatSquad } from '@/game/ai/thirdpartbot/builtIn/bot/logic/mission/missions/squads/combatSquad';
import { SuperweaponOfficer } from '@/game/ai/thirdpartbot/builtIn/bot/logic/superweapons';
import { GlobalThreat } from '@/game/ai/thirdpartbot/builtIn/bot/logic/threat/threat';
import { DefaultStrategy } from '@/game/ai/thirdpartbot/builtIn/bot/strategy/defaultStrategy';
import { BuiltInBotAdapter } from '@/game/ai/thirdpartbot/builtIn/BuiltInBotAdapter';
import { ActionsApi } from '@/game/api/ActionsApi';
import { LoggerApi } from '@/game/api/LoggerApi';
import { ProductionApi } from '@/game/api/ProductionApi';
import { Vector2 as ThreeVector2 } from 'three';
// Load the normal simulation entry point first to resolve the MoveTask import cycle.
import '@/game/GameFactory';
import { kickOut } from '../gameobject/unit/buildingExit';
import MersenneTwister from 'mersenne-twister';
import { AbsorbIntoBuildingTask } from '@/game/gameobject/task/AbsorbIntoBuildingTask';
import { AbsorbTrait } from '@/game/gameobject/trait/AbsorbTrait';
import { ActionFactory } from '@/game/action/ActionFactory';
import { ActionQueue } from '@/game/action/ActionQueue';
import { ActivateSuperWeaponActionFactory } from '@/game/action/factories/ActivateSuperWeaponActionFactory';
import { AgentTrait } from '@/game/gameobject/trait/AgentTrait';
import { AiTriggerSelection } from '@/game/team/AiTriggerSelection';
import { AiTriggerType } from '@/game/team/AiTriggerType';
import { AirSpawnTrait } from '@/game/gameobject/trait/AirSpawnTrait';
import { Aircraft } from '@/game/gameobject/Aircraft';
import { AirportBoundTrait } from '@/game/gameobject/trait/AirportBoundTrait';
import { AirstrikeTrait } from '@/game/gameobject/trait/AirstrikeTrait';
import { AllianceChangeEvent } from '@/game/event/AllianceChangeEvent';
import { Alliances } from '@/game/Alliances';
import { AmbientLightCondition } from '@/game/trigger/condition/AmbientLightCondition';
import { AmmoTrait } from '@/game/gameobject/trait/AmmoTrait';
import { AnimFrameClock } from '@/game/art/animDuration';
import { AnimTerrainEffect } from '@/game/gameobject/common/AnimTerrainEffect';
import { AnimToInfantryTrait } from '@/game/trait/AnimToInfantryTrait';
import { AnyEventCondition } from '@/game/trigger/condition/AnyEventCondition';
import { ArmedTrait } from '@/game/gameobject/trait/ArmedTrait';
import { AttackMoveOrder } from '@/game/order/AttackMoveOrder';
import { AttackMoveTargetTask } from '@/game/gameobject/task/move/AttackMoveTargetTask';
import { AttackMoveTask } from '@/game/gameobject/task/move/AttackMoveTask';
import { AttackOrder } from '@/game/order/AttackOrder';
import { AttackTask } from '@/game/gameobject/task/AttackTask';
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { AttackedByHouseCondition } from '@/game/trigger/condition/AttackedByHouseCondition';
import { AttackerInfo } from '@/game/AttackerInfo';
import { AutoCrushTrait } from '@/game/gameobject/trait/AutoCrushTrait';
import { AutoRepairTrait } from '@/game/gameobject/trait/AutoRepairTrait';
import { BerserkTrait } from '@/game/gameobject/trait/BerserkTrait';
import { BotFactory } from '@/game/bot/BotFactory';
import { BotManager } from '@/game/BotManager';
import { Box2 } from '@/game/math/Box2';
import { BoxedVar } from '@/util/BoxedVar';
import { BridgeRepairEvent } from '@/game/event/BridgeRepairEvent';
import { BridgeTrait } from '@/game/gameobject/trait/BridgeTrait';
import { Bridges } from '@/game/map/Bridges';
import { BuildObjectTypeCondition } from '@/game/trigger/condition/BuildObjectTypeCondition';
import { BuildStatusChangeEvent } from '@/game/event/BuildStatusChangeEvent';
import { Building } from '@/game/gameobject/Building';
import { BuildingCaptureEvent } from '@/game/event/BuildingCaptureEvent';
import { BuildingEvacuateEvent } from '@/game/event/BuildingEvacuateEvent';
import { BuildingExistsCondition } from '@/game/trigger/condition/BuildingExistsCondition';
import { BuildingFailedPlaceEvent } from '@/game/event/BuildingFailedPlaceEvent';
import { BuildingGarrisonEvent } from '@/game/event/BuildingGarrisonEvent';
import { BuildingInfiltrationEvent } from '@/game/event/BuildingInfiltrationEvent';
import { BuildingPlaceEvent } from '@/game/event/BuildingPlaceEvent';
import { BuildingRepairFullEvent } from '@/game/event/BuildingRepairFullEvent';
import { BuildingRepairStartEvent } from '@/game/event/BuildingRepairStartEvent';
import { BulletFuse } from '@/game/gameobject/BulletFuse';
import { C4ChargeTrait } from '@/game/gameobject/trait/C4ChargeTrait';
import { CabHutTrait } from '@/game/gameobject/trait/CabHutTrait';
import { CallbackTask } from '@/game/gameobject/task/system/CallbackTask';
import { CaptureBuildingTask } from '@/game/gameobject/task/CaptureBuildingTask';
import { CaptureOrder } from '@/game/order/CaptureOrder';
import { CheerEvent } from '@/game/event/CheerEvent';
import { CheerOrder } from '@/game/order/CheerOrder';
import { CheerTask } from '@/game/gameobject/task/CheerTask';
import { ChronoLocomotor } from '@/game/gameobject/locomotor/ChronoLocomotor';
import { ChronoScreenEffectEvent } from '@/game/event/ChronoScreenEffectEvent';
import { ChronoSphereEffect } from '@/game/superweapon/ChronoSphereEffect';
import { CloakableTrait } from '@/game/gameobject/trait/CloakableTrait';
import { CollisionHelper } from '@/game/gameobject/unit/CollisionHelper';
import { Color } from '@/util/Color';
import { ComesNearWaypointCondition } from '@/game/trigger/condition/ComesNearWaypointCondition';
import { CompositeDisposable } from '@/util/disposable/CompositeDisposable';
import { ConstructionWorker } from '@/game/ConstructionWorker';
import { Coords } from '@/game/Coords';
import { CountdownTimer } from '@/game/CountdownTimer';
import { Country } from '@/game/Country';
import { CrashableTrait } from '@/game/gameobject/trait/CrashableTrait';
import { CrateBonuses } from '@/game/gameobject/unit/CrateBonuses';
import { CrateGeneratorTrait } from '@/game/trait/CrateGeneratorTrait';
import { CratePickupEvent } from '@/game/event/CratePickupEvent';
import { CreditsBelowCondition } from '@/game/trigger/condition/CreditsBelowCondition';
import { CreditsExceedCondition } from '@/game/trigger/condition/CreditsExceedCondition';
import { CrewedTrait } from '@/game/gameobject/trait/CrewedTrait';
import { CrossHorizLineCondition } from '@/game/trigger/condition/CrossHorizLineCondition';
import { CrossVertLineCondition } from '@/game/trigger/condition/CrossVertLineCondition';
import { CubicBezierCurve3 } from '@/game/math/CubicBezierCurve3';
import { CurvePath } from '@/game/math/CurvePath';
import { Cylindrical } from '@/game/math/Cylindrical';
import { Debris } from '@/game/gameobject/Debris';
import { DebugActionFactory } from '@/game/action/factories/DebugActionFactory';
import { DelayedKillTrait } from '@/game/gameobject/trait/DelayedKillTrait';
import { ToggleDeploymentTask } from '../team/scriptTransport';
import { DeployIntoTask } from '@/game/gameobject/task/morph/DeployIntoTask';
import { DeployNotAllowedEvent } from '@/game/event/DeployNotAllowedEvent';
import { DeployOrder } from '@/game/order/DeployOrder';
import { DeployerTrait } from '@/game/gameobject/trait/DeployerTrait';
import { DestroyedAllBuildingsCondition } from '@/game/trigger/condition/DestroyedAllBuildingsCondition';
import { DestroyedAllCondition } from '@/game/trigger/condition/DestroyedAllCondition';
import { DestroyedAllUnitsCondition } from '@/game/trigger/condition/DestroyedAllUnitsCondition';
import { DestroyedAllUnitsLandCondition } from '@/game/trigger/condition/DestroyedAllUnitsLandCondition';
import { DestroyedAllUnitsNavalCondition } from '@/game/trigger/condition/DestroyedAllUnitsNavalCondition';
import { DestroyedBuildingsCondition } from '@/game/trigger/condition/DestroyedBuildingsCondition';
import { DestroyedUnitsCondition } from '@/game/trigger/condition/DestroyedUnitsCondition';
import { DisguiseTrait } from '@/game/gameobject/trait/DisguiseTrait';
import { DiskLaserStepEvent } from '@/game/event/DiskLaserStepEvent';
import { DiskLaserTrait } from '@/game/trait/DiskLaserTrait';
import { DockOrder } from '@/game/order/DockOrder';
import { DockTrait } from '@/game/gameobject/trait/DockTrait';
import { DockableTrait } from '@/game/gameobject/trait/DockableTrait';
import { DrainTrait } from '@/game/gameobject/trait/DrainTrait';
import { DrainableTrait } from '@/game/gameobject/trait/DrainableTrait';
import { DriveLocomotor } from '@/game/gameobject/locomotor/DriveLocomotor';
import { DropPlayerActionFactory } from '@/game/action/factories/DropPlayerActionFactory';
import { ElapsedScenarioTimeCondition } from '@/game/trigger/condition/ElapsedScenarioTimeCondition';
import { ElapsedTimeCondition } from '@/game/trigger/condition/ElapsedTimeCondition';
import { EnterBuildingTask } from '@/game/gameobject/task/EnterBuildingTask';
import { EnterBunkerTask } from '@/game/gameobject/task/EnterBunkerTask';
import { EnterHospitalTask } from '@/game/gameobject/task/EnterHospitalTask';
import { EnterObjectEvent } from '@/game/event/EnterObjectEvent';
import { EnterRecyclerTask } from '@/game/gameobject/task/EnterRecyclerTask';
import { EnterTileEvent } from '@/game/event/EnterTileEvent';
import { EnterTransportEvent } from '@/game/event/EnterTransportEvent';
import { EnterTransportOrder } from '@/game/order/EnterTransportOrder';
import { EnterTransportTask } from '@/game/gameobject/task/EnterTransportTask';
import { EnteredByCondition } from '@/game/trigger/condition/EnteredByCondition';
import { Euler } from '@/game/math/Euler';
import { EvacuateTransportTask } from '@/game/gameobject/task/EvacuateTransportTask';
import { EventDispatcher } from '@/util/event';
import { EventsApi } from '@/game/api/EventsApi';
import { ExitFactoryTask } from '@/game/gameobject/task/move/ExitFactoryTask';
import { FacingUtil } from '@/game/gameobject/unit/FacingUtil';
import { FactoryProduceUnitEvent } from '@/game/event/FactoryProduceUnitEvent';
import { FactoryType } from '../rules/TechnoRules';
import { FactoryTrait } from '@/game/gameobject/trait/FactoryTrait';
import { FlhCoords } from '@/game/art/FlhCoords';
import { FootLocomotor } from '@/game/gameobject/locomotor/FootLocomotor';
import { ForceShieldEffect } from '@/game/superweapon/ForceShieldEffect';
import { FreeUnitTrait } from '@/game/gameobject/trait/FreeUnitTrait';
import { Game } from '@/game/Game';
import { GameApi } from '@/game/api/GameApi';
import { GameEventBus } from '@/game/GameEventBus';
import { GameMap } from '@/game/GameMap';
import { GameObject } from '@/game/gameobject/GameObject';
import { GapGeneratorTrait } from '@/game/gameobject/trait/GapGeneratorTrait';
import { GarrisonBuildingTask } from '@/game/gameobject/task/GarrisonBuildingTask';
import { GarrisonTrait } from '@/game/gameobject/trait/GarrisonTrait';
import { GasCloudTrait } from '@/game/trait/GasCloudTrait';
import { GasParticleSystem } from '@/game/gas/GasParticleSystem';
import { GateDoorEvent } from '@/game/event/GateDoorEvent';
import { GateTrait } from '@/game/gameobject/trait/GateTrait';
import { GatherOrder } from '@/game/order/GatherOrder';
import { GatherOreTask } from '@/game/gameobject/task/harvester/GatherOreTask';
import { GattlingStageUpEvent } from '@/game/event/GattlingStageUpEvent';
import { GattlingTrait } from '@/game/gameobject/trait/GattlingTrait';
import { GeneticConverterEffect } from '@/game/superweapon/GeneticConverterEffect';
import { GlobalVariableCondition } from '@/game/trigger/condition/GlobalVariableCondition';
import { GrinderTrait } from '@/game/gameobject/trait/GrinderTrait';
import { GuardAreaOrder } from '@/game/order/GuardAreaOrder';
import { GunnerTrait } from '@/game/gameobject/trait/GunnerTrait';
import { HarvesterTrait, StartHarvesterTask } from '@/game/gameobject/trait/HarvesterTrait';
import { HealthChangeEvent } from '@/game/event/HealthChangeEvent';
import { HealthTrait } from '@/game/gameobject/trait/HealthTrait';
import { HelipadTrait } from '@/game/gameobject/trait/HelipadTrait';
import { HospitalTrait } from '@/game/gameobject/trait/HospitalTrait';
import { HouseAngerTrait } from '@/game/trait/HouseAngerTrait';
import { HouseFactory } from '@/game/house/HouseFactory';
import { HouseProduction } from '@/game/house/HouseProduction';
import { HouseSelfHealTrait } from '@/game/trait/HouseSelfHealTrait';
import { HoverBobTrait } from '@/game/gameobject/trait/HoverBobTrait';
import { HoverHeading } from '@/game/gameobject/locomotor/HoverLocomotor';
import { HoverLocomotor } from '@/game/gameobject/locomotor/HoverLocomotor';
import { HoverMotion } from '@/game/gameobject/locomotor/HoverLocomotor';
import { RescueTask } from '@/game/gameobject/task/RescueTask';
import { HuntTask } from '@/game/gameobject/task/HuntTask';
import { IdleActionTrait } from '@/game/gameobject/trait/IdleActionTrait';
import { Infantry } from '@/game/gameobject/Infantry';
import { InfiltrateBuildingTask } from '@/game/gameobject/task/InfiltrateBuildingTask';
import { InflictDamageEvent } from '@/game/event/InflictDamageEvent';
import { IniFile } from '@/data/IniFile';
import { IniSection } from '@/data/IniSection';
import { InsufficientFundsEvent } from '@/game/event/InsufficientFundsEvent';
import { InvulnerableTrait } from '@/game/gameobject/trait/InvulnerableTrait';
import { IronCurtainEffect } from '@/game/superweapon/IronCurtainEffect';
import { JumpjetLocomotor } from '@/game/gameobject/locomotor/JumpjetLocomotor';
import { LeaveTransportEvent } from '@/game/event/LeaveTransportEvent';
import { LightningStormCloudEvent } from '@/game/event/LightningStormCloudEvent';
import { LightningStormEffect } from '@/game/superweapon/LightningStormEffect';
import { LightningStormManifestEvent } from '@/game/event/LightningStormManifestEvent';
import { LineCurve } from '@/game/math/LineCurve';
import { LocalVariableCondition } from '@/game/trigger/condition/LocalVariableCondition';
import { Locomotor } from '@/game/gameobject/locomotor/Locomotor';
import { LocomotorFactory } from '@/game/gameobject/locomotor/LocomotorFactory';
import { LosHelper } from '@/game/gameobject/unit/LosHelper';
import { FullPowerCondition } from '@/game/trigger/condition/FullPowerCondition';
import { LowPowerCondition } from '@/game/trigger/condition/LowPowerCondition';
import { MagnetizedTrait } from '@/game/gameobject/trait/MagnetizedTrait';
import { MapApi } from '@/game/api/MapApi';
import { MapBounds } from '@/game/map/MapBounds';
import { MapLighting } from '@/data/map/MapLighting';
import { MapLightingTrait } from '@/game/trait/MapLightingTrait';
import { MapRadiationTrait } from '@/game/trait/MapRadiationTrait';
import { MapShroud } from '@/game/map/MapShroud';
import { MapShroudTrait } from '@/game/trait/MapShroudTrait';
import { Matrix4 } from '@/game/math/Matrix4';
import { MindControlOverloadDamageEvent } from '@/game/event/MindControlOverloadDamageEvent';
import { MindControlOverloadEvent } from '@/game/event/MindControlOverloadEvent';
import { MindControllableTrait } from '@/game/gameobject/trait/MindControllableTrait';
import { MindControllerTrait } from '@/game/gameobject/trait/MindControllerTrait';
import { MissileLocomotor } from '@/game/gameobject/locomotor/MissileLocomotor';
import { MissileSpawnTrait } from '@/game/gameobject/trait/MissileSpawnTrait';
import { MorphIntoTask } from '@/game/gameobject/task/morph/MorphIntoTask';
import { MoveAsideTask } from '@/game/gameobject/task/move/MoveAsideTask';
import { MoveInWeaponRangeTask } from '@/game/gameobject/task/move/MoveInWeaponRangeTask';
import { MoveInsideTask } from '@/game/gameobject/task/move/MoveInsideTask';
import { MoveOrder } from '@/game/order/MoveOrder';
import { MoveOutsideTask } from '@/game/gameobject/task/move/MoveOutsideTask';
import { MovePositionHelper } from '@/game/gameobject/unit/MovePositionHelper';
import { MoveTargetTask } from '@/game/gameobject/task/move/MoveTargetTask';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { MoveToBlockTask } from '@/game/gameobject/task/move/MoveToBlockTask';
import { MoveToDockTask, TickDockOrder } from '@/game/gameobject/task/MoveToDockTask';
import { MoveTrait } from '@/game/gameobject/trait/MoveTrait';
import { NoActionFactory } from '@/game/action/factories/NoActionFactory';
import { NoEventCondition } from '@/game/trigger/condition/NoEventCondition';
import { NoFactoriesLeftCondition } from '@/game/trigger/condition/NoFactoriesLeftCondition';
import { NukeEffect } from '@/game/superweapon/NukeEffect';
import { ObjectAttackedEvent } from '@/game/event/ObjectAttackedEvent';
import { ObjectCloakChangeEvent } from '@/game/event/ObjectCloakChangeEvent';
import { ObjectCrashingEvent } from '@/game/event/ObjectCrashingEvent';
import { ObjectDestroyEvent } from '@/game/event/ObjectDestroyEvent';
import { ObjectDisguiseChangeEvent } from '@/game/event/ObjectDisguiseChangeEvent';
import { ObjectFactory } from '@/game/gameobject/ObjectFactory';
import { ObjectLandEvent } from '@/game/event/ObjectLandEvent';
import { ObjectLiftOffEvent } from '@/game/event/ObjectLiftOffEvent';
import { ObjectMorphEvent } from '@/game/event/ObjectMorphEvent';
import { ObjectOwnerChangeEvent } from '@/game/event/ObjectOwnerChangeEvent';
import { ObjectPosition } from '@/game/gameobject/ObjectPosition';
import { ObjectSellEvent } from '@/game/event/ObjectSellEvent';
import { ObjectSpawnEvent } from '@/game/event/ObjectSpawnEvent';
import { ObjectTeleportEvent } from '@/game/event/ObjectTeleportEvent';
import { ObjectUnspawnEvent } from '@/game/event/ObjectUnspawnEvent';
import { ObserveGameActionFactory } from '@/game/action/factories/ObserveGameActionFactory';
import { OccupyOrder } from '@/game/order/OccupyOrder';
import { OilDerrickTrait } from '@/game/gameobject/trait/OilDerrickTrait';
import { OpenToppedTrait } from '@/game/gameobject/trait/OpenToppedTrait';
import { Order } from '@/game/order/Order';
import { OrderActionContext } from '@/game/action/OrderActionContext';
import { OrderFactory } from '@/game/order/OrderFactory';
import { OrderUnitsActionFactory } from '@/game/action/factories/OrderUnitsActionFactory';
import { Overlay } from '@/game/gameobject/Overlay';
import { OverpoweredTrait } from '@/game/gameobject/trait/OverpoweredTrait';
import { PackBuildingTask } from '@/game/gameobject/task/morph/PackBuildingTask';
import { PanicTrait } from '@/game/gameobject/trait/PanicTrait';
import { ParadropEffect } from '@/game/superweapon/ParadropEffect';
import { ParadropMissionTask } from '@/game/gameobject/task/ParadropMissionTask';
import { ParadropTask } from '@/game/gameobject/task/ParadropTask';
import { ParasiteableTrait } from '@/game/gameobject/trait/ParasiteableTrait';
import { PickupCrateAnyCondition } from '@/game/trigger/condition/PickupCrateAnyCondition';
import { PingLocationActionFactory } from '@/game/action/factories/PingLocationActionFactory';
import { PingLocationEvent } from '@/game/event/PingLocationEvent';
import { PlaceBuildingActionFactory } from '@/game/action/factories/PlaceBuildingActionFactory';
import { PlainKindCondition } from '@/game/trigger/condition/PlainKindCondition';
import { PlantC4Task } from '@/game/gameobject/task/PlantC4Task';
import { Player } from '@/game/Player';
import { PlayerDefeatedEvent } from '@/game/event/PlayerDefeatedEvent';
import { PlayerDroppedEvent } from '@/game/event/PlayerDroppedEvent';
import { PlayerList } from '@/game/PlayerList';
import { PlayerResignedEvent } from '@/game/event/PlayerResignedEvent';
import { PowerChangeEvent } from '@/game/event/PowerChangeEvent';
import { PowerLowEvent } from '@/game/event/PowerLowEvent';
import { PowerRestoreEvent } from '@/game/event/PowerRestoreEvent';
import { PowerTrait as PlayerPowerTrait } from '@/game/player/trait/PowerTrait';
import { PowerTrait } from '@/game/trait/PowerTrait';
import { PoweredTrait } from '@/game/gameobject/trait/PoweredTrait';
import { PrimaryFactoryChangeEvent } from '@/game/event/PrimaryFactoryChangeEvent';
import { PrismTrait } from '@/game/gameobject/trait/PrismTrait';
import { Prng } from '@/game/Prng';
import { Production } from '@/game/player/production/Production';
import { ProductionQueue } from '@/game/player/production/ProductionQueue';
import { ProductionTrait, ResizeAircraftQueue } from '@/game/trait/ProductionTrait';
import { Projectile, SetLaunchSpeed, AimProjectile } from '@/game/gameobject/Projectile';
import { PsychicDetectorTrait } from '@/game/gameobject/trait/PsychicDetectorTrait';
import { PsychicDominatorEffect } from '@/game/superweapon/PsychicDominatorEffect';
import { PsychicRevealEffect } from '@/game/superweapon/PsychicRevealEffect';
import { QuadTree } from '@/util/QuadTree';
import { QuadraticBezierCurve } from '@/game/math/QuadraticBezierCurve';
import { Quaternion } from '@/game/math/Quaternion';
import { RadarEvent } from '@/game/event/RadarEvent';
import { RadarOnOffEvent } from '@/game/event/RadarOnOffEvent';
import { RadarTrait as PlayerRadarTrait } from '@/game/player/trait/RadarTrait';
import { RadarTrait } from '@/game/trait/RadarTrait';
import { RallyPointChangeEvent } from '@/game/event/RallyPointChangeEvent';
import { RallyTrait } from '@/game/gameobject/trait/RallyTrait';
import { RandomDelayCondition } from '@/game/trigger/condition/RandomDelayCondition';
import { RangeHelper } from '@/game/gameobject/unit/RangeHelper';
import { RepairBuildingTask } from '@/game/gameobject/task/RepairBuildingTask';
import { RepairOrder } from '@/game/order/RepairOrder';
import { ResignGameActionFactory } from '@/game/action/factories/ResignGameActionFactory';
import { ReturnToMinerTask } from '@/game/gameobject/task/harvester/ReturnToMinerTask';
import { ReturnOreTask } from '@/game/gameobject/task/harvester/ReturnOreTask';
import { RobotControlTrait } from '@/game/gameobject/trait/RobotControlTrait';
import { RulesApi } from '@/game/api/RulesApi';
import { ScatterOrder } from '@/game/order/ScatterOrder';
import { ScatterPositionHelper } from '@/game/gameobject/unit/ScatterPositionHelper';
import { ScatterTask } from '@/game/gameobject/task/ScatterTask';
import { ScriptType } from '@/game/team/TeamTypes';
import { SelectUnitsActionFactory } from '@/game/action/factories/SelectUnitsActionFactory';
import { SelectionList } from '@/game/gameobject/selection/SelectionList';
import { SelectionModel } from '@/game/gameobject/selection/SelectionModel';
import { SelfHealingTrait } from '@/game/gameobject/trait/SelfHealingTrait';
import { SellObjectActionFactory } from '@/game/action/factories/SellObjectActionFactory';
import { SellTrait } from '@/game/trait/SellTrait';
import { SensorsTrait } from '@/game/gameobject/trait/SensorsTrait';
import { CloakSensorMap } from '@/game/player/CloakSensorMap';
import { SharedDetectCloakTrait } from '@/game/trait/SharedDetectCloakTrait';
import { SharedDetectDisguiseTrait as PlayerSharedDetectDisguiseTrait } from '@/game/player/trait/SharedDetectDisguiseTrait';
import { SharedDetectDisguiseTrait } from '@/game/trait/SharedDetectDisguiseTrait';
import { ShipSubmergeChangeEvent } from '@/game/event/ShipSubmergeChangeEvent';
import { SlaveMinerTrait } from '@/game/gameobject/trait/SlaveMinerTrait';
import { Smudge } from '@/game/gameobject/Smudge';
import { SpawnDebrisTrait } from '@/game/gameobject/trait/SpawnDebrisTrait';
import { SpawnLinkTrait } from '@/game/gameobject/trait/SpawnLinkTrait';
import { Spherical } from '@/game/math/Spherical';
import { SpiedByCondition } from '@/game/trigger/condition/SpiedByCondition';
import { SpyEnteringAsHouseCondition } from '@/game/trigger/condition/SpyEnteringAsHouseCondition';
import { SpyEnteringAsInfantryCondition } from '@/game/trigger/condition/SpyEnteringAsInfantryCondition';
import { SpyPlaneEffect } from '@/game/superweapon/SpyPlaneEffect';
import { SpySatChangeEvent } from '@/game/event/SpySatChangeEvent';
import { StalemateDetectEvent } from '@/game/event/StalemateDetectEvent';
import { StalemateDetectTrait } from '@/game/trait/StalemateDetectTrait';
import { StandingMissionTask } from '@/game/gameobject/task/StandingMission';
import { StopOrder } from '@/game/order/StopOrder';
import { SubmergibleTrait } from '@/game/gameobject/trait/SubmergibleTrait';
import { SuperWeapon } from '@/game/SuperWeapon';
import { SuperWeaponActivateEvent } from '@/game/event/SuperWeaponActivateEvent';
import { SuperWeaponEffect } from '@/game/superweapon/SuperWeaponEffect';
import { SuperWeaponReadyEvent } from '@/game/event/SuperWeaponReadyEvent';
import { SuperWeaponTrait } from '@/game/gameobject/trait/SuperWeaponTrait';
import { SuperWeaponsTrait as PlayerSuperWeaponsTrait } from '@/game/player/trait/SuperWeaponsTrait';
import { SuperWeaponsTrait } from '@/game/trait/SuperWeaponsTrait';
import { TankBunkerTrait } from '@/game/gameobject/trait/TankBunkerTrait';
import { Target } from '@/game/Target';
import { TargetUtil } from '@/game/gameobject/unit/TargetUtil';
import { Task } from '@/game/gameobject/task/system/Task';
import { TaskForce } from '@/game/team/TeamTypes';
import { TaskGroup } from '@/game/gameobject/task/system/TaskGroup';
import { TaskRunner } from '@/game/gameobject/task/system/TaskRunner';
import { Team } from '@/game/team/Team';
import { TeamData } from '@/game/team/TeamData';
import { TeamLeavesMapCondition } from '@/game/trigger/condition/TeamLeavesMapCondition';
import { TeamType } from '@/game/team/TeamTypes';
import { Techno } from '@/game/gameobject/Techno';
import { TechnoTypeExistsCondition } from '@/game/trigger/condition/TechnoTypeExistsCondition';
import { TeleportMoveToRefineryTask } from '@/game/gameobject/task/harvester/TeleportMoveToRefineryTask';
import { TemporalTrait } from '@/game/gameobject/trait/TemporalTrait';
import { TemporalWarpStartEvent } from '@/game/event/TemporalWarpStartEvent';
import { Terrain } from '@/game/gameobject/Terrain';
import { Terrain as MapTerrain } from '@/game/map/Terrain';
import { TiberiumTrait } from '@/game/gameobject/trait/TiberiumTrait';
import { TiberiumTreeTrait } from '@/game/gameobject/trait/TiberiumTreeTrait';
import { TileCollection } from '@/game/map/TileCollection';
import { TileOcclusion } from '@/game/map/TileOcclusion';
import { TileOccupation } from '@/game/map/TileOccupation';
import { TileSet } from '@/game/theater/TileSet';
import { TileSetAnim } from '@/game/theater/TileSetAnim';
import { TileSetEntry } from '@/game/theater/TileSetEntry';
import { TileSets } from '@/game/theater/TileSets';
import { TilterTrait } from '@/game/gameobject/trait/TilterTrait';
import { Timer } from '@/game/gameobject/unit/Timer';
import { TimerExpiredCondition } from '@/game/trigger/condition/TimerExpiredCondition';
import { TmpFile } from '@/data/TmpFile';
import { TmpImage } from '@/data/TmpImage';
import { TntChargeTrait } from '@/game/gameobject/trait/TntChargeTrait';
import { ToggleAllianceActionFactory } from '@/game/action/factories/ToggleAllianceFactory';
import { ToggleRepairActionFactory } from '@/game/action/factories/ToggleRepairActionFactory';
import { Traits } from '@/game/Traits';
import { TransportTrait } from '@/game/gameobject/trait/TransportTrait';
import { IonBlastEvent } from '@/game/event/IonBlastEvent';
import { TriggerAnimEvent } from '@/game/event/TriggerAnimEvent';
import { TriggerCameoFlashEvent } from '@/game/event/TriggerScreenEvents';
import { TriggerCameraPanEvent } from '@/game/event/TriggerScreenEvents';
import { TriggerThemeEvent } from '@/game/event/TriggerScreenEvents';
import { TriggerConditionFactory } from '@/game/trigger/TriggerConditionFactory';
import { TriggerEvaEvent } from '@/game/event/TriggerEvaEvent';
import { TriggerExecutorFactory } from '@/game/trigger/TriggerExecutorFactory';
import { TriggerInputLockEvent } from '@/game/event/TriggerScreenEvents';
import { TriggerManager } from '@/game/trigger/TriggerManager';
import { TriggerSidebarTabEvent } from '@/game/event/TriggerScreenEvents';
import { TriggerSoundFxEvent } from '@/game/event/TriggerSoundFxEvent';
import { TriggerStopSoundFxEvent } from '@/game/event/TriggerStopSoundFxEvent';
import { TriggerTextEvent } from '@/game/event/TriggerTextEvent';
import { TurnTask } from '@/game/gameobject/task/TurnTask';
import { TurretTrait } from '@/game/gameobject/trait/TurretTrait';
import { UndeployIntoTask } from '@/game/gameobject/task/morph/UndeployIntoTask';
import { Unit } from '@/game/gameobject/Unit';
import { UnitDeployUndeployEvent } from '@/game/event/UnitDeployUndeployEvent';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { UnitPromoteEvent } from '@/game/event/UnitPromoteEvent';
import { UnitRecycleEvent } from '@/game/event/UnitRecycleEvent';
import { UnitReloadTrait } from '@/game/gameobject/trait/UnitReloadTrait';
import { UnitRepairFinishEvent } from '@/game/event/UnitRepairFinishEvent';
import { UnitRepairStartEvent } from '@/game/event/UnitRepairStartEvent';
import { UnitRepairTrait } from '@/game/gameobject/trait/UnitRepairTrait';
import { UnitSelection } from '@/game/gameobject/selection/UnitSelection';
import { UnitSelectionLite } from '@/game/gameobject/selection/UnitSelectionLite';
import { UnlandableTrait } from '@/game/gameobject/trait/UnlandableTrait';
import { UnloadFireTask } from '@/game/gameobject/task/UnloadFireTask';
import { UpdateQueueActionFactory } from '@/game/action/factories/UpdateQueueActionFactory';
import { Variable } from '@/data/map/Variable';
import { Vector2 } from '@/game/math/Vector2';
import { Vector3 } from '@/game/math/Vector3';
import { Vehicle } from '@/game/gameobject/Vehicle';
import { VeteranTrait } from '@/game/gameobject/trait/VeteranTrait';
import { WaitForBuildUpTask } from '@/game/gameobject/task/WaitForBuildUpTask';
import { WaitMinutesTask } from '@/game/gameobject/task/system/WaitMinutesTask';
import { WaitTicksTask } from '@/game/gameobject/task/system/WaitTicksTask';
import { WallTrait } from '@/game/gameobject/trait/WallTrait';
import { Warhead } from '@/game/Warhead';
import { WarheadDetonateEvent } from '@/game/event/WarheadDetonateEvent';
import { WarpedOutTrait } from '@/game/gameobject/trait/WarpedOutTrait';
import { Weapon } from '@/game/Weapon';
import { WeaponFireEvent } from '@/game/event/WeaponFireEvent';
import { WeaponInfo } from '@/game/WeaponInfo';
import { WeaponTargeting } from '@/game/WeaponTargeting';
import { WingedLocomotor } from '@/game/gameobject/locomotor/WingedLocomotor';
import { World } from '@/game/World';
import { ZoneEntryCondition } from '@/game/trigger/condition/ZoneEntryCondition';

// The module keeps PlayerPair private. Ask Alliances for a mutual pair without
// modifying a real house or registering a class by its runtime name.
function pairClass(): Function {
    const alliances = new Alliances(new PlayerList());
    const first = {} as Player, second = {} as Player;
    alliances.makeAlly(first, second);
    alliances.makeAlly(second, first);
    return alliances.findByPlayers(first, second)!.players.constructor;
}

import { ObjectArt } from '../art/ObjectArt';
import { ObjectRules } from '../rules/ObjectRules';
import { DebrisRules } from '../rules/DebrisRules';
import { GasParticle } from '../gas/GasParticle';
import { TriggerMovieEvent } from '../event/TriggerScreenEvents';
import { FinishSale } from '../ConstructionWorker';
import { ClearOreSite } from '../order/GuardAreaOrder';
import { StartAreaGuard } from '../order/GuardAreaOrder';
import { CheckPickupTile } from '../order/EnterTransportOrder';
import { ApproachPassenger } from '../order/EnterTransportOrder';
import { ToggleDeployment } from '../order/DeployOrder';
import { EvacuateGarrison } from '../order/DeployOrder';
import { ReleaseBunker } from '../order/DeployOrder';
import { ReleaseAbsorbed } from '../order/DeployOrder';
import { FinishFlight } from '../gameobject/trait/UnlandableTrait';
import { ResetGuard } from '../gameobject/trait/UnitOrderTrait';
import { FinishGuardReturn } from '../gameobject/trait/AttackTrait';
import { FinishAirstrike } from '../gameobject/trait/AirstrikeTrait';
import { DetonateMissile } from '../gameobject/trait/AirSpawnTrait';
import { CheckHospitalApproach } from '../gameobject/task/EnterHospitalTask';
import { FinishBuildUp } from '../gameobject/task/WaitForBuildUpTask';
import { CrashDockedUnit } from '../gameobject/trait/DockTrait';
import { BeginFactoryExit } from '../gameobject/trait/FactoryTrait';
import { CheckDockApproach } from '../gameobject/task/MoveToDockTask';
import { CheckDockMove } from '../gameobject/task/MoveToDockTask';
import { CheckRefineryQueue } from '../gameobject/task/harvester/ReturnOreTask';
import { CheckRefineryDock } from '../gameobject/task/harvester/ReturnOreTask';
import { RetryOreWait } from '../gameobject/task/harvester/GatherOreTask';
import { RetryOreMove } from '../gameobject/task/harvester/GatherOreTask';
import { CheckTransportApproach } from '../gameobject/task/EnterTransportTask';
import { FinishEvacuationStep } from '../gameobject/task/EvacuateTransportTask';
// Use the queue's actual dependency even when the package manager nests it.
const ScoutHeap = (new PriorityQueue<number>((a, b) => a - b) as any)._heap.constructor;

export const classes = new Map<string, Function>([
    ['ActionBatcher', ActionBatcher],
    ['ActionsApi', ActionsApi],
    ['ActivateSuperWeaponAction', ActivateSuperWeaponAction],
    ['AiTriggerDatabase', AiTriggerDatabase],
    ['AntiAirStaticDefence', AntiAirStaticDefence],
    ['AntiGroundStaticDefence', AntiGroundStaticDefence],
    ['ArtilleryUnit', ArtilleryUnit],
    ['AttackMission', AttackMission],
    ['AttackMissionFactory', AttackMissionFactory],
    ['BaseBuildingMission', BaseBuildingMission],
    ['BasicAirUnit', BasicAirUnit],
    ['BasicBuilding', BasicBuilding],
    ['BasicGroundUnit', BasicGroundUnit],
    ['BasicIncrementalGridCache', BasicIncrementalGridCache],
    ['BatchableAction', BatchableAction],
    ['BuildSpaceCache', BuildSpaceCache],
    ['DummyBot', DummyBot],
    ['BuiltInBot', BuiltInBot],
    ['BuiltInBotAdapter', BuiltInBotAdapter],
    ['Circle', Circle],
    ['CombatSquad', CombatSquad],
    ['DebugAction', DebugAction],
    ['DebugCommand', DebugCommand],
    ['DefaultStrategy', DefaultStrategy],
    ['DefenceMission', DefenceMission],
    ['DefenceMissionFactory', DefenceMissionFactory],
    ['DropPlayerAction', DropPlayerAction],
    ['DualPurposeStaticDefence', DualPurposeStaticDefence],
    ['EngineerMission', EngineerMission],
    ['EngineerMissionFactory', EngineerMissionFactory],
    ['ExpansionMission', ExpansionMission],
    ['ExpansionMissionFactory', ExpansionMissionFactory],
    ['GarrisonMission', GarrisonMission],
    ['GarrisonMissionFactory', GarrisonMissionFactory],
    ['GlobalThreat', GlobalThreat],
    ['Harvester', Harvester],
    ['LoggerApi', LoggerApi],
    ['MatchAwarenessImpl', MatchAwarenessImpl],
    ['MissionController', MissionController],
    ['NoAction', NoAction],
    ['ObserveGameAction', ObserveGameAction],
    ['OrderUnitsAction', OrderUnitsAction],
    ['PackConyardMission', PackConyardMission],
    ['PingLocationAction', PingLocationAction],
    ['PlaceBuildingAction', PlaceBuildingAction],
    ['PowerPlant', PowerPlant],
    ['PrioritisedScoutTarget', PrioritisedScoutTarget],
    ['PriorityQueue', PriorityQueue],
    ['ProductionApi', ProductionApi],
    ['Quadtree', Quadtree],
    ['QueueController', QueueController],
    ['ResignGameAction', ResignGameAction],
    ['ResourceCollectionBuilding', ResourceCollectionBuilding],
    ['RetreatMission', RetreatMission],
    ['ScoutHeap', ScoutHeap],
    ['ScoutingManager', ScoutingManager],
    ['ScoutingMission', ScoutingMission],
    ['ScoutingMissionFactory', ScoutingMissionFactory],
    ['SectorCache', SectorCache],
    ['SelectUnitsAction', SelectUnitsAction],
    ['SellObjectAction', SellObjectAction],
    ['SequentialScanStrategy', SequentialScanStrategy],
    ['SpyMission', SpyMission],
    ['SpyMissionFactory', SpyMissionFactory],
    ['StagedScanStrategy', StagedScanStrategy],
    ['SuperweaponOfficer', SuperweaponOfficer],
    ['ToggleAllianceAction', ToggleAllianceAction],
    ['ToggleRepairAction', ToggleRepairAction],
    ['UpdateQueueAction', UpdateQueueAction],
    ['PlayerPair', pairClass()],
    ['MersenneTwister', MersenneTwister],
    ['TypeArray', (new TeamData(undefined!) as any).teamTypeArray.constructor],
    ['ArrayBuffer', ArrayBuffer],
    ['BigInt64Array', BigInt64Array],
    ['BigUint64Array', BigUint64Array],
    ['Object', Object],
    ['Array', Array],
    ['Map', Map],
    ['Set', Set],
    ['Uint8Array', Uint8Array],
    ['Uint8ClampedArray', Uint8ClampedArray],
    ['Uint16Array', Uint16Array],
    ['Uint32Array', Uint32Array],
    ['Int8Array', Int8Array],
    ['Int16Array', Int16Array],
    ['Int32Array', Int32Array],
    ['Float32Array', Float32Array],
    ['Float64Array', Float64Array],
    ['AbsorbIntoBuildingTask', AbsorbIntoBuildingTask],
    ['AbsorbTrait', AbsorbTrait],
    ['ActionFactory', ActionFactory],
    ['ActionQueue', ActionQueue],
    ['ActivateSuperWeaponActionFactory', ActivateSuperWeaponActionFactory],
    ['AgentTrait', AgentTrait],
    ['AiTriggerSelection', AiTriggerSelection],
    ['AiTriggerType', AiTriggerType],
    ['AirSpawnTrait', AirSpawnTrait],
    ['Aircraft', Aircraft],
    ['AirportBoundTrait', AirportBoundTrait],
    ['AirstrikeTrait', AirstrikeTrait],
    ['AllianceChangeEvent', AllianceChangeEvent],
    ['Alliances', Alliances],
    ['AmbientLightCondition', AmbientLightCondition],
    ['AmmoTrait', AmmoTrait],
    ['AnimFrameClock', AnimFrameClock],
    ['AnimTerrainEffect', AnimTerrainEffect],
    ['AnimToInfantryTrait', AnimToInfantryTrait],
    ['AnyEventCondition', AnyEventCondition],
    ['ArmedTrait', ArmedTrait],
    ['AttackMoveOrder', AttackMoveOrder],
    ['AttackMoveTargetTask', AttackMoveTargetTask],
    ['AttackMoveTask', AttackMoveTask],
    ['AttackOrder', AttackOrder],
    ['AttackTask', AttackTask],
    ['AttackTrait', AttackTrait],
    ['AttackedByHouseCondition', AttackedByHouseCondition],
    ['AttackerInfo', AttackerInfo],
    ['AutoCrushTrait', AutoCrushTrait],
    ['AutoRepairTrait', AutoRepairTrait],
    ['BerserkTrait', BerserkTrait],
    ['BotFactory', BotFactory],
    ['BotManager', BotManager],
    ['Box2', Box2],
    ['BoxedVar', BoxedVar],
    ['BridgeRepairEvent', BridgeRepairEvent],
    ['BridgeTrait', BridgeTrait],
    ['Bridges', Bridges],
    ['BuildObjectTypeCondition', BuildObjectTypeCondition],
    ['BuildStatusChangeEvent', BuildStatusChangeEvent],
    ['Building', Building],
    ['BuildingCaptureEvent', BuildingCaptureEvent],
    ['BuildingEvacuateEvent', BuildingEvacuateEvent],
    ['BuildingExistsCondition', BuildingExistsCondition],
    ['BuildingFailedPlaceEvent', BuildingFailedPlaceEvent],
    ['BuildingGarrisonEvent', BuildingGarrisonEvent],
    ['BuildingInfiltrationEvent', BuildingInfiltrationEvent],
    ['BuildingPlaceEvent', BuildingPlaceEvent],
    ['BuildingRepairFullEvent', BuildingRepairFullEvent],
    ['BuildingRepairStartEvent', BuildingRepairStartEvent],
    ['BulletFuse', BulletFuse],
    ['C4ChargeTrait', C4ChargeTrait],
    ['CabHutTrait', CabHutTrait],
    ['ObjectArt', ObjectArt],
    ['ObjectRules', ObjectRules],
    ['DebrisRules', DebrisRules],
    ['GasParticle', GasParticle],
    ['TriggerMovieEvent', TriggerMovieEvent],
    ['FinishSale', FinishSale],
    ['ClearOreSite', ClearOreSite],
    ['StartAreaGuard', StartAreaGuard],
    ['CheckPickupTile', CheckPickupTile],
    ['ApproachPassenger', ApproachPassenger],
    ['ToggleDeployment', ToggleDeployment],
    ['EvacuateGarrison', EvacuateGarrison],
    ['ReleaseBunker', ReleaseBunker],
    ['ReleaseAbsorbed', ReleaseAbsorbed],
    ['FinishFlight', FinishFlight],
    ['ResetGuard', ResetGuard],
    ['FinishGuardReturn', FinishGuardReturn],
    ['FinishAirstrike', FinishAirstrike],
    ['DetonateMissile', DetonateMissile],
    ['CheckHospitalApproach', CheckHospitalApproach],
    ['FinishBuildUp', FinishBuildUp],
    ['CrashDockedUnit', CrashDockedUnit],
    ['BeginFactoryExit', BeginFactoryExit],
    ['CheckDockApproach', CheckDockApproach],
    ['CheckDockMove', CheckDockMove],
    ['CheckRefineryQueue', CheckRefineryQueue],
    ['CheckRefineryDock', CheckRefineryDock],
    ['RetryOreWait', RetryOreWait],
    ['RetryOreMove', RetryOreMove],
    ['CheckTransportApproach', CheckTransportApproach],
    ['FinishEvacuationStep', FinishEvacuationStep],
    ['CallbackTask', CallbackTask],
    ['CaptureBuildingTask', CaptureBuildingTask],
    ['CaptureOrder', CaptureOrder],
    ['CheerEvent', CheerEvent],
    ['CheerOrder', CheerOrder],
    ['CheerTask', CheerTask],
    ['ChronoLocomotor', ChronoLocomotor],
    ['ChronoScreenEffectEvent', ChronoScreenEffectEvent],
    ['ChronoSphereEffect', ChronoSphereEffect],
    ['CloakableTrait', CloakableTrait],
    ['CollisionHelper', CollisionHelper],
    ['Color', Color],
    ['ComesNearWaypointCondition', ComesNearWaypointCondition],
    ['CompositeDisposable', CompositeDisposable],
    ['ConstructionWorker', ConstructionWorker],
    ['Coords', Coords],
    ['CountdownTimer', CountdownTimer],
    ['Country', Country],
    ['CrashableTrait', CrashableTrait],
    ['CrateBonuses', CrateBonuses],
    ['CrateGeneratorTrait', CrateGeneratorTrait],
    ['CratePickupEvent', CratePickupEvent],
    ['CreditsBelowCondition', CreditsBelowCondition],
    ['CreditsExceedCondition', CreditsExceedCondition],
    ['CrewedTrait', CrewedTrait],
    ['CrossHorizLineCondition', CrossHorizLineCondition],
    ['CrossVertLineCondition', CrossVertLineCondition],
    ['CubicBezierCurve3', CubicBezierCurve3],
    ['CurvePath', CurvePath],
    ['Cylindrical', Cylindrical],
    ['Debris', Debris],
    ['DebugActionFactory', DebugActionFactory],
    ['DelayedKillTrait', DelayedKillTrait],
    ['ToggleDeploymentTask', ToggleDeploymentTask],
    ['DeployIntoTask', DeployIntoTask],
    ['DeployNotAllowedEvent', DeployNotAllowedEvent],
    ['DeployOrder', DeployOrder],
    ['DeployerTrait', DeployerTrait],
    ['DestroyedAllBuildingsCondition', DestroyedAllBuildingsCondition],
    ['DestroyedAllCondition', DestroyedAllCondition],
    ['DestroyedAllUnitsCondition', DestroyedAllUnitsCondition],
    ['DestroyedAllUnitsLandCondition', DestroyedAllUnitsLandCondition],
    ['DestroyedAllUnitsNavalCondition', DestroyedAllUnitsNavalCondition],
    ['DestroyedBuildingsCondition', DestroyedBuildingsCondition],
    ['DestroyedUnitsCondition', DestroyedUnitsCondition],
    ['DisguiseTrait', DisguiseTrait],
    ['DiskLaserStepEvent', DiskLaserStepEvent],
    ['DiskLaserTrait', DiskLaserTrait],
    ['DockOrder', DockOrder],
    ['DockTrait', DockTrait],
    ['DockableTrait', DockableTrait],
    ['DrainTrait', DrainTrait],
    ['DrainableTrait', DrainableTrait],
    ['DriveLocomotor', DriveLocomotor],
    ['DropPlayerActionFactory', DropPlayerActionFactory],
    ['ElapsedScenarioTimeCondition', ElapsedScenarioTimeCondition],
    ['ElapsedTimeCondition', ElapsedTimeCondition],
    ['EnterBuildingTask', EnterBuildingTask],
    ['EnterBunkerTask', EnterBunkerTask],
    ['EnterHospitalTask', EnterHospitalTask],
    ['EnterObjectEvent', EnterObjectEvent],
    ['EnterRecyclerTask', EnterRecyclerTask],
    ['EnterTileEvent', EnterTileEvent],
    ['EnterTransportEvent', EnterTransportEvent],
    ['EnterTransportOrder', EnterTransportOrder],
    ['EnterTransportTask', EnterTransportTask],
    ['EnteredByCondition', EnteredByCondition],
    ['Euler', Euler],
    ['EvacuateTransportTask', EvacuateTransportTask],
    ['EventDispatcher', EventDispatcher],
    ['EventsApi', EventsApi],
    ['ExitFactoryTask', ExitFactoryTask],
    ['FacingUtil', FacingUtil],
    ['FactoryProduceUnitEvent', FactoryProduceUnitEvent],
    ['FactoryDoorHoldTask', doorHoldTask().constructor],
    ['FactoryTrait', FactoryTrait],
    ['FlhCoords', FlhCoords],
    ['FootLocomotor', FootLocomotor],
    ['ForceShieldEffect', ForceShieldEffect],
    ['FreeUnitTrait', FreeUnitTrait],
    ['Game', Game],
    ['GameApi', GameApi],
    ['GameEventBus', GameEventBus],
    ['GameMap', GameMap],
    ['GameObject', GameObject],
    ['GapGeneratorTrait', GapGeneratorTrait],
    ['GarrisonBuildingTask', GarrisonBuildingTask],
    ['GarrisonTrait', GarrisonTrait],
    ['GasCloudTrait', GasCloudTrait],
    ['GasParticleSystem', GasParticleSystem],
    ['GateDoorEvent', GateDoorEvent],
    ['GateTrait', GateTrait],
    ['GatherOrder', GatherOrder],
    ['GatherOreTask', GatherOreTask],
    ['GattlingStageUpEvent', GattlingStageUpEvent],
    ['GattlingTrait', GattlingTrait],
    ['GeneticConverterEffect', GeneticConverterEffect],
    ['GlobalVariableCondition', GlobalVariableCondition],
    ['GrinderTrait', GrinderTrait],
    ['GuardAreaOrder', GuardAreaOrder],
    ['GuardExitTask', guardExitConstructor()],
    ['GunnerTrait', GunnerTrait],
    ['StartHarvesterTask', StartHarvesterTask],
    ['HarvesterTrait', HarvesterTrait],
    ['HealthChangeEvent', HealthChangeEvent],
    ['HealthTrait', HealthTrait],
    ['HelipadTrait', HelipadTrait],
    ['HospitalTrait', HospitalTrait],
    ['HouseAngerTrait', HouseAngerTrait],
    ['HouseFactory', HouseFactory],
    ['HouseProduction', HouseProduction],
    ['HouseSelfHealTrait', HouseSelfHealTrait],
    ['HoverBobTrait', HoverBobTrait],
    ['HoverHeading', HoverHeading],
    ['HoverLocomotor', HoverLocomotor],
    ['HoverMotion', HoverMotion],
    ['HuntTask', HuntTask],
    ['RescueTask', RescueTask],
    ['IdleActionTrait', IdleActionTrait],
    ['Infantry', Infantry],
    ['InfiltrateBuildingTask', InfiltrateBuildingTask],
    ['InflictDamageEvent', InflictDamageEvent],
    ['IniFile', IniFile],
    ['IniSection', IniSection],
    ['InsufficientFundsEvent', InsufficientFundsEvent],
    ['InvulnerableTrait', InvulnerableTrait],
    ['IronCurtainEffect', IronCurtainEffect],
    ['JumpjetLocomotor', JumpjetLocomotor],
    ['LeaveTransportEvent', LeaveTransportEvent],
    ['LightningStormCloudEvent', LightningStormCloudEvent],
    ['LightningStormEffect', LightningStormEffect],
    ['LightningStormManifestEvent', LightningStormManifestEvent],
    ['LineCurve', LineCurve],
    ['LocalVariableCondition', LocalVariableCondition],
    ['Locomotor', Locomotor],
    ['LocomotorFactory', LocomotorFactory],
    ['LosHelper', LosHelper],
    ['FullPowerCondition', FullPowerCondition],
    ['LowPowerCondition', LowPowerCondition],
    ['MagnetizedTrait', MagnetizedTrait],
    ['MapApi', MapApi],
    ['MapBounds', MapBounds],
    ['MapLighting', MapLighting],
    ['MapLightingTrait', MapLightingTrait],
    ['MapRadiationTrait', MapRadiationTrait],
    ['MapShroud', MapShroud],
    ['MapShroudTrait', MapShroudTrait],
    ['Matrix4', Matrix4],
    ['MindControlOverloadDamageEvent', MindControlOverloadDamageEvent],
    ['MindControlOverloadEvent', MindControlOverloadEvent],
    ['MindControllableTrait', MindControllableTrait],
    ['MindControllerTrait', MindControllerTrait],
    ['MissileLocomotor', MissileLocomotor],
    ['MissileSpawnTrait', MissileSpawnTrait],
    ['MorphIntoTask', MorphIntoTask],
    ['MoveAsideTask', MoveAsideTask],
    ['MoveInWeaponRangeTask', MoveInWeaponRangeTask],
    ['MoveInsideTask', MoveInsideTask],
    ['MoveOrder', MoveOrder],
    ['MoveOutsideTask', MoveOutsideTask],
    ['MovePositionHelper', MovePositionHelper],
    ['MoveTargetTask', MoveTargetTask],
    ['MoveTask', MoveTask],
    ['MoveToBlockTask', MoveToBlockTask],
    ['TickDockOrder', TickDockOrder],
    ['MoveToDockTask', MoveToDockTask],
    ['MoveTrait', MoveTrait],
    ['NoActionFactory', NoActionFactory],
    ['NoEventCondition', NoEventCondition],
    ['NoFactoriesLeftCondition', NoFactoriesLeftCondition],
    ['NukeEffect', NukeEffect],
    ['ObjectAttackedEvent', ObjectAttackedEvent],
    ['ObjectCloakChangeEvent', ObjectCloakChangeEvent],
    ['ObjectCrashingEvent', ObjectCrashingEvent],
    ['ObjectDestroyEvent', ObjectDestroyEvent],
    ['ObjectDisguiseChangeEvent', ObjectDisguiseChangeEvent],
    ['ObjectFactory', ObjectFactory],
    ['ObjectLandEvent', ObjectLandEvent],
    ['ObjectLiftOffEvent', ObjectLiftOffEvent],
    ['ObjectMorphEvent', ObjectMorphEvent],
    ['ObjectOwnerChangeEvent', ObjectOwnerChangeEvent],
    ['ObjectPosition', ObjectPosition],
    ['ObjectSellEvent', ObjectSellEvent],
    ['ObjectSpawnEvent', ObjectSpawnEvent],
    ['ObjectTeleportEvent', ObjectTeleportEvent],
    ['ObjectUnspawnEvent', ObjectUnspawnEvent],
    ['ObserveGameActionFactory', ObserveGameActionFactory],
    ['OccupyOrder', OccupyOrder],
    ['OilDerrickTrait', OilDerrickTrait],
    ['OpenToppedTrait', OpenToppedTrait],
    ['Order', Order],
    ['OrderActionContext', OrderActionContext],
    ['OrderFactory', OrderFactory],
    ['OrderUnitsActionFactory', OrderUnitsActionFactory],
    ['Overlay', Overlay],
    ['OverpoweredTrait', OverpoweredTrait],
    ['PackBuildingTask', PackBuildingTask],
    ['PanicTrait', PanicTrait],
    ['ParadropEffect', ParadropEffect],
    ['ParadropMissionTask', ParadropMissionTask],
    ['ParadropTask', ParadropTask],
    ['ParasiteableTrait', ParasiteableTrait],
    ['PickupCrateAnyCondition', PickupCrateAnyCondition],
    ['PingLocationActionFactory', PingLocationActionFactory],
    ['PingLocationEvent', PingLocationEvent],
    ['PlaceBuildingActionFactory', PlaceBuildingActionFactory],
    ['PlainKindCondition', PlainKindCondition],
    ['PlantC4Task', PlantC4Task],
    ['Player', Player],
    ['PlayerDefeatedEvent', PlayerDefeatedEvent],
    ['PlayerDroppedEvent', PlayerDroppedEvent],
    ['PlayerList', PlayerList],
    ['PlayerResignedEvent', PlayerResignedEvent],
    ['PowerChangeEvent', PowerChangeEvent],
    ['PowerLowEvent', PowerLowEvent],
    ['PowerRestoreEvent', PowerRestoreEvent],
    ['PlayerPowerTrait', PlayerPowerTrait],
    ['PowerTrait', PowerTrait],
    ['PoweredTrait', PoweredTrait],
    ['PrimaryFactoryChangeEvent', PrimaryFactoryChangeEvent],
    ['PrismTrait', PrismTrait],
    ['Prng', Prng],
    ['Production', Production],
    ['ProductionQueue', ProductionQueue],
    ['ResizeAircraftQueue', ResizeAircraftQueue],
    ['ProductionTrait', ProductionTrait],
    ['SetLaunchSpeed', SetLaunchSpeed],
    ['AimProjectile', AimProjectile],
    ['Projectile', Projectile],
    ['PsychicDetectorTrait', PsychicDetectorTrait],
    ['PsychicDominatorEffect', PsychicDominatorEffect],
    ['PsychicRevealEffect', PsychicRevealEffect],
    ['QuadTree', QuadTree],
    ['QuadraticBezierCurve', QuadraticBezierCurve],
    ['Quaternion', Quaternion],
    ['RadarEvent', RadarEvent],
    ['RadarOnOffEvent', RadarOnOffEvent],
    ['PlayerRadarTrait', PlayerRadarTrait],
    ['RadarTrait', RadarTrait],
    ['RallyPointChangeEvent', RallyPointChangeEvent],
    ['RallyTrait', RallyTrait],
    ['RandomDelayCondition', RandomDelayCondition],
    ['RangeHelper', RangeHelper],
    ['RepairBuildingTask', RepairBuildingTask],
    ['RepairOrder', RepairOrder],
    ['ResignGameActionFactory', ResignGameActionFactory],
    ['ReturnOreTask', ReturnOreTask],
    ['ReturnToMinerTask', ReturnToMinerTask],
    ['RobotControlTrait', RobotControlTrait],
    ['RulesApi', RulesApi],
    ['ScatterOrder', ScatterOrder],
    ['ScatterPositionHelper', ScatterPositionHelper],
    ['ScatterTask', ScatterTask],
    ['ScriptType', ScriptType],
    ['SelectUnitsActionFactory', SelectUnitsActionFactory],
    ['SelectionList', SelectionList],
    ['SelectionModel', SelectionModel],
    ['SelfHealingTrait', SelfHealingTrait],
    ['SellObjectActionFactory', SellObjectActionFactory],
    ['SellTrait', SellTrait],
    ['SensorsTrait', SensorsTrait],
    ['CloakSensorMap', CloakSensorMap],
    ['SharedDetectCloakTrait', SharedDetectCloakTrait],
    ['PlayerSharedDetectDisguiseTrait', PlayerSharedDetectDisguiseTrait],
    ['SharedDetectDisguiseTrait', SharedDetectDisguiseTrait],
    ['ShipSubmergeChangeEvent', ShipSubmergeChangeEvent],
    ['SlaveMinerTrait', SlaveMinerTrait],
    ['Smudge', Smudge],
    ['SpawnDebrisTrait', SpawnDebrisTrait],
    ['SpawnLinkTrait', SpawnLinkTrait],
    ['Spherical', Spherical],
    ['SpiedByCondition', SpiedByCondition],
    ['SpyEnteringAsHouseCondition', SpyEnteringAsHouseCondition],
    ['SpyEnteringAsInfantryCondition', SpyEnteringAsInfantryCondition],
    ['SpyPlaneEffect', SpyPlaneEffect],
    ['SpySatChangeEvent', SpySatChangeEvent],
    ['StalemateDetectEvent', StalemateDetectEvent],
    ['StalemateDetectTrait', StalemateDetectTrait],
    ['StandingMissionTask', StandingMissionTask],
    ['StopOrder', StopOrder],
    ['SubmergibleTrait', SubmergibleTrait],
    ['SuperWeapon', SuperWeapon],
    ['SuperWeaponActivateEvent', SuperWeaponActivateEvent],
    ['SuperWeaponEffect', SuperWeaponEffect],
    ['SuperWeaponReadyEvent', SuperWeaponReadyEvent],
    ['SuperWeaponTrait', SuperWeaponTrait],
    ['PlayerSuperWeaponsTrait', PlayerSuperWeaponsTrait],
    ['SuperWeaponsTrait', SuperWeaponsTrait],
    ['TankBunkerTrait', TankBunkerTrait],
    ['Target', Target],
    ['TargetUtil', TargetUtil],
    ['Task', Task],
    ['TaskForce', TaskForce],
    ['TaskGroup', TaskGroup],
    ['TaskRunner', TaskRunner],
    ['Team', Team],
    ['TeamData', TeamData],
    ['TeamLeavesMapCondition', TeamLeavesMapCondition],
    ['TeamType', TeamType],
    ['Techno', Techno],
    ['TechnoTypeExistsCondition', TechnoTypeExistsCondition],
    ['TeleportMoveToRefineryTask', TeleportMoveToRefineryTask],
    ['TemporalTrait', TemporalTrait],
    ['TemporalWarpStartEvent', TemporalWarpStartEvent],
    ['Terrain', Terrain],
    ['MapTerrain', MapTerrain],
    ['TiberiumTrait', TiberiumTrait],
    ['TiberiumTreeTrait', TiberiumTreeTrait],
    ['TileCollection', TileCollection],
    ['TileOcclusion', TileOcclusion],
    ['TileOccupation', TileOccupation],
    ['TileSet', TileSet],
    ['TileSetAnim', TileSetAnim],
    ['TileSetEntry', TileSetEntry],
    ['TileSets', TileSets],
    ['TilterTrait', TilterTrait],
    ['Timer', Timer],
    ['TimerExpiredCondition', TimerExpiredCondition],
    ['TmpFile', TmpFile],
    ['TmpImage', TmpImage],
    ['TntChargeTrait', TntChargeTrait],
    ['ToggleAllianceActionFactory', ToggleAllianceActionFactory],
    ['ToggleRepairActionFactory', ToggleRepairActionFactory],
    ['Traits', Traits],
    ['TransportTrait', TransportTrait],
    ['IonBlastEvent', IonBlastEvent],
    ['TriggerAnimEvent', TriggerAnimEvent],
    ['TriggerCameoFlashEvent', TriggerCameoFlashEvent],
    ['TriggerCameraPanEvent', TriggerCameraPanEvent],
    ['TriggerThemeEvent', TriggerThemeEvent],
    ['TriggerConditionFactory', TriggerConditionFactory],
    ['TriggerEvaEvent', TriggerEvaEvent],
    ['TriggerExecutorFactory', TriggerExecutorFactory],
    ['TriggerInputLockEvent', TriggerInputLockEvent],
    ['TriggerManager', TriggerManager],
    ['TriggerSidebarTabEvent', TriggerSidebarTabEvent],
    ['TriggerSoundFxEvent', TriggerSoundFxEvent],
    ['TriggerStopSoundFxEvent', TriggerStopSoundFxEvent],
    ['TriggerTextEvent', TriggerTextEvent],
    ['TurnTask', TurnTask],
    ['TurretTrait', TurretTrait],
    ['UndeployIntoTask', UndeployIntoTask],
    ['Unit', Unit],
    ['UnitDeployUndeployEvent', UnitDeployUndeployEvent],
    ['UnitOrderTrait', UnitOrderTrait],
    ['UnitPromoteEvent', UnitPromoteEvent],
    ['UnitRecycleEvent', UnitRecycleEvent],
    ['UnitReloadTrait', UnitReloadTrait],
    ['UnitRepairFinishEvent', UnitRepairFinishEvent],
    ['UnitRepairStartEvent', UnitRepairStartEvent],
    ['UnitRepairTrait', UnitRepairTrait],
    ['UnitSelection', UnitSelection],
    ['UnitSelectionLite', UnitSelectionLite],
    ['UnlandableTrait', UnlandableTrait],
    ['UnloadFireTask', UnloadFireTask],
    ['UpdateQueueActionFactory', UpdateQueueActionFactory],
    ['Variable', Variable],
    ['ThreeVector2', ThreeVector2],
    ['Vector2', Vector2],
    ['Vector3', Vector3],
    ['Vehicle', Vehicle],
    ['VeteranTrait', VeteranTrait],
    ['WaitForBuildUpTask', WaitForBuildUpTask],
    ['WaitMinutesTask', WaitMinutesTask],
    ['WaitTicksTask', WaitTicksTask],
    ['WallTrait', WallTrait],
    ['Warhead', Warhead],
    ['WarheadDetonateEvent', WarheadDetonateEvent],
    ['WarpedOutTrait', WarpedOutTrait],
    ['Weapon', Weapon],
    ['WeaponFireEvent', WeaponFireEvent],
    ['WeaponInfo', WeaponInfo],
    ['WeaponTargeting', WeaponTargeting],
    ['WingedLocomotor', WingedLocomotor],
    ['World', World],
    ['ZoneEntryCondition', ZoneEntryCondition],
]);

export const classIds = new Map([...classes].map(([id, ctor]) => [ctor.prototype, id]));

// ceiling: buildingExit keeps this subclass private. Obtain its prototype
// through the hospital exit path until buildingExit exports GuardExitTask.
function guardExitConstructor() {
    const tile = { rx: 1, ry: 1 };
    const hospital = {
        tile, rules: { hospital: true }, art: { art: { getString: () => '1x1' } },
        getFoundation: () => ({ width: 1, height: 1 }),
    };
    const map = {
        tiles: { getByMapCoords: () => tile }, isWithinBounds: () => true,
        terrain: { getPassableSpeed: () => 1, findObstacles: () => [] },
        getGroundObjectsOnTile: () => [],
    };
    let task: any;
    const man = { rules: {}, position: {}, unitOrderTrait: { addTask: (value: any) => { task = value; } } };
    kickOut({ map, spawnObject() {} } as any, hospital as any, man, tile as any, new Map());
    return task.constructor;
}

// ceiling: FactoryTrait keeps its door task private. Capture the task
// through production until the module exports its constructor.
export function doorHoldTask() {
    const factory = Object.assign(Object.create(FactoryTrait.prototype), {
        type: FactoryType.UnitType,
        computeInternalRallyPoint() {},
        computeExitCoords: () => ({ rx: 0, ry: 0 }),
        pollDoorMission() {},
    });
    const unit = { rules: {}, isInfantry: () => false, unitOrderTrait: { addTask() {} } };
    const building = { rules: { weaponsFactory: true }, rallyTrait: { getRallyPoint() {} } };
    factory.produceGroundUnitAt(building, { rules: {} }, {
        createUnitForPlayer: () => unit, spawnObject() {},
        map: { tiles: { getByMapCoords() {} } },
        traits: { filter: () => [] }, events: { dispatch() {} },
    });
    return factory.doorHold;
}
