import { Task } from "@/game/gameobject/task/system/Task";
import { RangeHelper } from "@/game/gameobject/unit/RangeHelper";
import { RadialTileFinder } from "@/game/map/tileFinder/RadialTileFinder";
import { MoveTask } from "@/game/gameobject/task/move/MoveTask";
import { TurnTask } from "@/game/gameobject/task/TurnTask";
import { WaitMinutesTask } from "@/game/gameobject/task/system/WaitMinutesTask";
import { TiberiumType } from "@/engine/type/TiberiumType";
import { HarvesterTrait, HarvesterStatus } from "@/game/gameobject/trait/HarvesterTrait";
import { TeleportMoveToRefineryTask } from "@/game/gameobject/task/harvester/TeleportMoveToRefineryTask";
import { GatherOreTask } from "@/game/gameobject/task/harvester/GatherOreTask";
import { CallbackTask } from "@/game/gameobject/task/system/CallbackTask";
import { MoveTrait, MoveResult } from "@/game/gameobject/trait/MoveTrait";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { Vector2 } from "@/game/math/Vector2";
import { SpeedType } from "@/game/type/SpeedType";
export class ReturnOreTask extends Task {
    private game: any;
    private forceTarget: any;
    private resetLastOreSite: boolean;
    private explicitOrder: boolean;
    private rangeHelper: RangeHelper;
    private target?: any;
    private reservedDockNumber?: number;
    constructor(game: any, forceTarget?: any, resetLastOreSite: boolean = false, explicitOrder: boolean = false) {
        super();
        this.game = game;
        this.forceTarget = forceTarget;
        this.resetLastOreSite = resetLastOreSite;
        this.explicitOrder = explicitOrder;
        this.useChildTargetLines = true;
        this.preventOpportunityFire = false;
        this.rangeHelper = new RangeHelper(game.map.tileOccupation);
    }
    onStart(unit: any): void {
        // Harvesters are vehicles OR Yuri's slaves (infantry).
        if (!unit.harvesterTrait) {
            throw new Error(`Unit ${unit.name} is not a harvester.`);
        }
        unit.harvesterTrait.status = HarvesterStatus.MovingToRefinery;
        if (this.resetLastOreSite) {
            unit.harvesterTrait.lastOreSite = undefined;
        }
    }
    onEnd(unit: any): void {
        if (this.target?.isSpawned) {
            this.target.dockTrait.undockUnit(unit);
            this.target.dockTrait.unreserveDockForUnit(unit);
        }
        if (unit.harvesterTrait.status !== HarvesterStatus.LookingForRefinery) {
            unit.harvesterTrait.status = HarvesterStatus.Idle;
        }
    }
    onTick(unit: any): boolean {
        if (this.isCancelling())
            return true;
        const harvesterTrait = unit.harvesterTrait;
        if (harvesterTrait.status === HarvesterStatus.LookingForRefinery)
            return true;
        if (harvesterTrait.status === HarvesterStatus.MovingToRefinery) {
            if (!this.target ||
                !this.isValidTargetRefinery(this.target, unit) ||
                unit.tile !== this.findRefineryDockingTile(this.target)) {
                const refinery = this.forceTarget ?? this.findClosestReachableRefinery(unit);
                if (!refinery) {
                    harvesterTrait.status = HarvesterStatus.LookingForRefinery;
                    return true;
                }
                if (this.target &&
                    this.target !== refinery &&
                    this.target.dockTrait.hasReservedDockForUnit(unit)) {
                    this.target.dockTrait.unreserveDockForUnit(unit);
                }
                this.target = refinery;
            }
            let dockNumber = this.target.dockTrait.getFirstAvailableDockNumber();
            let needsReservation = false;
            if (dockNumber === undefined) {
                dockNumber = this.target.dockTrait.getFirstEmptyDockNumber();
                if (dockNumber !== undefined) {
                    needsReservation = !this.target.dockTrait.hasReservedDockForUnit(unit);
                }
            }
            const dockingTile = this.findRefineryDockingTile(this.target);
            const distance = this.rangeHelper.tileDistance(unit, dockingTile);
            if (dockNumber === undefined ||
                needsReservation ||
                (distance > this.game.rules.general.harvesterTooFarDistance && !this.explicitOrder)) {
                const queueingTile = this.findReachableQueueingTile(unit);
                if (!queueingTile)
                    return true;
                if (unit.tile !== queueingTile) {
                    this.children.push(unit.rules.teleporter
                        ? new TeleportMoveToRefineryTask(this.game, this.target, dockingTile, queueingTile, () => this.chronoMinerCanTeleport(unit, dockingTile, this.target))
                        : new MoveTask(this.game, queueingTile, false), new CallbackTask(() => {
                        if (unit.moveTrait.lastMoveResult === MoveResult.Fail) {
                            harvesterTrait.status = HarvesterStatus.LookingForRefinery;
                        }
                        else if (unit.moveTrait.lastMoveResult === MoveResult.CloseEnough) {
                            this.children.push(new WaitMinutesTask(5 / 60));
                        }
                        else if (unit.moveTrait.lastMoveResult === MoveResult.Success) {
                            this.children.push(new WaitMinutesTask(2 / 60));
                        }
                    }));
                }
                return false;
            }
            if (!this.target.dockTrait.hasReservedDockForUnit(unit)) {
                this.target.dockTrait.reserveDockAt(unit, dockNumber);
            }
            if (this.reservedDockNumber === undefined) {
                this.reservedDockNumber = this.target.dockTrait.getReservedDockForUnit(unit);
            }
            if (unit.tile !== dockingTile) {
                this.children.push(unit.rules.teleporter
                    ? new TeleportMoveToRefineryTask(this.game, this.target, dockingTile, undefined, () => this.chronoMinerCanTeleport(unit, dockingTile, this.target))
                    : new MoveTask(this.game, dockingTile, false, {
                        closeEnoughTiles: 0,
                        strictCloseEnough: true,
                        // The pad is a foundation cell: a building only opens
                        // its footprint to a unit that has business with it,
                        // which for a harvester is the refinery it docks at
                        // (retail: radio contact before it drives on). The
                        // impassable columns still hold - on a 4x3 refinery at
                        // N=3 the pad is the one column left open.
                        ignoredBlockers: [this.target],
                    }), new CallbackTask(() => {
                    if (unit.moveTrait.lastMoveResult === MoveResult.Fail) {
                        harvesterTrait.status = HarvesterStatus.LookingForRefinery;
                    }
                }));
                return false;
            }
            harvesterTrait.status = HarvesterStatus.Docking;
        }
        if (!this.isValidTargetRefinery(this.target, unit)) {
            harvesterTrait.status = HarvesterStatus.MovingToRefinery;
            this.forceTarget = undefined;
            return this.onTick(unit);
        }
        if (harvesterTrait.status === HarvesterStatus.Docking) {
            // The unload facing is a vehicle animation detail; infantry
            // slaves have no turn rate and would wait forever.
            if (!unit.isInfantry() && unit.direction !== 270) {
                this.children.push(new TurnTask(270));
                return false;
            }
            this.target.dockTrait.dockUnitAt(unit, this.reservedDockNumber);
            this.reservedDockNumber = undefined;
            harvesterTrait.status = HarvesterStatus.PreparingToUnload;
        }
        if (harvesterTrait.status === HarvesterStatus.PreparingToUnload) {
            this.preventOpportunityFire = true;
            this.children.push(new WaitMinutesTask(2 / 60));
            harvesterTrait.status = HarvesterStatus.Unloading;
            return false;
        }
        if (harvesterTrait.status !== HarvesterStatus.Unloading)
            return false;
        const oreValue = harvesterTrait.ore * this.game.rules.getTiberium(TiberiumType.Ore).value +
            harvesterTrait.gems * this.game.rules.getTiberium(TiberiumType.Gems).value;
        this.target.owner.credits += oreValue;
        let purifierCount = [...this.target.owner.buildings].filter((building: any) => building.rules.orePurifier &&
            (!building.poweredTrait || !this.target.owner.powerTrait?.isLowPower())).length;
        // Retail AIVirtualPurifiers=4,2,0: AI houses refine ore as if they
        // owned extra Ore Purifiers, scaled by difficulty (brutal +100%,
        // normal +50% at PurifierBonus=0.25). This is THE hidden economy
        // bonus that lets retail's brutal AI field endless armies without
        // literally printing money. Deterministic: derived from immutable
        // player state, identical on every lockstep client.
        if (this.target.owner.isAi) {
            const difficulty = (this.target.owner as any).aiDifficulty;
            purifierCount += difficulty === 0 ? 4 : difficulty === 4 ? 2 : 0; // AiDifficulty.Brutal=0, Normal=4
        }
        const purifierBonus = this.game.rules.general.purifierBonus;
        this.target.owner.credits += purifierCount * Math.floor(oreValue * purifierBonus);
        harvesterTrait.ore = 0;
        harvesterTrait.gems = 0;
        if (unit.unitOrderTrait.getTasks().length === 1) {
            unit.unitOrderTrait.addTask(new GatherOreTask(this.game));
        }
        return true;
    }
    private isValidTargetRefinery(refinery: any, unit: any): boolean {
        return refinery.isSpawned &&
            this.game.areFriendly(refinery, unit) &&
            !refinery.warpedOutTrait.isActive();
    }
    private findClosestReachableRefinery(unit: any): any {
        const rangeHelper = this.rangeHelper;
        const islandIdMap = this.getIslandIdMap(unit);
        const refineries = [...unit.owner.buildings]
            .filter((building: any) => building.rules.refinery &&
            building.dockTrait &&
            !building.warpedOutTrait.isActive() &&
            this.isReachableRefinery(building, unit, islandIdMap))
            .sort((a: any, b: any) => rangeHelper.distance2(unit, a) - rangeHelper.distance2(unit, b));
        const closestRefinery = refineries[0];
        const availableRefinery = refineries.find((refinery: any) => refinery.dockTrait.getAvailableDockCount() > 0);
        if (!availableRefinery ||
            (closestRefinery &&
                rangeHelper.tileDistance(unit, availableRefinery.centerTile) -
                    rangeHelper.tileDistance(unit, closestRefinery.centerTile) >
                    this.game.rules.general.harvesterTooFarDistance)) {
            return closestRefinery;
        }
        return availableRefinery;
    }
    private isReachableRefinery(refinery: any, unit: any, islandIdMap: any): boolean {
        // The docking pad is a cell of the refinery's own foundation, which is
        // closed to every unit that has no link to it, so the pad carries no
        // island of its own in the shared graph. Reachability is decided on
        // the queueing tile beside the foundation, which is where the
        // harvester drives first anyway.
        return unit.rules.teleporter ||
            !!this.findReachableQueueingTile(unit, refinery, islandIdMap);
    }
    private findReachableQueueingTile(unit: any, refinery: any = this.target, islandIdMap: any = this.getIslandIdMap(unit)): any {
        if (refinery.art.queueingCell) {
            const queueingPos = new Vector2(refinery.tile.rx, refinery.tile.ry)
                .add(refinery.art.queueingCell);
            const queueingTile = this.game.map.tiles.getByMapCoords(queueingPos.x, queueingPos.y);
            if (queueingTile && this.isValidQueueingTile(queueingTile, unit, refinery, islandIdMap)) {
                return queueingTile;
            }
        }
        return new RadialTileFinder(this.game.map.tiles, this.game.map.mapBounds, refinery.tile, refinery.getFoundation(), 1, 1, (tile: any) => this.isValidQueueingTile(tile, unit, refinery, islandIdMap)).getNextTile();
    }
    private getIslandIdMap(unit: any): any {
        const speedType = unit.rules.speedType;
        const isInfantry = unit.isInfantry();
        return unit.zone !== ZoneType.Air &&
            this.game.map.terrain.getPassableSpeed(unit.tile, speedType, isInfantry, unit.onBridge)
            ? this.game.map.terrain.getIslandIdMap(speedType, isInfantry)
            : undefined;
    }
    private isValidQueueingTile(tile: any, unit: any, refinery: any, islandIdMap: any): boolean {
        return unit.zone === ZoneType.Air ||
            (islandIdMap?.get(tile, false) === islandIdMap?.get(unit.tile, unit.onBridge) &&
                Math.abs(tile.z - refinery.tile.z) < 2 &&
                !tile.onBridgeLandType);
    }
    private findRefineryDockingTile(refinery: any): any {
        const dockingPos = {
            x: refinery.tile.rx + refinery.getFoundation().width - 1,
            y: refinery.tile.ry + Math.floor(refinery.getFoundation().height / 2),
        };
        const canonicalTile = this.game.map.tiles.getByMapCoords(dockingPos.x, dockingPos.y);
        // Classic refineries keep their docking pad passable, but Yuri's slave
        // miner occupies its whole foundation — slaves deliver by walking up
        // to the miner instead. Fall back to a deterministic passable tile
        // adjacent to the foundation when the canonical pad is blocked.
        if (refinery.rules.enslaves &&
            (!canonicalTile ||
                !this.game.map.terrain.getPassableSpeed(canonicalTile, SpeedType.Foot, true, false))) {
            const adjacentTile = new RadialTileFinder(this.game.map.tiles, this.game.map.mapBounds, refinery.tile, refinery.getFoundation(), 1, 1, (tile: any) => this.game.map.terrain.getPassableSpeed(tile, SpeedType.Foot, true, false) > 0).getNextTile();
            if (adjacentTile) {
                return adjacentTile;
            }
        }
        return canonicalTile;
    }
    private chronoMinerCanTeleport(unit: any, targetTile: any, refinery: any): boolean {
        const rangeHelper = this.rangeHelper;
        const distance = rangeHelper.tileDistance(unit, targetTile);
        return !(!this.forceTarget &&
            distance > this.game.rules.general.chronoHarvTooFarDistance) &&
            !(distance <= 1) &&
            !!this.isValidTargetRefinery(refinery, unit) &&
            !(refinery.dockTrait.getAvailableDockCount() === 0 &&
                !refinery.dockTrait.hasReservedDockForUnit(unit));
    }
}
