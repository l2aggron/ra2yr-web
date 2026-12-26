import { TriggerActionType as Action } from '@/data/map/trigger/TriggerActionType';
import { ObjectType } from '@/engine/type/ObjectType';
import { EventType } from '@/game/event/EventType';
import type { Game } from '@/game/Game';
import type { Player } from '@/game/Player';
import { TriggerExecutor } from '../TriggerExecutor';
import type { TriggerHouses } from '../triggerHouse';

export class SuperWeaponActionExecutor extends TriggerExecutor {
    execute(game: any, _targets: any[], houses: TriggerHouses<Player>): void {
        const state = houses.house?.superWeaponsTrait;
        if (!state) return;
        const { type, params } = this.action;
        if (type === Action.ClearSuperWeaponTarget) {
            state.superWeaponTarget = undefined;
            return;
        }
        if (type === Action.SetSuperWeaponTarget) {
            const tile = game.map.getTileAtWaypoint(params[6]);
            if (tile) state.superWeaponTarget = tile;
            return;
        }
        // Code 11 stores the second token at +0x90 and the last at +0x48
        // (asm:1265428, 1265695-1265700, 1265736).
        const index = Number(params[1]);
        if (!Number.isInteger(index) || index < 0) return;
        const rule = [...game.rules.superWeaponRules.values()].find(rule => rule.index === index);
        if (!rule) return;
        const weapon = state.get(rule.name);
        const value = params[6];
        if (type === Action.SetSuperWeaponCharge) {
            weapon?.setCharge(value);
        } else {
            if (value === -1) state.rechargeTimes.delete(rule.name);
            else state.rechargeTimes.set(rule.name, value);
            weapon?.refreshRechargeTime();
        }
    }
}

export class SetTechLevelExecutor extends TriggerExecutor {
    execute(game: Game): void {
        const { params } = this.action;
        // TechnoTypeClass array, reverse lookup (c:610728-610750,647123-647210).
        // ceiling: duplicate IDs across classes use the port's reverse rules order.
        for (const kind of [ObjectType.Aircraft, ObjectType.Vehicle, ObjectType.Infantry, ObjectType.Building]) {
            if (!game.rules.hasObject(params[1], kind)) continue;
            const type = game.rules.getObject(params[1], kind);
            // Availability is queried on demand. Every production sees the same write.
            const levels = game.techLevels ??= new Map();
            levels.set(type, params[6]);
            for (const house of game.getAllPlayers()) {
                if (house.production) house.production.techLevels = levels;
            }
            game.events.dispatch({ type: EventType.TechLevelChanged });
            return;
        }
    }
}
