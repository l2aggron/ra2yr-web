import { Coords } from "@/game/Coords";
import { ObjectType } from "@/engine/type/ObjectType";
import { TriggerSoundFxEvent } from "@/game/event/TriggerSoundFxEvent";
import { MoveTask } from "@/game/gameobject/task/move/MoveTask";
import { CallbackTask } from "@/game/gameobject/task/system/CallbackTask";
import { TaskGroup } from "@/game/gameobject/task/system/TaskGroup";
import { TaskStatus } from "@/game/gameobject/task/system/TaskStatus";
import { FacingUtil } from "@/game/gameobject/unit/FacingUtil";
import { RangeHelper } from "@/game/gameobject/unit/RangeHelper";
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
import { degToRad } from "@/game/math/geometry";

// Retail AirstrikeClass::SpawnAircraft (@0x41D860) and ReassignTarget
// (@0x41DA20) both call StartAirstrikeTimer(100000) on a building target. The
// frame count is hardcoded in the exe; no ini key stands behind it.
const TARGET_MARK_TIMER_TICKS = 100000;
// The tint stage the mark starts on: StartAirstrikeTimer (@0x70E300) writes 0
// to the target's stage, `0070E30C`, before it charges the timer - the pulse
// automaton (AirstrikeTintPulse.ts) takes it to stage 1 on the next tick.
const TARGET_MARK_TINT_STAGE = 0;
// How close a plane has to be to its target before it starts its bombing run.
const DROP_RANGE_TILES = 2;
// Ticks between the order that breaks the channel and the teardown that reads
// the planes' tiles: the order lands on the command tick, the attack task drops
// the target, and only then does `clearTarget` run. Measured at ~12 on the live
// stage (Move order tick vs the tick the mark cleared, run
// `e2e/out/boris-airstrike-2026-09-05T16-35-49.webm`).
const BREAK_ORDER_LAG_TICKS = 12;

interface StrikePlane {
    obj: any;
    /** Attack runs left, from the plane type's `Ammo` ([BPLN] Ammo=1). */
    ammo: number;
    /** Shots left in the current run, from the weapon's `Burst`. */
    burstsLeft: number;
    dropCooldownTicks: number;
    /** True once the plane has been told to leave; it drops nothing more. */
    retreating: boolean;
    /** The flight this trait gave the plane, so it can retask its own plane. */
    flight?: TaskGroup;
    /**
     * The lane the plane was last given, kept for the teardown: a retreat
     * decides between the two lanes known when the flight was issued instead of
     * deriving a heading from where the plane happens to be.
     */
    lane?: { fromTile: any; toTile: any; targetTile: any };
}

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
        const rangeHelper = new RangeHelper(game.map.tileOccupation);
        const targetTile = targetAlive ? (target.centerTile ?? target.tile) : undefined;
        for (const plane of this.planes.slice()) {
            if (plane.obj.isDestroyed || !plane.obj.isSpawned) {
                this.removeAircraft(plane, game);
                continue;
            }
            if (plane.dropCooldownTicks > 0) {
                plane.dropCooldownTicks--;
                continue;
            }
            if (plane.retreating || !targetTile || plane.ammo <= 0) {
                continue;
            }
            if (!rangeHelper.isInTileRange(plane.obj.tile, targetTile, 0, DROP_RANGE_TILES)) {
                continue;
            }
            if (plane.burstsLeft <= 0) {
                plane.burstsLeft = Math.max(1, this.weaponRules?.burst ?? 1);
            }
            this.dropBombs(plane, target, game);
            plane.burstsLeft--;
            // Weapon.fire uses the weapon's own ROF as the between-burst delay
            // for an aircraft; the airstrike run follows the same rule.
            plane.dropCooldownTicks = this.weaponRules?.rof ?? 0;
            if (plane.burstsLeft <= 0) {
                plane.ammo--;
            }
        }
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
            burstsLeft: 0,
            dropCooldownTicks: 0,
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
     * `UnitOrderTrait.cancelAllTasks` only flags the old group Cancelling; the
     * `TaskRunner` keeps ticking it, and once its `MoveTask` has finished its
     * stop manoeuvre the group starts its not-yet-started `CallbackTask` too.
     * The unspawn callback therefore checks that its flight is still the
     * plane's current one, or a re-pointed plane vanishes two seconds later.
     *
     * That stop manoeuvre takes ~120 ticks, and the Cancelling group is
     * blocking, so a flight queued behind it stays NotStarted for the whole
     * window. A further re-point inside it must not cancel that queued group:
     * `Task.cancel` throws on a NotStarted task with children and the sim
     * halts. A superseded flight that never started is dropped from the
     * plane's task list instead - its callback can then never run.
     */
    private flyTo(plane: StrikePlane, waypoints: any[], game: any): void {
        if (plane.flight) {
            if (plane.flight.status === TaskStatus.NotStarted) {
                plane.obj.unitOrderTrait.removeTask(plane.flight);
            }
            else {
                plane.flight.cancellable = true;
                plane.obj.unitOrderTrait.cancelAllTasks();
            }
        }
        const flight: TaskGroup = new TaskGroup(...waypoints.map((tile) => new MoveTask(game, tile, false, { allowOutOfBoundsTarget: true })), new CallbackTask((obj: any) => {
            if (plane.flight === flight && !obj.isDestroyed) {
                game.unspawnObject(obj);
            }
        })).setCancellable(false);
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
            // A plane this loop skips keeps its old `lane`, target tile and all,
            // on purpose: it is not flying at the strike's new target, and the
            // teardown's short/past decision has to be taken against the flight
            // the plane is actually on.
            if (plane.ammo <= 0) {
                continue;
            }
            const planeCoords = new Vector2(plane.obj.tile.rx, plane.obj.tile.ry);
            const flightPath = this.computeFlightPath(targetCoords, planeCoords, game);
            if (!flightPath) {
                continue;
            }
            plane.burstsLeft = 0;
            plane.retreating = false;
            plane.lane = { fromTile: plane.obj.tile, toTile: flightPath.toTile, targetTile };
            // The cancelled move carries the plane on down its OLD heading
            // before the new group starts, so a single straight leg to the
            // exit tile would miss the target: fly to the target first, then
            // out along the current-tile -> target heading.
            this.flyTo(plane, [targetTile, flightPath.toTile], game);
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
    private clearTarget(game: any): void {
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
            // (Retreat) - `(*vtable + 0x1e8)(4,0)` - and SetTarget(NULL). Only
            // flagging the plane would leave an inbound one on its launch lane,
            // flying on over the abandoned target: the wiki's "the MiGs simply
            // turn back" is a new flight, not a cancelled attack. Which planes
            // get one is retreatPlane's call.
            if (!plane.retreating && !plane.obj.isDestroyed && plane.obj.isSpawned) {
                this.retreatPlane(plane, game);
            }
            plane.retreating = true;
            plane.burstsLeft = 0;
        }
        this.releaseTarget(this.target, game);
        this.target = undefined;
    }

    /**
     * The teardown's per-plane decision, between the two lanes the plane's own
     * flight was drawn from - never a fresh heading off its current tile, which
     * would fly a plane that had already bombed straight back over the wreck:
     *
     *  - short of the target: turn back, out past the lane's entry tile;
     *  - past it: keep the outbound lane it already has, and only stop firing.
     *    It is leaving by the shortest route already.
     *
     * "Past" carries a margin, because the retreat leg is queued behind the
     * cancelling launch `MoveTask` and only starts once that has finished its
     * stop manoeuvre: a plane nearer the target than the distance it carries
     * forward in that window would cross the target before turning.
     */
    private retreatPlane(plane: StrikePlane, game: any): void {
        const lane = plane.lane;
        if (!lane) {
            return;
        }
        const from = new Vector2(lane.fromTile.rx, lane.fromTile.ry);
        const heading = new Vector2(lane.toTile.rx, lane.toTile.ry).sub(from);
        const laneLength = heading.length();
        if (!laneLength) {
            return;
        }
        // Distance along the lane, measured from its entry tile.
        const along = (x: number, y: number) => new Vector2(x, y).sub(from).dot(heading) / laneLength;
        const alongPlane = along(plane.obj.tile.rx, plane.obj.tile.ry);
        // `along(fromTile)` is 0 by construction, so this IS the whole approach.
        const alongTarget = along(lane.targetTile.rx, lane.targetTile.ry);
        // The margin may never swallow the lane: against a target closer to the
        // border it is struck from than the margin, `alongTarget - margin` goes
        // negative and every plane of that strike counts as past from its spawn
        // tile onward, switching the retreat off for that whole class of target.
        // Half the approach is the cap - a plane that has not flown half of its
        // run has not meaningfully started it, and always turns back.
        const margin = Math.min(this.getStopManoeuvreTiles(plane), Math.max(0, alongTarget) / 2);
        if (alongPlane >= alongTarget - margin) {
            return;
        }
        // computeFlightPath walks FROM its second argument THROUGH its first out
        // to the hard bounds: the lane's own tiles, swapped, give the lane home.
        const reversed = this.computeFlightPath(from, new Vector2(lane.toTile.rx, lane.toTile.ry), game);
        if (!reversed) {
            return;
        }
        this.flyTo(plane, [reversed.toTile], game);
    }

    /**
     * A bound, in tiles, on how far a plane still travels TOWARD ITS TARGET
     * after the order that breaks the channel, before its heading has come
     * round. Two terms, both driven by the plane's own speed:
     *
     *  - the turn. `WingedLocomotor` only sheds speed (2 leptons a tick,
     *    `WingedLocomotor.ts:284`) while `deceleratingToTurn`, and the `||` at
     *    `WingedLocomotor.ts:295` short-circuits that flag away in exactly the
     *    case this margin guards - a cancel at cruise speed whose destination
     *    lies outside the turn circle - so the plane holds `rules.speed` and
     *    flies the circle of radius `r = speed / degToRad(rot)`
     *    (`TargetUtil.computeTurnCircle`, `TargetUtil.ts:22`, called from
     *    `WingedLocomotor.ts:292-294`). Turning through an angle t from a point
     *    on heading h it reaches `P + (r*sin t, r*(1 - cos t))`, so its advance
     *    ALONG h is `r*sin t`: it peaks at exactly `r` at the quarter turn and
     *    is back to 0 after the half turn. `r` is the bound; `2r` is the LATERAL
     *    offset of a half circle and never a forward distance.
     *  - the lag. The teardown does not run on the tick the order lands
     *    (`BREAK_ORDER_LAG_TICKS`) and the plane flies on at cruise speed
     *    meanwhile, so the tile this trait reads is already that much further
     *    down the lane.
     *
     * For a MiG: `[BPLN] Speed=16` -> 40.96 leptons a tick
     * (`ObjectRules.iniSpeedToLeptonsPerTick`) and `ROT=2` -> 2.8125 degrees a
     * tick, giving r = 834 leptons = 3.26 tiles plus 1.92 tiles of lag = ~5.18.
     * The lag term is additive and speed-proportional, which is why the bound
     * cannot be a multiple of `r`: a `ROT=10` plane has r = 0.65 tiles while the
     * same lag still carries it 1.92.
     *
     * Checked against a live measurement: the scenario samples how far each
     * plane still travels toward the target after the break and reported 2, 3, 3
     * and 5 tiles (north stage) and 4-5 (south) measured from the ORDER tick,
     * i.e. 0.1-3.1 tiles from the tick this margin is applied on (run
     * `e2e/out/boris-airstrike-2026-09-05T16-35-49.webm`).
     *
     * This is a margin against THIS engine's stop manoeuvre, not a retail
     * number: retail's `Mission::Retreat` (@0x41DB40) turns the plane where it
     * stands, and one crossing while physically turning is unavoidable - it is
     * the return leg that this prevents. A type with `ROT=0` cannot turn at all,
     * and its infinite radius correctly means it is never asked to turn back.
     */
    private getStopManoeuvreTiles(plane: StrikePlane): number {
        const speed = plane.obj.rules.speed ?? 0;
        const rot = plane.obj.rules.rot ?? 0;
        if (rot <= 0) {
            return Number.POSITIVE_INFINITY;
        }
        const turnLeptons = speed / degToRad(rot);
        const lagLeptons = speed * BREAK_ORDER_LAG_TICKS;
        return (turnLeptons + lagLeptons) / Coords.LEPTONS_PER_TILE;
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
        if (!this.target) {
            return;
        }
        this.clearTarget(game);
    }

    /**
     * `AirstrikeClass::InvalidatePointer` (@0x41D540), the owner branch
     * (`out/AirstrikeClass_InvalidatePointer_0x41D540.c:35-56`): the abort
     * sound plays at the first live plane, only for a human house; then
     * `ClearTarget` and `RemoveAircraft` for every plane, which stamps the
     * recharge clock.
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
        this.clearTarget(game);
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
     * mark's `color`, `tintStage` and `timerTicks` are left untouched, only
     * `source` moves; `ResetTarget` (@0x41DA20) has no such scan and keeps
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
     * The two burst counters coexist deliberately: this trait keeps the run's
     * shot count (`[Maverick3] Burst=2`) and cadence (`ROF=10`) and only borrows
     * `Weapon.fire` for the individual shot, because `Weapon.fire`'s own
     * aircraft branch overrides `Burst` and hands a `Fighter=yes` plane a single
     * shot per run - half the strike, and a different damage total.
     *
     * A plane type with no primary weapon fires nothing, as in retail.
     */
    private dropBombs(plane: StrikePlane, target: any, game: any): void {
        const targetTile = target.centerTile ?? target.tile;
        plane.obj.primaryWeapon?.fire(game.createTarget(target, targetTile), game);
    }

    /**
     * Retail spawns the team on the OWNING house's map edge
     * (`HouseClass::SendAirstrikePlanes` @0x65E850 reads `HouseClass+0x1E0
     * StartingEdge`, derived from the start position by `GetTransitionCount`
     * @0x50DA80, and only the cell along that edge is random - `PickCellOnEdge`).
     * This engine models no house edge, so the edge is the one nearest the
     * owner's starting location; a player without one falls back to the edge
     * nearest the target. The lane itself stays the target's own row or column.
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
}
