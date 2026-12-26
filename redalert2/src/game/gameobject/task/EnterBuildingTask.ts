import { Mission } from "@/game/type/Mission";
import { WaitTicksTask } from "./system/WaitTicksTask";
import { TaskStatus } from "./system/TaskStatus";
import { Task } from "./system/Task";
import { MoveOutsideTask } from "./move/MoveOutsideTask";
import { MoveInsideTask } from "./move/MoveInsideTask";
import { EnterObjectEvent } from "@/game/event/EnterObjectEvent";
export class EnterBuildingTask extends Task {
    /** Retail Enter. */
    getMission(): Mission {
        return Mission.Enter;
    }
    protected game: any;
    public target: any;
    private aborted: boolean = false;
    private movePerformed: boolean = false;
    public preventOpportunityFire: boolean = false;
    /** Retail plays the enter sound in the grind/absorb mode of Mission_Enter only, not for capture, infiltrate or C4. */
    protected readonly playsEnterSound: boolean = false;
    private lastOutsideTile: any;
    constructor(game: any, target: any) {
        super();
        this.game = game;
        this.target = target;
    }
    cancel(): void {
        // A new order can arrive before TaskRunner starts the retry wait.
        if (this.cancellable && this.isRunning()) {
            for (let i = this.children.length - 1; i >= 0; i--) {
                const child = this.children[i];
                if (child.status === TaskStatus.NotStarted && child.cancellable) this.children.splice(i, 1);
            }
        }
        super.cancel();
    }
    onTick(gameObject: any): boolean {
        if ((this.isCancelling() && (!this.movePerformed || this.children.length === 0)) ||
            this.aborted ||
            gameObject.moveTrait.isDisabled()) {
            return true;
        }
        if (this.movePerformed && this.children.length) {
            if (gameObject.tile === this.lastOutsideTile ||
                this.game.map.tileOccupation.isTileOccupiedBy(gameObject.tile, this.target)) {
                this.lastOutsideTile = gameObject.tile;
            }
            return false;
        }
        if (this.game.map.tileOccupation.isTileOccupiedBy(gameObject.tile, this.target)) {
            if (!this.isAllowed(gameObject) || this.isCancelling()) {
                this.children.push(new MoveOutsideTask(this.game, this.target, this.lastOutsideTile));
                this.aborted = true;
                return false;
            }
            const parkingTask = this.createParkingTask(gameObject);
            if (parkingTask) {
                this.children.push(parkingTask);
                return false;
            }
            // ceiling: retail raises event 1 before branching (c:237524-237528).
            // Here an entrant that fails isAllowed leaves without an EnterObjectEvent.
            this.game.events.dispatch(new EnterObjectEvent(this.target, gameObject, this.playsEnterSound));
            if (this.onEnter(gameObject) === false) {
                this.children.push(new MoveOutsideTask(this.game, this.target, this.lastOutsideTile));
                this.aborted = true;
                return false;
            }
        }
        else if (!this.movePerformed) {
            this.children.push(new MoveInsideTask(this.game, this.target).setBlocking(false));
            this.movePerformed = true;
            this.preventOpportunityFire = true;
        }
        else {
            // A team immediately replaces a failed approach. On a disconnected island
            // keep this order until the next mission poll to avoid repeated path searches.
            if (gameObject.team?.focus === this.target && this.target.isSpawned && !this.isCancelling()) {
                const mission = this.getMission() === Mission.Sabotage ? Mission.Sabotage : Mission.Capture;
                const ticks = Math.trunc(this.game.rules.missionControl(mission).rate * 900);
                // The wait completes in n + 1 ticks. Reissuing and starting the move take two more.
                this.children.push(new WaitTicksTask(Math.max(0, ticks - 3)));
                this.aborted = true;
                return false;
            }
            return true;
        }
        return false;
    }
    getTargetLinesConfig(gameObject: any) {
        return { target: this.target, pathNodes: [] };
    }
    protected isAllowed(gameObject: any): boolean {
        return true;
    }
    protected onEnter(gameObject: any): any {
        return true;
    }
    /**
     * A final approach run once the mover already stands on the target's
     * foundation but before it is taken inside, for a building that parks its
     * entrant on an exact spot. Returning undefined - the default, and what
     * every caller but the tank bunker does - enters straight away.
     */
    protected createParkingTask(gameObject: any): Task | undefined {
        return undefined;
    }
}
