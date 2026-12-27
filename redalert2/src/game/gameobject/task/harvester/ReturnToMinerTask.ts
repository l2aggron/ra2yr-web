import { Task } from '../system/Task';
import { MoveTask } from '../move/MoveTask';
import { ReturnOreTask } from './ReturnOreTask';
import { hasMobileMiner, isEnslaved } from '../../unit/isEnslaved';
import { Mission } from '@/game/type/Mission';
import type { Tile } from '@/game/map/Tile';

/** ProcessSlaves 0x6AF6C0, state 4. Keep polling while the walk runs. */
export class ReturnToMinerTask extends Task {
    private targetTile?: Tile;

    constructor(private readonly game: any) {
        super();
        this.useChildTargetLines = true;
    }

    getMission(): Mission {
        return Mission.Harvest;
    }

    getSimulationFields(): number[] {
        return [this.targetTile?.rx ?? -1, this.targetTile?.ry ?? -1];
    }

    onTick(slave: any): boolean {
        if (this.isCancelling() || !isEnslaved(slave)) return true;
        if (!hasMobileMiner(slave)) {
            slave.unitOrderTrait.addTask(new ReturnOreTask(this.game));
            return true;
        }
        const miner = slave.slaveOwnerMiner;
        const cell = miner.tile;
        const walk = this.children[0] as MoveTask | undefined;
        if (walk && this.targetTile) {
            const dx = cell.rx - this.targetTile.rx;
            const dy = cell.ry - this.targetTile.ry;
            const limit = this.game.rules.general.approachTargetResetMultiplier;
            if (dx * dx + dy * dy > limit * limit) {
                this.targetTile = cell;
                walk.updateTarget(cell, !!miner.onBridge);
            }
            return false;
        }
        if (slave.tile === cell && !!slave.onBridge === !!miner.onBridge) {
            ReturnOreTask.payInOneStep(this.game, miner.owner, slave.harvesterTrait);
            miner.slaveMinerTrait.board(slave, this.game);
            return true;
        }
        this.targetTile = cell;
        this.children.push(new MoveTask(this.game, cell, !!miner.onBridge, {
            ignoredBlockers: [miner], closeEnoughTiles: 0, strictCloseEnough: true,
        }).setBlocking(false));
        return false;
    }
}
