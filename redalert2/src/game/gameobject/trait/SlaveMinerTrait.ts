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
import { LandType } from '@/game/type/LandType';
import { UndeployIntoTask } from '@/game/gameobject/task/morph/UndeployIntoTask';
import { DeployIntoTask } from '@/game/gameobject/task/morph/DeployIntoTask';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';

const tileDistance = (a: { rx: number; ry: number }, b: { rx: number; ry: number }): number => Math.round(Math.hypot(a.rx - b.rx, a.ry - b.ry));

/**
 * Yuri's slave miner (Enslaves=SLAV): the building acts as a refinery (flags
 * derived in TechnoRules) and this trait manages its slave workforce —
 * spawned when the miner finishes, transferred with the miner on capture,
 * and freed to the attacker when the miner dies (retail behavior: killing a
 * slave miner liberates the surviving slaves to the liberator). On undeploy
 * the workforce is orphaned in place and re-adopted by the next miner that
 * deploys, so slaves survive a move without ever duplicating.
 */
export class SlaveMinerTrait {
    // Retail runs SlaveManagerClass::Update behind a 10-frame gate, and the
    // relocation decision (ProcessDeployAction case ScanningAgain) is the only
    // thing on it that costs a map scan.
    static readonly SCAN_PERIOD = 10;

    private slaves = new Set<any>();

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
    [NotifyTick.onTick](building: any, game: any): void {
        if (game.currentTick % SlaveMinerTrait.SCAN_PERIOD !== 0 ||
            building.buildStatus !== BuildStatus.Ready ||
            !building.rules.undeploysInto ||
            !building.owner.isCombatant?.() ||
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
        const destination = this.findPlacement(game, building, oreTile, general.slaveMinerShortScan);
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
        building.unitOrderTrait.addTasks(new UndeployIntoTask(game), new MoveTask(game, destination, false), new DeployIntoTask(game));
    }

    private findOre(game: any, building: any, from: any, radius: number): any {
        return new RadialTileFinder(game.map.tiles, game.map.mapBounds, from, building.getFoundation(), 1, radius, (tile: any) => tile.landType === LandType.Tiberium).getNextTile();
    }

    /**
     * Retail's `FindPlacementCells2`: the miner parks NEXT to the ore, never on
     * it — an ore cell carries an overlay and no building may stand there.
     */
    private findPlacement(game: any, building: any, oreTile: any, radius: number): any {
        const constructionWorker = game.getConstructionWorker(building.owner);
        return new RadialTileFinder(game.map.tiles, game.map.mapBounds, oreTile, { width: 1, height: 1 }, 1, radius, (tile: any) => constructionWorker.canPlaceAt(building.name, tile, {
            ignoreObjects: [building],
            ignoreAdjacent: true,
        })).getNextTile();
    }

    [NotifyBuildStatus.onStatusChange](oldStatus: BuildStatus, building: Building, context: any): void {
        if (building.buildStatus !== BuildStatus.Ready ||
            oldStatus !== BuildStatus.BuildUp ||
            (building.owner as any).isNeutral) {
            return;
        }
        const rules: any = building.rules;
        if (!context.rules.hasObject(rules.enslaves, ObjectType.Infantry)) {
            console.warn(`Slave type "${rules.enslaves}" is not an infantry type.`);
            return;
        }
        const slaveRules = context.rules.getObject(rules.enslaves, ObjectType.Infantry);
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
        }
        for (let i = this.slaves.size; i < rules.slavesNumber; i++) {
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
                console.warn(`[SlaveMinerTrait] no spawn tile for slave ${i + 1}/${rules.slavesNumber} of "${building.name}"#${building.id}`);
                continue;
            }
            context.spawnObject(slave, spawnTile);
            slave.slaveOwnerMiner = building;
            this.slaves.add(slave);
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
