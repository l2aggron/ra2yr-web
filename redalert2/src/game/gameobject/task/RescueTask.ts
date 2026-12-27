import { Mission } from '@/game/type/Mission';
import { coordsOf, distance3, isInLimbo } from '@/game/team/Team';
import { greatestThreat } from '@/game/team/greatestThreat';
import type { Tile } from '@/game/map/Tile';
import { Task } from './system/Task';
import { TaskStatus } from './system/TaskStatus';
import { MoveTask } from './move/MoveTask';

/** Foot 0x4DDF90. ArchiveTarget can disappear while the attack child runs. */
export class RescueTask extends Task {
    private nextScanTick = -1;
    private post?: Tile;

    constructor(private readonly game: any, private target: any, private victim: any,
        private lastTile: Tile = victim.tile) {
        super();
        this.useChildTargetLines = true;
    }

    getMission(): Mission {
        return Mission.Rescue;
    }

    getSimulationFields(): number[] {
        return [0x4ddf90, this.target?.id ?? -1, this.victim?.id ?? -1, this.lastTile.rx, this.lastTile.ry,
            this.nextScanTick, this.post?.rx ?? -1, this.post?.ry ?? -1];
    }

    duplicate(): RescueTask {
        const copy = new RescueTask(this.game, this.target, this.victim, this.lastTile);
        copy.post = this.post;
        return copy;
    }

    cancel(): void {
        if (this.cancellable && this.isRunning()) {
            for (let i = this.children.length - 1; i >= 0; i--) {
                const child = this.children[i];
                if (child.status === TaskStatus.NotStarted && child.cancellable) this.children.splice(i, 1);
            }
        }
        super.cancel();
    }

    onTick(unit: any): boolean {
        if (this.isCancelling()) return true;
        const game = this.game;
        if (this.children.length || game.currentTick < this.nextScanTick) return false;
        if (this.victim) {
            if (this.victim.isDestroyed || isInLimbo(this.victim)) {
                this.lastTile = this.victim.tile ?? this.lastTile;
                this.victim = undefined;
            } else this.lastTile = this.victim.tile;
        }
        if (this.target && (this.target.isDestroyed || isInLimbo(this.target) || game.areFriendly(unit, this.target))) {
            this.target = undefined;
        }
        if (!this.target && !this.post) {
            // Retail takes the best target of the map first, then measures it from the victim.
            const found = greatestThreat(unit, game, 0, false, false, this.lastTile);
            if (found && distance3(coordsOf(this.lastTile), coordsOf(found)) <
                unit.armedTrait.computeGuardScanRange() * 384) this.target = found;
        }
        const weapon = this.target && unit.attackTrait.selectWeaponVersus(unit, this.target, game, false, false, true);
        if (weapon) {
            this.children.push(unit.attackTrait.createAttackTask(game, this.target, this.target.tile, weapon, {}));
        } else {
            this.target = undefined;
            const arrived = !!this.post;
            this.post ??= game.houseProduction.postFor(unit);
            // Status 1: with no destination left the unit guards the cell it stands on, reached or not.
            if (arrived || !this.post || unit.tile === this.post) {
                unit.guardArea = { tile: unit.tile, onBridge: game.map.tileOccupation.getBridgeOnTile(unit.tile), housePost: true };
                unit.guardMode = true;
                return true;
            }
            this.children.push(new MoveTask(game, this.post, !!game.map.tileOccupation.getBridgeOnTile(this.post)));
        }
        this.nextScanTick = game.currentTick + Math.trunc(game.rules.missionControl(Mission.Rescue).rate * 900)
            + game.generateRandomInt(0, 2);
        return false;
    }
}
