import { TriggerEventType } from "@/data/map/trigger/TriggerEventType";
import { ObjectType } from "@/engine/type/ObjectType";
import { AmbientLightCondition } from "@/game/trigger/condition/AmbientLightCondition";
import { AnyEventCondition } from "@/game/trigger/condition/AnyEventCondition";
import { AttackedByHouseCondition } from "@/game/trigger/condition/AttackedByHouseCondition";
import { BuildingExistsCondition } from "@/game/trigger/condition/BuildingExistsCondition";
import { BuildObjectTypeCondition } from "@/game/trigger/condition/BuildObjectTypeCondition";
import { ComesNearWaypointCondition } from "@/game/trigger/condition/ComesNearWaypointCondition";
import { CreditsBelowCondition } from "@/game/trigger/condition/CreditsBelowCondition";
import { CreditsExceedCondition } from "@/game/trigger/condition/CreditsExceedCondition";
import { CrossHorizLineCondition } from "@/game/trigger/condition/CrossHorizLineCondition";
import { CrossVertLineCondition } from "@/game/trigger/condition/CrossVertLineCondition";
import { DestroyedAllBuildingsCondition } from "@/game/trigger/condition/DestroyedAllBuildingsCondition";
import { DestroyedAllCondition } from "@/game/trigger/condition/DestroyedAllCondition";
import { DestroyedAllUnitsCondition } from "@/game/trigger/condition/DestroyedAllUnitsCondition";
import { DestroyedAllUnitsLandCondition } from "@/game/trigger/condition/DestroyedAllUnitsLandCondition";
import { DestroyedAllUnitsNavalCondition } from "@/game/trigger/condition/DestroyedAllUnitsNavalCondition";
import { DestroyedBuildingsCondition } from "@/game/trigger/condition/DestroyedBuildingsCondition";
import { DestroyedUnitsCondition } from "@/game/trigger/condition/DestroyedUnitsCondition";
import { ElapsedScenarioTimeCondition } from "@/game/trigger/condition/ElapsedScenarioTimeCondition";
import { ElapsedTimeCondition } from "@/game/trigger/condition/ElapsedTimeCondition";
import { EnteredByCondition } from "@/game/trigger/condition/EnteredByCondition";
import { GlobalVariableCondition } from "@/game/trigger/condition/GlobalVariableCondition";
import { LocalVariableCondition } from "@/game/trigger/condition/LocalVariableCondition";
import { FullPowerCondition } from "@/game/trigger/condition/FullPowerCondition";
import { LowPowerCondition } from "@/game/trigger/condition/LowPowerCondition";
import { NoEventCondition } from "@/game/trigger/condition/NoEventCondition";
import { NoFactoriesLeftCondition } from "@/game/trigger/condition/NoFactoriesLeftCondition";
import { TechnoTypeExistsCondition } from "@/game/trigger/condition/TechnoTypeExistsCondition";
import { PlainKindCondition } from "@/game/trigger/condition/PlainKindCondition";
import { PickupCrateAnyCondition } from "@/game/trigger/condition/PickupCrateAnyCondition";
import { RandomDelayCondition } from "@/game/trigger/condition/RandomDelayCondition";
import { SpiedByCondition } from "@/game/trigger/condition/SpiedByCondition";
import { SpyEnteringAsHouseCondition } from "@/game/trigger/condition/SpyEnteringAsHouseCondition";
import { SpyEnteringAsInfantryCondition } from "@/game/trigger/condition/SpyEnteringAsInfantryCondition";
import { TeamLeavesMapCondition } from "@/game/trigger/condition/TeamLeavesMapCondition";
import { TimerExpiredCondition } from "@/game/trigger/condition/TimerExpiredCondition";
import { ZoneEntryCondition } from "@/game/trigger/condition/ZoneEntryCondition";
export class TriggerConditionFactory {
    create(e: any, t: any) {
        switch (e.type) {
            case TriggerEventType.NoEvent:
                return new NoEventCondition(e, t);
            case TriggerEventType.EnteredBy:
            case TriggerEventType.EnteredOrOverflownBy:
                return new EnteredByCondition(e, t);
            case TriggerEventType.SpiedBy:
                return new SpiedByCondition(e, t);
            // SPEC-TRIG-94, -108: the walk decides these kinds with no check (PlainKindCondition.ts).
            case TriggerEventType.SelectedByPlayer:
            case TriggerEventType.DiscoveredByPlayer:
            case TriggerEventType.AttackedByAny:
            case TriggerEventType.DestroyedByAny:
            case TriggerEventType.DestroyedOrCaptured:
            case TriggerEventType.DestroyedBridge:
            case TriggerEventType.FirstDamagedCombat:
            case TriggerEventType.HalfHealthCombat:
            case TriggerEventType.QuarterHealthCombat:
            case TriggerEventType.FirstDamagedAny:
            case TriggerEventType.HalfHealthAny:
            case TriggerEventType.QuarterHealthAny:
            case TriggerEventType.DestroyedOrCapturedOrInfiltrated:
            case TriggerEventType.PickupCrate:
                return new PlainKindCondition(e, t);
            case TriggerEventType.TeamLeavesMap:
                return new TeamLeavesMapCondition(e, t);
            case TriggerEventType.TechnoTypeExists:
            case TriggerEventType.TechnoTypeNotExists:
                return new TechnoTypeExistsCondition(e, t, e.type === TriggerEventType.TechnoTypeNotExists);
            case TriggerEventType.AnyEvent:
                return new AnyEventCondition(e, t);
            case TriggerEventType.DestroyedAllUnits:
                return new DestroyedAllUnitsCondition(e, t);
            case TriggerEventType.DestroyedAllBuildings:
                return new DestroyedAllBuildingsCondition(e, t);
            case TriggerEventType.DestroyedAll:
                return new DestroyedAllCondition(e, t);
            case TriggerEventType.CreditsExceed:
                return new CreditsExceedCondition(e, t);
            case TriggerEventType.ElapsedTime:
                return new ElapsedTimeCondition(e, t);
            case TriggerEventType.MissionTimerExpired:
                return new TimerExpiredCondition(e, t);
            case TriggerEventType.DestroyedBuildings:
                return new DestroyedBuildingsCondition(e, t);
            case TriggerEventType.DestroyedUnits:
                return new DestroyedUnitsCondition(e, t);
            case TriggerEventType.NoFactoriesLeft:
                return new NoFactoriesLeftCondition(e, t);
            case TriggerEventType.BuildBuilding:
                return new BuildObjectTypeCondition(e, t, ObjectType.Building);
            case TriggerEventType.BuildUnit:
                return new BuildObjectTypeCondition(e, t, ObjectType.Vehicle);
            case TriggerEventType.BuildInfantry:
                return new BuildObjectTypeCondition(e, t, ObjectType.Infantry);
            case TriggerEventType.BuildAircraft:
                return new BuildObjectTypeCondition(e, t, ObjectType.Aircraft);
            case TriggerEventType.ZoneEntryBy:
                return new ZoneEntryCondition(e, t);
            case TriggerEventType.CrossesHorizontalLine:
                return new CrossHorizLineCondition(e, t);
            case TriggerEventType.CrossesVerticalLine:
                return new CrossVertLineCondition(e, t);
            case TriggerEventType.GlobalIsSet:
                return new GlobalVariableCondition(e, t, true);
            case TriggerEventType.GlobalIsCleared:
                return new GlobalVariableCondition(e, t, false);
            case TriggerEventType.FullPower:
                return new FullPowerCondition(e, t);
            case TriggerEventType.LowPower:
                return new LowPowerCondition(e, t);
            case TriggerEventType.BuildingExists:
                return new BuildingExistsCondition(e, t);
            case TriggerEventType.ComesNearWaypoint:
                return new ComesNearWaypointCondition(e, t);
            case TriggerEventType.LocalIsSet:
                return new LocalVariableCondition(e, t, true);
            case TriggerEventType.LocalIsCleared:
                return new LocalVariableCondition(e, t, false);
            case TriggerEventType.AttackedByHouse:
                return new AttackedByHouseCondition(e, t);
            case TriggerEventType.AmbientLightBelow:
                return new AmbientLightCondition(e, t, "below");
            case TriggerEventType.AmbientLightAbove:
                return new AmbientLightCondition(e, t, "above");
            case TriggerEventType.ElapsedScenarioTime:
                return new ElapsedScenarioTimeCondition(e, t);
            case TriggerEventType.PickupCrateAny:
                return new PickupCrateAnyCondition(e, t);
            case TriggerEventType.RandomDelay:
                return new RandomDelayCondition(e, t);
            case TriggerEventType.CreditsBelow:
                return new CreditsBelowCondition(e, t);
            case TriggerEventType.SpyEnteringAsHouse:
                return new SpyEnteringAsHouseCondition(e, t);
            case TriggerEventType.SpyEnteringAsInfantry:
                return new SpyEnteringAsInfantryCondition(e, t);
            case TriggerEventType.DestroyedAllUnitsNaval:
                return new DestroyedAllUnitsNavalCondition(e, t);
            case TriggerEventType.DestroyedAllUnitsLand:
                return new DestroyedAllUnitsLandCondition(e, t);
            case TriggerEventType.BuildingNotExists:
                return new BuildingExistsCondition(e, t, true);
            default:
                throw new Error(`Unhandled trigger event type "${TriggerEventType[e.type]}"`);
        }
    }
}
