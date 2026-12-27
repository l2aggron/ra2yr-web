import { Mission } from "@/game/type/Mission";
import { Task } from "@/game/gameobject/task/system/Task";
import { RangeHelper } from "@/game/gameobject/unit/RangeHelper";
import { RadialTileFinder } from "@/game/map/tileFinder/RadialTileFinder";
import { MoveTask } from "@/game/gameobject/task/move/MoveTask";
import { TurnTask } from "@/game/gameobject/task/TurnTask";
import { WaitMinutesTask } from "@/game/gameobject/task/system/WaitMinutesTask";
import { WaitTicksTask } from "@/game/gameobject/task/system/WaitTicksTask";
import { isFreedSlave, isEnslaved } from "@/game/gameobject/unit/isEnslaved";
import { TiberiumType } from "@/engine/type/TiberiumType";
import { HarvesterTrait, HarvesterStatus } from "@/game/gameobject/trait/HarvesterTrait";
import { TeleportMoveToRefineryTask } from "@/game/gameobject/task/harvester/TeleportMoveToRefineryTask";
import { GatherOreTask } from "@/game/gameobject/task/harvester/GatherOreTask";
import { CallbackTask } from "@/game/gameobject/task/system/CallbackTask";
import { MoveTrait, MoveResult } from "@/game/gameobject/trait/MoveTrait";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { Vector2 } from "@/game/math/Vector2";
import { SpeedType } from "@/game/type/SpeedType";
import { refineryDockMapCoords } from "@/game/gameobject/trait/refineryDock";
// Rings searched around the art QueueingCell for a free waiting cell. Our
// choice: retail picks any free cell near the refinery once the harvester is
// farther than 768 leptons (3 cells) from it.
const QUEUEING_SEARCH_RADIUS = 4;
export class ReturnOreTask extends Task {
    /** Retail Harvest. */
    getMission(): Mission {
        return Mission.Harvest;
    }
    private game: any;
    private forceTarget: any;
    private resetLastOreSite: boolean;
    private explicitOrder: boolean;
    private rangeHelper: RangeHelper;
    private target?: any;
    private reservedDockNumber?: number;
    /** Retail status 4: a dump pass found the store empty; the next pass leaves. */
    private storeFoundEmpty: boolean = false;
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
        if (this.isCancelling() || isFreedSlave(unit))
            return true;
        const harvesterTrait = unit.harvesterTrait;
        if (harvesterTrait.status === HarvesterStatus.LookingForRefinery)
            return true;
        if (harvesterTrait.status === HarvesterStatus.MovingToRefinery) {
            if (!this.target ||
                !this.isValidTargetRefinery(this.target, unit) ||
                unit.tile !== this.findRefineryDockingTile(this.target)) {
                const refinery = isEnslaved(unit) && unit.slaveOwnerMiner.dockTrait
                    ? unit.slaveOwnerMiner : this.forceTarget ?? this.findClosestReachableRefinery(unit);
                if (!refinery || (isEnslaved(unit) && !this.isValidTargetRefinery(refinery, unit))) {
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
            // Mission_Harvest status 2, gamemd.exe.c:683443-683473.
            const { chronoHarvTooFarDistance, harvesterTooFarDistance } = this.game.rules.general;
            const tooFar = unit.rules.teleporter ? chronoHarvTooFarDistance : harvesterTooFarDistance;
            if (dockNumber === undefined ||
                needsReservation ||
                (distance > tooFar && !this.explicitOrder)) {
                const islandIdMap = this.getIslandIdMap(unit);
                const queueingTile = this.findReachableQueueingTile(unit, this.target, islandIdMap);
                if (!queueingTile) {
                    // A Dock order on a reachable refinery whose waiting cells
                    // are all taken: keep the refinery the player picked, stand
                    // and re-ask on the 15-frame cadence (an explicit return is
                    // not held back by HarvesterTooFarDistance, so it takes the
                    // dock from here once it frees). The LookingForRefinery scan
                    // would issue a plain task and drop that choice.
                    // A Chrono Miner on an explicit order needs no route: it warps.
                    if (this.explicitOrder && (unit.rules.teleporter || this.isReachableRefinery(this.target, unit, islandIdMap))) {
                        this.children.push(new WaitMinutesTask(1 / 60));
                        return false;
                    }
                    // Every waiting cell is taken or cut off: hand the harvester
                    // to the LookingForRefinery scan (re-polled every 5 s by
                    // HarvesterTrait) instead of dropping it Idle with a full bin.
                    harvesterTrait.status = HarvesterStatus.LookingForRefinery;
                    return true;
                }
                if (unit.tile !== queueingTile) {
                    this.children.push(unit.rules.teleporter
                        ? new TeleportMoveToRefineryTask(this.game, this.target, dockingTile, queueingTile, this)
                        // closeEnoughTiles 0 + strict: a waiter that stopped one
                        // cell short of its free cell would stand on the pad's
                        // exit and box the unloading harvester in (the observed
                        // four-harvester freeze). A strict failure lands in the
                        // Fail -> LookingForRefinery branch below and re-polls.
                        : new MoveTask(this.game, queueingTile, false, { closeEnoughTiles: 0, strictCloseEnough: true }), CallbackTask.from(new CheckRefineryQueue(this, unit, harvesterTrait)));
                }
                else {
                    // Standing on the waiting cell: re-ask on retail's cadence,
                    // [Harvest] Rate=.016 * 900 + rand(0..2) = 14..16 frames
                    // (gamemd.exe.c:683432-683540, status 2).
                    this.children.push(new WaitMinutesTask(1 / 60));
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
                    ? new TeleportMoveToRefineryTask(this.game, this.target, dockingTile, undefined, this)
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
                    }), CallbackTask.from(new CheckRefineryDock(unit, harvesterTrait)));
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
            this.children.push(unit.isInfantry()
                ? new WaitMinutesTask(2 / 60)
                : new WaitTicksTask(this.dumpWaitTicks()));
            harvesterTrait.status = HarvesterStatus.Unloading;
            this.storeFoundEmpty = false;
            return false;
        }
        // A status this task does not own (something else rewrote it) would
        // otherwise poll forever with no children — a hard freeze, since the
        // trait's Idle re-arm needs the order queue empty.
        if (harvesterTrait.status !== HarvesterStatus.Unloading)
            return true;
        if (unit.isInfantry()) {
            ReturnOreTask.payInOneStep(this.game, this.target.owner, harvesterTrait);
        }
        else if (!this.storeFoundEmpty) {
            if (ReturnOreTask.dumpOneOreType(this.game, this.target.owner, harvesterTrait)) {
                // A dump zeroes only the stage value (asm 1427874) and the pass
                // returns 1 (loc_73E5B1, asm 1427960-1427968), so the gate runs
                // every frame and the pass k ticks on reads k: the next dump is
                // ceil(rate x 900) ticks later (every tick at a zero rate).
                this.children.push(new WaitTicksTask(Math.max(this.dumpWaitTicks(), 1) - 1));
                return false;
            }
            // Retail sets status 4 on this pass and returns 1; the status-4 pass
            // on the next frame leaves the dock (out/UnitClass_MissionUnload_0x73D630.c:557).
            // ceiling: the leave pass calls ReadyToNextMission 0x744270 (vtable
            // +0x200, out/...0x73D630.c:573, :592); when it returns false the
            // switch to Harvest waits another 14..16 frames. Untraced: we leave
            // on the next tick. Trace 0x744270 if a live run ever shows a late leave.
            // ceiling: the leave pass holds while the cell's Refinery=yes building
            // has a live Production anim (anim slot 8, +0x57c; out/...0x73D630.c:565-569).
            // Stock GAREFN/NAREFN carry no ProductionAnim, so it is not modelled;
            // hold here on that anim if a mod refinery defines one.
            this.storeFoundEmpty = true;
            this.children.push(new WaitTicksTask(0));
            return false;
        }
        if (unit.unitOrderTrait.getTasks().length === 1) {
            // An enslaved slave rests SlaveReloadRate frames after paying:
            // ProcessSlaves 0x6AF6C0 puts its node in state 5 with the master's
            // ReloadRate (gamemd.exe.c:570003-570013) and lets it go once that
            // many frames have passed (c:570058-570075). The wait sits in the
            // order queue, not under this task, so the dock frees on this tick.
            // ceiling: exact ticks; retail's manager runs every 10 frames, so
            // 25 becomes 30 to the release plus 10 to the search (up to 19 more
            // per trip). The slave rests where it unloaded (no limbo pool).
            const reloadRate = isEnslaved(unit) ? unit.slaveOwnerMiner.rules.slaveReloadRate : 0;
            const gather = new GatherOreTask(this.game, undefined, false, true);
            if (reloadRate > 0) {
                unit.unitOrderTrait.addTasks(new WaitTicksTask(reloadRate), gather);
            }
            else {
                unit.unitOrderTrait.addTask(gather);
            }
        }
        return true;
    }
    /**
     * Retail UnitClass::Mission_Unload 0x73D630 resets the dock stage with rate 1
     * on the entry pass (gamemd.exe.c:682683-682691) and dumps once
     * HarvesterDumpRate x 900 <= the stage value (682730; asm 1427751-1427758).
     * The value is read before the frame's step, so the first dump comes
     * ceil(rate x 900) + 1 frames after the entry (16 at .016), and
     * WaitTicksTask(n) resumes this task n + 1 ticks after it was pushed.
     * The entry pass returns the mission delay RoundToInt([Unload] Rate x 900)
     * + Random(0,2) (asm 1427677-1427698), and so does the leave pass. Neither
     * draw is modelled: under stock rules (14..16 frames against a 16-frame
     * gate) they move no tick.
     * ceiling: retail's first dump comes at E + max(D, ceil(rate x 900) + 1),
     * where D = RoundToInt([Unload] Rate x 900) + Random(0,2) is the entry
     * delay; ours is E + ceil(rate x 900) + 1. They differ only when
     * ceil(rate x 900) + 1 < D, which no stock rule reaches; model the draw on
     * the synchronous RNG if a mod lowers the rate that far.
     * ceiling: after any dump retail also sets status 4 when a queued mission
     * other than Unload waits (out/UnitClass_MissionUnload_0x73D630.c:534-543);
     * not modelled, since a player order cancels this task anyway.
     */
    private dumpWaitTicks(): number {
        return Math.ceil(this.game.rules.general.harvesterDumpRate * 900);
    }
    /**
     * One retail dump cycle (gamemd.exe.c:682730-682774): the first ore type
     * aboard, ore before gems, is sold whole with GiveTiberium(amount), then
     * GiveTiberium(purifiers x PurifierBonus x amount). HouseClass::GiveTiberium
     * 0x4F9610 truncates each call on its own (gamemd.exe.c:210976-210981, the
     * game's x87 chop mode), so 13 ore bales with 5 purifiers pay 325 + 406.
     * Returns false when nothing was aboard: retail sets status 4 and the
     * harvester leaves the dock on the next frame (682750-682758).
     */
    private static dumpOneOreType(game: any, owner: any, harvesterTrait: any): boolean {
        const type = harvesterTrait.ore > 0 ? TiberiumType.Ore
            : harvesterTrait.gems > 0 ? TiberiumType.Gems
            : undefined;
        if (type === undefined) {
            return false;
        }
        const amount = type === TiberiumType.Ore ? harvesterTrait.ore : harvesterTrait.gems;
        const value = game.rules.getTiberium(type).value;
        owner.credits += Math.trunc(value * amount);
        // GiveTiberium also adds 5 score per bale, truncated per call (c:210976).
        owner.score += Math.trunc(amount * 5);
        // The bonus is stored to a float before the second call (682749, 682770-682772).
        const bonus = Math.fround(ReturnOreTask.purifierCount(game, owner) * game.rules.general.purifierBonus * amount);
        if (bonus > 0) {
            owner.credits += Math.trunc(value * bonus);
            owner.score += Math.trunc(bonus * 5);
        }
        if (type === TiberiumType.Ore) {
            harvesterTrait.ore = 0;
        }
        else {
            harvesterTrait.gems = 0;
        }
        return true;
    }
    /** SlaveGiveMoney 0x522D50: a Yuri slave pays every ore type aboard in one call, each as a vehicle does. */
    static payInOneStep(game: any, owner: any, harvesterTrait: any): void {
        while (ReturnOreTask.dumpOneOreType(game, owner, harvesterTrait));
    }
    private static purifierCount(game: any, owner: any): number {
        let purifierCount = [...owner.buildings].filter((building: any) => building.rules.orePurifier &&
            (!building.poweredTrait || !owner.powerTrait?.isLowPower())).length;
        // Retail UnitClass::Mission_Unload 0x73D630 (gamemd.exe.asm:1427795-
        // 1427806): a computer house outside a campaign counts
        // [General] AIVirtualPurifiers[AIDifficulty] extra purifiers (stock
        // 4,2,0: +100% / +50% / +0% at PurifierBonus=0.25), indexed by the
        // house difficulty index (SPEC-DIFF-7). A campaign game (GameMode 0)
        // adds none.
        if (owner.isAi && !game.isCampaign) {
            // ceiling: retail indexes the list without a bounds check; a list
            // shorter than the index reads past its end. We add nothing.
            purifierCount += game.rules.general.aiVirtualPurifiers[owner.difficultyIndex] ?? 0;
        }
        return purifierCount;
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
        // A unit keeps the refinery whose dock it has reserved: a waiter beside a
        // blocked pad would otherwise change refinery on every pass.
        const reservedRefinery = refineries.find((refinery: any) => refinery.dockTrait.hasReservedDockForUnit(unit));
        if (reservedRefinery) {
            return reservedRefinery;
        }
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
        // Cheap island/height check only: the obstacle-checked search for a
        // free waiting cell runs when the task actually picks one.
        // A Chrono Miner takes the same test: the retail dock scan 0x4DEE80
        // compares passability zones and has no Teleporter exception (SPEC-HARV-34).
        const isReachable = (tile: any) => this.isReachableQueueingTile(tile, unit, refinery, islandIdMap);
        const queueingTile = this.findArtQueueingTile(refinery);
        if (queueingTile && isReachable(queueingTile)) {
            return true;
        }
        return !!new RadialTileFinder(this.game.map.tiles, this.game.map.mapBounds, refinery.tile, refinery.getFoundation(), 1, 1, isReachable).getNextTile();
    }
    private findArtQueueingTile(refinery: any): any {
        if (!refinery.art.queueingCell) {
            return undefined;
        }
        const queueingPos = new Vector2(refinery.tile.rx, refinery.tile.ry)
            .add(refinery.art.queueingCell);
        return this.game.map.tiles.getByMapCoords(queueingPos.x, queueingPos.y);
    }
    /**
     * The waiting cell a Chrono Miner warps to when the pad is blocked: one it can
     * drive from, else, for a miner that is cut off, one on the ground around the
     * refinery. Retail takes the zone of the destination cell (0x718B70,
     * gamemd.exe.c:652771-652782).
     */
    findWarpLandingTile(unit: any, refinery: any): any {
        const islandIdMap = this.getIslandIdMap(unit);
        const tile = this.findReachableQueueingTile(unit, refinery, islandIdMap);
        if (tile || !islandIdMap || this.isReachableRefinery(refinery, unit, islandIdMap)) {
            return tile;
        }
        // ceiling: one island only, that of the first passable cell beside the refinery.
        // If it is a closed pocket with no free cell, the miner waits where it is.
        const islandOf = (cell: any) => islandIdMap.get(cell, false);
        const besideRefinery = new RadialTileFinder(this.game.map.tiles, this.game.map.mapBounds, refinery.tile, refinery.getFoundation(), 1, 1, (cell: any) => islandOf(cell) !== undefined).getNextTile();
        return besideRefinery && this.findReachableQueueingTile(unit, refinery, {
            get: (cell: any) => islandOf(cell === unit.tile ? besideRefinery : cell),
        });
    }
    /**
     * Where a harvester waits for the dock. Retail refuses every radio link
     * but one and sends a refused harvester to a free cell near the refinery
     * (Mission_Harvest status 2, gamemd.exe.c:683432-683540), so waiters spread
     * instead of stacking on one cell. Rings of growing radius around the art
     * QueueingCell reproduce that; the radius is our choice, not retail's.
     */
    private findReachableQueueingTile(unit: any, refinery: any = this.target, islandIdMap: any = this.getIslandIdMap(unit)): any {
        const exits = this.findPadExitTiles(refinery);
        const dockingTile = this.findRefineryDockingTile(refinery);
        const isValid = (tile: any) => this.isValidQueueingTile(tile, unit, refinery, islandIdMap, exits, dockingTile);
        const queueingTile = this.findArtQueueingTile(refinery);
        // Already on a valid waiting cell within the search ring: stay put
        // (retail: within 3 cells of the refinery the harvester does not move),
        // otherwise every poll would shuffle the waiter inward as cells free up.
        if (queueingTile &&
            Math.max(Math.abs(unit.tile.rx - queueingTile.rx), Math.abs(unit.tile.ry - queueingTile.ry)) <= QUEUEING_SEARCH_RADIUS &&
            isValid(unit.tile)) {
            return unit.tile;
        }
        if (queueingTile) {
            const tile = new RadialTileFinder(this.game.map.tiles, this.game.map.mapBounds, queueingTile, { width: 1, height: 1 }, 0, QUEUEING_SEARCH_RADIUS, isValid).getNextTile();
            if (tile) {
                return tile;
            }
        }
        return new RadialTileFinder(this.game.map.tiles, this.game.map.mapBounds, refinery.tile, refinery.getFoundation(), 1, QUEUEING_SEARCH_RADIUS, isValid).getNextTile();
    }
    /**
     * The pad and its neighbours. The cells outside the foundation are the way out
     * of it; the two inside, above and below the pad, are open to every vehicle,
     * because a stock refinery has Bib=yes (Terrain.isBlockerObject).
     */
    private findPadExitTiles(refinery: any): Set<any> {
        const exits = new Set<any>();
        const pad = this.findRefineryDockingTile(refinery);
        if (!pad) {
            return exits;
        }
        exits.add(pad);
        // ceiling: the exit set is one ring deep, so ring-2 cells (pad.ry±2 in
        // column pad.rx+1) remain valid waiting cells and eight or more waiters
        // can wall the departure off again; exclude the whole column
        // x = pad.rx+1 within QUEUEING_SEARCH_RADIUS, or make MoveTask push a
        // waiting harvester aside, if a bot ever fields that many per refinery.
        for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
                const tile = this.game.map.tiles.getByMapCoords(pad.rx + dx, pad.ry + dy);
                if (tile) {
                    exits.add(tile);
                }
            }
        }
        return exits;
    }
    private getIslandIdMap(unit: any): any {
        const speedType = unit.rules.speedType;
        const isInfantry = unit.isInfantry();
        return unit.zone !== ZoneType.Air &&
            this.game.map.terrain.getPassableSpeed(unit.tile, speedType, isInfantry, unit.onBridge)
            // A warp ignores the walls of a base, so they do not cut a Chrono Miner off.
            ? this.game.map.terrain.getIslandIdMap(speedType, isInfantry, !!unit.rules.teleporter)
            : undefined;
    }
    private isReachableQueueingTile(tile: any, unit: any, refinery: any, islandIdMap: any): boolean {
        return unit.zone === ZoneType.Air ||
            (islandIdMap?.get(tile, false) === islandIdMap?.get(unit.tile, unit.onBridge) &&
                Math.abs(tile.z - refinery.tile.z) < 2 &&
                !tile.onBridgeLandType);
    }
    private isValidQueueingTile(tile: any, unit: any, refinery: any, islandIdMap: any, exits: Set<any>, dockingTile: any): boolean {
        return !exits.has(tile) &&
            // "Next to" the refinery means within [General]
            // HarvesterTooFarDistance of its dock: from farther away the
            // MovingToRefinery branch refuses to reserve and sends the
            // harvester back to its waiting cell, so a waiting cell beyond the
            // distance (the ring reaches 6.4 cells from the pad) held a bot
            // miner on a free dock for ever (rulesmd.ini HarvesterTooFarDistance=5:
            // "it will move next to it instead of reserving it").
            this.rangeHelper.tileDistance(tile, dockingTile) <=
                this.game.rules.general.harvesterTooFarDistance &&
            this.isReachableQueueingTile(tile, unit, refinery, islandIdMap) &&
            // a free cell, as MoveToDockTask.isValidQueueingTile requires
            (unit.zone === ZoneType.Air ||
                !this.game.map.terrain.findObstacles({ tile, onBridge: undefined }, unit).length);
    }
    private findRefineryDockingTile(refinery: any): any {
        // One owner for the pad cell: DockTrait reads the same function, so a
        // harvester that arrives here is docked and stays docked (SPEC-HARV-33).
        const dockingPos = refineryDockMapCoords(refinery.tile, refinery.getFoundation());
        const canonicalTile = this.game.map.tiles.getByMapCoords(dockingPos.x, dockingPos.y);
        // Classic refineries keep their docking pad passable, but Yuri's slave
        // miner occupies its whole foundation — slaves deliver by walking up
        // to the miner instead. Fall back to a deterministic passable tile
        // adjacent to the foundation when the canonical pad is blocked.
        // ceiling: DockTrait keeps the slave miner's dock on the canonical cell,
        // so a slave parked here is undocked one tick after it docks (no capture
        // hand-over, no docked auto-crush guard); one dock cell for both would
        // need the slave's delivery cell in refineryDockMapCoords (SPEC-HARV-33).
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
    chronoMinerCanTeleport(unit: any, targetTile: any): boolean {
        const refinery = this.target;
        const rangeHelper = this.rangeHelper;
        const distance = rangeHelper.tileDistance(unit, targetTile);
        // Retail has no lower bound (Mission_Harvest status 2,
        // gamemd.exe.c:683443-683458): a miner beside the pad warps as well.
        return !(!this.forceTarget &&
            distance > this.game.rules.general.chronoHarvTooFarDistance) &&
            !!this.isValidTargetRefinery(refinery, unit) &&
            !(refinery.dockTrait.getAvailableDockCount() === 0 &&
                !refinery.dockTrait.hasReservedDockForUnit(unit));
    }
}

export class CheckRefineryQueue {
    constructor(private readonly owner: any, private readonly unit: any, private readonly harvesterTrait: any) {}
    run(): void {
        const { owner, unit, harvesterTrait } = this;
        if (unit.moveTrait.lastMoveResult === MoveResult.Fail) {
            harvesterTrait.status = HarvesterStatus.LookingForRefinery;
        }
        else if (unit.moveTrait.lastMoveResult === MoveResult.CloseEnough) {
            owner.children.push(new WaitMinutesTask(5 / 60));
        }
        else if (unit.moveTrait.lastMoveResult === MoveResult.Success) {
            owner.children.push(new WaitMinutesTask(2 / 60));
        }
    }
}

export class CheckRefineryDock {
    constructor(private readonly unit: any, private readonly harvesterTrait: any) {}
    run(): void {
        const { unit, harvesterTrait } = this;
        if (unit.moveTrait.lastMoveResult === MoveResult.Fail) {
            harvesterTrait.status = HarvesterStatus.LookingForRefinery;
        }
    }
}
