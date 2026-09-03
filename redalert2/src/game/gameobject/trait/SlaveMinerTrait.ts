import { NotifyBuildStatus } from './interface/NotifyBuildStatus';
import { NotifyTick } from './interface/NotifyTick';
import { NotifyDestroy } from './interface/NotifyDestroy';
import { NotifyOwnerChange } from './interface/NotifyOwnerChange';
import { NotifyUnspawn } from './interface/NotifyUnspawn';
import { BuildStatus } from '@/game/gameobject/BuildStatus';
import type { Building } from '@/game/gameobject/Building';
import { ObjectType } from '@/engine/type/ObjectType';
import { RadialBackFirstTileFinder } from '@/game/map/tileFinder/RadialBackFirstTileFinder';
import { RadialTileFinder } from '@/game/map/tileFinder/RadialTileFinder';
import { isEnslaved } from '@/game/gameobject/unit/isEnslaved';
import { findDeployableCell } from '@/game/gameobject/unit/findDeployableCell';
import { LandType } from '@/game/type/LandType';
import { UndeployIntoTask } from '@/game/gameobject/task/morph/UndeployIntoTask';
import { DeployIntoTask } from '@/game/gameobject/task/morph/DeployIntoTask';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { GatherOreTask } from '@/game/gameobject/task/harvester/GatherOreTask';

const tileDistance = (a: { rx: number; ry: number }, b: { rx: number; ry: number }): number => Math.round(Math.hypot(a.rx - b.rx, a.ry - b.ry));

/**
 * Yuri's slave miner (Enslaves=SLAV): the building acts as a refinery (flags
 * derived in TechnoRules) and this trait manages its slave workforce —
 * spawned when the miner finishes, transferred with the miner on capture,
 * and freed to the attacker when the miner dies (retail behavior: killing a
 * slave miner liberates the surviving slaves to the liberator). On undeploy
 * the workforce is orphaned in place and re-adopted by the next miner that
 * deploys, so slaves survive a move without ever duplicating.
 *
 * The vehicle half carries the same trait (Vehicle.factory) but only the
 * wake-up: a mobile miner left idle looks for ore and deploys on it by itself.
 */
export class SlaveMinerTrait {
    // Retail runs SlaveManagerClass::Update behind a 10-frame gate, and the
    // relocation decision (ProcessDeployAction case ScanningAgain) is the only
    // thing on it that costs a map scan.
    static readonly SCAN_PERIOD = 10;

    private slaves = new Set<any>();
    private respawnTimers: number[] = [];
    /** Mobile miner only: ticks spent with nothing queued, retail's time in Guard. */
    private idleTicks = 0;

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
     */
    private tickDeployed(building: any, game: any): void {
        if (building.buildStatus !== BuildStatus.Ready) {
            return;
        }
        this.regenerateSlaves(building, game);
        if (game.currentTick % SlaveMinerTrait.SCAN_PERIOD !== 0 ||
            !building.rules.undeploysInto ||
            building.unitOrderTrait.hasTasks()) {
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
        const destination = findDeployableCell(game, building.owner, building.name, oreTile, general.slaveMinerShortScan, [building]);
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
        if (!unit.rules.deploysInto ||
            unit.unitOrderTrait.hasTasks() ||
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
        const oreTile = this.findOre(game, unit, unit.tile, general.slaveMinerLongScan);
        if (!oreTile) {
            return;
        }
        const destination = findDeployableCell(game, unit.owner, unit.rules.deploysInto, oreTile, general.slaveMinerShortScan, [unit]);
        if (!destination) {
            return;
        }
        unit.unitOrderTrait.addTasks(new MoveTask(game, destination, false), new DeployIntoTask(game, general.slaveMinerShortScan));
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
            }
        }
        const rules = building.rules;
        if (!rules.slaveRegenRate) {
            this.respawnTimers.length = 0;
            return;
        }
        const missing = Math.max(0, rules.slavesNumber - this.slaves.size);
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
        if (!due) {
            return;
        }
        const slaveRules = this.slaveRulesFor(building, game);
        for (let i = 0; i < due; i++) {
            if (!slaveRules || !this.spawnSlave(building, game, slaveRules)) {
                // Nowhere to put it right now: re-arm rather than lose the slot.
                this.respawnTimers.push(0);
            }
        }
    }

    /**
     * An adopted slave starts its next run from the miner it now belongs to.
     * Retail drops every slave's current mission the moment the master finishes
     * packing up — `ProcessDeployAction` 0x6AFD60 case PackingUp calls the wake
     * pass 0x6B0490, which is `TechnoClass::Guard` (vtable +0x3D0) on every
     * non-dead slave — and the manager re-scans them afterwards. The same reset
     * is taken here at the redeploy, where the master's new cell is known:
     * `GatherOreTask.oreSearchOrigin` already points a slave at its miner, but a
     * task that had picked its tile before the move still holds it, which is why
     * the workforce kept walking to the patch the miner had left.
     * A loaded slave keeps its `ReturnOreTask` — it aims at the owner's nearest
     * refinery, which is this miner, and the origin reset applies once it has
     * unloaded.
     */
    private restartGather(slave: any, context: any): void {
        if (!slave.harvesterTrait?.isEmpty()) {
            return;
        }
        slave.unitOrderTrait.cancelAllTasks();
        slave.unitOrderTrait.addTask(new GatherOreTask(context));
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
        context.spawnObject(slave, spawnTile);
        slave.slaveOwnerMiner = building;
        this.slaves.add(slave);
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
        const rules: any = building.rules;
        const slaveRules = this.slaveRulesFor(building, context);
        if (!slaveRules) {
            return;
        }
        // A redeployed miner first re-adopts its old workforce: slaves
        // orphaned by an undeploy keep working for the next miner instead of
        // being dismissed.
        const orphans = context.getWorld().getAllObjects().filter((obj: any) => obj.isInfantry?.() &&
            obj.rules.slaved &&
            obj.owner === building.owner &&
            !obj.isDestroyed &&
            !isEnslaved(obj));
        for (const orphan of orphans.slice(0, rules.slavesNumber)) {
            orphan.slaveOwnerMiner = building;
            this.slaves.add(orphan);
            this.restartGather(orphan, context);
        }
        for (let i = this.slaves.size; i < rules.slavesNumber; i++) {
            this.spawnSlave(building, context, slaveRules);
        }
    }

    [NotifyOwnerChange.onChange](building: any, oldOwner: any, world: any): void {
        // Captured miner: the workforce follows the new owner.
        for (const slave of this.aliveSlaves()) {
            if (slave.owner === oldOwner) {
                world.changeObjectOwner(slave, building.owner);
            }
        }
    }

    [NotifyDestroy.onDestroy](building: any, world: any, attacker: any): void {
        const liberator = attacker?.player ?? attacker?.obj?.owner ?? attacker?.owner;
        for (const slave of this.aliveSlaves()) {
            if (slave.owner === building.owner &&
                liberator &&
                liberator !== building.owner &&
                !liberator.defeated &&
                (liberator.isCombatant?.() ?? true)) {
                world.changeObjectOwner(slave, liberator);
            }
        }
        this.slaves.clear();
    }

    [NotifyUnspawn.onUnspawn](building: any, world: any): void {
        // Undeploy back into the mobile miner: the workforce is orphaned in
        // place and re-adopted by the next miner that deploys (no duplicates:
        // spawn tops up only past the adopted count).
        for (const slave of this.aliveSlaves()) {
            if (slave.slaveOwnerMiner === building) {
                slave.slaveOwnerMiner = undefined;
            }
        }
        this.slaves.clear();
    }

    private aliveSlaves(): any[] {
        return [...this.slaves].filter(slave => slave.isSpawned && !slave.isDestroyed && !slave.isDisposed);
    }
}
