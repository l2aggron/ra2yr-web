import { DisableReason } from '@/game/gameobject/trait/DisableReason';
import { BunkerWallsEvent } from '@/game/event/BunkerWallsEvent';
import { BuildStatus } from '@/game/gameobject/BuildStatus';
import type { EnterBunkerTask } from '@/game/gameobject/task/EnterBunkerTask';
import { NotifyWarpChange } from './interface/NotifyWarpChange';
import { NotifyTick } from './interface/NotifyTick';
import { NotifyDestroy } from './interface/NotifyDestroy';
import { NotifyUnspawn } from './interface/NotifyUnspawn';
import { RadialTileFinder } from '@/game/map/tileFinder/RadialTileFinder';
import { ScatterTask } from '@/game/gameobject/task/ScatterTask';
import { ArmedTrait } from '@/game/gameobject/trait/ArmedTrait';
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { Weapon } from '@/game/Weapon';
import { WeaponType } from '@/game/WeaponType';
import { Vector2 } from '@/game/math/Vector2';
import { fnv32a } from '@/util/math';

/**
 * Yuri's Tank Bunker (Bunker=yes): holds one ground vehicle. While manned,
 * the bunker itself carries the occupant's weapons — the dug-in tank fires
 * out, enemies target the bunker, and the tank emerges unharmed when the
 * bunker is undeployed, sold, or destroyed.
 */
export class TankBunkerTrait {
    private building: any;
    private unit: any;
    private entry?: { unit: any; task: EnterBunkerTask; wallsUp: boolean };

    claim(unit: any, task: EnterBunkerTask): void {
        this.entry = { unit, task, wallsUp: false };
    }

    get entrant(): any {
        if (!this.entry) return;
        const { unit, task } = this.entry;
        if (unit.isSpawned && !unit.isDestroyed && this.building.isSpawned &&
            !this.building.isDestroyed && this.building.buildStatus !== BuildStatus.BuildDown &&
            unit.owner === this.building.owner && task.isRunning() &&
            unit.unitOrderTrait.getCurrentTask() === task) return unit;
    }

    raiseWalls(): void {
        if (this.entry) this.entry.wallsUp = true;
    }

    areWallsUp(): boolean {
        return this.isOccupied() || (!!this.entry?.wallsUp && !!this.entrant);
    }

    constructor(building: any) {
        this.building = building;
    }

    isOccupied(): boolean {
        return !!this.unit;
    }

    getUnit(): any {
        return this.unit;
    }

    store(unit: any, game: any): void {
        this.entry = undefined;
        this.unit = unit;
        unit.limboData.bunker = this.building;
        game.events.dispatch(new BunkerWallsEvent(this.building, true));
        const building = this.building;
        // The occupant stays rendered (limboData.keepRendered); park it on the
        // footprint centre so it is drawn inside the bunker, not on the tile it
        // walked in from. EnterBunkerTask has normally already driven it here,
        // so this is a no-op in map position; it still settles the tank exactly
        // on the bunker coordinate when the drive-in was cut short.
        unit.position.tile = building.tile;
        unit.position.setTileOffset(building.getFoundationCenterOffset());
        // The drive-in parked on the bunker coordinate, not on a sub-cell
        // centre. Carrying that offset into the next move would make every
        // waypoint of the exit drive ride a cell corner.
        unit.moveTrait.lastTargetOffset = undefined;
        if (!building.armedTrait) {
            building.armedTrait = new ArmedTrait(building, game.rules);
            building.addTrait(building.armedTrait);
        }
        if (!building.attackTrait) {
            building.attackTrait = new AttackTrait(game.map.tiles, game.map.tileOccupation);
            building.addTrait(building.attackTrait);
        }
        this.syncWeapons(game);
        building.attackTrait.setDisabled(false, DisableReason.Occupancy);
    }

    [NotifyWarpChange.onChange](building: any, game: any, isWarping: boolean): void {
        if (isWarping) this.unit?.temporalTrait?.releaseCurrentTarget(game);
    }

    [NotifyTick.onTick](building: any, game: any): void {
        if (this.entry && !this.entrant) this.entry = undefined;
        if (!this.unit) return;
        this.syncWeapons(game);
        // Limbo skips the vehicle's own ticks. The building owns the attack order.
        // ceiling: YTNK keeps its current pair until GattlingTrait can read that order.
        const unit = this.unit;
        if (!building.turretTrait) unit.turretTrait?.[NotifyTick.onTick](unit, game);
        unit.temporalTrait?.[NotifyTick.onTick](unit, game);
        // ceiling: modded spawners regenerate here and refill on release.
        // Preserve the spawn roster across unlimbo to avoid the second refill.
        unit.airSpawnTrait?.[NotifyTick.onTick](unit, game);
        unit.airstrikeTrait?.[NotifyTick.onTick](unit, game);
        unit.mindControllerTrait?.[NotifyTick.onTick](unit, game);
    }

    private syncWeapons(game: any): void {
        const armed = this.building.armedTrait;
        armed.primaryWeapon = this.copyWeapon(this.unit.primaryWeapon, armed.primaryWeapon, WeaponType.Primary, game);
        armed.secondaryWeapon = this.copyWeapon(this.unit.secondaryWeapon, armed.secondaryWeapon, WeaponType.Secondary, game);
    }

    private copyWeapon(source: Weapon | undefined, current: Weapon | undefined, type: WeaponType, game: any): Weapon | undefined {
        if (!source) return undefined;
        if (source.name === current?.name &&
            source.flh.forward === current.flh.forward &&
            source.flh.lateral === current.flh.lateral &&
            source.flh.vertical === current.flh.vertical) return current;
        const weapon = Weapon.factory(source.name, type, this.building, game.rules, source.flh.clone());
        weapon.effectSource = this.unit;
        if (current) weapon.inheritBurst(current);
        // Retail applies all three [CombatDamage] Bunker* modifiers to the
        // dug-in vehicle. Here the bunker holds the weapons, so they ride on the
        // weapon instances: +BunkerWeaponRangeBonus whole cells on the in-range
        // test (@0x6F72A2) and the ROF divide (@0x6FD1B1). The damage multiplier
        // is applied per shot in Weapon.fire, where retail applies it.
        const combatDamage = game.rules.combatDamage;
        weapon.rangeBonus = combatDamage.bunkerWeaponRangeBonus;
        weapon.bunkerRofMultiplier = combatDamage.bunkerROFMultiplier;
        return weapon;
    }

    /**
     * The bunker's own coordinate - retail's BuildingClass coord, the foundation
     * centre - as a tile plus a tile offset. It is where the dug-in tank is
     * drawn, where UpdateBunker @0x458E50 force-tracks it in, and where
     * UnloadBunker @0x4593A0 puts it back before it drives off.
     */
    getParkingSpot(game: any): { tile: any; offset: Vector2 } | undefined {
        return this.building.getFoundationCenterSpot(game.map.tiles);
    }
    /**
     * Where the released tank is sent. Retail EmptyBunker @0x4595C0 asks
     * NearByLocation for the free cell nearest {buildingCell.x - 1, y + 1} - one
     * cell off the foundation's south-west corner - and queues Mission::Move to
     * it.
     */
    private findExitTile(game: any, unit: any): any {
        const building = this.building;
        const start = game.map.tiles.getByMapCoords(building.tile.rx - 1, building.tile.ry + 1) ?? building.tile;
        const finder = new RadialTileFinder(game.map.tiles, game.map.mapBounds, start, { width: 1, height: 1 }, 0, 3, (tile: any) => {
            return game.map.terrain.getPassableSpeed(tile, unit.rules.speedType, false, false) > 0 &&
                Math.abs(tile.z - building.tile.z) < 2 &&
                !game.map.terrain.findObstacles({ tile, onBridge: undefined }, unit).length;
        });
        return finder.getNextTile();
    }
    release(game: any): void {
        const unit = this.unit;
        if (!unit) {
            return;
        }
        this.clearOccupant();
        unit.temporalTrait?.releaseCurrentTarget(game);
        unit.mindControllerTrait?.releaseAll(game);
        const building = this.building;
        // Retail EmptyBunker @0x4595C0 (manual undeploy) and UnloadBunker
        // @0x4593A0 (death, sale, chrono-erase) put the tank back on the
        // bunker's own coordinate and force-track it out from there along track
        // 0x47, without consulting passability - so a bunker walled in on every
        // side still puts its tank back on its own footprint - and EmptyBunker
        // then queues a Move to the cell nearest {buildingCell.x - 1, y + 1}.
        // Spawning it straight onto a neighbouring cell instead teleports it out
        // of the bunker: there is no exit to watch. No ending kills the
        // occupant: the bunker's death, its sale and its chrono-erase all
        // release it alive.
        const spot = this.getParkingSpot(game);
        const turret = unit.turretTrait;
        const facing = turret?.facing;
        const desiredFacing = turret?.desiredFacing;
        game.unlimboObject(unit, spot?.tile ?? building.tile);
        if (turret) {
            turret.facing = facing;
            turret.desiredFacing = desiredFacing;
        }
        if (spot) {
            // Exactly where it was drawn while dug in, so the exit starts with
            // no jump at all.
            unit.position.setTileOffset(spot.offset);
        }
        else {
            // Undo the footprint-centre offset store() applied.
            unit.position.subCell = 0;
        }
        const exitTile = this.findExitTile(game, unit);
        unit.unitOrderTrait.addTask(new ScatterTask(game, exitTile ? { tile: exitTile, toBridge: false } : undefined, { ignoredBlockers: [building] }));
    }

    clearOccupant(): void {
        this.unit = undefined;
        const building = this.building;
        if (building.armedTrait) {
            building.armedTrait.primaryWeapon = undefined;
            building.armedTrait.secondaryWeapon = undefined;
        }
        if (building.attackTrait) {
            building.attackTrait.setDisabled(true, DisableReason.Occupancy);
        }
        building.unitOrderTrait?.getTasks?.().forEach((task: any) => task.cancel?.());
    }

    [NotifyDestroy.onDestroy](building: any, context: any): void {
        // Retail BuildingClass::ReceiveDamage @0x4424EA and CompleteSell
        // @0x44AAB0 both call UnloadBunker: the bunker dying or being sold
        // hands the tank back alive. Only the tank's own death (ClearBunker
        // @0x459470) ends with a dead occupant, and that path never comes
        // through here.
        this.release(context);
    }

    [NotifyUnspawn.onUnspawn](building: any, context: any): void {
        this.entry = undefined;
        // Selling or undeploying an occupied bunker frees the tank first.
        if (this.unit && !building.isDestroyed) {
            this.release(context);
        }
    }

    getHash(): number {
        return fnv32a([this.unit ? this.unit.getHash() : 0, this.entrant?.id ?? -1, Number(this.areWallsUp())]);
    }

    debugGetState() {
        return { unit: this.unit ? this.unit.debugGetState() : null, entrant: this.entrant?.id ?? null, wallsUp: this.areWallsUp() };
    }

    dispose(): void {
        this.entry = undefined;
        this.building = undefined;
        this.unit = undefined;
    }
}
