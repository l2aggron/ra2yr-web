import { ObjectType } from "@/engine/type/ObjectType";
import type { Tile } from "@/game/map/Tile";
import type { Game } from "@/game/Game";
import { EnterTransportTask } from "@/game/gameobject/task/EnterTransportTask";
import { EvacuateTransportTask } from "@/game/gameobject/task/EvacuateTransportTask";
import { MoveTask } from "@/game/gameobject/task/move/MoveTask";
import { Task } from "@/game/gameobject/task/system/Task";
import { TaskStatus } from "@/game/gameobject/task/system/TaskStatus";
import { queueScatter } from "@/game/gameobject/unit/scatterContent";
import { DeployOrder, ToggleDeployment } from "@/game/order/DeployOrder";
import { Mission } from "@/game/type/Mission";
import { hasRadioContact, type Team, type TeamMember } from "./Team";
import type { ScriptLine } from "./TeamTypes";

function wantsAircraft(team: Team): boolean {
    const game = team.game as unknown as Game;
    return !!team.type.taskForce?.entries.some(({ type, typeName }) =>
        type === ObjectType.Aircraft && game.rules.getObject(typeName, type).passengers > 0);
}

function gatheredMission(team: Team, member: TeamMember, stray: number): Mission | undefined {
    if (!team.memberView(member).live) return;
    if (!member.teamInitiated) team.gatherAtZone(member, stray);
    const view = team.memberView(member);
    if (view.live && (member.teamInitiated || member.type === ObjectType.Aircraft)) {
        return view.queuedMission ?? view.mission;
    }
}

/** Action 14, 0x6ED200 (c:620534-620698). */
export function boardTransport(team: Team): void {
    const kind = wantsAircraft(team) ? ObjectType.Aircraft : ObjectType.Vehicle;
    const carrier = team.members.find(member => member.type === kind &&
        (member.rules.passengers ?? 0) > (member.transportTrait?.units.length ?? 0));
    if (!carrier) {
        team.stepCompleted = true;
        return;
    }
    // 0x65AE30 scans the carrier's radio slots (+0xE4, capacity +0xE8).
    if (hasRadioContact(carrier)) return;

    const stray = team.stray();
    let waiting = false;
    for (const member of team.members) {
        if (team.members.length <= 1) break;
        const mission = gatheredMission(team, member, stray);
        if (member === carrier || mission === undefined) continue;
        waiting = true;
        if (mission === Mission.Enter) continue;
        const enter = new EnterTransportTask(team.game, carrier);
        // ceiling: retail queues Enter without testing eligibility. Retry refused
        // passengers on later calls, but let the next eligible member board now.
        if (!carrier.transportTrait || !enter.isAllowed(member)) continue;
        team.applyIdleOrder(member, "guard");
        clearMemberTarget(member);
        member.unitOrderTrait?.addTask(enter);
        return;
    }
    if (waiting) return;
    if (team.type.transportsReturnOnUnload) carrier.transportReturnCell = team.targetTile(carrier);
    team.stepCompleted = true;
}

/** Action 9 queues Unload. The deployment state at execution decides the direction. */
export class ToggleDeploymentTask extends Task {
    constructor(private readonly game: Game) { super(); }

    getMission(): Mission { return Mission.Unload; }

    onTick(unit: any): boolean {
        new ToggleDeployment(this.game, unit).run();
        return true;
    }
}

/** 0x6ED4D0 calls ApplyFoundationDamage (c:79968-80032) with the MCV removed. */
function clearFoundation(team: Team, member: TeamMember): void {
    const game = team.game as unknown as Game;
    const worker = game.getConstructionWorker(member.owner);
    // DeployOrder checks the next waypoint when the vehicle is already moving.
    const move = member.moveTrait as { currentWaypoint?: { tile: Tile } } | undefined;
    const tile = move?.currentWaypoint?.tile ?? team.targetTile(member) as Tile | undefined;
    if (!tile) return;
    // ceiling: the rectangular preview supplies the footprint. Retail walks
    // foundation offsets, checks overlays and also accepts compatible buildings.
    // queueScatter handles the port's mobile occupants on each eligible cell.
    const cells = worker.getPlacementPreview(member.rules.deploysInto, tile, {
        ignoreObjects: [member], ignoreAdjacent: true,
    });
    for (const cell of cells) {
        const ground = game.map.tiles.getByMapCoords(cell.rx, cell.ry);
        if (!ground || cell.buildable) continue;
        const blocker = game.map.tileOccupation.getGroundObjectsOnTile(ground)
            .find((obj: unknown) => obj !== member);
        if (!blocker) continue;
        if ((blocker.type !== ObjectType.Vehicle && blocker.type !== ObjectType.Infantry)
            || !game.isAlliedWithObject(blocker, member)) return;
        const destination = team.memberView(blocker).navCom;
        if (!destination || destination === ground) queueScatter(game, blocker);
    }
}

/** Action 9, 0x6ED4D0 (c:620703-620799). Only DeploysInto holds the line. */
export function deployMembers(team: Team): void {
    const game = team.game as unknown as Game;
    const stray = team.stray();
    let waiting = false;
    for (const member of team.members) {
        const mission = gatheredMission(team, member, stray);
        if (mission === undefined) continue;
        const vehicle = member.type === ObjectType.Vehicle;
        const building = vehicle && !!member.rules.deploysInto;
        if (building) waiting = true;
        else {
            const deployer = vehicle ? member.rules.isSimpleDeployer :
                member.type === ObjectType.Infantry && member.rules.deployer;
            if (!deployer || !member.deployerTrait) continue;
        }
        if (mission === Mission.Unload) continue;
        const order = new DeployOrder(game, false);
        order.set(member, undefined);
        if (!order.isValid()) continue;
        // Unload reaches the toggle even for deployed infantry with UndeployDelay.
        // ceiling: canToggle also blocks delayed infantry during weapon cooldown.
        if (building && !order.isAllowed()) {
            clearFoundation(team, member);
            continue;
        }
        team.applyIdleOrder(member, "guard");
        if (building) {
            clearMemberTarget(member);
            for (const task of order.process() ?? []) member.unitOrderTrait?.addTask(task);
        } else {
            member.unitOrderTrait?.addTask(new ToggleDeploymentTask(game));
        }
    }
    if (!waiting) team.stepCompleted = true;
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
export function unload(team: Team, line: ScriptLine): void {
    const stray = team.stray();
    const members = [...team.members];
    const game = team.game as unknown as Game;
    let loaded = false;
    for (const member of members) {
        const mission = gatheredMission(team, member, stray);
        if (mission === undefined) continue;
        if (!member.transportTrait?.units.length) continue;
        loaded = true;
        // Cell::IsBridge at c:622088 is 0x47C520 (asm:211669-211699). It walks
        // the cell list at +0xE4 and returns the first building (WhatAmI == 6).
        const tile = team.targetTile(member);
        if (tile && team.game.map.tileOccupation.getGroundObjectsOnTile(tile).some(obj => obj.type === ObjectType.Building)) continue;
        if (mission === Mission.Unload) continue;
        team.applyIdleOrder(member, "guard");
        clearMemberTarget(member);
        // DeployOrder.process uses the soft evacuation task for a player's Unload.
        member.unitOrderTrait?.addTask(new EvacuateTransportTask(game, true));
    }
    if (loaded) return;

    const airTransport = wantsAircraft(team);
    for (const member of members) {
        const transport = (member.rules.passengers ?? 0) > 0 && (!airTransport || member.type === ObjectType.Aircraft);
        const release = transport ? team.type.transportsReturnOnUnload || line.argument === 2 : line.argument === 1;
        if (!release && line.argument !== 3) continue;
        team.liberateMember(member);
        clearMemberTarget(member);
        if (transport && team.type.transportsReturnOnUnload && member.transportReturnCell) {
            team.sendTo(member, member.transportReturnCell, false);
            member.transportReturnCell = undefined;
        } else {
            clearDestination(member);
        }
    }
    team.stepCompleted = true;
}
