import type { Game } from "@/game/Game";
import type { Player } from "@/game/Player";
import type { SuperWeapon } from "@/game/SuperWeapon";
import { SuperWeaponsTrait } from "@/game/trait/SuperWeaponsTrait";
import { SuperWeaponType as SW } from "@/game/type/SuperWeaponType";
import { findEnemyStructure } from "./enemyStructure";
import { greatestThreat, quarryThreatFlags } from "./greatestThreat";
import type { Team, TeamMember } from "./Team";
import type { ScriptLine } from "./TeamTypes";

function destination(team: Team, leader: TeamMember, line: ScriptLine) {
    const onlyEnemy = team.type.onlyTargetHouseEnemy;
    if (line.action === 57) {
        return greatestThreat(leader, team.game, quarryThreatFlags(line.argument), onlyEnemy);
    }
    // ceiling: as on line 46, an invalid building index gives no target.
    const name = team.game.rules.getBuildingNameByIndex(line.argument & 0xffff);
    return name ? findEnemyStructure(team.game, name, leader, line.argument >>> 16, onlyEnemy) : undefined;
}

// 0x6EFC70, 0x6EFE60 and 0x6F0130. The source is Zone (+52), independent of Focus (+64).
export function scriptSuperWeapon(team: Team, line: ScriptLine): void {
    const leader = team.fetchLeader();
    const house = leader?.owner as unknown as Player | undefined;
    const game = team.game as unknown as Game;
    const type = line.action === 55 ? SW.IronCurtain : SW.ChronoSphere;
    // getAll contains granted weapons (+109). ChronoWarp is a second click in the port,
    // so the house has its slot whenever the rules define it, even without a separate grant.
    const granted: SuperWeapon[] | undefined = house?.superWeaponsTrait?.getAll();
    const weapon = granted?.find(sw => sw.rules.type === type);
    if (!leader || !house || !weapon || (type === SW.ChronoSphere &&
        ![...game.rules.superWeaponRules.values()].some(rule => rule.type === SW.ChronoWarp))) {
        team.stepCompleted = true;
        return;
    }
    const power = house.powerTrait;
    const output = power.getBlackoutDuration() > 0 ? 0 : power.power;
    // ceiling: at full power retail completes even if a warp holds a ready weapon.
    // canFire waits for release unless action 129 restarted the held timer.
    if (!weapon.canFire() || output < power.drain) {
        // A stopped timer keeps chargeTicks. Waiting writes nothing, including +128.
        if (weapon.chargeTicks / weapon.rechargeTicks > 1 - game.rules.general.aiMinorSuperReadyPercent) {
            team.stepCompleted = true;
        }
        return;
    }
    const target = type === SW.ChronoSphere ? destination(team, leader, line) : undefined;
    const from = team.zoneTile();
    const to = team.targetTile(target);
    // ceiling: skip an invalid source or destination cell instead of dereferencing it.
    if (from && (type === SW.IronCurtain || to)) {
        game.traits.get(SuperWeaponsTrait).activateSuperWeapon(type, house, game, from, to);
        if (target) team.assignMissionTarget(target);
    }
    team.stepCompleted = true;
}
