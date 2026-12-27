import { Mission } from "@/game/type/Mission";
import { Coords } from "@/game/Coords";
import { ObjectType } from "@/engine/type/ObjectType";
import { TriggerSoundFxEvent } from "@/game/event/TriggerSoundFxEvent";
import { MoveTask } from "@/game/gameobject/task/move/MoveTask";
import { CallbackTask } from "@/game/gameobject/task/system/CallbackTask";
import { TaskGroup } from "@/game/gameobject/task/system/TaskGroup";
import { TaskStatus } from "@/game/gameobject/task/system/TaskStatus";
import { FacingUtil } from "@/game/gameobject/unit/FacingUtil";
import { UnlandableTrait } from "@/game/gameobject/trait/UnlandableTrait";
import { AirstrikeTargetMark } from "@/game/gameobject/trait/AirstrikeTargetMark";
import { tickAirstrikeTintPulse } from "@/game/gameobject/trait/AirstrikeTintPulse";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { NotifyTick } from "@/game/gameobject/trait/interface/NotifyTick";
import { NotifyDestroy } from "@/game/gameobject/trait/interface/NotifyDestroy";
import { NotifyUnspawn } from "@/game/gameobject/trait/interface/NotifyUnspawn";
import { NotifyTargetChange } from "@/game/gameobject/trait/interface/NotifyTargetChange";
import { Vector2 } from "@/game/math/Vector2";
import { bresenham } from "@/util/bresenham";

import { fnv32a, pushHashString } from '@/util/math';
// Retail AirstrikeClass::SpawnAircraft (@0x41D860) and ReassignTarget
// (@0x41DA20) both call StartAirstrikeTimer(100000) on a building target. The
// frame count is hardcoded in the exe; no ini key stands behind it.
const TARGET_MARK_TIMER_TICKS = 100000;
// The tint stage the mark starts on: StartAirstrikeTimer (@0x70E300) writes 0
// to the target's stage, `0070E30C`, before it charges the timer - the pulse
// automaton (AirstrikeTintPulse.ts) takes it to stage 1 on the next tick.
const TARGET_MARK_TINT_STAGE = 0;
// One cell further out across each side of the usable area, in rx/ry: the
// screen-aligned dx = rx - ry and dy = rx + ry (plus constants), so top is
// (-1,-1), right (+1,-1), bottom (+1,+1), left (-1,+1).
const OUTWARD_STEP = [new Vector2(-1, -1), new Vector2(1, -1), new Vector2(1, 1), new Vector2(-1, 1)];

interface StrikePlane {
    obj: any;
    /** Attack runs left, from the plane type's `Ammo` ([BPLN] Ammo=1). */
    ammo: number;
    /**
     * Set by a volley: the absolute tick its ammo is spent, raw ROF later
     * (ShouldLoseAmmo +0x6C8, cleared by state 1). A recalled plane keeps it, so
     * a re-aim spends the ammo instead of buying a second volley.
     */
    spendTick?: number;
    /** Absolute tick of the turn home of a dry or recalled plane (SPEC-AIR-61). */
    leaveTick?: number;
    /** True once the plane has been told to leave; it drops nothing more. */
    retreating: boolean;
    /** The flight this trait gave the plane, so it can retask its own plane. */
    flight?: TaskGroup;
    /** The strike lane the plane was last given: entry tile, exit tile, the target it flies over. */
    lane?: { fromTile: any; toTile: any; targetTile: any };
}

/**
 * A side of the usable area, retail's `VisibleRect`, in the screen-aligned
 * dx/dy coordinates `MapBounds.getLocalSize()` is expressed in. Numbered as
 * retail's `Edge` / `StartingEdge`: 0 top, 1 right, 2 bottom, 3 left.
 */
type ScreenSide = 0 | 1 | 2 | 3;

/**
 * One `AirstrikeClass` per techno that declares the airstrike keys, built by
 * `TechnoClass::Init` (@0x6F41E5) and driven from `Warhead::ApplyDamage` when
 * the laser-designator round lands (`BulletClass::Detonate` @0x4690B0).
 *
 * This is not a superweapon: no `SuperWeaponType`, no sidebar recharge. The
 * cycle is (flight out + attack + flight home) + `AirstrikeRechargeTime`,
 * because the recharge clock only starts once the last plane of the team is
 * gone (`RemoveAircraft` @0x41DC80).
 */
export class AirstrikeTrait implements NotifyTick, NotifyDestroy, NotifyUnspawn, NotifyTargetChange {
    private onMission = false;
    /** Frame the last plane of the previous team left; unset before the first. */
    private teamDissolveFrame?: number;
    private target?: any;
    private planeRules?: any;
    private weaponRules?: any;
    private planes: StrikePlane[] = [];
    /** The side of the usable area the team entered over, where a retreat sends it (`chooseRetreatSide`). */
    private retreatSide?: ScreenSide;
    /** The retreat candidates on `retreatSide`, worked out once per team (`getRetreatCells`). */
    private retreatCells?: Vector2[];

    isOnMission(): boolean {
        return this.onMission;
    }

    getTarget(): any {
        return this.target;
    }

    getPlanes(): readonly StrikePlane[] {
        return this.planes;
    }

    getTeamDissolveFrame(): number | undefined {
        return this.teamDissolveFrame;
    }

    /**
     * Retail's readiness gate (@0x41D7E0), read by `Warhead::ApplyDamage`
     * before it calls `StartMission`:
     *
     *   recharge = Owner elite ? EliteAirstrikeRechargeTime : AirstrikeRechargeTime
     *   if (!IsOnMission && TeamDissolveFrame + recharge <= CurrentFrame) return true
     *   return pTarget != Target
     *
     * The trailing clause is what lets a designator re-aim a strike already in
     * flight. Note that it also lets a NEW target through during the recharge,
     * because a normal run leaves `Target` set: only re-designating the SAME
     * target is refused while the clock runs. That asymmetry is retail's.
     */
    canStartMission(designator: any, target: any, game: any): boolean {
        const recharge = this.getRechargeTime(designator);
        if (!this.onMission &&
            (this.teamDissolveFrame === undefined ||
                this.teamDissolveFrame + recharge <= game.currentTick)) {
            return true;
        }
        return target !== this.target;
    }

    /** `AirstrikeClass::StartMission` (@0x41D830). */
    startMission(designator: any, target: any, game: any): void {
        if (!this.onMission) {
            this.spawnAircraft(designator, target, game);
        }
        else if (target !== this.target) {
            this.resetTarget(target, game);
        }
    }

    private getRechargeTime(designator: any): number {
        return designator.veteranTrait?.isElite()
            ? designator.rules.eliteAirstrikeRechargeTime
            : designator.rules.airstrikeRechargeTime;
    }

    /**
     * `AirstrikeClass::SpawnAircraft` (@0x41D860): plane type and count come
     * from the firer's elite state, the team spawns in one go on the owner's
     * map edge, and the launch voice plays at the first plane.
     */
    private spawnAircraft(designator: any, target: any, game: any): void {
        const isElite = !!designator.veteranTrait?.isElite();
        const planeType = isElite
            ? designator.rules.eliteAirstrikeTeamType
            : designator.rules.airstrikeTeamType;
        const planeCount = isElite
            ? designator.rules.eliteAirstrikeTeam
            : designator.rules.airstrikeTeam;
        // HouseClass::SendAirstrikePlanes (@0x65E850) loops `while (0 < count)`,
        // so a type with no team declared sends nothing at all.
        if (!planeType || planeCount <= 0) {
            return;
        }
        const targetTile = target.centerTile ?? target.tile;
        const entryPoint = this.chooseEntryPoint(designator, targetTile, game);
        if (!entryPoint) {
            return;
        }
        this.retreatCells = undefined;
        const planeRules = game.rules.getObject(planeType, ObjectType.Aircraft);
        this.planeRules = planeRules;
        this.weaponRules = planeRules.primary
            ? game.rules.getWeapon(planeRules.primary)
            : undefined;
        this.onMission = true;
        this.planes = [];
        for (let i = 0; i < planeCount; i++) {
            this.launchPlane(designator, targetTile, this.spreadEntryPoint(entryPoint, targetTile, i, game), game);
        }
        if (!this.planes.length) {
            // Retail leaves IsOnMission set here and the strike wedges forever;
            // treat a team that never got off the ground as dissolved instead.
            this.onMission = false;
            this.teamDissolveFrame = game.currentTick;
            return;
        }
        this.retreatSide = this.chooseRetreatSide(this.planes[0].lane!.fromTile, game);
        const voice = game.rules.audioVisual.airstrikeAttackVoice;
        if (voice) {
            game.events.dispatch(new TriggerSoundFxEvent(voice, this.planes[0].obj.tile));
        }
        this.target = target;
        this.markTarget(target, game);
    }

    [NotifyTick.onTick](gameObject: any, game: any): void {
        const target = this.target;
        const targetAlive = !!target && !target.isDestroyed && target.isSpawned;
        // AirstrikeClass::InvalidatePointer (@0x41D540), the target branch:
        // the target vanishing reaches ClearTarget only - no abort sound (that
        // sits in the owner branch, see onDesignatorGone).
        if (target && !targetAlive) {
            this.clearTarget(game);
        }
        else if (targetAlive && target.airstrikeMark?.source === this) {
            // TechnoClass::UpdateAirstrikeTintStage's gate (@0x70E920,
            // `0070E929-0070E968`) checks only WhatAmI()/Airstrike/Target, never
            // IsOnMission - the mark keeps pulsing after the run finishes, and
            // follows the mark to whichever strike ends up owning it.
            target.airstrikeMark.timerTicks--;
            tickAirstrikeTintPulse(target.airstrikeMark, game);
        }
        if (!this.onMission) {
            return;
        }
        const targetTile = targetAlive ? (target.centerTile ?? target.tile) : undefined;
        const releaseRange = this.getReleaseRangeLeptons();
        for (const plane of this.planes.slice()) {
            if (plane.obj.isDestroyed || !plane.obj.isSpawned) {
                this.removeAircraft(plane, game);
                continue;
            }
            // ceiling: retail planes run their own mission; ours wait for the designator's
            // tick, so a volley's turn home is late while Boris is warped out.
            if (plane.spendTick !== undefined && !plane.retreating && game.currentTick >= plane.spendTick) {
                plane.spendTick = undefined;
                plane.ammo--;
                // ceiling: with Ammo above 1 (no stock type) state 1 also waits the mission delay
                // before the next volley; ours may fire at once.
                // A recall during the volley's ROF has set leaveTick already: no jitter then.
                if (plane.ammo <= 0 && plane.leaveTick === undefined) {
                    // State 1 returns the mission delay, state 10 and Mission_Retreat follow.
                    const rate = game.rules.missionControl(Mission.Attack).rate;
                    plane.leaveTick = game.currentTick + Math.trunc(rate * 900) + game.generateRandomInt(0, 2) + 1;
                }
            }
            if (plane.leaveTick !== undefined) {
                if (game.currentTick >= plane.leaveTick) {
                    this.retreatPlane(plane, game);
                }
                continue;
            }
            if (!this.weaponRules || plane.spendTick !== undefined || plane.retreating || !targetTile || plane.ammo <= 0) {
                continue;
            }
            if (!this.isInReleaseRange(plane, targetTile, releaseRange)) {
                continue;
            }
            this.dropBombs(plane, target, game);
            // Mission_Attack @0x417FE0 state 4 returns raw ROF.
            plane.spendTick = game.currentTick + this.weaponRules.rof;
        }
    }

    /**
     * The release distance: the plane's weapon `Range` in leptons
     * (`[Maverick3] Range=4` -> 1024). A `Fighter=yes` plane goes straight to
     * the firing state of `AircraftClass::Mission_Attack` @0x417FE0 and fires
     * as soon as `GetFireError` is OK
     * (`out/AircraftClass_Mission_Attack_0x417FE0.c:172-189,246-282`); the
     * range part of that is `IsCloseEnough` @0x6F77B0 -> `InRange` @0x6F7220,
     * the distance compared with `WeaponTypeClass::Range`
     * (`out/TechnoClass_InRange_0x6F7220.c:46,138-143`). A plane type with no
     * weapon never releases.
     */
    private getReleaseRangeLeptons(): number {
        return (this.weaponRules?.range ?? 0) * Coords.LEPTONS_PER_TILE;
    }

    /**
     * Horizontal distance from the plane to the centre of the target's cell.
     * Horizontal, because `IsCloseEnough` gives an airborne firer the target's
     * own height before it measures (`out/TechnoClass_IsCloseEnough_ReSource_0x6F77B0.c:62-63`);
     * to the cell, because `Launch` @0x41D860 hands the planes the cell under
     * the target's centre (`MapClass::GetCellAt`, the call at 0x41D907), not
     * the building, so no foundation bonus applies.
     */
    private isInReleaseRange(plane: StrikePlane, targetTile: any, rangeLeptons: number): boolean {
        const position = plane.obj.position.getMapPosition();
        if (!position) {
            return false;
        }
        const centre = new Vector2((targetTile.rx + 0.5) * Coords.LEPTONS_PER_TILE, (targetTile.ry + 0.5) * Coords.LEPTONS_PER_TILE);
        return position.sub(centre).length() <= rangeLeptons;
    }

    /**
     * The team shares one edge point, but each plane gets its own cell near it:
     * `HouseClass::SendAirstrikePlanes` @0x65E850 calls `MapClass::NearByLocation`
     * @0x56DC20 once PER PLANE, inside the spawn loop
     * (`out/HouseClass_SendAirstrikePlanes_0x65E850.c:55-56`, loop `:39-99`),
     * with a 4-cell radius, and its spiral hands each plane a neighbouring free
     * cell - so a retail team comes in spread out, not stacked in one line.
     *
     * The fan is laid out deterministically instead of searching for free
     * cells, because these planes unlimbo in the air and nothing occupies the
     * cells: 0, +1, -1, +2, ... across the lane, clamped to the map. Plane 0
     * keeps the edge point itself, as retail's first call does when the cell is
     * free. Stock teams (2 and 4) stay inside the 4-cell radius retail hands
     * `MapClass::NearByLocation` @0x56DC20
     * (`out/HouseClass_SendAirstrikePlanes_0x65E850.c:55-56`); a larger modded
     * team keeps widening rather than folding back onto a cell already used,
     * because retail's spiral also widens past its radius once the near cells
     * are taken and never returns the same cell twice.
     */
    private spreadEntryPoint(entryPoint: Vector2, targetTile: any, index: number, game: any): Vector2 {
        if (index === 0) {
            return entryPoint;
        }
        const step = Math.ceil(index / 2);
        const offset = index % 2 ? step : -step;
        // Across the lane the plane will fly, i.e. along the edge it enters from.
        const lane = new Vector2(targetTile.rx, targetTile.ry).sub(entryPoint);
        const mapSize = game.map.tiles.getMapSize();
        const spread = Math.abs(lane.x) > Math.abs(lane.y)
            ? new Vector2(entryPoint.x, entryPoint.y + offset)
            : new Vector2(entryPoint.x + offset, entryPoint.y);
        spread.x = Math.max(0, Math.min(mapSize.width - 1, spread.x));
        spread.y = Math.max(0, Math.min(mapSize.height - 1, spread.y));
        return spread;
    }

    private launchPlane(designator: any, targetTile: any, entryPoint: Vector2, game: any): void {
        const targetCoords = new Vector2(targetTile.rx, targetTile.ry);
        const flightPath = this.computeFlightPath(targetCoords, entryPoint, game);
        if (!flightPath) {
            return;
        }
        const { fromTile, toTile } = flightPath;
        const plane = game.createUnitForPlayer(this.planeRules, designator.owner);
        game.spawnObject(plane, fromTile);
        plane.direction = FacingUtil.fromMapCoords(targetCoords.clone().sub(new Vector2(fromTile.rx, fromTile.ry)));
        plane.position.tileElevation = Coords.worldToTileHeight(plane.rules.flightLevel ?? game.rules.general.flightLevel);
        plane.zone = ZoneType.Air;
        plane.onBridge = false;
        plane.traits.find(UnlandableTrait)?.setEnabled(false);
        const strikePlane: StrikePlane = {
            obj: plane,
            // TechnoRules reads an undeclared Ammo as -1; a plane type that does
            // not declare one still gets the single run [BPLN] Ammo=1 buys.
            ammo: Math.max(1, this.planeRules.ammo),
            retreating: false,
            lane: { fromTile, toTile, targetTile },
        };
        this.flyTo(strikePlane, [toTile], game);
        this.planes.push(strikePlane);
    }

    /**
     * Give a plane a flight down its lane and off the map: one `MoveTask` per
     * waypoint, then the unspawn. The trait owns these planes, so the flight is
     * non-cancellable against outside orders and the trait lifts its own flag
     * when it retasks one.
     *
     * Called for the launch, and by `redirect` for a flight it cannot re-target
     * in place. A flight that never started is dropped from the plane's task
     * list (`Task.cancel` throws on a NotStarted task with children); a running
     * one is cancelled. `UnitOrderTrait.cancelAllTasks` only flags the old
     * group Cancelling and the `TaskRunner` keeps ticking it, so its unspawn
     * callback can still run later: the callback therefore checks that its
     * flight is still the plane's current one.
     */
    private flyTo(plane: StrikePlane, waypoints: any[], game: any, leavingOver?: ScreenSide): void {
        if (plane.flight) {
            if (plane.flight.status === TaskStatus.NotStarted) {
                plane.obj.unitOrderTrait.removeTask(plane.flight);
            }
            else {
                plane.flight.cancellable = true;
                plane.obj.unitOrderTrait.cancelAllTasks();
            }
        }
        const arrival = new FinishAirstrike(plane, game);
        const flight: TaskGroup = new TaskGroup(...waypoints.map((tile) => new MoveTask(game, tile, false, {
            allowOutOfBoundsTarget: true, endBeyondSide: leavingOver,
        })), CallbackTask.from(arrival)).setCancellable(false);
        arrival.flight = flight;
        plane.flight = flight;
        plane.obj.unitOrderTrait.addTask(flight);
    }

    /**
     * `AirstrikeClass::ReassignTarget` (@0x41DA20): a strike already in flight
     * given a different target re-points its planes; a half-spent flight - any
     * plane whose ammo differs from the first plane's - is torn down instead.
     */
    private resetTarget(target: any, game: any): void {
        const first = this.planes[0];
        if (first && this.planes.some((plane) => plane.ammo !== first.ammo)) {
            this.clearTarget(game);
            return;
        }
        this.unmarkTarget(this.target);
        this.target = target;
        this.markTarget(target, game);
        const targetTile = target.centerTile ?? target.tile;
        const targetCoords = new Vector2(targetTile.rx, targetTile.ry);
        for (const plane of this.planes) {
            // ResetTarget @0x41DA20 re-aims only planes with Ammo > 0; a spent
            // plane keeps the flight it is on.
            if (plane.ammo <= 0) {
                continue;
            }
            const planeCoords = new Vector2(plane.obj.tile.rx, plane.obj.tile.ry);
            const flightPath = this.computeFlightPath(targetCoords, planeCoords, game);
            if (!flightPath) {
                continue;
            }
            plane.retreating = false;
            plane.leaveTick = undefined;
            plane.lane = { fromTile: plane.obj.tile, toTile: flightPath.toTile, targetTile };
            // ResetTarget only hands the plane a new target and the attack
            // mission (`gamemd.exe.c:26421-26430`): no stop in between, so the
            // running flight is re-targeted in place, like the retreat. The
            // plane turns on a radius, so the target stays a waypoint of its
            // own: fly over it first, then out along the current-tile ->
            // target heading.
            this.redirect(plane, [targetTile, flightPath.toTile], game);
        }
    }

    /**
     * `AirstrikeClass::ClearTarget` (@0x41DB40) - the teardown, reached only
     * from the abort paths (the target vanishing, the designator dropping or
     * switching its own target, the designator dying, or a retarget onto a
     * half-spent flight). It is deliberately NOT the normal end of a run: it
     * nulls `Target`, and with `Target` null the readiness gate's
     * `pTarget != Target` clause would wave every designation through and the
     * recharge would never bite.
     */
    private clearTarget(game: any, designatorGone = false): void {
        // With no planes out (a finished run) only the link and the mark go.
        // If one plane is out of ammo they all are: a strike is never left half
        // armed to be re-aimed later.
        if (this.planes.some((plane) => plane.ammo <= 0)) {
            for (const plane of this.planes) {
                plane.ammo = 0;
            }
        }
        for (const plane of this.planes) {
            // @0x41DB40 walks the plane chain and, per plane, assigns mission 4
            // (Retreat) - `(*vtable + 0x1e8)(4,0)` - then SetTarget(NULL) and
            // SetDestination(NULL, 1) (`out/AirstrikeClass_ClearTarget_0x41DB40.c:28-31`).
            // Every plane, with no distance test: only flagging the plane would
            // leave an inbound one on its launch lane, flying on over the
            // abandoned target, and the wiki's "the MiGs simply turn back" is a
            // new flight, not a cancelled attack.
            // No ammo test either: a spent plane waiting for its leave tick goes now.
            if (!plane.retreating && !plane.obj.isDestroyed && plane.obj.isSpawned) {
                if (plane.spendTick !== undefined && !designatorGone) {
                    // The queued Retreat waits: gate 0x41B5E0 refuses it while byte +0x6D2 is
                    // set, and state 1 clears the byte at the volley's T + ROF.
                    plane.leaveTick = plane.spendTick + 1;
                    continue;
                }
                this.retreatPlane(plane, game);
            }
        }
        this.releaseTarget(this.target, game);
        this.target = undefined;
    }

    /**
     * `AircraftClass::Mission_Retreat` @0x415A50 - vtable slot 0x230 of the
     * `AircraftClass` vtable 0x7E22A4 (`out/AircraftClass_Mission_Retreat_0x415A50.c`).
     * With the destination ClearTarget just nulled, it calls
     * `MapClass::PickCellOnEdge` @0x4AA440 on the OWNER's `StartingEdge` with
     * no current location and sets the cell it returns as the plane's
     * destination. Nothing in it reads the target, the lane or the plane's
     * distance to either: a plane short of the target, over it or past it heads
     * for the same edge, so one past the target turns back across it (it no
     * longer fires: its target is gone). The locomotor then turns the plane
     * where it stands. The cell is one of `getRetreatCells`, drawn with ONE
     * sim-RNG call per plane; the plane's flight ends on it and the callback
     * unspawns it - the stand-in for retail removing an aircraft once it is
     * outside the usable area (`AircraftClass::Update` @0x414BB0, the
     * `IsLeavingMap` branch). A plane already standing on the drawn cell is
     * sent one cell further out, so it never keeps an inbound flight.
     */
    private retreatPlane(plane: StrikePlane, game: any): void {
        plane.leaveTick = undefined;
        plane.retreating = true;
        const side = this.retreatSide;
        if (side === undefined) {
            return;
        }
        const cells = this.getRetreatCells(side, game);
        if (!cells.length) {
            return;
        }
        const cell = cells[game.generateRandomInt(0, cells.length - 1)].clone();
        if (cell.x === plane.obj.tile.rx && cell.y === plane.obj.tile.ry) {
            cell.add(OUTWARD_STEP[side]);
        }
        const tile = game.map.tiles.getByMapCoords(cell.x, cell.y) ?? game.map.tiles.getPlaceholderTile(cell.x, cell.y);
        this.redirect(plane, [tile], game, side);
    }

    /**
     * The side of the usable area the team entered over: the one nearest the
     * first plane's spawn cell, measured on its dx/dy (a cell outside the area
     * counts negative, so the side it lies beyond wins). Retail has ONE house
     * edge for both ends of the flight: `SendAirstrikePlanes` @0x65E850 spawns
     * the team with `PickCellOnEdge(StartingEdge, ...)` (the call at 0x65E89B)
     * and `Mission_Retreat` sends it back with the same call on the same
     * `StartingEdge` (`HouseClass+0x1E0`). Our spawn still comes in along the
     * rx/ry grid edge nearest the owner's start (SPEC-AIR-9), so the side that
     * edge crosses into the map is this engine's `StartingEdge`: the planes
     * leave over the side they came over, as retail's do.
     */
    private chooseRetreatSide(spawnTile: any, game: any): ScreenSide {
        const local = game.map.mapBounds.getLocalSize();
        const distances = [
            spawnTile.dy - local.y,
            local.x + local.width - 1 - spawnTile.dx,
            local.y + local.height - 1 - spawnTile.dy,
            spawnTile.dx - local.x,
        ];
        let side = 0;
        for (let index = 1; index < 4; index++) {
            if (distances[index] < distances[side]) {
                side = index;
            }
        }
        return side as ScreenSide;
    }

    /**
     * The cells a retreat may be sent to: every cell just outside the usable
     * area across `side`, one per screen column (row) of that side, ordered
     * along it. Retail's `PickCellOnEdge` draws a position along that side of
     * the screen-aligned `VisibleRect` (`MapClass+0x18C..0x198`, `this+63..66`;
     * `out/MapClass_PickCellOnEdge_0x4AA440.c:110-133`) and keeps the first cell
     * there that is NOT within the usable area (`:223`, `:269`;
     * `MapClass::IsWithinUsableArea` @0x578460 tests the same rectangle). The
     * usable area here is `MapBounds.getLocalSize()`, tested on the tile's
     * dx/dy. A tile's dx and dy share a parity, so of the two rows (columns)
     * just outside the side exactly one holds a cell for each position along it.
     */
    private getRetreatCells(side: ScreenSide, game: any): Vector2[] {
        if (this.retreatCells) {
            return this.retreatCells;
        }
        const cells = edgeCells(side, game);
        this.retreatCells = cells;
        return cells;
    }

    /**
     * Re-target the plane's running flight in place, the way ParadropEffect and
     * SpyPlaneEffect turn their planes round (`MoveTask.updateTarget`):
     * retail's ClearTarget sets the mission and nulls the destination in one
     * call and Mission_Retreat hands out the new one on the next mission
     * update, and ResetTarget only swaps the target, so nothing lies between
     * the order and the turn. Cancelling the running `MoveTask` instead would
     * queue the new flight behind the cancel's ~120-tick stop manoeuvre
     * (WingedLocomotor's cancel branch brakes into the plane's own tile).
     * The running move takes the first waypoint; legs still queued after it
     * are replaced by the remaining waypoints; the unspawn callback stays last.
     *
     * A flight that has not started yet - issued this tick, before the plane's
     * `UnitOrderTrait` ran - is replaced through `flyTo`: nothing runs, so
     * nothing has to stop.
     *
     * `leavingOver` ends the flight beyond that side of the usable area as well
     * as on the cell: a FlyBy plane circles a cell inside its turning circle and
     * never meets it, but such a circle always crosses the side that the cell
     * lies beyond. Another side crossed in the turn does not end the flight, nor
     * does a plane recalled before it has flown in: a re-aim may follow.
     * ceiling: the cells are drawn from the usable area at launch; a trigger that
     * moves that side outward past a circled cell would keep the plane circling.
     */
    private redirect(plane: StrikePlane, waypoints: any[], game: any, leavingOver?: ScreenSide): void {
        const flight = plane.flight;
        if (flight?.status === TaskStatus.Running) {
            const move = flight.children.find((child: any) => child instanceof MoveTask && child.status === TaskStatus.Running) as MoveTask | undefined;
            if (move) {
                move.updateTarget(waypoints[0], false);
                move.setEndBeyondSide(leavingOver);
                for (let index = flight.children.length - 1; index >= 0; index--) {
                    const child = flight.children[index];
                    if (child instanceof MoveTask && child.status === TaskStatus.NotStarted) {
                        flight.children.splice(index, 1);
                    }
                }
                const legs = waypoints.slice(1).map((tile) => new MoveTask(game, tile, false, { allowOutOfBoundsTarget: true }));
                flight.children.splice(flight.children.indexOf(move) + 1, 0, ...legs);
                return;
            }
        }
        this.flyTo(plane, waypoints, game, leavingOver);
    }

    /**
     * `TechnoClass::SetTarget` (@0x6FCDB0 +0x2A, `gamemd.exe.asm:1319918`):
     * when the designator's own target changes or is dropped while it owns a
     * strike whose `Owner` is itself, `AirstrikeClass::ClearTarget` runs - the
     * planes retreat and the target link goes, but `IsOnMission` stays set, so
     * the next flare on a NEW target passes the readiness gate and
     * `ResetTarget` re-points the same planes. Re-assigning the target the
     * strike already flies at is a no-op. The asm gates only on
     * `Airstrike->Owner == this`, never on IsOnMission: a finished run leaves
     * `Target` and the mark in place (`RemoveAircraft` @0x41DC80 never touches
     * Target), and it is this path that finally clears them.
     */
    [NotifyTargetChange.onTargetChange](gameObject: any, game: any, target: any): void {
        if (!this.target || target === this.target) {
            return;
        }
        this.clearTarget(game);
    }

    [NotifyDestroy.onDestroy](gameObject: any, game: any): void {
        this.onDesignatorGone(gameObject, game);
    }

    /**
     * Unspawn is also limbo (boarding a transport, a bunker, a hospital), which
     * in retail only runs `SetTarget(NULL)` on the designator -> a silent
     * `ClearTarget`; the abort sound and the teardown belong to the owner-death
     * branch (`onDestroy`). After a destroy this is a no-op: the target is gone.
     */
    [NotifyUnspawn.onUnspawn](gameObject: any, game: any): void {
        // A recall inside a volley's ROF has cleared the target but left `leaveTick` pending.
        if (!this.target && !this.planes.some((plane) => plane.leaveTick !== undefined)) {
            return;
        }
        this.clearTarget(game, true);
    }

    /**
     * `AirstrikeClass::InvalidatePointer` (@0x41D540), the owner branch
     * (`out/AirstrikeClass_InvalidatePointer_0x41D540.c:35-56`): the abort
     * sound plays at the first live plane, only for a human house; then
     * `ClearTarget` and `RemoveAircraft` for every plane, which stamps the
     * recharge clock. After a finished run the mark still stands; the unspawn
     * that follows every destroy clears it (`onUnspawn`).
     */
    private onDesignatorGone(gameObject: any, game: any): void {
        if (!this.onMission) {
            return;
        }
        const firstAlive = this.planes.find((plane) => !plane.obj.isDestroyed && plane.obj.isSpawned);
        const sound = game.rules.audioVisual.airstrikeAbortSound;
        if (sound && firstAlive && !gameObject.owner?.isAi) {
            game.events.dispatch(new TriggerSoundFxEvent(sound, firstAlive.obj.tile));
        }
        // ClearTarget first, while every plane is still in the list: the
        // retreat flight it issues then runs on the plane's own unitOrderTrait
        // and outlives the designator.
        this.clearTarget(game, true);
        for (const plane of this.planes.slice()) {
            this.removeAircraft(plane, game);
        }
    }

    /**
     * `AirstrikeClass::RemoveAircraft` (@0x41DC80): runs per plane as it leaves,
     * and when the team is empty stamps the frame the recharge counts from. The
     * clock starts when the LAST plane is gone, not when the strike is called.
     */
    private removeAircraft(plane: StrikePlane, game: any): void {
        const index = this.planes.indexOf(plane);
        if (index === -1) {
            return;
        }
        this.planes.splice(index, 1);
        if (this.planes.length) {
            return;
        }
        this.onMission = false;
        this.teamDissolveFrame = game.currentTick;
    }

    private markTarget(target: any, game: any): void {
        // Retail marks the target only when it is a building (@0x41D860 gates on
        // WhatAmI() == BuildingClass).
        if (!target.isBuilding()) {
            return;
        }
        const colorIndex = game.rules.audioVisual.laserTargetColor;
        const color = game.rules.colorAdd[colorIndex];
        if (!color) {
            throw new Error(`[AirstrikeTrait] [AudioVisual] LaserTargetColor=${colorIndex} has no [ColorAdd] entry`);
        }
        const mark: AirstrikeTargetMark = {
            source: this,
            color,
            tintStage: TARGET_MARK_TINT_STAGE,
            tintTicks: 0,
            timerTicks: TARGET_MARK_TIMER_TICKS,
        };
        target.airstrikeMark = mark;
    }

    private unmarkTarget(target: any): void {
        if (target?.airstrikeMark?.source === this) {
            target.airstrikeMark = undefined;
        }
    }

    /**
     * `AirstrikeClass::ClearTarget` (@0x41DB40): besides the plain unmark,
     * this branch scans `AirstrikeClass::Array` for another live instance
     * still aimed at the same building and hands the mark on to it instead of
     * clearing it. The scan reassigns on every match rather than stopping at
     * the first (`out/AirstrikeClass_ClearTarget_0x41DB40.c:44-50`), so the
     * last-enumerated candidate wins; the predicate is only `candidate !==
     * this && candidate target === building` - no owner, no IsOnMission. The
     * mark's `color`, `tintStage`, `tintTicks` and `timerTicks` are left
     * untouched, only `source` moves; `ResetTarget` (@0x41DA20) has no such scan and keeps
     * calling the plain `unmarkTarget` above.
     */
    private releaseTarget(target: any, game: any): void {
        if (!target || target.airstrikeMark?.source !== this) {
            return;
        }
        const candidate = this.findMarkCandidate(target, game);
        if (candidate) {
            target.airstrikeMark.source = candidate;
            return;
        }
        target.airstrikeMark = undefined;
    }

    private findMarkCandidate(target: any, game: any): AirstrikeTrait | undefined {
        const objects = game.getWorld().getAllObjects();
        let found: AirstrikeTrait | undefined;
        for (const obj of objects) {
            const candidate = obj.traits.find(AirstrikeTrait);
            if (candidate && candidate !== this && candidate.getTarget() === target) {
                found = candidate;
            }
        }
        return found;
    }

    /**
     * The run is the plane firing its own `[BPLN] Primary=Maverick3`: going
     * through `Weapon.fire` is what creates the `AirToGroundMissile` (DRAGON)
     * projectile at the artmd.ini `[BPLN] PrimaryFireFLH=25,100,0` muzzle point
     * and dispatches the `WeaponFireEvent` that `Report=MigAttack` hangs off.
     *
     * Mission_Attack fires every shot in one frame. Supply its index because
     * Weapon.fire starts a fresh single-shot burst for a Fighter=yes plane.
     *
     * A plane type with no primary weapon fires nothing, as in retail.
     */
    private dropBombs(plane: StrikePlane, target: any, game: any): void {
        const targetTile = target.centerTile ?? target.tile;
        const burst = Math.max(1, this.weaponRules?.burst ?? 1);
        for (let shot = 0; shot < burst; shot++) {
            plane.obj.primaryWeapon?.fire(game.createTarget(target, targetTile), game, 1, shot);
        }
    }

    /**
     * Retail spawns the team on the OWNING house's map edge
     * (`HouseClass::SendAirstrikePlanes` @0x65E850 reads `HouseClass+0x1E0
     * StartingEdge`, derived from the start position by `GetTransitionCount`
     * @0x50DA80, and only the cell along that edge is random - `PickCellOnEdge`).
     * This engine models no house edge, so the edge is the one nearest the
     * owner's starting location; a player without one falls back to the edge
     * nearest the target. The lane itself stays the target's own row or column.
     *
     * ceiling: a campaign house has no start location and takes that fallback;
     * retail reads the house's `Edge=` from the scenario, which comes with
     * queue row 1.2 (houses from [Houses]).
     */
    private chooseEntryPoint(designator: any, targetTile: any, game: any): Vector2 | undefined {
        const mapSize = game.map.tiles.getMapSize();
        const targetCoords = new Vector2(targetTile.rx, targetTile.ry);
        const anchor = this.resolveStartLocation(designator.owner, game) ?? { x: targetTile.rx, y: targetTile.ry };
        const candidates = [
            { point: new Vector2(targetTile.rx, 0), distanceToOwner: anchor.y },
            { point: new Vector2(targetTile.rx, mapSize.height - 1), distanceToOwner: mapSize.height - 1 - anchor.y },
            { point: new Vector2(0, targetTile.ry), distanceToOwner: anchor.x },
            { point: new Vector2(mapSize.width - 1, targetTile.ry), distanceToOwner: mapSize.width - 1 - anchor.x },
        ].filter((candidate) => candidate.point.clone().sub(targetCoords).length() >= 1);
        if (!candidates.length) {
            return undefined;
        }
        return candidates.reduce((closest, candidate) => candidate.distanceToOwner < closest.distanceToOwner ? candidate : closest).point;
    }

    /**
     * `Player.startLocation` is an index into `map.startingLocations` (see the
     * MCV placement loop in `Game.ts`), not a coordinate pair.
     */
    private resolveStartLocation(owner: any, game: any): { x: number; y: number } | undefined {
        const index = owner?.startLocation;
        if (typeof index !== "number") {
            return undefined;
        }
        const location = game.map.startingLocations?.[index];
        if (!location || typeof location.x !== "number" || typeof location.y !== "number") {
            return undefined;
        }
        return location;
    }

    /**
     * The lane a plane flies: in from `entryPoint`, over the target, out the far
     * side. The exit is the first tile past the target that leaves the map's
     * hard bounds, so how far the run overshoots comes from the map.
     */
    private computeFlightPath(targetCoords: Vector2, entryPoint: Vector2, game: any): {
        fromTile: any;
        toTile: any;
    } | undefined {
        const direction = targetCoords.clone().sub(entryPoint);
        if (!direction.length()) {
            return undefined;
        }
        const mapSize = game.map.tiles.getMapSize();
        const endPoint = entryPoint
            .clone()
            .add(direction.clone().setLength(direction.length() + mapSize.width + mapSize.height))
            .floor();
        const pathTiles = bresenham(entryPoint.x, entryPoint.y, endPoint.x, endPoint.y)
            .map((point: any) => game.map.tiles.getByMapCoords(point.x, point.y) ??
            game.map.tiles.getPlaceholderTile(point.x, point.y));
        while (pathTiles.length && !this.isWithinHardBounds(pathTiles[0], game)) {
            pathTiles.shift();
        }
        if (!pathTiles.length) {
            return undefined;
        }
        let exitIndex = pathTiles.findIndex((tile: any, index: number) => index > 0 && !this.isWithinHardBounds(tile, game));
        if (exitIndex === -1) {
            exitIndex = pathTiles.length - 1;
        }
        return { fromTile: pathTiles[0], toTile: pathTiles[exitIndex] };
    }

    private isWithinHardBounds(tile: any, game: any): boolean {
        const worldCoords = Coords.tileToWorld(tile.rx + 0.5, tile.ry + 0.5);
        return game.map.isWithinHardBounds(new Vector2(worldCoords.x, worldCoords.y));
    }
    /**
     * SPEC-NET-HASHCOV-6, in debugGetState key order. The plane type goes in as its name.
     * Skipped: weaponRules (the plane type's primary, derived from planeRules); retreatCells
     * (worked out from retreatSide and the map, once per team).
     * ceiling: a plane's flight task folds as present only. Upgrade path: a getHash per task class.
     */
    getHash(): number {
        const out = [this.onMission ? 1 : 0, this.teamDissolveFrame ?? -1, this.target?.id ?? -1];
        pushHashString(out, this.planeRules?.name);
        out.push(this.planes.length);
        for (const plane of this.planes) {
            const lane = plane.lane;
            out.push(
                plane.obj?.id ?? -1,
                plane.ammo,
                plane.spendTick ?? -1,
                plane.leaveTick ?? -1,
                plane.retreating ? 1 : 0,
                plane.flight ? 1 : 0,
                lane?.fromTile?.rx ?? -1,
                lane?.fromTile?.ry ?? -1,
                lane?.toTile?.rx ?? -1,
                lane?.toTile?.ry ?? -1,
                lane?.targetTile?.rx ?? -1,
                lane?.targetTile?.ry ?? -1,
            );
        }
        out.push(this.retreatSide ?? -1);
        return fnv32a(out);
    }
    debugGetState(): Record<string, unknown> {
        return {
            onMission: this.onMission,
            teamDissolveFrame: this.teamDissolveFrame ?? -1,
            target: this.target?.id ?? -1,
            planeRules: this.planeRules?.name ?? null,
            planes: this.planes.map((plane) => ({
                obj: plane.obj?.id ?? -1,
                ammo: plane.ammo,
                spendTick: plane.spendTick ?? -1,
                leaveTick: plane.leaveTick ?? -1,
                retreating: plane.retreating,
                flight: !!plane.flight,
                laneFromRx: plane.lane?.fromTile?.rx ?? -1,
                laneFromRy: plane.lane?.fromTile?.ry ?? -1,
                laneToRx: plane.lane?.toTile?.rx ?? -1,
                laneToRy: plane.lane?.toTile?.ry ?? -1,
                laneTargetRx: plane.lane?.targetTile?.rx ?? -1,
                laneTargetRy: plane.lane?.targetTile?.ry ?? -1,
            })),
            retreatSide: this.retreatSide ?? -1,
        };
    }
}

/** Screen cells immediately outside one side of the usable map. */
export function edgeCells(side: number, game: any): Vector2[] {
    const local = game.map.mapBounds.getLocalSize();
    // The map's own dx/dy numbering, read off one tile: dx - (rx - ry) and
    // dy - (rx + ry) are the same constants for every tile of the map.
    const origin = game.map.tiles.getByMapCoords(0, 0) ?? game.map.tiles.getPlaceholderTile(0, 0);
    const dxBase = origin.dx - origin.rx + origin.ry;
    const dyBase = origin.dy - origin.rx - origin.ry;
    const cellAt = (dx: number, dy: number) => {
        const sum = dy - dyBase;
        const difference = dx - dxBase;
        return (sum + difference) % 2 === 0
            ? new Vector2((sum + difference) / 2, (sum - difference) / 2)
            : undefined;
    };
    const cells: Vector2[] = [];
    const horizontal = side === 0 || side === 2;
    const from = horizontal ? local.x : local.y;
    const to = horizontal ? local.x + local.width : local.y + local.height;
    // The two screen rows (columns) just outside the side, nearest first.
    const outside = side === 0 ? [local.y - 1, local.y - 2]
        : side === 2 ? [local.y + local.height, local.y + local.height + 1]
        : side === 3 ? [local.x - 1, local.x - 2]
        : [local.x + local.width, local.x + local.width + 1];
    for (let along = from; along < to; along++) {
        for (const across of outside) {
            const cell = horizontal ? cellAt(along, across) : cellAt(across, along);
            if (cell) {
                cells.push(cell);
                break;
            }
        }
    }
    return cells;
}

export class FinishAirstrike {
    flight!: TaskGroup;
    constructor(private readonly plane: any, private readonly game: any) {}
    run(obj: any): void {
        const { plane, game } = this;
        if (plane.flight === this.flight && !obj.isDestroyed) {
            game.unspawnObject(obj);
        }
    }
}
