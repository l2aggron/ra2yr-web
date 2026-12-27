import { NotifyBuildStatus } from './interface/NotifyBuildStatus';
import { NotifyTick } from './interface/NotifyTick';
import { NotifyDestroy } from './interface/NotifyDestroy';
import { NotifyOwnerChange } from './interface/NotifyOwnerChange';
import { NotifySell } from './interface/NotifySell';
import { NotifyOrder } from './interface/NotifyOrder';
import { BuildStatus } from '@/game/gameobject/BuildStatus';
import type { Building } from '@/game/gameobject/Building';
import { ObjectType } from '@/engine/type/ObjectType';
import { RadialBackFirstTileFinder } from '@/game/map/tileFinder/RadialBackFirstTileFinder';
import { RadialTileFinder } from '@/game/map/tileFinder/RadialTileFinder';
import { TriggerSoundFxEvent } from '@/game/event/TriggerSoundFxEvent';
import { ReturnToMinerTask } from '../task/harvester/ReturnToMinerTask';
import { ReturnOreTask } from '../task/harvester/ReturnOreTask';
import { findDeployableCell } from '@/game/gameobject/unit/findDeployableCell';
import { LandType } from '@/game/type/LandType';
import { UndeployIntoTask } from '@/game/gameobject/task/morph/UndeployIntoTask';
import { DeployIntoTask } from '@/game/gameobject/task/morph/DeployIntoTask';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { GatherOreTask } from '@/game/gameobject/task/harvester/GatherOreTask';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { OrderType } from '@/game/order/OrderType';

import { fnv32a } from '@/util/math';
const tileDistance = (a: { rx: number; ry: number }, b: { rx: number; ry: number }): number => Math.round(Math.sqrt((a.rx - b.rx) * (a.rx - b.rx) + (a.ry - b.ry) * (a.ry - b.ry)));

/** A live move anywhere in this task: retail's `FootClass::Destination` (+0x5A4) is set. */
const hasLiveMove = (task: any): boolean => !task.isCancelling() &&
    (task instanceof MoveTask || task.children.some(hasLiveMove));

/**
 * The `SlaveManagerClass` states a mobile miner holds through an Attack order
 * (`ProcessDeployAction` 0x6AFD60 cases 1, 2 and 3).
 */
enum TravelState {
    Scanning,
    Travelling,
    Deploying,
}

/** One workforce follows both forms of a miner (SetOwner 0x6AF580). */
export class SlaveMinerTrait {
    // Retail runs SlaveManagerClass::Update behind a 10-frame gate, and the
    // relocation decision (ProcessDeployAction case ScanningAgain) is the only
    // thing on it that costs a map scan.
    static readonly SCAN_PERIOD = 10;
    /** Case 2 loads the manager's countdown with 30 after a refused deploy. */
    static readonly DEPLOY_RETRY_TICKS = 30;

    // ceiling: count only. Retail restores health and SLAV has DontScore,
    // but preserving veterancy would require a limbo object per slot.
    constructor(private aboard = 0) {}

    private firstDeployment = true;
    private slaves = new Set<any>();
    private respawnTimers: number[] = [];
    /** Mobile miner only: ticks spent with nothing queued, retail's time in Guard. */
    private idleTicks = 0;
    /** Mobile miner only: the queue held a deploy that had not started yet. */
    private relocating = false;
    /** Mobile miner only: set while an Attack order runs on top of a relocation. */
    private travelState?: TravelState;
    private nextTravelPass = 0;

    /**
     * Retail keeps ONE `SlaveManagerClass` per miner and carries it across the
     * deploy (`SetOwner` 0x6AF580), so the mobile and the deployed miner are two
     * states of one machine. Here they are two objects and so two trait
     * instances, and this is the fork between them.
     */
    [NotifyTick.onTick](miner: any, game: any): void {
        if (!miner.owner.isCombatant?.()) {
            return;
        }
        if (miner.isVehicle?.()) {
            this.regenerateSlaves(miner, game);
            this.tickMobile(miner, game);
        }
        else {
            this.tickDeployed(miner, game);
        }
    }

    /**
     * The deployed miner relocates itself when its ore runs out — retail
     * `SlaveManagerClass::ProcessDeployAction` 0x6AFD60 case 5: scan
     * `SlaveMinerShortScan` for ore, and finding none, scan
     * `SlaveMinerLongScan` for a spot at least `SlaveMinerScanCorrection` cells
     * better, then order itself to undeploy, drive there and deploy again. The
     * slaves take no part in the decision: one that finds no ore simply walks
     * back to the master (`ProcessSlaves` 0x6AF6C0), which is why they scan
     * wider than the miner does. Verdict and addresses:
     * kflow/wiki/hypothesis-slave-miner-relocation.md.
     *
     * Case 5 reads no mission (gamemd.exe.c:570274-570324), so an attack does not
     * hold the miner on an empty patch. A task of any other kind does: here that
     * is a pack-up or a drive, the work retail's states 6 and 2 stand for.
     */
    private tickDeployed(building: any, game: any): void {
        if (building.buildStatus !== BuildStatus.Ready) {
            return;
        }
        this.regenerateSlaves(building, game);
        if (game.currentTick % SlaveMinerTrait.SCAN_PERIOD === 0) {
            this.disembark(building, game);
        }
        if (game.currentTick % SlaveMinerTrait.SCAN_PERIOD !== 0 ||
            !building.rules.undeploysInto ||
            (building.unitOrderTrait.hasTasks() && !building.unitOrderTrait.isOnlyAttacking())) {
            return;
        }
        const general = game.rules.general;
        if (this.findOre(game, building, building.tile, general.slaveMinerShortScan)) {
            return;
        }
        const oreTile = this.findOre(game, building, building.tile, general.slaveMinerLongScan);
        if (!oreTile) {
            return;
        }
        const destination = findDeployableCell(game, building, building.name, oreTile, general.slaveMinerShortScan);
        if (!destination) {
            return;
        }
        // Retail weighs the candidate placement cell's distance to the ore
        // against the master's own and only gets up when the new spot is
        // SlaveMinerScanCorrection cells better.
        if (tileDistance(destination, oreTile) + general.slaveMinerScanCorrection >=
            tileDistance(building.tile, oreTile)) {
            return;
        }
        if (building.unitOrderTrait.hasTasks()) {
            this.dropTasks(building);
        }
        building.unitOrderTrait.addTasks(new UndeployIntoTask(game), new MoveTask(game, destination, false), new DeployIntoTask(game, general.slaveMinerShortScan));
    }

    /**
     * A mobile miner puts itself back to work instead of waiting for an order.
     * Retail polls `SlaveManagerClass::ShouldWakeUpNow` 0x6B1020 from
     * `UnitClass::Mission_Guard` 0x740810 and `Mission_AreaGuard` 0x744100, both
     * gated on `CurrentMissionStartTime + [General]SlaveMinerKickFrameDelay <
     * CurrentFrame` — the miner has to have been idle in Guard that long, which
     * is what `idleTicks` counts here (any queued order resets it, so an ordered
     * miner is never overridden).
     *
     * `ShouldWakeUpNow` then wakes it if the owner is an AI house
     * (`HouseClass+0x1EC IsHumanPlayer`), if it stands on ore, or if ore is
     * within `SlaveMinerShortScan` — the last also re-gated on the manager's own
     * `LastScanFrame`, which a failed look pushes a full delay into the future.
     * The wake (0x6B0CC0) only sets the manager to `Scanning`; the drive is
     * `ProcessDeployAction` case 1, which picks the spot with the *long* scan.
     * So the short scan decides WHETHER to get up and the long scan decides
     * WHERE — a human's miner parked far from any ore stays parked, exactly as
     * rulesmd.ini:317 describes the key.
     */
    private tickMobile(unit: any, game: any): void {
        const order = unit.unitOrderTrait;
        this.relocating = order.hasTasks() && order.getTasks().some((task: any) => task instanceof DeployIntoTask &&
            task.searchesPlacement &&
            task.status === TaskStatus.NotStarted);
        if (this.travelState !== undefined) {
            this.idleTicks = 0;
            this.tickTravelling(unit, game);
            return;
        }
        if (!unit.rules.deploysInto ||
            order.hasTasks() ||
            unit.moveTrait?.isDisabled()) {
            this.idleTicks = 0;
            return;
        }
        const general = game.rules.general;
        if (++this.idleTicks < general.slaveMinerKickFrameDelay) {
            return;
        }
        // Whatever this look decides, the next one is a full delay away.
        this.idleTicks = 0;
        if (!(unit.owner.isAi ||
            unit.tile.landType === LandType.Tiberium ||
            this.findOre(game, unit, unit.tile, general.slaveMinerShortScan))) {
            return;
        }
        this.scanAtExit(unit, game);
    }

    // 0x6B0CC0 at the factory gate bypasses the idle timer and the short wake-up scan.
    scanAtExit(unit: any, game: any): void {
        const general = game.rules.general;
        const order = unit.unitOrderTrait;
        const oreTile = this.findOre(game, unit, unit.tile, general.slaveMinerLongScan);
        if (!oreTile) {
            return;
        }
        const destination = findDeployableCell(game, unit, unit.rules.deploysInto, oreTile, general.slaveMinerShortScan);
        if (!destination) {
            return;
        }
        order.addTasks(new MoveTask(game, destination, false), new DeployIntoTask(game, general.slaveMinerShortScan));
        this.relocating = true;
    }

    /**
     * An Attack order does not end a relocation. `EventClass::ProcessEvent` calls
     * `AllGuard` for every mission except Attack (gamemd.exe.asm:347650-347656),
     * and the click sends no destination (`ClickedMission(1, target, 0, 0)`,
     * gamemd.exe.c:179966-179971), so the manager stays in Travelling with the
     * destination cleared. This is `ProcessDeployAction` cases 2, 3 and 1:
     * - Travelling waits while a destination is set, then tries to deploy;
     * - a refused deploy (still rolling, or a cell that will not hold the
     *   building) waits 30 frames and tries once more;
     * - a second refusal scans: a destination still set means back to
     *   Travelling, otherwise the miner drives to the patch the long scan finds.
     */
    private tickTravelling(unit: any, game: any): void {
        const tick = game.currentTick;
        if (tick % SlaveMinerTrait.SCAN_PERIOD !== 0 || tick < this.nextTravelPass || unit.moveTrait.isDisabled()) {
            return;
        }
        const order = unit.unitOrderTrait;
        const tasks = order.getTasks();
        if (tasks.some((task: any) => task instanceof DeployIntoTask)) {
            this.travelState = undefined;
            return;
        }
        const shortScan = game.rules.general.slaveMinerShortScan;
        const hasDestination = tasks.some(hasLiveMove);
        if (this.travelState === TravelState.Scanning) {
            if (hasDestination) {
                this.travelState = TravelState.Travelling;
                return;
            }
            this.travelState = undefined;
            const oreTile = this.findOre(game, unit, unit.tile, game.rules.general.slaveMinerLongScan);
            const cell = oreTile && findDeployableCell(game, unit, unit.rules.deploysInto, oreTile, shortScan);
            if (cell) {
                this.dropTasks(unit);
                order.addTasks(new MoveTask(game, cell, false), new DeployIntoTask(game, shortScan));
                this.relocating = true;
            }
            return;
        }
        if (this.travelState === TravelState.Travelling && hasDestination) {
            return;
        }
        if (!hasDestination && unit.moveTrait.isIdle()) {
            const fits = findDeployableCell(game, unit, unit.rules.deploysInto, unit.tile, 0) === unit.tile;
            // `TechnoClass::Deploy` 0x7393C0 queues Guard when the cell is refused,
            // and the deploy replaces the mission when it is not: the attack ends.
            this.dropTasks(unit);
            if (fits) {
                this.travelState = undefined;
                order.addTask(new DeployIntoTask(game, shortScan));
                return;
            }
        }
        if (this.travelState === TravelState.Travelling) {
            this.travelState = TravelState.Deploying;
            this.nextTravelPass = tick + SlaveMinerTrait.DEPLOY_RETRY_TICKS;
        }
        else {
            this.travelState = TravelState.Scanning;
        }
    }

    /** Ends whatever the miner is doing, the way `addOrder` clears the queue. */
    private dropTasks(unit: any): void {
        const order = unit.unitOrderTrait;
        order.clearOrders();
        for (const task of order.getTasks()) {
            if (task.status === TaskStatus.NotStarted) {
                order.removeTask(task);
            }
            else {
                task.cancel();
            }
        }
    }

    // An attack-move clicked on an object is an Attack to the manager: 0x4DF0E0 turns mission 29 with a target
    // into mission 1 before `cmp ebx, 1` (gamemd.exe.c:184807-184847).
    [NotifyOrder.onPush](unit: any, orderType: any, order?: any): void {
        if (!unit.isVehicle?.()) {
            return;
        }
        if (orderType !== OrderType.Attack && orderType !== OrderType.ForceAttack &&
            !(orderType === OrderType.AttackMove && order?.isTargetted())) {
            this.travelState = undefined;
        }
        else if (this.relocating) {
            this.travelState ??= TravelState.Travelling;
        }
    }

    /**
     * A miner whose slaves were killed replaces them. Retail keeps one
     * `SlaveControl` node per slot, and a node that loses its slave is marked
     * `Dead` and given its OWN `RespawnTimer` loaded with `SlaveRegenRate`
     * (`SlaveManagerClass::ProcessSlaves` 0x6AF6C0, and `LostSlave` 0x6B0A20).
     * The timers run in parallel, so five slaves killed together come back
     * together — this is not a queue. The node vector is allocated once with
     * `SlavesNumber` entries, which is what caps the workforce.
     *
     * Slaves that died, were disposed, changed hands or were adopted by another
     * miner leave the roster first, so the count the timers work from is the
     * live workforce.
     */
    private regenerateSlaves(building: any, game: any): void {
        for (const slave of this.slaves) {
            if (!slave.isSpawned || slave.isDestroyed || slave.isDisposed ||
                slave.owner !== building.owner || slave.slaveOwnerMiner !== building) {
                this.slaves.delete(slave);
                // LostSlave 0x6B0A20 clears the slave's master (+0x2DC).
                if (slave.slaveOwnerMiner === building) slave.slaveOwnerMiner = undefined;
            }
        }
        const rules = building.rules;
        if (!rules.slaveRegenRate) {
            this.respawnTimers.length = 0;
            return;
        }
        const missing = Math.max(0, rules.slavesNumber - this.slaves.size - this.aboard);
        while (this.respawnTimers.length < missing) {
            this.respawnTimers.push(0);
        }
        this.respawnTimers.length = Math.min(this.respawnTimers.length, missing);
        if (!this.respawnTimers.length) {
            return;
        }
        const stillWaiting: number[] = [];
        let due = 0;
        for (const timer of this.respawnTimers) {
            if (timer + 1 >= rules.slaveRegenRate) {
                due++;
            }
            else {
                stillWaiting.push(timer + 1);
            }
        }
        this.respawnTimers = stillWaiting;
        this.aboard += due;
        // Keep the exact deployed regeneration tick (SPEC-SLAV-22).
        if (due && !building.isVehicle?.()) this.disembark(building, game, due);
    }

    private disembark(building: any, game: any, count = this.aboard): void {
        if (!count) return;
        const rules = this.slaveRulesFor(building, game);
        if (!rules) return;
        while (count-- > 0 && this.spawnSlave(building, game, rules)) {
            this.aboard--;
        }
    }

    owns(slave: unknown): boolean {
        return this.slaves.has(slave);
    }

    handOver(miner: any, game: any): void {
        const next: SlaveMinerTrait = miner.slaveMinerTrait;
        next.slaves = this.slaves;
        next.respawnTimers = this.respawnTimers;
        next.aboard = this.aboard;
        next.firstDeployment = this.firstDeployment && !miner.isVehicle();
        this.slaves = new Set();
        this.respawnTimers = [];
        this.aboard = 0;
        for (const slave of next.aliveSlaves()) {
            slave.slaveOwnerMiner = miner;
            if (miner.isVehicle()) {
                next.restartGather(slave, game);
            }
            else if (slave.unitOrderTrait.getTasks().some((t: any) => t instanceof ReturnToMinerTask)) {
                slave.unitOrderTrait.cancelAllTasks();
                slave.unitOrderTrait.addTask(new ReturnOreTask(game));
            }
        }
    }

    private restartGather(slave: any, game: any): void {
        const order = slave.unitOrderTrait;
        // A rest cut short still ends at full strength (0x6AFCE5).
        const resting = order.getTasks().some((task: any) =>
            task instanceof GatherOreTask && task.afterDelivery && task.status === TaskStatus.NotStarted);
        order.clearOrders();
        order.cancelAllTasks();
        if (slave.harvesterTrait.isEmpty()) {
            order.addTask(new GatherOreTask(game, undefined, false, resting));
            return;
        }
        const Task = slave.slaveOwnerMiner.isVehicle?.() ? ReturnToMinerTask : ReturnOreTask;
        order.addTask(new Task(game));
    }

    private slaveRulesFor(building: any, context: any): any {
        const enslaves = building.rules.enslaves;
        if (!context.rules.hasObject(enslaves, ObjectType.Infantry)) {
            console.warn(`Slave type "${enslaves}" is not an infantry type.`);
            return undefined;
        }
        return context.rules.getObject(enslaves, ObjectType.Infantry);
    }

    /** Creates one slave beside the miner and adopts it. False = nowhere to put it. */
    private spawnSlave(building: any, context: any, slaveRules: any): boolean {
        const slave = context.createUnitForPlayer(slaveRules, building.owner);
        let fallbackTile: any;
        const spawnTile = new RadialBackFirstTileFinder(context.map.tiles, context.map.mapBounds, building.tile, building.getFoundation(), 1, 2, (tile: any) => {
            const isValidTile = context.map.terrain.getPassableSpeed(tile, slave.rules.speedType, true, false) > 0 &&
                Math.abs(tile.z - building.tile.z) < 2 &&
                !context.map.terrain.findObstacles({ tile, onBridge: undefined }, slave).length;
            if (!fallbackTile && isValidTile) {
                fallbackTile = tile;
            }
            return isValidTile;
        }).getNextTile() ?? fallbackTile;
        if (!spawnTile) {
            building.owner.removeOwnedObject(slave);
            slave.dispose();
            console.warn(`[SlaveMinerTrait] no spawn tile for a slave of "${building.name}"#${building.id}`);
            return false;
        }
        slave.slaveOwnerMiner = building;
        this.slaves.add(slave);
        context.spawnObject(slave, spawnTile);
        return true;
    }

    private findOre(game: any, miner: any, from: any, radius: number): any {
        return new RadialTileFinder(game.map.tiles, game.map.mapBounds, from, miner.getFoundation(), 1, radius, (tile: any) => tile.landType === LandType.Tiberium).getNextTile();
    }

    [NotifyBuildStatus.onStatusChange](oldStatus: BuildStatus, building: Building, context: any): void {
        if (building.buildStatus !== BuildStatus.Ready ||
            oldStatus !== BuildStatus.BuildUp ||
            (building.owner as any).isNeutral) {
            return;
        }
        if (this.firstDeployment) {
            this.firstDeployment = false;
            this.disembark(building, context);
        }
    }

    [NotifyOwnerChange.onChange](building: any, oldOwner: any, world: any): void {
        // Captured miner: the workforce follows the new owner.
        for (const slave of this.aliveSlaves()) {
            if (slave.owner === oldOwner) {
                world.changeObjectOwner(slave, building.owner);
                this.restartGather(slave, world);
            }
        }
    }

    [NotifyDestroy.onDestroy](miner: any, world: any, attacker: any): void {
        this.release(world, attacker?.player ?? attacker?.obj?.owner ?? attacker?.owner);
    }

    [NotifySell.onSell](miner: any, world: any): void {
        this.release(world);
    }

    board(slave: any, world: any): void {
        if (!this.slaves.delete(slave)) throw new Error('Slave outside its manager roster');
        this.aboard++;
        world.unspawnObject(slave);
        slave.dispose();
    }

    // ceiling: retail reads the house off the attacking object only (c:635653), so a Lightning Storm
    // frees to Civilian. The port's kill record of a super weapon carries its house alone.
    private release(world: any, killer?: any): void {
        const survivors = this.aliveSlaves();
        this.slaves.clear();
        this.aboard = 0;
        this.respawnTimers.length = 0;
        if (!survivors.length) return;
        const house = killer && !killer.defeated && (killer.isCombatant?.() ?? true)
            ? killer : world.getCivilianPlayer();
        for (const slave of survivors) {
            slave.slaveOwnerMiner = undefined;
            slave.unitOrderTrait?.stopSlaveWork();
            slave.harvesterTrait?.release();
            if (house && house !== slave.owner) {
                world.changeObjectOwner(slave, house);
            }
        }
        const sound = world.rules?.audioVisual?.slavesFreeSound;
        if (sound) {
            world.events.dispatch(new TriggerSoundFxEvent(sound, survivors[0].tile));
        }
    }

    private aliveSlaves(): any[] {
        return [...this.slaves].filter(slave => slave.isSpawned && !slave.isDestroyed && !slave.isDisposed);
    }
    /** SPEC-NET-HASHCOV-6, in debugGetState key order. */
    getHash(): number {
        const out = [this.slaves.size];
        for (const slave of this.slaves) {
            out.push(slave.id);
        }
        out.push(this.aboard, this.firstDeployment ? 1 : 0, this.respawnTimers.length, ...this.respawnTimers);
        out.push(this.idleTicks, this.relocating ? 1 : 0, this.travelState ?? -1, this.nextTravelPass);
        return fnv32a(out);
    }
    debugGetState(): { slaves: number[]; aboard: number; firstDeployment: boolean; respawnTimers: number[]; idleTicks: number; relocating: boolean; travelState: number; nextTravelPass: number } {
        return {
            slaves: [...this.slaves].map((slave) => slave.id),
            aboard: this.aboard,
            firstDeployment: this.firstDeployment,
            respawnTimers: [...this.respawnTimers],
            idleTicks: this.idleTicks,
            relocating: this.relocating,
            travelState: this.travelState ?? -1,
            nextTravelPass: this.nextTravelPass,
        };
    }
}
