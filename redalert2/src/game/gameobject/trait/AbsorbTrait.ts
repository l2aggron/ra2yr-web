import { TriggerSoundFxEvent } from '@/game/event/TriggerSoundFxEvent';
import type { Game } from '@/game/Game';
import { NotifyDestroy } from './interface/NotifyDestroy';
import { NotifyUnspawn } from './interface/NotifyUnspawn';
import { RadialTileFinder } from '@/game/map/tileFinder/RadialTileFinder';
import { ScatterTask } from '@/game/gameobject/task/ScatterTask';
import { queueAllToHunt } from '@/game/gameobject/task/StandingMissionTask';
import { isHumanHouse } from '@/game/gameobject/unit/crush';
import { fnv32a } from '@/util/math';

/**
 * Absorption — the Bio Reactor's battery ([YAPOWR] InfantryAbsorb=yes,
 * Passengers=5, SizeLimit=15, ExtraPower=100).
 *
 * Retail treats this as a transport, not as a garrison: TechnoClass::
 * IsAbsorbAllowed @0x4598A0 answers off UnitAbsorb/InfantryAbsorb alone,
 * InfantryClass::Mission_Enter @0x519630 opens no radio link, the building
 * gains no occupy weapon and GetOccupantCount() stays 0. The only thing the
 * passengers are read for is BuildingClass::GetPowerOutput @0x44E7B0, which
 * pays Type->ExtraPower per passenger.
 *
 * BuildingClass::GetActionOnObject @0x447210 offers
 * the deploy order while any are inside, and all three release paths
 * (Mission_Unload @0x44D880, Mission_Selling @0x449C30, the destruction/crew
 * ejection @0x442D90 without NoCrew) put them back on the map with their own owner, health
 * and veterancy.
 */
export class AbsorbTrait {
    private building: any;
    public units: any[] = [];

    constructor(building: any) {
        this.building = building;
    }

    /** EjectCrew @0x442D90 under IgnoreDefenses. Empty the list before death callbacks can release anyone. */
    destroyAbsorbedContents(game: Game, killer?: any): void {
        const units = this.units;
        this.units = [];
        for (const unit of units) {
            if (!unit.isDestroyed) {
                game.destroySilentlyInLimbo(unit, killer);
            }
        }
    }

    isOccupied(): boolean {
        return this.units.length > 0;
    }

    /** Retail BuildingClass+0x114 NumPassengers, the only term GetPowerOutput reads. */
    getPassengerCount(): number {
        return this.units.length;
    }

    store(unit: any): void {
        this.units.push(unit);
    }

    /**
     * Puts every passenger back on the map alive. The entrants are plain
     * limboed objects, so their owner, health and veterancy come back with
     * them untouched — retail's release loops restore the house's live-object
     * tally and nothing else.
     */
    release(game: any): void {
        if (!this.units.length) {
            return;
        }
        this.releaseAll(game, false, game.rules.audioVisual?.leaveBioReactorSound);
        // The batteries are gone: the house's output drops by N x ExtraPower.
        const powerTrait = this.building.owner.powerTrait;
        if (powerTrait?.tracks(this.building)) {
            powerTrait.updateFrom(this.building, 'update', game);
        }
    }

    /**
     * The release itself. The two endings that take the building with it -
     * destruction and the sale - use this directly: the house drops the whole
     * building from its power tally a moment later, so refreshing its output
     * here would be noise.
     */
    private releaseAll(game: any, buildingGone: boolean, sound?: string): void {
        const units = this.units;
        if (!units.length) {
            return;
        }
        this.units = [];
        const building = this.building;
        // 0x44A554, c:58313: a sale or a destruction queues Hunt unless a human controls the building's house.
        const hunts = buildingGone && !isHumanHouse(building.owner) &&
            !(game.isCampaign && building.owner.isInPlayerControl);
        for (const unit of units) {
            const finder = new RadialTileFinder(game.map.tiles, game.map.mapBounds, building.tile, building.art.foundation, 1, 2, (tile: any) => {
                return game.map.terrain.getPassableSpeed(tile, unit.rules.speedType, true, false) > 0 &&
                    Math.abs(tile.z - building.tile.z) < 2 &&
                    !game.map.terrain.findObstacles({ tile, onBridge: undefined }, unit).length;
            });
            // Retail's unload force-tracks the man out without consulting
            // passability, so a walled-in reactor still hands its infantry
            // back rather than killing them. ScatterTask unstacks whatever
            // shares the exit tile.
            const exitTile = finder.getNextTile() ?? building.tile;
            game.unlimboObject(unit, exitTile);
            if (sound) {
                game.events.dispatch(new TriggerSoundFxEvent(sound, building.tile));
            }
            if (hunts) queueAllToHunt(unit, game);
            else unit.unitOrderTrait.addTask(new ScatterTask(game));
        }
    }

    [NotifyDestroy.onDestroy](building: any, context: any): void {
        // Ordinary destruction ejects the absorbed men along with the crew.
        this.releaseAll(context, true);
    }

    [NotifyUnspawn.onUnspawn](building: any, context: any): void {
        // Selling (Mission_Selling @0x449C30) frees them first.
        if (!building.isDestroyed) {
            this.releaseAll(context, true);
        }
    }

    getHash(): number {
        return fnv32a(this.units.map((unit: any) => unit.getHash()));
    }

    debugGetState(): { units: any[] } {
        return { units: this.units.map((unit: any) => unit.debugGetState()) };
    }

    dispose(): void {
        this.building = undefined;
        this.units = [];
    }
}
