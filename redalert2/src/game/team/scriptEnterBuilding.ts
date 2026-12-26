import { ObjectType } from "@/engine/type/ObjectType";
import { huntGarrison } from "./greatestThreat";
import { CaptureBuildingTask } from "@/game/gameobject/task/CaptureBuildingTask";
import { RepairBuildingTask } from "@/game/gameobject/task/RepairBuildingTask";
import { InfiltrateBuildingTask } from "@/game/gameobject/task/InfiltrateBuildingTask";
import { PlantC4Task } from "@/game/gameobject/task/PlantC4Task";
import type { Game } from "@/game/Game";
import { AbsorbIntoBuildingTask } from "@/game/gameobject/task/AbsorbIntoBuildingTask";
import { EnterBunkerTask } from "@/game/gameobject/task/EnterBunkerTask";
import { EnterRecyclerTask } from "@/game/gameobject/task/EnterRecyclerTask";
import { GarrisonBuildingTask } from "@/game/gameobject/task/GarrisonBuildingTask";
import { coordsOf, distance3, isHumanControlled, isLive, type Team, type TeamGame, type TeamMember } from "./Team";
import type { ScriptLine } from "./TeamTypes";

// Retail reserves a bunker by radio before the next search. A live
// EnterBunkerTask holds that place even across calls by different teams.
function bunkerContacts(team: Team) {
    const contacts = new Set();
    for (const house of team.game.getAllPlayers()) {
        for (const tank of house.getOwnedObjectsByType(ObjectType.Vehicle)) {
            for (const task of tank.unitOrderTrait?.getTasks() ?? []) {
                if (task instanceof EnterBunkerTask && isLive(task)) contacts.add(task.target);
            }
        }
    }
    return contacts;
}

function entry(team: Team, action: number, member: TeamMember, building: any) {
    switch (action) {
        case 60:
            if (building.rules.grinding) return new EnterRecyclerTask(team.game, building);
            break;
        case 61:
            if (member.type === ObjectType.Vehicle && building.tankBunkerTrait)
                return new EnterBunkerTask(team.game, building);
            break;
        case 62:
            if (building.absorbTrait) return new AbsorbIntoBuildingTask(team.game, building);
            break;
        default:
            if (building.garrisonTrait) return new GarrisonBuildingTask(team.game, building);
    }
}

/** 0x4DFA70..0x4DFF40, dispatched at c:618117-618191. */
export function enterBuilding(team: Team, { action }: ScriptLine): void {
    const game = team.game as unknown as Game;
    const contacts = action === 61 ? bunkerContacts(team) : undefined;
    // ceiling: creation id stands for both retail vectors. A capture can
    // append an older building to the house list later than its id suggests.
    const buildings = action === 64
        ? game.world.getAllObjects().filter(obj => obj.type === ObjectType.Building)
        : [...team.owner.getOwnedObjectsByType(ObjectType.Building)];
    buildings.sort((a, b) => b.id - a.id);
    for (const member of [...team.members]) {
        const orders = member.unitOrderTrait;
        // ceiling: the port has no aircraft entry. Line 60 also skips units
        // that EnterRecyclerTask would turn away at the door.
        if (!orders || member.type === ObjectType.Aircraft) continue;
        const origin = coordsOf(member);
        let best: ReturnType<typeof entry>;
        let distance = Infinity;
        for (const building of buildings) {
            if (contacts?.has(building)) continue;
            const task = entry(team, action, member, building);
            if (!task) continue;
            const d = distance3(origin, coordsOf(building));
            if (d >= distance) continue;
            if (task instanceof GarrisonBuildingTask ? !task.canOccupyForScript(member) : !task.isAllowed(member)) continue;
            distance = d;
            best = task;
        }
        if (!best) continue;
        if (!prepareBuildingEntry(team, member)) continue;
        team.liberateMember(member, true);
        contacts?.add(best.target);
        const current = orders.getTasks().find(isLive);
        if ((current instanceof AbsorbIntoBuildingTask || current instanceof GarrisonBuildingTask) &&
            current.constructor === best.constructor && current.target === best.target) continue;
        team.applyIdleOrder(member, "guard");
        if (member.attackTrait?.currentTarget) {
            member.attackTrait.dropTarget(member, member.attackTrait.currentTarget.obj);
        }
        orders.addTask(best);
    }
    team.stepCompleted = true;
}

/** Infantry Mission_Attack (0x51F3E0). Entry checks run at the door. */
export function buildingEntryTask(member: TeamMember, building: any, game: TeamGame) {
    if (member.type !== ObjectType.Infantry) return;
    const allied = game.isAlliedWithObject(member, building);
    // ceiling: without CanC4 the bomber can still fire instead of entering and leaving.
    if ((member.c4 || member.rules.c4) && building.c4ChargeTrait && !building.rules.invisibleInGame && !allied)
        return new PlantC4Task(game, building);
    if (isHumanControlled(member.owner!, game.isCampaign)) return;
    if (huntGarrison(member, building, game)) return new GarrisonBuildingTask(game, building);
    if (member.rules.engineer) {
        // ceiling: repair at the door still requires Repairable and mutual friendship for combatants.
        if (building.cabHutTrait || allied || (building.garrisonTrait && !building.owner.isCombatant()))
            return new RepairBuildingTask(game, building);
        return new CaptureBuildingTask(game, building);
    }
    // ceiling: Enter (7) stands for Capture (8). A non-Spyable building turns the spy away.
    // Allied spies and bombers wait in place instead of approaching the building.
    if (member.rules.agent && !allied) return new InfiltrateBuildingTask(game, building);
}

export function prepareBuildingEntry(team: Team, member: TeamMember): boolean {
    // Infantry SetDestination refuses deployed sequences only under
    // human control (c:238084-238090). Use the same step as MoveAside.
    if (member.type === ObjectType.Infantry && member.deployerTrait?.isDeployed() &&
        !isHumanControlled(team.owner, team.game.isCampaign)) {
        member.deployerTrait.setDeployed?.(false);
    }
    // ceiling: EnterBuildingTask cannot wait for movement to resume.
    // Keep the member and its order if entry would abort on tick one.
    return !member.moveTrait?.isDisabled?.();
}
