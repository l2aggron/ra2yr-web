import { TriggerCondition } from "@/game/trigger/TriggerCondition";
/**
 * Event 23 "Team leaves map": HasOccured 0x71E940 (case 23, c:657700-657738) looks for a live team of the event's
 * TeamType (+0x30, c:657931-657934) that has no members and whose target is off the map (+0x82). The raise comes
 * before the destruction of the team (Team.ts), so the dying team is still in the list. With no trigger house the
 * walk goes to the last step, which holds (c:657639, SPEC-TRIG-26).
 */
export class TeamLeavesMapCondition extends TriggerCondition {
    check(context: any): boolean {
        return !this.player || context.teams.some((team: any) =>
            team.type.id === this.event.params[1] && !team.members.length && team.targetOffMap);
    }
}
