import { ObjectType } from "@/engine/type/ObjectType";
import type { Tile } from "@/game/map/Tile";
import type { Game } from "@/game/Game";
import { TriggerCameraPanEvent } from "@/game/event/TriggerScreenEvents";
import type { GameObject } from "@/game/gameobject/GameObject";
import type { Infantry } from "@/game/gameobject/Infantry";
import { ScatterTask } from "@/game/gameobject/task/ScatterTask";
import { NotifySell } from "@/game/gameobject/trait/interface/NotifySell";
import { LocomotorType } from "@/game/type/LocomotorType";
import { TurnTask } from "@/game/gameobject/task/TurnTask";
import { VeteranAbility } from "@/game/gameobject/unit/VeteranAbility";
import { queueScatter } from "@/game/gameobject/unit/scatterContent";
import { houseOfType } from "@/game/trigger/triggerHouse";
import { forgetTeamObject, type Team, type TeamMember } from "./Team";
import type { ScriptAction } from "./scriptActions";

/** Limbo then UnInit (c:617988-618002). A passenger may also be in the team list. */
function removeMembers(team: Team, game: Game): void {
    const removed = new Set<TeamMember>();
    function detach(member: TeamMember): void {
        // Limbo data has no back pointer. A host can belong to another house.
        for (const player of game.getAllPlayers()) {
            for (const host of player.getOwnedObjects(true)) {
                if (host.parasiteableTrait?.getParasite() === member) {
                    host.parasiteableTrait.uninfest();
                    return;
                }
                if (host.garrisonTrait?.drop(member, game) || host.transportTrait?.drop?.(member)) return;
            }
        }
    }
    function remove(member: TeamMember): void {
        if (removed.has(member)) return;
        removed.add(member);
        const object = member as unknown as GameObject;
        for (const plane of object.airSpawnTrait?.releaseDocked() ?? []) remove(plane);
        const cargo = object.transportTrait?.units;
        if (cargo) {
            // CleanupAll(0) registers a kill with no killer for each man aboard (c:639254-639266), and that raises
            // the loss counter (c:636262). The team members themselves leave without it.
            for (const passenger of [...cargo]) {
                if (!removed.has(passenger)) passenger.owner?.addUnitsLost(passenger.type, 1);
                remove(passenger);
            }
            cargo.length = 0;
        }
        // UnInit announces the expired pointer (c:419766): a parasite inside comes out as at a sale
        // (0x62A260), and a shot in flight forgets its shooter.
        object.parasiteableTrait?.[NotifySell.onSell](member, game);
        // A slave miner frees its slaves to Civilian (DTOR, c:626444).
        object.slaveMinerTrait?.[NotifySell.onSell](member, game);
        game.expireBulletOwners(member);
        if (member.isSpawned) {
            game.unspawnObject(member);
        } else {
            // Passengers left the world on boarding but still belong to a house.
            detach(member);
            member.team?.liberateMember(member, true);
            object.owner?.removeOwnedObject(object);
        }
        forgetTeamObject(team.game, member);
    }
    for (const member of [...team.members]) remove(member);
}

/** TeamClass::Update 0x6E9140. Members are already head first (Team.addMember). */
export const inlineAction: ScriptAction = (team, { action, argument }, firstCall) => {
    const game = team.game as unknown as Game;
    switch (action) {
        case 19:
        case 41:
            // Infantry +1304/+1308, c:242930-242953. Only Panic tests ability 13.
            for (const member of team.members) {
                if (member.type !== ObjectType.Infantry) continue;
                const man = member as unknown as Infantry;
                if (man.rules.fearless) continue;
                if (action === 19 && man.veteranTrait?.hasVeteranAbility(VeteranAbility.FEARLESS)) continue;
                man.panicTrait.frames = action === 19 ? 300 : 0;
            }
            break;
        case 20: {
            // FindOwner, then SetOwningHouse (+980). The transfer uses the same
            // owner path as ChangeHouseExecutor. Foot releases on IsHumanPlayer
            // (+492), not the campaign PlayerControl byte (c:182883-182886).
            const owner = houseOfType(argument, team.game.getAllPlayers());
            if (owner) {
                for (const member of [...team.members]) {
                    if (member.owner === owner) continue;
                    game.changeObjectOwner(member, owner);
                }
            }
            break;
        }
        case 21:
            // Scatter(empty, 1, 0), c:617862-617866.
            // ceiling: the shared scatter tasks approximate the locomotor-specific destination search.
            for (const member of team.members) {
                if (member.type === ObjectType.Infantry) {
                    queueScatter(game, member as unknown as GameObject);
                } else {
                    // UnitClass::Scatter leaves a hover vehicle and one with a destination (c:686655, 686666).
                    const unit = member as any;
                    if (unit.rules.locomotor === LocomotorType.Hover || team.memberView(member).navCom) continue;
                    // ceiling: a vehicle busy with another task finishes it first.
                    member.unitOrderTrait?.addTask(new ScatterTask(game));
                }
            }
            break;
        case 34: {
            // Same screen event as ScreenActionExecutor. ceiling: no zone
            // means no pan. Retail assumes a zone and dereferences it.
            const tile = team.zoneTile();
            if (tile) game.events.dispatch(new TriggerCameraPanEvent(tile as Tile, argument));
            break;
        }
        case 37:
            removeMembers(team, game);
            break;
        case 50:
            if (!firstCall) return;
            for (const member of team.members) member.flashTicks = argument;
            break;
    }
    team.stepCompleted = true;
};

/**
 * 0x6EDCA0, c:621023-621067: a member that stands starts to turn to `argument << 13`. The line completes on the
 * first call that finds nobody on the move; it does not wait for the turns.
 * A member that waits behind a blocker is on the move: Drive +0x10 is "has a destination" (0x4AFB80, c:147631).
 */
export const faceMembers: ScriptAction = (team, { argument }) => {
    const direction = (360 - (argument & 7) * 45) % 360;
    let moving = false;
    for (const member of team.members) {
        const object = member as any;
        if (object.moveTrait && !object.moveTrait.isIdle()) {
            moving = true;
        } else if (object.direction !== direction) {
            // ceiling: the port's infantry has no turn rate, so a man faces the way at once.
            if (member.type === ObjectType.Infantry) object.direction = direction;
            else if (!object.unitOrderTrait.getTasks().some((task: unknown) => task instanceof TurnTask)) {
                object.unitOrderTrait.addTask(new TurnTask(direction));
            }
        }
    }
    if (!moving) team.stepCompleted = true;
};

/** c:618029-618031, c:618195-618203: waits until every member carries `Passengers` men. */
export const waitUntilLoaded: ScriptAction = (team) => {
    team.stepCompleted = team.members.every((member) => {
        const object = member as any;
        return (object.rules.passengers ?? 0) <= (object.transportTrait?.units.length ?? 0);
    });
};
