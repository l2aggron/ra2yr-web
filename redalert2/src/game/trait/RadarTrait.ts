import { NotifyDestroy } from "@/game/trait/interface/NotifyDestroy";
import { NotifyProduceUnit } from "@/game/trait/interface/NotifyProduceUnit";
import { NotifySpawn } from "@/game/trait/interface/NotifySpawn";
import { NotifyUnspawn } from "@/game/trait/interface/NotifyUnspawn";
import { NotifyPower } from "@/game/trait/interface/NotifyPower";
import { PowerTrait, PowerLevel } from "@/game/player/trait/PowerTrait";
import { RadarOnOffEvent } from "@/game/event/RadarOnOffEvent";
import { NotifyOwnerChange } from "@/game/trait/interface/NotifyOwnerChange";
import { RadarRules, RadarEventType } from "@/game/rules/general/RadarRules";
import { RadarEvent } from "@/game/event/RadarEvent";
import { NotifyAttack } from "@/game/trait/interface/NotifyAttack";
import { NotifyWarpChange } from "@/game/trait/interface/NotifyWarpChange";
import { NotifySuperWeaponActivate } from "@/game/trait/interface/NotifySuperWeaponActivate";
import { SuperWeaponType } from "@/game/type/SuperWeaponType";
import { NotifySuperWeaponDeactivate } from "@/game/trait/interface/NotifySuperWeaponDeactivate";
import { fnv32a, pushHashString } from '@/util/math';
export class RadarTrait {
    private activeLightningStrikes: Map<any, number>;
    constructor() {
        this.activeLightningStrikes = new Map();
    }
    [NotifySpawn.onSpawn](entity: any, game: any): void {
        if (entity.isBuilding() && entity.rules.radar) {
            this.updateRadarForPlayer(entity.owner, game);
        }
    }
    [NotifyUnspawn.onUnspawn](entity: any, game: any): void {
        if (entity.isBuilding() && entity.rules.radar) {
            this.updateRadarForPlayer(entity.owner, game);
        }
    }
    [NotifyPower.onPowerLow](player: any, game: any): void {
        this.updateRadarForPlayer(player, game);
    }
    [NotifyPower.onPowerRestore](player: any, game: any): void {
        this.updateRadarForPlayer(player, game);
    }
    [NotifyPower.onPowerChange](): void { }
    [NotifyOwnerChange.onChange](entity: any, oldOwner: any, game: any): void {
        if (entity.rules.radar) {
            this.updateRadarForPlayer(oldOwner, game);
            this.updateRadarForPlayer(entity.owner, game);
        }
    }
    [NotifyWarpChange.onChange](entity: any, game: any): void {
        if (entity.rules.radar) {
            this.updateRadarForPlayer(entity.owner, game);
        }
    }
    [NotifySuperWeaponActivate.onActivate](type: SuperWeaponType, player: any, game: any): void {
        if (type === SuperWeaponType.LightningStorm) {
            this.activeLightningStrikes.set(player, (this.activeLightningStrikes.get(player) ?? 0) + 1);
            for (const combatant of game.getCombatants()) {
                if (combatant !== player && !game.alliances.areAllied(combatant, player)) {
                    this.updateRadarForPlayer(combatant, game);
                }
            }
        }
    }
    [NotifySuperWeaponDeactivate.onDeactivate](type: SuperWeaponType, player: any, game: any): void {
        if (type === SuperWeaponType.LightningStorm) {
            const count = (this.activeLightningStrikes.get(player) ?? 0) - 1;
            if (count > 0) {
                this.activeLightningStrikes.set(player, count);
            }
            else {
                this.activeLightningStrikes.delete(player);
            }
            if (count <= 0) {
                for (const combatant of game.getCombatants()) {
                    this.updateRadarForPlayer(combatant, game);
                }
            }
        }
    }
    private nextOutageEnd = 0;

    startOutage(player: any, game: any, ticks: number): void {
        // 0x50BCD0 replaces both fields, even when the new duration is shorter.
        const end = ticks > 0 ? game.currentTick + ticks : 0;
        player.radarTrait.outageEndTick = end;
        if (end && (!this.nextOutageEnd || end < this.nextOutageEnd)) this.nextOutageEnd = end;
        this.updateRadarForPlayer(player, game);
    }

    // HouseClass::Update clears the timer with one frame left (c:210148-210163).
    updateOutages(game: any): void {
        if (!this.nextOutageEnd || game.currentTick + 1 < this.nextOutageEnd) return;
        this.nextOutageEnd = 0;
        for (const player of game.getAllPlayers()) {
            const end = player.radarTrait?.outageEndTick;
            if (!end) continue;
            if (game.currentTick + 1 >= end) {
                player.radarTrait.outageEndTick = 0;
                if (!player.isObserver) this.updateRadarForPlayer(player, game);
            } else if (!this.nextOutageEnd || end < this.nextOutageEnd) {
                this.nextOutageEnd = end;
            }
        }
    }

    /** No building raises the first check on a map with FreeRadar, so the start of the game does. */
    startFreeRadar(game: any): void {
        if (!game.map?.mapFile?.basic?.freeRadar) return;
        for (const player of game.getCombatants()) this.updateRadarForPlayer(player, game);
    }

    private updateRadarForPlayer(player: any, game: any): void {
        if (!player.radarTrait)
            return;
        const wasDisabled = player.radarTrait.isDisabled();
        const shouldDisable = player.radarTrait.outageEndTick > game.currentTick ||
            [...this.activeLightningStrikes.entries()].some(([strikePlayer, count]) => count && strikePlayer !== player && !game.alliances.areAllied(strikePlayer, player)) ||
            // FreeRadar skips the power and the building checks, not the outage (0x508DF0, c:222860-222869).
            !game.map?.mapFile?.basic?.freeRadar && (
                player.powerTrait.level === PowerLevel.Low ||
                ![...player.buildings].find((building: any) => building.rules.radar && !building.warpedOutTrait.isActive()));
        player.radarTrait.setDisabled(shouldDisable);
        if (wasDisabled !== shouldDisable) {
            game.events.dispatch(new RadarOnOffEvent(player, !shouldDisable));
        }
    }
    [NotifyAttack.onAttack](attacker: any, target: any, game: any): void {
        if (!attacker.isTechno())
            return;
        if (!attacker.isBuilding() || attacker.rules.canBeOccupied || attacker.rules.needsEngineer) {
            if (attacker.isVehicle() && attacker.harvesterTrait) {
                this.addEventForPlayer(RadarEventType.HarvesterUnderAttack, attacker.owner, attacker.tile, game, true);
            }
        }
        else {
            this.addEventForPlayer(RadarEventType.BaseUnderAttack, attacker.owner, attacker.tile, game, true);
        }
    }
    // ceiling: retail creates type 7 only for a human owner (IsHumanPlayer, c:225003-225008) and type 6 only for
    // HouseClass_Player in network games, house bytes +492/+493 in the campaign (c:212483-212488). The port creates
    // both for every house on every client: deterministic, but the event list grows for AI houses too; SoundHandler,
    // LastRadarEventCmd and the minimap filter by the local player. Upgrade: gate on owner.isAi / the local player.
    // Retail FootClass::Destroyed 0x4D98C0: a unit whose type is not Spawned raises type 7 at its cell.
    [NotifyDestroy.onDestroy](obj: any, game: any): void {
        if (!obj.isUnit() || obj.rules.spawned || !obj.owner || !obj.tile)
            return;
        this.addEventForPlayer(RadarEventType.UnitLost, obj.owner, obj.tile, game, true);
    }
    // Retail CompleteProduction (c:212471-212496): type 6 at the FACTORY's coordinate (FindFactory, then
    // BuildingClass::GetCoords 0x447AC0 / 256), not at the new unit's cell.
    [NotifyProduceUnit.onProduce](unit: any, game: any, factory?: any): void {
        if (!unit.owner)
            return;
        // ceiling: with no factory given the event falls back to the unit's tile; every FactoryTrait call passes one.
        const tile = factory?.getFoundationCenterSpot?.(game.map.tiles)?.tile ?? factory?.centerTile ?? unit.tile;
        if (!tile)
            return;
        this.addEventForPlayer(RadarEventType.UnitProduced, unit.owner, tile, game, true);
    }
    // Retail raises the event for every player (RadarEventClass::Create 0x65FA70, type 13).
    addSuperweaponActivatedEvent(tile: any, game: any): void {
        for (const combatant of game.getCombatants()) {
            this.addEventForPlayer(RadarEventType.SuperweaponActivated, combatant, tile, game, true);
        }
    }
    addEventForPlayer(eventType: RadarEventType, player: any, tile: any, game: any, announce: boolean): boolean {
        const radarTrait = player.radarTrait;
        if (!radarTrait)
            return false;
        const radarRules = game.rules.general.radar;
        radarTrait.activeEvents = radarTrait.activeEvents.filter((event: any) => game.currentTick - event.startTick < radarRules.getEventDuration(event.type));
        // Retail skips the suppression loop for non-suppressible types (0x65FA8A). ceiling: applied to
        // types >= 6 only, so 0..5 keep their ini-driven behaviour (see RadarRules table, yr-radar-event-static-table).
        const checkSuppression = eventType < RadarEventType.UnitProduced || radarRules.isEventSuppressible(eventType);
        // RadarEventClass::Create 0x65FA70: suppressed when RoundToInt(sqrt(dx^2+dy^2)) < distance, no time or radar test.
        // ceiling: the lifetime is 200 ticks from creation; retail counts the client-side intro first (RadarClass::Draw).
        const hasExistingEvent = checkSuppression && radarTrait.activeEvents.find((event: any) => event.type === eventType &&
            Math.round(Math.sqrt((tile.rx - event.tile.rx) ** 2 + (tile.ry - event.tile.ry) ** 2)) < radarRules.getEventSuppresionDistance(event.type));
        if (!hasExistingEvent) {
            radarTrait.activeEvents.push({
                startTick: game.currentTick,
                tile: tile,
                type: eventType
            });
            game.events.dispatch(new RadarEvent(player, eventType, tile, announce));
        }
        // The retail return value of RadarEventClass::Create: 1 when an event was made.
        return !hasExistingEvent;
    }
    /** SPEC-NET-HASHCOV-6, in debugGetState key order. A house goes in as its name. */
    getHash(): number {
        const out = [this.activeLightningStrikes.size];
        for (const [player, count] of this.activeLightningStrikes) {
            pushHashString(out, player?.name);
            out.push(count);
        }
        return fnv32a(out);
    }
    debugGetState(): { activeLightningStrikes: Array<[string | null, number]> } {
        return {
            activeLightningStrikes: [...this.activeLightningStrikes].map(([player, count]): [string | null, number] => [player?.name ?? null, count]),
        };
    }
}
