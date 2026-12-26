import { TriggerActionType } from "@/data/map/trigger/TriggerActionType";
import { ObjectType } from "@/engine/type/ObjectType";
import { TriggerRadarMovieEvent, TriggerMovieEvent, TriggerInputLockEvent, TriggerCameraPanEvent, TriggerSidebarTabEvent, TriggerCameoFlashEvent } from "@/game/event/TriggerScreenEvents";
import { TriggerExecutor } from "../TriggerExecutor";

const technoTypes = [ObjectType.Building, ObjectType.Infantry, ObjectType.Vehicle, ObjectType.Aircraft];

export class ScreenActionExecutor extends TriggerExecutor {
    execute(game: any): void {
        const { type, params } = this.action;
        const value = Number(params[1]);
        switch (type) {
            case TriggerActionType.RadarMovie:
            case TriggerActionType.RadarMoviePause:
                game.events.dispatch(new TriggerRadarMovieEvent(value, type === TriggerActionType.RadarMoviePause));
                break;
            case TriggerActionType.PlayMovie:
                game.events.dispatch(new TriggerMovieEvent(value));
                break;
            case TriggerActionType.DisableInput:
            case TriggerActionType.EnableInput:
                game.events.dispatch(new TriggerInputLockEvent(type === TriggerActionType.DisableInput));
                break;
            case TriggerActionType.MoveCameraToWaypoint: {
                const tile = game.map.getTileAtWaypoint(params[6]);
                if (tile && Number.isInteger(value) && value >= 0 && value <= 4) {
                    game.events.dispatch(new TriggerCameraPanEvent(tile, value));
                }
                break;
            }
            case TriggerActionType.SwitchSidebarTab:
                if (Number.isInteger(value) && value >= 0 && value < 4) {
                    game.events.dispatch(new TriggerSidebarTabEvent(value));
                }
                break;
            case TriggerActionType.FlashCameo:
                if (technoTypes.some(kind => game.rules.hasObject(params[1], kind))) {
                    game.events.dispatch(new TriggerCameoFlashEvent(params[1], params[6]));
                }
                break;
        }
    }
}
