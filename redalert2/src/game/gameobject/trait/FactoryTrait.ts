import { Building, BuildStatus } from "@/game/gameobject/Building";
import { NotifyUnspawn } from "@/game/gameobject/trait/interface/NotifyUnspawn";
import { NotifyTick } from "@/game/gameobject/trait/interface/NotifyTick";
import { ProductionQueue, QueueType, QueueStatus } from "@/game/player/production/ProductionQueue";
import { TechnoRules, FactoryType } from "@/game/rules/TechnoRules";
import { ExitFactoryTask } from "@/game/gameobject/task/move/ExitFactoryTask";
import { TerrainType } from "@/engine/type/TerrainType";
import { NotifySpawn } from "@/game/gameobject/trait/interface/NotifySpawn";
import { MoveTrait, MoveState } from "@/game/gameobject/trait/MoveTrait";
import { CardinalTileFinder } from "@/game/map/tileFinder/CardinalTileFinder";
import { DockTrait } from "@/game/gameobject/trait/DockTrait";
import { FactoryProduceUnitEvent } from "@/game/event/FactoryProduceUnitEvent";
import { Infantry } from "@/game/gameobject/Infantry";
import { TileOccupation, LayerType } from "@/game/map/TileOccupation";
import { MoveTask } from "@/game/gameobject/task/move/MoveTask";
import { RadialTileFinder } from "@/game/map/tileFinder/RadialTileFinder";
import { NotifyWarpChange } from "@/game/gameobject/trait/interface/NotifyWarpChange";
import { VeteranLevel } from "@/game/gameobject/unit/VeteranLevel";
import { NotifyProduceUnit } from "@/game/trait/interface/NotifyProduceUnit";
import { Vector2 } from "@/game/math/Vector2";
import { NotifyOwnerChange } from "@/game/gameobject/trait/interface/NotifyOwnerChange";
import { NotifyDestroy } from "@/game/gameobject/trait/interface/NotifyDestroy";
import { ADJACENT_CELLS } from "@/game/gameobject/unit/ScatterPositionHelper";
import { tileCenterLeptons } from "@/game/gameobject/unit/crush";
import { factoryGroundObjects, forceScatterCell } from "@/game/gameobject/unit/scatterContent";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { WaitMinutesTask } from "@/game/gameobject/task/system/WaitMinutesTask";
import { CallbackTask } from "@/game/gameobject/task/system/CallbackTask";
import { TaskGroup } from "@/game/gameobject/task/system/TaskGroup";
import { Task } from "@/game/gameobject/task/system/Task";
import { Mission } from "@/game/type/Mission";
import { fnv32a } from '@/util/math';
import { doors, findExit, freeInfantrySubCell } from "@/game/gameobject/unit/exitSearch";
export { freeInfantrySubCell };

export enum FactoryStatus {
    Idle = 0,
    Delivering = 1
}
/**
 * The stages of retail `BuildingClass::Mission_Unload` (gamemd.exe 0x44D880,
 * `gamemd.exe.c:66085-66581`) on a `WeaponsFactory`: the stage number is the
 * building's `+0xBC` field, and one poll runs one stage.
 */
export enum FactoryDoorStage {
    /** Arms the door timer for `DeployTime` (c:66203-66228). */
    Open = 0,
    /** Clears the exit cell (c:66229-66235). */
    ClearExit = 1,
    /** Waits for the door and sends the unit, or closes without one (c:66236-66385). */
    Release = 2,
    /** Waits for the link `+0x418` to drop, then arms the closing timer (c:66386-66393). */
    AwaitClear = 3,
    /** Waits for the closing timer, then ends the mission (c:66394-66400). */
    Close = 4
}
/**
 * Keeps a delivered vehicle on its spawn point until Mission_Unload stage 2
 * lets it go. A player cannot cancel it. It also ends when the factory leaves
 * the map, so a sold or destroyed factory never strands the unit.
 */
class FactoryDoorHoldTask extends Task {
    private released: boolean = false;
    constructor(private building: any) {
        super();
        this.cancellable = false;
    }
    getFactory(): any {
        return this.building;
    }
    release(): void {
        this.released = true;
    }
    isReleased(): boolean {
        return this.released;
    }
    onTick(): boolean {
        return this.released || !this.building.isSpawned;
    }
}
export class FactoryTrait {
    public type: FactoryType;
    public isCloningVats: boolean;
    public status: FactoryStatus;
    public deliveringUnit?: any;
    public buildingProductionTicks?: number;
    private deliveryRally?: { rallyPoint: any; rallyNode: any };
    private exitRetryTicks: number = 0;
    /** The running Mission_Unload stage; undefined while no door mission runs. */
    private doorStage?: FactoryDoorStage;
    private nextDoorPollTick: number = 0;
    /** The tick the door timer (`DeployTime`, both ways) runs out. */
    private doorTimerEndTick: number = 0;
    private doorHold?: FactoryDoorHoldTask;
    constructor(type: FactoryType, isCloningVats: boolean = false) {
        this.type = type;
        this.isCloningVats = isCloningVats;
        this.status = FactoryStatus.Idle;
    }
    /**
     * The door look is up for the whole door mission: retail's Draw keys the
     * door shape on Mission_Unload (gamemd.exe 0x43D290), which runs from the
     * delivery through stage 4, when the closing timer has run out. A war
     * factory stays `Delivering` for exactly that span.
     */
    isDoorOpen(): boolean {
        return this.status === FactoryStatus.Delivering;
    }
    /**
     * True while the war factory runs Mission_Unload. Retail KickOutUnit
     * (0x443C60, c:59396-59428) refuses such a factory, so the next Ready
     * vehicle waits for the closed door or goes to another war factory.
     */
    isDoorMissionRunning(): boolean {
        return this.doorStage !== undefined;
    }
    /**
     * The factories that run retail's door mission; barracks do not.
     * Naval yards are left out on a guess: GAYARD and NAYARD carry WeaponsFactory=yes,
     * and the flag at +3278 (c:66214) that may route them elsewhere is not identified.
     */
    private usesDoorMission(building: any): boolean {
        return this.type === FactoryType.UnitType && !!building.rules.weaponsFactory;
    }
    [NotifySpawn.onSpawn](building: any, world: any): void {
        this.resetRallyPoint(building, world);
    }
    resetRallyPoint(building: any, world: any): void {
        if (![FactoryType.BuildingType, FactoryType.AircraftType].includes(this.type)) {
            const rallyPoint = this.computeDefaultRallyPoint(building, this.type, world.map);
            building.rallyTrait?.changeRallyPoint(rallyPoint, building, world);
        }
    }
    [NotifyWarpChange.onChange](building: any, oldValue: any, world: any): void {
        if (building.owner.production) {
            let queueTypes: QueueType[] = [];
            if (this.type === FactoryType.BuildingType) {
                queueTypes = [QueueType.Structures, QueueType.Armory];
            }
            else {
                queueTypes = [building.owner.production.getQueueTypeForFactory(this.type)];
            }
            for (const queueType of queueTypes) {
                building.owner.production.getQueue(queueType).notifyUpdated();
            }
        }
    }
    [NotifyUnspawn.onUnspawn](building: any, world: any): void {
        world.houseProduction?.abandon(building, building.owner);
    }
    [NotifyOwnerChange.onChange](building: any, oldOwner: any, world: any): void {
        world.houseProduction?.abandon(building, oldOwner);
        if (this.status === FactoryStatus.Delivering &&
            building.rules.deployTime &&
            this.deliveringUnit &&
            !this.deliveringUnit.isDestroyed &&
            this.unitIsInsideFactory(this.deliveringUnit, building, world)) {
            world.changeObjectOwner(this.deliveringUnit, building.owner);
        }
    }
    [NotifyDestroy.onDestroy](building: any, world: any, attacker: any, weapon: any): void {
        if (this.status === FactoryStatus.Delivering &&
            building.rules.deployTime &&
            this.deliveringUnit &&
            !this.deliveringUnit.isDestroyed &&
            this.unitIsInsideFactory(this.deliveringUnit, building, world)) {
            world.destroyObject(this.deliveringUnit, attacker, weapon);
        }
    }
    [NotifyTick.onTick](building: any, world: any): void {
        this.tickDelivery(building, world);
        world.houseProduction?.updateBuilding(building);
    }
    private tickDelivery(building: any, world: any): void {
        if (this.doorStage !== undefined) {
            this.tickDoorMission(building, world);
            return;
        }
        if (this.status === FactoryStatus.Delivering) {
            if (!this.deliveringUnit || this.deliveringUnit.isDestroyed) {
                this.buildingProductionTicks = this.buildingProductionTicks ?? 1;
                if (this.buildingProductionTicks-- > 0) {
                    return;
                }
                this.buildingProductionTicks = undefined;
            }
            else if (!this.unitHasClearedFactory(this.deliveringUnit, building, world)) {
                this.reissueStalledExit(this.deliveringUnit, building, world);
                return;
            }
            this.status = FactoryStatus.Idle;
            this.deliveringUnit = undefined;
            this.deliveryRally = undefined;
            return;
        }
        if (building.owner.production && !building.warpedOutTrait.isActive()) {
            const primaryFactory = building.owner.production.getPrimaryFactory(this.type);
            if ((primaryFactory?.warpedOutTrait.isActive() ||
                primaryFactory === building ||
                (primaryFactory?.factoryTrait?.isDoorMissionRunning() &&
                    primaryFactory.name === building.name &&
                    primaryFactory.factoryTrait.type === FactoryType.UnitType)) &&
                this.type !== FactoryType.BuildingType) {
                const queue = building.owner.production.getQueueForFactory(this.type);
                if (queue && queue.status === QueueStatus.Ready) {
                    const item = queue.getFirst();
                    if (this.type === FactoryType.AircraftType) {
                        let produced = this.produceAircraftAt(building, item, world);
                        if (!produced) {
                            const otherAirports = [...building.owner.buildings].filter((b: any) => b.factoryTrait?.type === FactoryType.AircraftType && b.helipadTrait);
                            for (const airport of otherAirports) {
                                if (produced)
                                    break;
                                produced = this.produceAircraftAt(airport, item, world);
                            }
                        }
                        if (!produced)
                            return;
                    }
                    else {
                        this.deliver(building, item, world);
                    }
                    building.owner.addUnitsBuilt(item.rules, 1);
                    item.creditsSpent = 0;
                    item.progress = 0;
                    queue.shift(item.rules, 1);
                    if (queue.currentSize) {
                        queue.status = QueueStatus.Active;
                    }
                }
            }
        }
    }
    /** 0x443C60. The player queue handles its own search across airfields. */
    deliver(building: any, item: any, world: any, houseRelease = false): "placed" | "blocked" | "refused" {
        if (this.type === FactoryType.AircraftType) {
            // ceiling: a non-AirportBound plane needs retail's random map-edge placement.
            return this.produceAircraftAt(building, item, world) ? "placed" : "refused";
        }
        if (this.isDoorMissionRunning()) {
            for (const other of building.owner.buildings) {
                const factory = other.factoryTrait;
                if (other !== building && other.name === building.name && other.buildStatus === BuildStatus.Ready
                    && factory?.status === FactoryStatus.Idle && !factory.isDoorMissionRunning()
                    && !other.warpedOutTrait.isActive() && !world.houseProduction.item(other)) {
                    return factory.deliver(other, item, world, houseRelease);
                }
            }
            return "blocked";
        }
        // ceiling: ground placement always succeeds here. Model the no-cell refusal with exit search.
        // ceiling: clones draw after the original here. Retail places the clones first.
        this.produceGroundUnitAt(building, item, world, houseRelease);
        // Retail BuildingClass::KickOutUnit @0x443C60 (:701 of
        // the decompile export): an infantry factory that is not
        // itself Cloning hands a freshly created object of the
        // produced type to EVERY building its owner has, and
        // only a Cloning=yes one places it - at its own exit,
        // free (the loop has no cost call). So the pairing is
        // house-wide, two Vats give two clones, and a Vats set
        // as the primary factory does not clone from itself.
        // The *Barracks flags take no part in it; they only name
        // the door cell (TechnoRules.exitCoord).
        if (!this.isCloningVats && this.type === FactoryType.InfantryType) {
            FactoryTrait.cloneAtVats(building, item, world, houseRelease);
        }
        return "placed";
    }

    static cloneAtVats(building: any, item: any, world: any, houseRelease: boolean): void {
        const cloningVats = [...building.owner.buildings].filter((b: any) => b.factoryTrait && b.rules.cloning);
        for (const vat of cloningVats) {
            if (vat.factoryTrait.status === FactoryStatus.Idle) {
                vat.factoryTrait.produceGroundUnitAt(vat, item, world, houseRelease);
            }
        }
    }
    /**
     * One tick of the war factory's door mission. The link to the delivered
     * unit drops on the tick the unit leaves, as retail's radio drops it; the
     * stages advance only on a poll.
     */
    private tickDoorMission(building: any, world: any): void {
        const unit = this.deliveringUnit;
        if (unit) {
            // ceiling: retail drops the link +0x418 on the radio "over and out"
            // that 0x738970 sends when the tether ends; that path is not fully
            // traced, so the link drops when the unit's cell is off the
            // footprint (unitHasClearedFactory). Upgrade: trace 0x738970 and
            // drop the link on its condition.
            if (unit.isDestroyed || this.unitHasClearedFactory(unit, building, world)) {
                this.dropDeliveryLink();
            }
            else {
                this.reissueStalledExit(unit, building, world);
            }
        }
        if (world.currentTick >= this.nextDoorPollTick) {
            this.pollDoorMission(building, world);
        }
    }
    /**
     * One call of retail Mission_Unload (0x44D880): runs the current stage and
     * schedules the next call `trunc([Unload] Rate x 900) + Random(0, 2)` ticks
     * later (c:66578-66580). Retail draws on every call, the last one included.
     * `RoundToInt` runs under control word 0xE7F, which truncates.
     */
    private pollDoorMission(building: any, world: any): void {
        const now = world.currentTick;
        let ended = false;
        switch (this.doorStage) {
            case FactoryDoorStage.Open:
                this.doorTimerEndTick = now + Math.trunc((building.rules.deployTime ?? 0) * 900);
                this.doorStage = FactoryDoorStage.ClearExit;
                break;
            case FactoryDoorStage.ClearExit: {
                // Retail 0x449540 takes FoundationOutside[10] minus one column,
                // (4, 1) on the 5x3 foundation of all three war factories.
                const { rx, ry } = building.tile;
                const gate = world.map.tiles.getByMapCoords(rx + building.getFoundation().width - 1, ry + 1);
                if (!gate || !factoryGroundObjects(world, gate).some(obj => obj !== building)) {
                    this.doorStage = FactoryDoorStage.Release;
                    break;
                }
                forceScatterCell(world, gate);
                const center = tileCenterLeptons(gate);
                for (const [dx, dy] of ADJACENT_CELLS) {
                    const tile = world.map.tiles.getByMapCoords(gate.rx + dx, gate.ry + dy);
                    if (tile) forceScatterCell(world, tile, center);
                }
                break;
            }
            case FactoryDoorStage.Release:
                if (now >= this.doorTimerEndTick) {
                    const unit = this.deliveringUnit;
                    if (unit) {
                        // A factory being sold sends no unit out; the hold ends
                        // and the unit is free, as before the door mission.
                        const rally = this.deliveryRally;
                        if (building.buildStatus !== BuildStatus.BuildDown && rally) {
                            this.addExitMove(unit, building, world, rally.rallyPoint, rally.rallyNode);
                        }
                        this.releaseDoorHold();
                        this.doorStage = FactoryDoorStage.AwaitClear;
                    }
                    else {
                        this.startDoorClose(building, now);
                    }
                }
                break;
            case FactoryDoorStage.AwaitClear:
                if (!this.deliveringUnit) {
                    this.startDoorClose(building, now);
                }
                break;
            case FactoryDoorStage.Close:
                // ceiling: retail queues Guard here (c:66394-66400) and KickOutUnit
                // accepts the factory once that mission starts; the exact tick is not
                // traced, so the next Ready unit leaves on the following tick. Upgrade:
                // trace QueueMission -> Mission_Guard switch in 0x44D880's caller.
                if (now >= this.doorTimerEndTick) {
                    ended = true;
                }
                break;
        }
        this.nextDoorPollTick = now +
            Math.trunc(world.rules.missionControl(Mission.Unload).rate * 900) +
            world.generateRandomInt(0, 2);
        if (ended) {
            this.doorStage = undefined;
            this.status = FactoryStatus.Idle;
        }
    }
    private startDoorClose(building: any, now: number): void {
        this.doorTimerEndTick = now + Math.trunc((building.rules.deployTime ?? 0) * 900);
        this.doorStage = FactoryDoorStage.Close;
    }
    private dropDeliveryLink(): void {
        this.releaseDoorHold();
        this.deliveringUnit = undefined;
        this.deliveryRally = undefined;
    }
    private releaseDoorHold(): void {
        this.doorHold?.release();
        this.doorHold = undefined;
    }
    /**
     * Self-heal: if the exit task died (blocked exit, failed path) the unit
     * would sit inside forever, wedging this factory and freezing the whole
     * vehicle queue at "Ready". Re-issue the exit move periodically until it
     * rolls clear.
     */
    private reissueStalledExit(unit: any, building: any, world: any): void {
        if (!unit.unitOrderTrait.getCurrentTask() &&
            !unit.unitOrderTrait.hasTasks?.() &&
            this.unitIsInsideFactory(unit, building, world)) {
            if (this.exitRetryTicks-- <= 0) {
                this.exitRetryTicks = 90;
                const rally = this.deliveryRally;
                if (rally) {
                    unit.unitOrderTrait.addTask(new ExitFactoryTask(world, building, rally.rallyPoint, rally.rallyNode));
                }
            }
        }
    }
    unitIsInsideFactory(unit: any, building: any, world: any): boolean {
        return world.map.tileOccupation.isTileOccupiedBy(unit.tile, building) &&
            unit.zone !== ZoneType.Air;
    }
    unitHasClearedFactory(unit: any, building: any, world: any): boolean {
        return !world.map.tileOccupation.isTileOccupiedBy(unit.tile, building) ||
            (unit.rules.consideredAircraft && unit.position.tileElevation >= building.art.height);
    }
    produceGroundUnitAt(building: any, item: any, world: any, houseRelease = false): void {
        const unit = world.createUnitForPlayer(item.rules, building.owner, item.creditsEach);
        if (item.rules.trainable && building.owner.canProduceVeteran(unit.rules)) {
            unit.veteranTrait?.setVeteranLevel(VeteranLevel.Veteran);
        }
        if (unit.isInfantry()) {
            unit.position.subCell = Infantry.SUB_CELLS[0];
        }
        const infantry = (this.type === FactoryType.InfantryType || this.isCloningVats) && !unit.rules.consideredAircraft;
        const placement = infantry ? findExit(world, building, unit) : undefined;
        const rally = building.rallyTrait.getRallyPoint();
        let rallyPoint = placement?.exit ?? this.computeInternalRallyPoint(building, this.type, rally, world.map);
        // ceiling: retail refuses release when the exit search fails. Keep the radial search until queues support refusal.
        if (!placement && this.type !== FactoryType.UnitType) {
            rallyPoint = building.rallyTrait.findRallyPointforUnit(unit, rallyPoint, world.map, false, building.tile.z);
        }
        let spawnTile: any;
        if (placement) {
            spawnTile = placement.start;
        }
        else if (this.type === FactoryType.NavalUnitType) {
            spawnTile = rallyPoint;
        }
        else {
            const exitCoords = this.computeExitCoords(building, this.type);
            spawnTile = world.map.tiles.getByMapCoords(Math.floor(exitCoords.rx), Math.floor(exitCoords.ry));
        }
        if (unit.rules.consideredAircraft) {
            rallyPoint = spawnTile;
        }
        let rallyNode: any;
        // The trait stores the default door only after findValidRallyPoint moved it off water.
        const unsetRally = infantry && rally === building.rallyTrait.findValidRallyPoint(building, this.computeDefaultRallyPoint(building, this.type, world.map), world.map);
        if (rally !== rallyPoint && !unsetRally) {
            rallyNode = building.rallyTrait.findRallyNodeForUnit(unit, world.map);
        }
        if (placement) {
            unit.position.subCell = placement.subCell;
        }
        else if (unit.isInfantry()) {
            const occupiedSubCells = world.map.tileOccupation
                .getObjectsOnTileByLayer(rallyNode?.tile ?? rallyPoint, unit.rules.consideredAircraft ? LayerType.Air : LayerType.Ground)
                .filter((obj: any) => obj.isInfantry() && obj.moveTrait.moveState !== MoveState.Moving)
                .map((obj: any) => obj.position.subCell);
            unit.position.subCell = freeInfantrySubCell(occupiedSubCells) ?? Infantry.SUB_CELLS[0];
        }
        unit.direction = 270;
        world.spawnObject(unit, spawnTile);
        if (placement) {
            // MoveTask.onStart otherwise copies the spawn offset to every waypoint.
            unit.moveTrait.lastTargetOffset = unit.position.computeSubCellOffset(placement.subCell);
            const offset = unit.position.computeSubCellOffset(0);
            if ([...doors(building)].some(([x, y]) => x === placement.x && y === placement.y)) {
                offset.x += building.rules.exitCoord.x;
                offset.y += building.rules.exitCoord.z;
            }
            unit.position.setTileOffset(offset);
        }
        world.traits.filter(NotifyProduceUnit).forEach((trait: any) => {
            trait[NotifyProduceUnit.onProduce](unit, world, building);
        });
        world.events.dispatch(new FactoryProduceUnitEvent(unit));
        if (houseRelease) {
            world.houseProduction.release(unit, building, rallyPoint);
            if (unit.guardArea?.housePost) rallyNode = unit.guardArea;
        }
        const doorMission = this.usesDoorMission(building);
        if (doorMission) {
            // Mission_Unload stage 2 sends the unit; until then it holds.
            this.doorHold = new FactoryDoorHoldTask(building);
            unit.unitOrderTrait.addTask(this.doorHold);
        }
        else if (building.rules.deployTime) {
            unit.unitOrderTrait.addTask(new TaskGroup(new WaitMinutesTask(building.rules.deployTime), CallbackTask.from(new BeginFactoryExit(this, unit, building, world, rallyPoint, rallyNode))).setCancellable(false));
        }
        else {
            this.addExitMove(unit, building, world, rallyPoint, rallyNode);
        }
        this.status = FactoryStatus.Delivering;
        this.deliveringUnit = unit;
        this.deliveryRally = { rallyPoint, rallyNode };
        this.exitRetryTicks = 90;
        if (doorMission) {
            // Stage 0 runs in the delivery tick.
            this.doorStage = FactoryDoorStage.Open;
            this.pollDoorMission(building, world);
        }
    }
    /** The order that takes a delivered unit from its spawn point to the rally point. */
    private addExitMove(unit: any, building: any, world: any, rallyPoint: any, rallyNode: any): void {
        if (unit.rules.consideredAircraft) {
            const target = rallyNode ?? { tile: rallyPoint, onBridge: undefined };
            unit.unitOrderTrait.addTaskNext(new MoveTask(world, target.tile, !!target.onBridge, {
                closeEnoughTiles: world.rules.general.closeEnough
            }));
        }
        else {
            unit.unitOrderTrait.addTaskNext(new ExitFactoryTask(world, building, rallyPoint, rallyNode));
        }
    }
    produceAircraftAt(building: any, item: any, world: any): boolean {
        const dockTrait = building.traits.find(DockTrait);
        if (!dockTrait)
            return false;
        const dockNumber = dockTrait.getFirstAvailableDockNumber();
        if (dockNumber === undefined)
            return false;
        const unit = world.createUnitForPlayer(item.rules, building.owner, item.creditsEach);
        if (item.rules.trainable && building.owner.canProduceVeteran(unit.rules)) {
            unit.veteranTrait?.setVeteranLevel(VeteranLevel.Veteran);
        }
        const dockOffset = dockTrait.getDockOffset(dockNumber);
        unit.position.moveToLeptons(building.position.getMapPosition());
        unit.position.moveByLeptons3(dockOffset);
        world.spawnObject(unit, unit.position.tile);
        dockTrait.dockUnitAt(unit, dockNumber);
        if (unit.isAircraft() && unit.airportBoundTrait) {
            unit.airportBoundTrait.preferredAirport = building;
        }
        world.traits.filter(NotifyProduceUnit).forEach((trait: any) => {
            trait[NotifyProduceUnit.onProduce](unit, world, building);
        });
        world.events.dispatch(new FactoryProduceUnitEvent(unit));
        return true;
    }
    computeExitCoords(building: any, factoryType: FactoryType): {
        rx: number;
        ry: number;
    } {
        if (factoryType === FactoryType.InfantryType) {
            return this.computeBarracksDefaultExitCoords(building);
        }
        if (factoryType === FactoryType.UnitType) {
            return this.computeWarFactoryExitCoords(building);
        }
        throw new Error("Unsupported factory type " + FactoryType[factoryType]);
    }
    computeInternalRallyPoint(building: any, factoryType: FactoryType, rallyPoint: any, map: any): any {
        let coords: {
            rx: number;
            ry: number;
        };
        let tile: any;
        if (factoryType === FactoryType.NavalUnitType) {
            tile = this.computeNavalInternalRallyPoint(building, rallyPoint, map);
        }
        else {
            if (factoryType === FactoryType.InfantryType) {
                coords = this.computeBarracksInternalRallyCoords(building);
            }
            else if (factoryType === FactoryType.UnitType) {
                coords = this.computeWarFactoryInternalRallyCoords(building);
            }
            else {
                throw new Error("Unsupported factory type " + FactoryType[factoryType]);
            }
            tile = map.tiles.getByMapCoords(coords.rx, coords.ry);
        }
        return tile ?? this.findTileAdjacentToBuilding(building, map);
    }
    computeDefaultRallyPoint(building: any, factoryType: FactoryType, map: any): any {
        let coords: {
            rx: number;
            ry: number;
        };
        let tile: any;
        if (factoryType === FactoryType.NavalUnitType) {
            tile = this.computeNavalDefaultRallyPoint(building, map);
        }
        else {
            if (factoryType === FactoryType.InfantryType) {
                coords = this.computeBarracksInternalRallyCoords(building);
            }
            else if (factoryType === FactoryType.UnitType) {
                coords = this.computeWarFactoryDefaultRallyCoords(building);
            }
            else {
                throw new Error("Unsupported factory type " + FactoryType[factoryType]);
            }
            tile = map.tiles.getByMapCoords(coords.rx, coords.ry);
        }
        return tile ?? this.findTileAdjacentToBuilding(building, map);
    }
    findTileAdjacentToBuilding(building: any, map: any): any {
        return new RadialTileFinder(map.tiles, map.mapBounds, building.tile, building.getFoundation(), 1, 1, () => true).getNextTile();
    }
    computeBarracksDefaultExitCoords(building: any): {
        rx: number;
        ry: number;
    } {
        const foundation = building.getFoundation();
        let x: number, y: number;
        if (foundation.width <= 2 || foundation.height <= 2) {
            x = foundation.width - 1;
            y = foundation.height - 1;
            if (building.rules.gdiBarracks && foundation.width > 2) {
                x = Math.floor(foundation.width / 2);
            }
        }
        else {
            x = 0;
            y = foundation.height - 1;
        }
        return { rx: building.tile.rx + x, ry: building.tile.ry + y };
    }
    computeBarracksInternalRallyCoords(building: any): {
        rx: number;
        ry: number;
    } {
        const door = doors(building).next().value;
        if (door) return { rx: building.tile.rx + door[0], ry: building.tile.ry + door[1] };
        const { rx, ry } = this.computeBarracksDefaultExitCoords(building);
        const { width, height } = building.getFoundation();
        return { rx, ry: width <= 2 || height <= 2 ? ry + 1 : ry };
    }
    computeWarFactoryExitCoords(building: any): {
        rx: number;
        ry: number;
    } {
        const foundation = building.getFoundation();
        return {
            rx: building.tile.rx + Math.floor(foundation.width / 2),
            ry: building.tile.ry + Math.floor(foundation.height / 2)
        };
    }
    computeWarFactoryInternalRallyCoords(building: any): {
        rx: number;
        ry: number;
    } {
        const foundation = building.getFoundation();
        return {
            rx: building.tile.rx + foundation.width - 1,
            ry: building.tile.ry + Math.floor(foundation.height / 2)
        };
    }
    computeWarFactoryDefaultRallyCoords(building: any): {
        rx: number;
        ry: number;
    } {
        const foundation = building.getFoundation();
        return {
            rx: building.tile.rx + foundation.width,
            ry: building.tile.ry + Math.floor(foundation.height / 2)
        };
    }
    computeNavalDefaultRallyPoint(building: any, map: any): any {
        const finder = new CardinalTileFinder(map.tiles, map.mapBounds, building.centerTile, 5, 5, (tile: any) => tile.terrainType === TerrainType.Water &&
            !map.getObjectsOnTile(tile).find((obj: any) => obj.isBuilding() || (obj.isOverlay() && obj.isBridge())));
        finder.diagonal = false;
        return finder.getNextTile() ?? map.tiles.getByMapCoords(building.tile.rx + building.getFoundation().width, building.tile.ry + building.getFoundation().height);
    }
    computeNavalInternalRallyPoint(building: any, rallyPoint: any, map: any): any {
        const direction = new Vector2(rallyPoint.rx, rallyPoint.ry).sub(new Vector2(building.centerTile.rx, building.centerTile.ry));
        return map.tiles.getByMapCoords(building.centerTile.rx + Math.sign(direction.x) * (Math.floor(building.getFoundation().width / 2) + 1), building.centerTile.ry + Math.sign(direction.y) * (Math.floor(building.getFoundation().height / 2) + 1));
    }
    /**
     * SPEC-NET-HASHCOV-6, in debugGetState key order. Skipped: type and isCloningVats (set at
     * construction from the rules). Other objects go in as ids.
     * ceiling: the door hold task folds as present and released only; its building is this one.
     */
    getHash(): number {
        const rally = this.deliveryRally;
        const node = rally?.rallyNode;
        return fnv32a([
            this.status,
            this.deliveringUnit?.id ?? -1,
            this.buildingProductionTicks ?? -1,
            rally ? 1 : 0,
            rally?.rallyPoint?.rx ?? -1,
            rally?.rallyPoint?.ry ?? -1,
            node?.tile?.rx ?? -1,
            node?.tile?.ry ?? -1,
            node?.onBridge?.id ?? -1,
            this.exitRetryTicks,
            this.doorStage ?? -1,
            this.nextDoorPollTick,
            this.doorTimerEndTick,
            this.doorHoldState(),
        ]);
    }
    debugGetState(): Record<string, number | boolean> {
        const rally = this.deliveryRally;
        const node = rally?.rallyNode;
        return {
            status: this.status,
            deliveringUnit: this.deliveringUnit?.id ?? -1,
            buildingProductionTicks: this.buildingProductionTicks ?? -1,
            deliveryRally: !!rally,
            rallyPointRx: rally?.rallyPoint?.rx ?? -1,
            rallyPointRy: rally?.rallyPoint?.ry ?? -1,
            rallyNodeRx: node?.tile?.rx ?? -1,
            rallyNodeRy: node?.tile?.ry ?? -1,
            rallyNodeOnBridge: node?.onBridge?.id ?? -1,
            exitRetryTicks: this.exitRetryTicks,
            doorStage: this.doorStage ?? -1,
            nextDoorPollTick: this.nextDoorPollTick,
            doorTimerEndTick: this.doorTimerEndTick,
            doorHold: this.doorHoldState(),
        };
    }
    /** -1 no door hold, 0 holding, 1 released. */
    private doorHoldState(): number {
        return this.doorHold ? (this.doorHold.isReleased() ? 1 : 0) : -1;
    }
}

export class BeginFactoryExit {
    constructor(
        private readonly owner: any,
        private readonly unit: any,
        private readonly building: any,
        private readonly world: any,
        private readonly rallyPoint: any,
        private readonly rallyNode: any,
    ) {}
    run(): void {
        const { owner, unit, building, world, rallyPoint, rallyNode } = this;
        if (building.isSpawned && building.buildStatus !== BuildStatus.BuildDown) {
            owner.addExitMove(unit, building, world, rallyPoint, rallyNode);
        }
    }
}
