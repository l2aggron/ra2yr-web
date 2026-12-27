import { ObjectType } from "@/engine/type/ObjectType";
import { Mission } from "@/game/type/Mission";
import { Task } from "@/game/gameobject/task/system/Task";
import { RadialTileFinder } from "@/game/map/tileFinder/RadialTileFinder";
import { HarvesterTrait, HarvesterStatus } from "@/game/gameobject/trait/HarvesterTrait";
import { LandType } from "@/game/type/LandType";
import { MoveTask } from "@/game/gameobject/task/move/MoveTask";
import { TiberiumTrait } from "@/game/gameobject/trait/TiberiumTrait";
import { TiberiumType } from "@/engine/type/TiberiumType";
import { WaitMinutesTask } from "@/game/gameobject/task/system/WaitMinutesTask";
import { WaitTicksTask } from "@/game/gameobject/task/system/WaitTicksTask";
import { ReturnOreTask } from "@/game/gameobject/task/harvester/ReturnOreTask";
import { RangeHelper } from "@/game/gameobject/unit/RangeHelper";
import { CallbackTask } from "@/game/gameobject/task/system/CallbackTask";
import { MoveResult } from "@/game/gameobject/trait/MoveTrait";
import { MovementZone } from "@/game/type/MovementZone";
import { ReturnToMinerTask } from './ReturnToMinerTask';
import { hasMobileMiner, isFreedSlave, isEnslaved } from "@/game/gameobject/unit/isEnslaved";
// The vehicle bale clock is retail's animation stage (+0xF8 value, +0x10C rate).
// MissionClass::Update runs before the stage steps (out/TechnoClass_Update_0x6F9E50.c
// :301 against :481-489), so case 1's "value >= 9" gate (gamemd.exe.c:683383)
// opens 9 x rate + 1 frames after a stage reset.
const BALE_STAGE_STEPS = 9;
// Status 0 -> 1 resets the stage with a literal rate 2, not HarvesterLoadRate
// (gamemd.exe.c:683346-683352): the first bale comes 19 frames after the scan.
const FIRST_BALE_DELAY = BALE_STAGE_STEPS * 2 + 1;
export class GatherOreTask extends Task {
    /** Retail Harvest. */
    getMission(): Mission {
        return Mission.Harvest;
    }
    private game: any;
    private initialTarget: any;
    private explicitOrder: boolean;
    private forceMoveTried: boolean = false;
    private rangeHelper: RangeHelper;
    private tiberiumShortScan: number;
    private tiberiumLongScan: number;
    private slaveMinerSlaveScan: number;
    private harvesterLoadRate: number;
    /**
     * Vehicles only: the first tick the next bale may be taken. One field holds
     * the three retail stage resets: the scan (+19), a bale (+9 x rate + 1) and
     * a dry cell (+9 x rate + 2).
     */
    private nextBaleTick?: number;
    private target?: any;
    public useChildTargetLines: boolean = true;
    public preventOpportunityFire: boolean = false;
    constructor(game: any, initialTarget?: any, explicitOrder: boolean = false, private readonly afterDelivery = false) {
        super();
        this.game = game;
        this.initialTarget = initialTarget;
        this.explicitOrder = explicitOrder;
        this.rangeHelper = new RangeHelper(game.map.tileOccupation);
        this.tiberiumShortScan = game.rules.general.tiberiumShortScan;
        this.tiberiumLongScan = game.rules.general.tiberiumLongScan;
        this.slaveMinerSlaveScan = game.rules.general.slaveMinerSlaveScan;
        this.harvesterLoadRate = game.rules.general.harvesterLoadRate;
    }
    onStart(unit: any): void {
        if (isFreedSlave(unit)) return;
        if (this.afterDelivery && isEnslaved(unit)) unit.healthTrait.health = 100;
        // Harvesters are vehicles OR Yuri's slaves (infantry).
        if (!unit.harvesterTrait) {
            throw new Error(`Unit ${unit.name} is not a harvester.`);
        }
        unit.harvesterTrait.status = HarvesterStatus.MovingToOreSite;
        unit.harvesterTrait.lastGatherExplicit = this.explicitOrder;
    }
    onEnd(unit: any): void {
        // The two scanning states survive the task that asked for them, the way
        // ReturnOreTask.onEnd keeps LookingForRefinery.
        if (![HarvesterStatus.LookingForOreSite, HarvesterStatus.LookingForRefinery]
            .includes(unit.harvesterTrait.status)) {
            unit.harvesterTrait.status = HarvesterStatus.Idle;
        }
    }
    onTick(unit: any): boolean {
        if (this.isCancelling() || isFreedSlave(unit))
            return true;
        const harvester = unit.harvesterTrait;
        if (harvester.status === HarvesterStatus.MovingToOreSite) {
            const previousTarget = this.target;
            this.target = this.findClosestReachableOreSite(unit, this.target ||
                (this.initialTarget?.landType !== LandType.Tiberium
                    ? this.oreSearchOrigin(unit)
                    : this.initialTarget), true);
            harvester.lastOreSite = this.target;
            if (!this.target) {
                this.onFailedLongScan(unit);
                if (hasMobileMiner(unit)) return true;
                const refinery = this.getRefineryOnTile(unit.tile);
                if (refinery && unit.unitOrderTrait.getTasks().length === 1) {
                    const canFly = unit.rules.movementZone === MovementZone.Fly;
                    const finder = new RadialTileFinder(this.game.map.tiles, this.game.map.mapBounds, refinery.tile, refinery.getFoundation(), 1, 5, (tile: any) => canFly || (this.game.map.terrain.getPassableSpeed(tile, unit.rules.speedType, unit.isInfantry(), false) > 0 &&
                        Math.abs(tile.z - unit.tile.z) < 2 &&
                        !this.game.map.terrain.findObstacles({ tile, onBridge: undefined }, unit).length));
                    const waitTile = finder.getNextTile();
                    if (waitTile) {
                        unit.unitOrderTrait.addTasks(new MoveTask(this.game, waitTile, false), CallbackTask.from(new RetryOreWait(this, unit)));
                    }
                }
                return true;
            }
            if (!unit.isInfantry() && this.nextBaleTick === undefined) {
                // Retail case 0 found a cell: status 1 and the stage reset
                // happen here, before the drive. A harvester that drives longer
                // than the clock takes its first bale on arrival
                // (ProcessResourceHarvesting returns 1 while +0x5A4 is set,
                // gamemd.exe.c:682468-682469, read here as the drive in
                // progress).
                this.nextBaleTick = this.game.currentTick + FIRST_BALE_DELAY;
            }
            const closeEnough = this.game.rules.general.closeEnough;
            const wasCloseEnough = previousTarget &&
                this.rangeHelper.tileDistance(unit.tile, this.target) <= closeEnough;
            if (!(unit.tile === this.target ||
                (unit.tile.landType === LandType.Tiberium && wasCloseEnough))) {
                if (unit.tile !== this.target && wasCloseEnough &&
                    unit.tile.landType !== LandType.Tiberium) {
                    const nearbyOre = this.findClosestReachableOreSite(unit, unit.tile, false, true);
                    if (nearbyOre) {
                        this.target = nearbyOre;
                        harvester.lastOreSite = this.target;
                    }
                    else {
                        if (!this.forceMoveTried) {
                            this.forceMoveTried = true;
                            this.children.push(new MoveTask(this.game, this.target, false, {
                                closeEnoughTiles: 0,
                                strictCloseEnough: true
                            }));
                            return false;
                        }
                        this.forceMoveTried = false;
                        if (!harvester.isEmpty()) {
                            this.returnOreIfPossible(unit);
                            return true;
                        }
                        const alternativeTarget = this.findClosestReachableOreSite(unit, unit.tile, true, true);
                        if (!alternativeTarget) {
                            this.onFailedLongScan(unit);
                            return true;
                        }
                        this.target = alternativeTarget;
                        harvester.lastOreSite = this.target;
                    }
                }
                this.children.push(new MoveTask(this.game, this.target, false, {
                    closeEnoughTiles: closeEnough
                }), CallbackTask.from(new RetryOreMove(this, unit)));
                return false;
            }
            this.target = unit.tile;
            harvester.lastOreSite = this.target;
            harvester.status = HarvesterStatus.Harvesting;
            this.forceMoveTried = false;
        }
        if (harvester.status !== HarvesterStatus.Harvesting) {
            return false;
        }
        // Retail case 1 returns before any test while the stage is short of 9
        // (gamemd.exe.c:683383): the full and dry checks wait for the clock too.
        if (!unit.isInfantry() && this.nextBaleTick !== undefined &&
            this.game.currentTick < this.nextBaleTick) {
            return false;
        }
        if (harvester.isFull()) {
            this.returnOreIfPossible(unit);
            return true;
        }
        const tiberiumOverlay = this.game.map
            .getObjectsOnTile(unit.tile)
            .find((obj: any) => obj.isOverlay() && obj.isTiberium());
        if (!tiberiumOverlay) {
            const nextSite = this.findClosestReachableOreSite(unit, this.oreSearchOrigin(unit), false);
            if (nextSite || harvester.isEmpty()) {
                if (!unit.isInfantry()) {
                    // A dry cell zeroes the stage rate (gamemd.exe.c:682515-682520);
                    // case 1 restores HarvesterLoadRate on the next frame
                    // (683375-683382), so the next bale is 9 x rate + 2 frames
                    // away, on arrival at the latest.
                    this.nextBaleTick = this.game.currentTick +
                        BALE_STAGE_STEPS * this.harvesterLoadRate + 2;
                }
                if (isEnslaved(unit)) {
                    // An enslaved slave scans from its master with one radius
                    // (SPEC-SLAV-27, -40), so this result is its destination.
                    // Left on the spent cell, the MovingToOreSite branch would
                    // rescan around that cell instead and could miss ore the
                    // master-centred check saw. Nothing found (an empty slave):
                    // the search below starts from the master again.
                    this.target = nextSite;
                }
                harvester.status = HarvesterStatus.MovingToOreSite;
                return this.onTick(unit);
            }
            else {
                this.returnOreIfPossible(unit);
                return true;
            }
        }
        const tiberiumTrait = tiberiumOverlay.traits.get(TiberiumTrait);
        const collectedType = tiberiumTrait.collectBail();
        if (!tiberiumTrait.getBailCount()) {
            this.game.unspawnObject(tiberiumOverlay);
        }
        if (collectedType !== undefined) {
            if (collectedType === TiberiumType.Ore) {
                harvester.ore++;
            }
            else if (collectedType === TiberiumType.Gems) {
                harvester.gems++;
            }
            else {
                throw new Error("Unsupported tiberium type " + collectedType);
            }
        }
        const hasRefinery = [...unit.owner.buildings].some((building: any) => building.rules.refinery);
        if (!hasRefinery && !this.explicitOrder && !hasMobileMiner(unit)) {
            return true;
        }
        if (unit.isInfantry()) {
            // Retail InfantryClass::Mission_Harvest 0x522E70 (gamemd.exe.c:
            // 243799-243852): a full bin or a spent cell ends the mission at
            // once, with no wait after the last bale, so the next step (home,
            // or the next search) runs on this tick through the branches above.
            // ceiling: retail drops to Guard and the slave manager acts on its
            // 10-frame gate (ProcessSlaves case 3, gamemd.exe.c:569901-569943),
            // up to 9 ticks later than here.
            if (harvester.isFull() || !tiberiumTrait.getBailCount()) {
                return this.onTick(unit);
            }
            // Otherwise the next bale comes [Infantry] HarvestRate frames later.
            // A child pushed on this tick is first ticked on the next one, so
            // WaitTicksTask(n) ends n + 1 ticks from now, and the runner calls
            // this onTick on that same tick (TaskRunner.tickTask ticks the
            // children first): hence the - 1.
            this.children.push(new WaitTicksTask(Math.max(0, unit.rules.harvestRate - 1)));
            return false;
        }
        // A bale resets the stage with [General] HarvesterLoadRate
        // (ProcessResourceHarvesting 0x73D450, gamemd.exe.c:682498-682510).
        this.nextBaleTick = this.game.currentTick + BALE_STAGE_STEPS * this.harvesterLoadRate + 1;
        return false;
    }
    /**
     * Where an ore search starts. A vehicle harvester remembers the site it was
     * working and returns to it; a slave has no such memory in retail. The
     * SlaveManagerClass limboes a slave inside its master after every delivery
     * and unlimboes it beside the master (ProcessSlaves 0x6AF6C0 case 4 -> 5,
     * then the unlimbo pass 0x6B04C0 that ProcessDeployAction 0x6AFD60 runs in
     * ScanningAgain), so every scan starts from wherever the master now stands.
     * Reading the master's cell live reproduces that without a limbo pool: a
     * remembered site sent the whole workforce back to a patch the miner had
     * already driven away from.
     */
    private oreSearchOrigin(unit: any): any {
        if (isEnslaved(unit)) {
            return hasMobileMiner(unit) ? unit.tile : unit.slaveOwnerMiner.tile;
        }
        return unit.harvesterTrait.lastOreSite ?? unit.tile;
    }
    private onFailedLongScan(unit: any): void {
        if (hasMobileMiner(unit)) {
            this.returnOreIfPossible(unit);
            return;
        }
        // ceiling: keep the SPEC-HARV-5 wake-up. Only production reads House+0x242.
        unit.harvesterTrait.enterLookingForOreSite(this.game.currentTick);
        const production = this.game.houseProduction;
        if (!production || unit.type !== ObjectType.Vehicle || !unit.rules.harvester) return;
        // Retail checks Dock before scanning (asm:1428065-1428100). A dry lastOreSite
        // alone cannot set the flag (asm:1428286-1428308).
        for (const building of unit.owner.buildings) {
            if (!unit.rules.dock.includes(building.name)) continue;
            if (!this.findClosestReachableOreSite(unit, unit.tile, true)) {
                production.markNoOre(unit.owner);
            }
            return;
        }
    }
    private findClosestReachableOreSite(unit: any, startTile: any, farScan: boolean, checkObstacles: boolean = false): any {
        const canFly = unit.rules.movementZone === MovementZone.Fly;
        const speedType = unit.rules.speedType;
        const isInfantry = unit.isInfantry();
        const islandMap = !canFly &&
            this.game.map.terrain.getPassableSpeed(unit.tile, speedType, isInfantry, unit.onBridge)
            ? this.game.map.terrain.getIslandIdMap(speedType, isInfantry)
            : undefined;
        const unitIslandId = islandMap?.get(unit.tile, unit.onBridge);
        const isValidTile = (tile: any): boolean => {
            return tile.landType === LandType.Tiberium &&
                islandMap?.get(tile, false) === unitIslandId &&
                (!checkObstacles || canFly ||
                    !this.game.map.terrain.findObstacles({ tile, onBridge: undefined }, unit).length);
        };
        if (isValidTile(startTile)) {
            return startTile;
        }
        // Retail FootClass::FindMoveTarget 0x4DD0A0 (gamemd.exe.c:183619-183742):
        // rings r = 1 .. N-1 (`cmp ebp, arg_4; jl`, .text:004DD2C4-004DD2CA), so
        // ring N itself is never scanned. On each ring, for j = -r..r, it tests
        // (x+j, y-r), (x+j, y+r), (x-r, y+j), (x+r, y+j); a corner is visited
        // twice, which strict > makes harmless. On ring 1 this visits NW, SW,
        // NE, N, S, W, E, SE (SPEC-HARV-29). The richest cell of a ring wins,
        // replaced only on a strictly higher score, so a tie keeps the
        // first-visited cell; the scan stops after the first ring with a cell.
        const tiles = this.game.map.tiles;
        const mapBounds = this.game.map.mapBounds;
        // An enslaved slave has one radius, [General] SlaveMinerSlaveScan
        // (Rules+0x1784, gamemd.exe.c:569837-569845), for every scan; the short
        // and long Tiberium scans are the vehicle harvester's.
        const ringCount = isEnslaved(unit)
            ? this.slaveMinerSlaveScan
            : farScan ? this.tiberiumLongScan : this.tiberiumShortScan;
        const cx = startTile.rx;
        const cy = startTile.ry;
        for (let r = 1; r < ringCount; r++) {
            let best: any;
            let bestValue = -1;
            const consider = (x: number, y: number): void => {
                const tile = tiles.getByMapCoords(x, y);
                if (!tile || !mapBounds.isWithinBounds(tile) || !isValidTile(tile)) {
                    return;
                }
                const value = this.cellTiberiumValue(tile);
                if (value > bestValue) {
                    bestValue = value;
                    best = tile;
                }
            };
            for (let j = -r; j <= r; j++) {
                consider(cx + j, cy - r);
                consider(cx + j, cy + r);
                consider(cx - r, cy + j);
                consider(cx + r, cy + j);
            }
            if (best) {
                return best;
            }
        }
        return undefined;
    }
    /** Retail CellClass::GetContainedTiberiumValue 0x485020: bails x Value. */
    private cellTiberiumValue(tile: any): number {
        const ore = this.game.map
            .getObjectsOnTile(tile)
            .find((obj: any) => obj.isOverlay() && obj.isTiberium());
        if (!ore) {
            throw new Error(`Ore should exist on tile ${tile.rx},${tile.ry} b/c of landType`);
        }
        const tiberiumTrait = ore.traits.get(TiberiumTrait);
        return tiberiumTrait.getBailCount() *
            this.game.rules.getTiberium(tiberiumTrait.getTiberiumType()).value;
    }
    private getRefineryOnTile(tile: any): any {
        return this.game.map
            .getObjectsOnTile(tile)
            .find((obj: any) => obj.isBuilding() && obj.rules.refinery);
    }
    private returnOreIfPossible(unit: any): void {
        if (unit.unitOrderTrait.getTasks().length === 1) {
            unit.unitOrderTrait.addTask(hasMobileMiner(unit) ? new ReturnToMinerTask(this.game) : new ReturnOreTask(this.game));
        }
        else {
            // Something else is queued behind this gather (a parked MoveTask, a
            // wait), so the return cannot be appended here — all three callers
            // end the task anyway. Hand the harvester to the LookingForRefinery
            // scan instead of dropping it into Idle with a full bin; the scan
            // waits out the leftover tasks and then queues the return itself.
            unit.harvesterTrait.status = HarvesterStatus.LookingForRefinery;
        }
    }
    getTargetLinesConfig(unit: any): any {
        return {
            pathNodes: this.initialTarget
                ? [{ tile: this.initialTarget, onBridge: undefined }]
                : []
        };
    }
}

export class RetryOreWait {
    constructor(private readonly owner: any, private readonly unit: any) {}
    run(): void {
        const { owner, unit } = this;
        if (![MoveResult.Success, MoveResult.CloseEnough, MoveResult.Cancel]
            .includes(unit.moveTrait.lastMoveResult)) {
            owner.children.push(new WaitMinutesTask(1 / 60));
        }
    }
}

export class RetryOreMove {
    constructor(private readonly owner: any, private readonly unit: any) {}
    run(): void {
        const { owner, unit } = this;
        if (![MoveResult.Success, MoveResult.CloseEnough, MoveResult.Cancel]
            .includes(unit.moveTrait.lastMoveResult)) {
            owner.children.push(new WaitMinutesTask(5 / 60));
        }
    }
}
