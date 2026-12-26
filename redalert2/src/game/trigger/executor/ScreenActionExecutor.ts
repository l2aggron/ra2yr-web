import { TriggerActionType } from "@/data/map/trigger/TriggerActionType";
import { ObjectType } from "@/engine/type/ObjectType";
import { cachedMovementRegion } from "@/game/map/movementRegion";
import { MovementZone } from "@/game/type/MovementZone";
import { RadarTrait } from "@/game/trait/RadarTrait";
import type { TriggerHouses } from "../triggerHouse";
import type { MapShroud } from "@/game/map/MapShroud";
import type { Player } from "@/game/Player";
import { TriggerThemeEvent, TriggerRadarMovieEvent, TriggerMovieEvent, TriggerInputLockEvent, TriggerCameraPanEvent, TriggerSidebarTabEvent, TriggerCameoFlashEvent } from "@/game/event/TriggerScreenEvents";
import { TriggerExecutor } from "../TriggerExecutor";

const technoTypes = [ObjectType.Building, ObjectType.Infantry, ObjectType.Vehicle, ObjectType.Aircraft];

export class ScreenActionExecutor extends TriggerExecutor {
    execute(game: any, _targets?: unknown[], houses?: TriggerHouses<Player>): void {
        const { type, params } = this.action;
        const value = Number(params[1]);
        const house = houses?.house;
        switch (type) {
            case TriggerActionType.JumpToWaypoint: {
                const tile = game.map.getTileAtWaypoint(params[6]);
                if (tile) game.events.dispatch(new TriggerCameraPanEvent(tile));
                break;
            }
            case TriggerActionType.PlayTheme:
                game.events.dispatch(new TriggerThemeEvent(params[1]));
                break;
            case TriggerActionType.FlashBuildings:
                if (house) {
                    for (const building of house.buildings) {
                        if (building.name === params[1]) Object.assign(building, { flashTicks: params[6] });
                    }
                }
                break;
            case TriggerActionType.RevealZone: {
                const shrouds = game.getCombatants()
                    .filter((p: Player) => !p.isAi)
                    .map((p: Player) => game.mapShroudTrait.getPlayerShroud(p))
                    .filter((shroud: MapShroud | undefined) => shroud && !shroud.fullyRevealed);
                if (!shrouds.length) break;
                const start = game.map.getTileAtWaypoint(value);
                if (!start) break;
                // Both GetTileIndex calls use ground level, even at a bridge.
                const contains = cachedMovementRegion(game, MovementZone.Crusher, start, false);
                for (const tile of game.map.tiles.getAll()) {
                    if (!contains(tile, false)) continue;
                    for (const shroud of shrouds) shroud.revealAround(tile, 2);
                }
                // MapShroud.update flushes the invalidations together.
                break;
            }
            case TriggerActionType.ClearSmudges:
                for (const obj of game.world.getAllObjects()) {
                    if (obj.isSmudge()) game.unspawnObject(obj);
                }
                break;
            case TriggerActionType.RadarOutage:
                if (house?.radarTrait) game.traits.get(RadarTrait).startOutage(house, game, value);
                break;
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
