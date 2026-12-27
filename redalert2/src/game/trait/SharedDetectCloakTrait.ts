import { NotifyOwnerChange } from "@/game/trait/interface/NotifyOwnerChange";
import { NotifySpawn } from "@/game/trait/interface/NotifySpawn";
import { NotifyTileChange } from "@/game/trait/interface/NotifyTileChange";
import { NotifyUnspawn } from "@/game/trait/interface/NotifyUnspawn";
import { RadarTrait } from "@/game/trait/RadarTrait";
import { RadarEventType } from "@/game/rules/general/RadarRules";
import { BuildStatus } from "@/game/gameobject/BuildStatus";
import { deselectHidden } from "@/game/cloakVisibility";
import type { Player } from "@/game/Player";
import { fnv32a, pushHashString } from '@/util/math';

interface Contribution {
    owner: Player;
    tile: { rx: number; ry: number };
    radius: number;
}

export class SharedDetectCloakTrait {
    private detectors = new Map<any, Contribution>();

    [NotifySpawn.onSpawn](object: any, game: any) {
        if (!object.isTechno()) return;
        if (object.isBuilding()) {
            if (object.buildStatus === BuildStatus.Ready) this.putIntoService(object, game);
        } else {
            this.addMobile(object);
        }
    }

    putIntoService(building: any, game: any): void {
        if (!building.rules.sensorArray) return;
        // Retail UpdatePower (0x508C30) first runs in the house update (c:210167).
        // At map load drain is zero, so GetPowerRatio (0x4FCE30) returns 1.0
        // regardless of line order. Only the building's own switch matters.
        const power = building.poweredTrait;
        if (power && !(game.currentTick === 0 ? power.isTurnedOn() : power.isPoweredOn())) return;
        const center = building.getFoundationCenterSpot(game.map.tiles);
        if (center) building.owner.cloakSensors.add(center.tile, building.rules.sensorsSight);
    }

    [NotifyUnspawn.onUnspawn](object: any, game: any) {
        if (!object.isTechno()) return;
        if (object.isBuilding()) {
            if (!object.rules.sensorArray) return;
            // Retail fault 0x4556D0: subtract from the current owner even without an add.
            // The larger CloakRadiusInCells leaves a negative ring around a lost NAPSIS.
            const center = object.getFoundationCenterSpot(game.map.tiles);
            if (center) object.owner.cloakSensors.remove(center.tile, object.rules.cloakRadiusInCells);
            this.refreshSelection(object.owner, game);
        } else {
            this.updateMobile(object, game, false);
        }
    }

    [NotifyOwnerChange.onChange](object: any, oldOwner: any, game: any) {
        this.updateMobile(object, game, true);
    }

    [NotifyTileChange.onTileChange](object: any, game: any, oldTile: any) {
        if (!object.isSpawned || !object.isTechno()) return;
        this.updateMobile(object, game, true);
        if (!object.cloakableTrait?.isCloaked() || !game.map.isWithinBounds(object.tile)) return;
        for (const tile of game.map.tiles.getAllNeighbourTiles(object.tile)) {
            for (const detector of game.map.tileOccupation.getObjectsOnTile(tile)) {
                if (!detector.sensorsTrait || game.isAlliedWithObject(detector, object)) continue;
                object.cloakableTrait.uncloak(game);
                for (const player of [detector.owner, ...game.alliances.getAllies(detector.owner)]) {
                    game.traits.get(RadarTrait).addEventForPlayer(
                        RadarEventType.GenericNonCombat, player, object.tile, game, true);
                }
                return;
            }
        }
        deselectHidden(game, object);
    }

    private addMobile(object: any): void {
        const { owner, tile } = object;
        const radius = object.rules.sensorsSight;
        if (!radius) return;
        owner.cloakSensors.add(tile, radius);
        this.detectors.set(object, { owner, tile, radius });
    }

    private updateMobile(object: any, game: any, readd: boolean): void {
        const previous = this.detectors.get(object);
        if (!previous) return;
        previous.owner.cloakSensors!.remove(previous.tile, previous.radius);
        this.detectors.delete(object);
        if (readd) this.addMobile(object);
        this.refreshSelection(previous.owner, game);
    }

    private refreshSelection(owner: Player, game: any): void {
        if (owner !== game.localPlayer || !game.unitSelection) return;
        for (const unit of game.unitSelection.getSelectedUnits()) deselectHidden(game, unit);
    }

    /** SPEC-NET-HASHCOV-6, in debugGetState key order. */
    getHash(): number {
        const out = [this.detectors.size];
        for (const entry of this.debugGetState().detectors) {
            out.push(entry.id);
            pushHashString(out, entry.owner);
            out.push(entry.rx, entry.ry, entry.radius);
        }
        return fnv32a(out);
    }

    debugGetState() {
        const detectors = [...this.detectors].map(([object, { owner, tile, radius }]) =>
            ({ id: object.id, owner: owner.name, rx: tile.rx, ry: tile.ry, radius }));
        return { detectors: detectors.sort((a, b) => a.id - b.id) };
    }
}
