import { gather, moveToStructure } from "./scriptGather";
import { faceMembers, inlineAction, waitUntilLoaded } from "./scriptInline";
import { greatestThreat, quarryThreatFlags } from "./greatestThreat";
import { cellObject } from "./cellObject";
import { findEnemyStructure } from "./enemyStructure";
import { ObjectType } from "@/engine/type/ObjectType";
import type { Game } from "@/game/Game";
import { EvacuateTransportTask } from "@/game/gameobject/task/EvacuateTransportTask";
import { MoveTask } from "@/game/gameobject/task/move/MoveTask";
import { TaskStatus } from "@/game/gameobject/task/system/TaskStatus";
import { applyMapMission, canHoldHunt } from "@/game/gameobject/task/StandingMissionTask";
import type { Task } from "@/game/gameobject/task/system/Task";
import { X87Chop } from "@/game/math/X87Chop";
import { isTargetObject, sameTarget, type Team, type TeamMember } from "@/game/team/Team";
import type { ScriptLine } from "@/game/team/TeamTypes";
import { Mission } from "@/game/type/Mission";

/**
 * The action table of the script stepper: the switch of TeamClass::Update 0x6E9140
 * (c:617728-618193) on the action id of the current line (yr-port 1.6c, SPEC-TEAM-29; actions 3 and
 * 11 since 1.6d, 1 and 46 since 1.6d-2, 0 since 1.6d-3, 16 since 1.6d-4, 8 since 1.7b).
 * Spec: kflow/specs/teams-scripts.md SPEC-TEAM-29..35, -97..111. `c:N` is a line of
 * kflow/sources/gamemd-decompile/RA2YR_ReSource/decompile-results/gamemd.exe.c.
 *
 * Retail calls 22 out-of-line handlers as (&line, first): ids 0, 1, 3, 8, 9, 10, 11, 14, 15, 16, 42,
 * 46, 47, 48, 51, 53, 54, 55, 56, 57, 58 and 59. This table holds 3 and 11 (row 1.6d, SPEC-TEAM-97,
 * -98), 1 and 46 (row 1.6d-2). Row 1.6d-3 adds 0, row 1.6d-4 adds 16, row 1.7b adds 8,
 * row 3.3b adds 47, 53, 54, 58 and 59 (SPEC-TEAM-122..133). The other ids are inline in the switch;
 * this table holds 5, 6, 7, 12, 23, 38, 39, 40 and 49. Row 3.3 adds the rest.
 * The default case (2, an id above 64, the -1 of the cursor -1) returns without setting +0x80
 * (c:618192-618193). A slot with no handler does the same: the line never completes. Stalling is
 * the safe reading; skipping a line could reach a `49` early.
 * The table stores handlers only. The structure finder reads Team.ts coordinate helpers at
 * dispatch time, after both modules have initialized.
 */

/** A handler: the team, its current line and first-call (on for a new line and for the +0x81 restart). */
export type ScriptAction = (team: Team, line: ScriptLine, firstCall: boolean) => void;

/** The ids 0..64 of the switch. */
export const SCRIPT_ACTION_COUNT = 65;

/** 0x6ED090, c:620447-620530. Even a completed line coordinates its last target. */
function attackQuarryType(team: Team, line: ScriptLine): void {
    if (!team.missionTarget && team.members.length) {
        const leader = team.fetchLeader();
        team.assignMissionTarget(leader && greatestThreat(leader, team.game,
            quarryThreatFlags(line.argument), team.type.onlyTargetHouseEnemy));
    }
    if (!team.missionTarget || !team.members.length || team.allOutOfAmmo()) team.stepCompleted = true;
    team.coordinateAttack();
}

/** Patrol To Waypoint 0x6ECCE0, c:620298-620373. A miss leaves the focus
 * empty until the next call. UpdateMembers handles arrival. */
function patrolToWaypoint(team: Team, line: ScriptLine, firstCall: boolean): void {
    const game = team.game;
    const tile = game.map.getTileAtWaypoint(line.argument);
    if (firstCall) team.assignMissionTarget(tile);
    if (!team.focus && (line.argument >>> 0) < 702) team.assignMissionTarget(tile);

    // RoundToInt chops. The clock keeps running across script lines.
    const period = Math.trunc(X87Chop.mul(game.rules.ai.patrolScan, 900));
    if (game.currentTick % period === 0) {
        const leader = team.fetchLeader();
        if (leader) {
            const target = greatestThreat(leader, game, 1, false);
            if (target || !sameTarget(team.focus, tile)) team.assignMissionTarget(target);
        }
    }
    if (team.focus && isTargetObject(team.focus)) team.coordinateAttack();
    else team.updateMembers();
}

function attackOrFinish(team: Team): void {
    if (team.missionTarget && !team.allOutOfAmmo()) {
        team.coordinateAttack();
    } else {
        team.assignMissionTarget(undefined);
        team.stepCompleted = true;
    }
}

/** Attack Waypoint 0x6EC9A0. Only first call can promote an object to +0x3C. */
function attackWaypoint(team: Team, line: ScriptLine, firstCall: boolean): void {
    if (firstCall) {
        const tile = team.game.map.getTileAtWaypoint(line.argument);
        const object = tile && cellObject(team.game, tile, tile.onBridgeLandType !== undefined);
        // 0x6ECA70 accepts only a building, even when the cell belongs to this house.
        team.assignMissionTarget(line.action === 59
            ? (object?.type === ObjectType.Building ? object : undefined)
            : object ?? tile);
    }
    attackOrFinish(team);
}

/** Attack Enemy Structure 0x6EE310 uses the head member even when another member leads. */
function attackEnemyStructure(team: Team, line: ScriptLine, firstCall: boolean): void {
    const head = team.members[0];
    if (firstCall && !team.missionTarget && head) {
        // ceiling: an invalid index yields no target. Retail reads beyond its table.
        const name = team.game.rules.getBuildingNameByIndex(line.argument & 0xffff);
        const target = name && findEnemyStructure(team.game, name, head, line.argument >> 16, team.type.onlyTargetHouseEnemy);
        if (target) team.assignMissionTarget(target);
    }
    attackOrFinish(team);
}

/**
 * Action 3, Move To Waypoint 0x6EC7D0 (c:620104-620198, SPEC-TEAM-97). The argument is a waypoint
 * index. On the first call the waypoint's cell becomes the team target: AssignMissionTarget(cell)
 * (c:620148-620150), which also fills an empty Focus. On every call UpdateMembers runs
 * (c:620197), and the line completes only through its "all arrived" (SPEC-TEAM-87): the handler
 * never sets +0x80 itself, so an empty Focus stalls the line.
 * A waypoint the map does not define gives AssignMissionTarget(0), so the line stalls (fork m):
 * retail reads its waypoint table at 0x68BCC0 with no bounds check.
 * ceiling: the first call then picks the leader (FetchALeader, inlined at c:620121-620145), and
 * WHEN the waypoint is inside the usable area (c:620151-620158) and the leader cannot enter the
 * cell (IsCellOccupied, vtable +0x1AC), NearByLocation 0x56DC20 with the leader's SpeedType gives
 * the cell that goes to AssignMissionTarget; no cell gives AssignMissionTarget(0)
 * (c:620159-620196). The port keeps the waypoint cell, so the members are sent to a blocked cell
 * and arrival is decided by the stray (fork l). Upgrade path: a shared NearByLocation helper (the
 * spirals of MagnetizedTrait and ParasiteableTrait are private).
 */
function moveToWaypoint(team: Team, line: ScriptLine, firstCall: boolean): void {
    if (firstCall) {
        team.assignMissionTarget(team.game.map.getTileAtWaypoint(line.argument));
    }
    team.updateMembers();
}

function clearMemberTarget(member: TeamMember): void {
    const attack = member.attackTrait;
    if (attack?.currentTarget) {
        attack.dropTarget(member, attack.currentTarget.obj);
    }
}

/** SetDestination(0): the moves go, the mission that LiberateMember gave (Area Guard, Harvest) stays. */
function clearDestination(member: TeamMember): void {
    const orders = member.unitOrderTrait;
    for (const task of orders?.getTasks() ?? []) {
        if (!(task instanceof MoveTask)) continue;
        if (task.status === TaskStatus.NotStarted) orders!.removeTask(task);
        else task.cancel();
    }
}

/** Action 8, 0x6EF110 (c:622028-622194, SPEC-TEAM-110, -111). */
function unload(team: Team, line: ScriptLine): void {
    const stray = team.stray();
    const members = [...team.members];
    const game = team.game as unknown as Game;
    let loaded = false;
    for (const member of members) {
        if (!team.memberView(member).live) continue;
        if (!member.teamInitiated) team.gatherAtZone(member, stray);
        const view = team.memberView(member);
        if (!view.live || (!member.teamInitiated && member.type !== ObjectType.Aircraft)) continue;
        if (!member.transportTrait?.units.length) continue;
        loaded = true;
        // Cell::IsBridge at c:622088 is 0x47C520 (asm:211669-211699). It walks
        // the cell list at +0xE4 and returns the first building (WhatAmI == 6).
        const tile = team.targetTile(member);
        if (tile && team.game.map.tileOccupation.getGroundObjectsOnTile(tile).some(obj => obj.type === ObjectType.Building)) continue;
        if ((view.queuedMission ?? view.mission) === Mission.Unload) continue;
        team.applyIdleOrder(member, "guard");
        clearMemberTarget(member);
        // DeployOrder.process uses the soft evacuation task for a player's Unload.
        member.unitOrderTrait?.addTask(new EvacuateTransportTask(game, true));
    }
    if (loaded) return;

    const airTransport = team.type.taskForce?.entries.some(({ type, typeName }) =>
        type === ObjectType.Aircraft && game.rules.getObject(typeName, type).passengers > 0);
    for (const member of members) {
        const transport = (member.rules.passengers ?? 0) > 0 && (!airTransport || member.type === ObjectType.Aircraft);
        const release = transport ? team.type.transportsReturnOnUnload || line.argument === 2 : line.argument === 1;
        if (!release && line.argument !== 3) continue;
        team.liberateMember(member);
        clearMemberTarget(member);
        // ceiling: only action 14 (row 3.3, c:620684-620693) stores a return cell
        // at +0x218. Even with TransportsReturnOnUnload the destination is empty here.
        clearDestination(member);
    }
    team.stepCompleted = true;
}

/**
 * The mission a member reads after `applyMapMission(mission)`: the port's stand-in of the
 * argument. Sleep, Harmless, Sticky and Area Guard read as themselves, Hunt WHEN the member
 * can hold Hunt; any other mission has no port order and reads as Guard (fork n).
 */
function standInMission(mission: number, member: TeamMember): Mission {
    switch (mission) {
        case Mission.Sleep:
        case Mission.Harmless:
        case Mission.Sticky:
        case Mission.AreaGuard:
            return mission;
        case Mission.Hunt:
            return canHoldHunt(member) ? Mission.Hunt : Mission.Guard;
        default:
            return Mission.Guard;
    }
}

/** A member that `applyMapMission` may write: an order queue, and `guardMode` as a boolean. */
type MapMissionMember = TeamMember & { guardMode: boolean; unitOrderTrait: { addTask(task: Task): void } };

/**
 * Action 11, Assign New Mission 0x6ED7E0 (c:620844-620955; ReSource `AssignTeamMemberMissions`,
 * SPEC-TEAM-98). The argument is a Mission id. There is no first-call gate, and the handler never
 * sets +0x80: the line never completes. For each member, head first:
 * - Part A (c:620873-620889): a live member that is not initiated gets the gather of UpdateMembers
 *   step 1 (`gatherAtZone`, the stray of the current line).
 * - Part B (c:620890-620948): a live member that is initiated or an aircraft and has no TarCom.
 *   WHEN it has a NavCom, or is within 2 x the stray of the zone, or the argument is 11: a member
 *   with no NavCom whose mission is not the argument, unless the argument is 5 and the mission is
 *   Unload (16), gets SetFocus(0), QueueMission(argument), SetTarget(0) and SetDestination(0)
 *   (c:620904-620925). Else it gets Move with the zone and then the zone's cell as its destination
 *   (c:620930-620945): `sendTo` the zone's cell.
 * The port's QueueMission(argument) is the "guard" order of `Team.applyIdleOrder` (the Stop with
 * `guardMode` off), then `applyMapMission` (fork n). Both reads of the mission (vtable +0x184) take
 * the pending switch first: `queuedMissionOf ?? idleMissionOf` (`memberView`). "The mission is not
 * the argument" compares that with `standInMission`, so a member already on the port's order for
 * the argument, or turning to it while the Stop cancels its old task, gets no second Stop.
 * SetTarget(0) and SetDestination(0) have no work: the member has neither a TarCom nor a NavCom
 * here.
 * ceiling: SetFocus(0) writes Techno +0x218, which the port has no field for (fork o). Upgrade
 * path: a +0x218 field on the unit with its first ported reader.
 * ceiling: a mission with no case in `applyMapMission` (Attack, Move, Harvest, Unload and the rest)
 * gives the member Guard. Upgrade path: a case in `applyMapMission` per mission a map needs.
 */
function assignNewMission(team: Team, line: ScriptLine): void {
    const mission = line.argument;
    const stray = team.stray();
    for (const member of [...team.members]) {
        if (!team.memberView(member).live) {
            continue;
        }
        if (!member.teamInitiated) {
            team.gatherAtZone(member, stray);
        }
        const view = team.memberView(member);
        if ((!member.teamInitiated && member.type !== ObjectType.Aircraft) || view.hasTarget) {
            continue;
        }
        if (view.navCom || view.zoneDistance <= 2 * stray || mission === Mission.AreaGuard) {
            const standIn = standInMission(mission, member);
            const current = view.queuedMission ?? view.mission;
            if (!view.navCom && current !== standIn && !(mission === Mission.Guard && current === Mission.Unload)) {
                if (member.unitOrderTrait) {
                    team.applyIdleOrder(member, "guard");
                    applyMapMission(member as MapMissionMember, mission as Mission, team.game);
                }
            }
        }
        else {
            const zoneTile = team.zoneTile();
            if (zoneTile) {
                team.sendTo(member, zoneTile, false);
            }
        }
    }
}

/**
 * Action 5, Guard Area (c:617746-617756, SPEC-TEAM-33). On the first call the guard timer starts:
 * +0x58 = the current frame, +0x60 = 15 x the argument (an int32 imul). Then the regroup form runs on
 * every call, its result ignored, and the line completes in the same call once the timer has no time
 * left. So `5,10` completes at the update where `tick - start = 150`, and an argument of 0 or less
 * completes on the first call.
 */
function guardArea(team: Team, line: ScriptLine, firstCall: boolean): void {
    if (firstCall) {
        team.guardTimer = { start: team.game.currentTick, left: Math.imul(15, line.argument) };
    }
    team.regroup();
    if (team.guardTimeLeft() === 0) {
        team.stepCompleted = true;
    }
}

/**
 * Action 6, Jump To Line # (c:617757-617760, 0x6915A0; SPEC-TEAM-31): the cursor becomes
 * `argument - 2` and the line completes, so the next update runs line `argument - 1` (1-based
 * argument). The end-of-script test is unsigned, so `6,0` (or any jump past the end) deletes the team
 * at the next update.
 */
function jumpToLine(team: Team, line: ScriptLine): void {
    team.cursor = (line.argument - 2) | 0;
    team.stepCompleted = true;
}

/**
 * Action 49, Register Success (c:618068-618071, SPEC-TEAM-32): the line completes and +0x84 goes on.
 * The only reader of +0x84 is the destructor's AITrigger success (row 3.4).
 */
function registerSuccess(team: Team): void {
    team.stepCompleted = true;
    team.isSuccess = true;
}

/** Inline scenario actions (SPEC-TEAM-34, -35). The result flags use the local house. */
function flagResult(team: Team, line: ScriptLine): void {
    if (line.action === 7) team.game.flagToWin();
    else team.game.flagToLose();
    team.stepCompleted = true;
}

function setGlobal(team: Team, line: ScriptLine): void {
    team.game.triggers.toggleGlobalVariable(String(line.argument), line.action === 12);
    team.stepCompleted = true;
}

function setLocal(team: Team, line: ScriptLine): void {
    team.game.triggers.toggleLocalVariable(String(line.argument), line.action === 39);
    team.stepCompleted = true;
}

/** The 65 slots, by action id; an empty slot never completes its line. */
export const scriptActions: readonly (ScriptAction | undefined)[] = Object.freeze(
    Array.from({ length: SCRIPT_ACTION_COUNT }, (_, id): ScriptAction | undefined => {
        switch (id) {
            case 0:
                return attackQuarryType;
            case 1:
            case 59:
                return attackWaypoint;
            case 3:
                return moveToWaypoint;
            case 5:
                return guardArea;
            case 6:
                return jumpToLine;
            case 7:
            case 23:
                return flagResult;
            case 8:
                return unload;
            case 11:
                return assignNewMission;
            case 12:
            case 38:
                return setGlobal;
            case 39:
            case 40:
                return setLocal;
            case 16:
                return patrolToWaypoint;
            case 19:
            case 20:
            case 21:
            case 34:
            case 37:
            case 41:
            case 50:
                return inlineAction;
            case 42:
                return faceMembers;
            case 43:
                return waitUntilLoaded;
            case 46:
                return attackEnemyStructure;
            case 47:
            case 58:
                return moveToStructure;
            case 53:
            case 54:
                return gather;
            case 49:
                return registerSuccess;
            default:
                return undefined;
        }
    }),
);
