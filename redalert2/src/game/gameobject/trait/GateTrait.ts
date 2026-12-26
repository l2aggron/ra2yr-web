import { BuildStatus } from "@/game/gameobject/BuildStatus";
import { NotifyBuildStatus } from "@/game/gameobject/trait/interface/NotifyBuildStatus";
import { NotifyTick } from "@/game/gameobject/trait/interface/NotifyTick";
import { GateDoorEvent } from "@/game/event/GateDoorEvent";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { X87Chop } from "@/game/math/X87Chop";
import { Mission } from "@/game/type/Mission";
import { fnv32a } from "@/util/math";

/**
 * The status word of retail BuildingClass::Mission_Open (MissionClass+0xBC),
 * one value per `case` of 0x44E440 (gamemd.exe.c:66626-66773).
 */
export enum GateStatus {
    /** Start the door (or reverse it), arm the gate timer. */
    Start = 0,
    /** Wait for the door to be open. */
    WaitOpen = 1,
    /** Hold open while the cells are occupied; wait out the gate timer. */
    HoldOpen = 2,
    /** Start the door closing. */
    StartClose = 3,
    /** Wait for the door to be closed, then go idle. */
    WaitClosed = 4,
    /** Idle mode entered; the mission is over. */
    Done = 5,
}

/**
 * Ticks left on a retail CDTimer (start, time left), as the inline reads in
 * 0x4A5150, 0x4A5290, 0x4A52F0 and 0x44E440 compute it.
 */
function timerRemaining(start: number, timeLeft: number, now: number): number {
    const elapsed = now - start;
    return elapsed >= timeLeft ? 0 : timeLeft - elapsed;
}

/**
 * A `Gate=yes` building (GAGATE_A): its door, its gate timer and its
 * Mission_Open. SPEC-GATE-1..11, task gate-open-close (yr-port 3.5b).
 *
 * - The door is retail TechnoClass+0x350: a moving flag (+24), an open flag
 *   (+25) and a timer (start +8, time left +16, duration +20). The rate double
 *   at +0 is written by Open and Close; none of the door helpers 0x4A5110..
 *   0x4A5360 reads it, so it is not kept.
 * - The gate timer is BuildingClass+0x604 (start, time left, duration).
 * - The mission (GetCurrentMission, vt+0x184) is Guard (5), Selling (19)
 *   or Open (24). The status is MissionClass+0xBC.
 * - `nextPollTick` is the mission timer: MissionClass::AI calls the mission
 *   handler again after the number of ticks it returned.
 *
 * TechnoClass::AI 0x6F9E50 stops the door (c:630552-630553) before it
 * calls the mission dispatcher 0x5B3060 (c:630580).
 * ceiling: trace LogicClass::AI for the order of buildings against units.
 * A unit that ticks after the gate gets its first poll on the next tick.
 */
export class GateTrait implements NotifyTick, NotifyBuildStatus {
    private mission: Mission = Mission.Guard;
    private status: GateStatus = GateStatus.Start;
    private doorMoving: boolean = false;
    private doorOpen: boolean = false;
    private doorStart: number = 0;
    private doorTimeLeft: number = 0;
    private doorDuration: number = 0;
    private timerStart: number = 0;
    private timerTimeLeft: number = 0;
    private timerDuration: number = 0;
    private nextPollTick: number = 0;

    // Sell starts mission 19 (c:61324-61325). AdvanceState resets status
    // (c:362235-362238), so IsOpen and the Open poll stop at once.
    [NotifyBuildStatus.onStatusChange](_oldStatus: BuildStatus, gate: any): void {
        if (gate.buildStatus === BuildStatus.BuildDown) {
            this.mission = Mission.Selling;
            this.status = GateStatus.Start;
            this.nextPollTick = 0;
        }
    }

    [NotifyTick.onTick](gate: any, world: any): void {
        const now = world.currentTick;
        // TechnoClass::AI 0x6F9E50 (c:630552-630553): a door at the end of its
        // run stops there (0x4A5360).
        if (this.isDoorProgressAtEnd(now)) {
            this.stopDoor();
        }
        if (this.mission === Mission.Open && now >= this.nextPollTick) {
            this.nextPollTick = now + this.pollMissionOpen(gate, world);
        }
    }

    /**
     * BuildingClass::MakeTraversable 0x452540 (c:69967-69990), asked by a mover
     * whose owner the gate's owner treats as allied. IF the mission is not Open,
     * or the door is closing or closed, THEN the gate queues mission Open and
     * starts it (QueueMission 24, NextMission: status 0, polled at once) and
     * answers false. Otherwise it answers IsOpen.
     *
     * ForceMission(-1) at vt+0x1F0 (0x5B2FD0, asm 1678600, c:361978-362001)
     * clears mission, queue, status and mission timer. The assignments below
     * combine that reset with the immediate start of Open.
     */
    requestOpen(gate: any, world: any): boolean {
        // ceiling: retail ForceMission(-1) replaces Selling. Keep the sale
        // until the building sale code can cancel BuildDown on a request.
        if (gate.buildStatus === BuildStatus.BuildDown) {
            return false;
        }
        if (this.mission !== Mission.Open || this.isDoorClosing() || this.isDoorClosed()) {
            this.mission = Mission.Open;
            this.status = GateStatus.Start;
            this.nextPollTick = world.currentTick;
            return false;
        }
        return this.isOpen();
    }

    /** BuildingClass::IsOpen 0x4525F0 (c:69993-69999): mission Open and the door open and still. */
    isOpen(): boolean {
        return this.mission === Mission.Open && this.isDoorOpen();
    }

    /** 0x4A5110: the door moves toward open. */
    isDoorOpening(): boolean {
        return this.doorMoving && this.doorOpen;
    }

    /** 0x4A5130: the door moves toward closed. */
    isDoorClosing(): boolean {
        return this.doorMoving && !this.doorOpen;
    }

    /** 0x4A51B0: the door is open and still. */
    isDoorOpen(): boolean {
        return !this.doorMoving && this.doorOpen;
    }

    /** 0x4A51D0: the door is closed and still. */
    isDoorClosed(): boolean {
        return !this.doorMoving && !this.doorOpen;
    }

    /**
     * Door progress 0x4A52F0: 1 for a still door or a zero duration, else the
     * share of the run done, `(duration - remaining) / duration`. It is the
     * progress of the current motion: a closing door also runs 0 -> 1. Retail
     * turns it into the GateStages frame (+0x703, c:66748-66756); that read is
     * the renderer's (row 3.5c).
     */
    getDoorProgress(tick: number): number {
        if (!this.doorMoving || !this.doorDuration) {
            return 1;
        }
        const remaining = timerRemaining(this.doorStart, this.doorTimeLeft, tick);
        return X87Chop.div(this.doorDuration - remaining, this.doorDuration);
    }

    /** 0x4A5150: a still door, a zero duration, or no time left. */
    private isDoorProgressAtEnd(now: number): boolean {
        if (!this.doorMoving || !this.doorDuration) {
            return true;
        }
        return timerRemaining(this.doorStart, this.doorTimeLeft, now) === 0;
    }

    /** 0x4A5360: a moving door stops and keeps its direction as its state. */
    private stopDoor(): void {
        this.doorMoving = false;
    }

    /**
     * Open(rate) 0x4A51F0 and Close(rate) 0x4A5240: unless the door already
     * stands at that end, it starts moving there over RoundToInt(rate x 900)
     * ticks. `RoundToInt` runs under control word 0xE7F, which truncates (the
     * FactoryTrait convention).
     */
    private startDoor(open: boolean, rate: number, now: number): void {
        if (!this.doorMoving && this.doorOpen === open) {
            return;
        }
        const ticks = Math.trunc(rate * 900);
        this.doorMoving = true;
        this.doorOpen = open;
        this.doorStart = now;
        this.doorTimeLeft = ticks;
        this.doorDuration = ticks;
    }

    /**
     * Reverse 0x4A5290: time left becomes `duration - remaining` and the
     * direction flips. The start tick is kept (asm 290615-290646), so the
     * reversed door has nothing left to run and stops on the next door step:
     * a closing gate asked to open is open on the next tick. Retail does this;
     * it is not a port bug. SPEC-GATE-5.
     */
    private reverseDoor(now: number): void {
        if (!this.doorMoving) {
            return;
        }
        this.doorTimeLeft = this.doorDuration - timerRemaining(this.doorStart, this.doorTimeLeft, now);
        this.doorOpen = !this.doorOpen;
    }

    /** The gate timer +0x604 = RoundToInt(GateCloseDelay x 900), restarted now. */
    private restartGateTimer(gate: any, now: number): void {
        const ticks = Math.trunc((gate.rules.gateCloseDelay ?? 0) * 900);
        this.timerStart = now;
        this.timerTimeLeft = ticks;
        this.timerDuration = ticks;
    }

    private isGateTimerOut(now: number): boolean {
        return !this.timerDuration || timerRemaining(this.timerStart, this.timerTimeLeft, now) === 0;
    }

    /**
     * CheckOverlapWithOthers 0x44E3A0 (asm 136378-136447): any object other
     * than the gate in the object list of a foundation cell. Overlays and
     * smudges are cell data in retail, not list members. TileOccupation also
     * lists a mover on the tiles it has reserved on its path and an aircraft
     * above the cell, so an object counts only when its own tile is that cell
     * and it is not in the air.
     */
    private hasOverlap(gate: any, world: any): boolean {
        const map = world.map;
        return map.tileOccupation
            .calculateTilesForGameObject(gate.tile, gate)
            .some((tile: any) => map.getGroundObjectsOnTile(tile).some((obj: any) => obj !== gate &&
            obj.tile === tile &&
            obj.zone !== ZoneType.Air &&
            !obj.isOverlay() &&
            !obj.isSmudge()));
    }

    /** The label return of 0x44E440 (c:66761-66763): trunc([Open] Rate x 900) + Random(0, 2). */
    private labelDelay(world: any): number {
        return Math.trunc(world.rules.missionControl(Mission.Open).rate * 900) + world.generateRandomInt(0, 2);
    }

    /**
     * One call of BuildingClass::Mission_Open 0x44E440 (c:66626-66773). Returns
     * the ticks to the next call: the label value, or 0 for the next tick.
     */
    private pollMissionOpen(gate: any, world: any): number {
        const now = world.currentTick;
        switch (this.status) {
            case GateStatus.Start:
                if (this.isDoorOpen()) {
                    this.status = GateStatus.HoldOpen;
                    this.restartGateTimer(gate, now);
                    return this.labelDelay(world);
                }
                if (!this.isDoorOpening()) {
                    if (this.isDoorClosing()) {
                        this.reverseDoor(now);
                    }
                    else {
                        this.startDoor(true, gate.rules.deployTime ?? 0, now);
                        // asm 136561: Rules+0x408, GateDown. The dirty-rect call
                        // 0x6D2790 that follows (c:66684) is drawing only.
                        world.events.dispatch(new GateDoorEvent(gate, world.rules.audioVisual?.gateDown, true));
                    }
                }
                this.status = GateStatus.WaitOpen;
                this.restartGateTimer(gate, now);
                return 0;
            case GateStatus.WaitOpen:
                if (this.isDoorOpen()) {
                    this.status = GateStatus.HoldOpen;
                }
                // Status 1 runs on into the status 4 code (c:66700 `goto LABEL_23`).
                this.enterIdleIfClosed();
                return 0;
            case GateStatus.HoldOpen:
                if (this.hasOverlap(gate, world)) {
                    this.restartGateTimer(gate, now);
                }
                else if (this.isGateTimerOut(now)) {
                    this.status = GateStatus.StartClose;
                }
                return this.labelDelay(world);
            case GateStatus.StartClose:
                this.startDoor(false, gate.rules.deployTime ?? 0, now);
                this.status = GateStatus.WaitClosed;
                // asm 136622: Rules+0x404, GateUp.
                world.events.dispatch(new GateDoorEvent(gate, world.rules.audioVisual?.gateUp, false));
                return 0;
            case GateStatus.WaitClosed:
                this.enterIdleIfClosed();
                return 0;
            default:
                return this.labelDelay(world);
        }
    }

    /**
     * LABEL_23 of 0x44E440 (c:66739-66745): a closed door calls EnterIdleMode
     * (vt+0x484) and sets status 5.
     *
     * ceiling: EnterIdleMode is read as "back to the Guard mission", and the
     * port runs no Guard poll for a gate, so no draw follows. Retail's building
     * Guard mission polls and draws Random(0, 2) on every poll, which the port
     * skips for every unarmed building alike. Upgrade path: trace vt+0x484 of
     * BuildingClass and port the building Guard poll for all buildings at once.
     */
    private enterIdleIfClosed(): void {
        if (this.isDoorClosed()) {
            this.mission = Mission.Guard;
            this.status = GateStatus.Done;
        }
    }

    /** SPEC-NET-HASHCOV-6, in debugGetState key order: every field. */
    getHash(): number {
        return fnv32a([
            this.mission,
            this.status,
            this.doorMoving ? 1 : 0,
            this.doorOpen ? 1 : 0,
            this.doorStart,
            this.doorTimeLeft,
            this.doorDuration,
            this.timerStart,
            this.timerTimeLeft,
            this.timerDuration,
            this.nextPollTick,
        ]);
    }

    debugGetState(): {
        mission: Mission;
        status: GateStatus;
        doorMoving: boolean;
        doorOpen: boolean;
        doorStart: number;
        doorTimeLeft: number;
        doorDuration: number;
        timerStart: number;
        timerTimeLeft: number;
        timerDuration: number;
        nextPollTick: number;
    } {
        return {
            mission: this.mission,
            status: this.status,
            doorMoving: this.doorMoving,
            doorOpen: this.doorOpen,
            doorStart: this.doorStart,
            doorTimeLeft: this.doorTimeLeft,
            doorDuration: this.doorDuration,
            timerStart: this.timerStart,
            timerTimeLeft: this.timerTimeLeft,
            timerDuration: this.timerDuration,
            nextPollTick: this.nextPollTick,
        };
    }
}
