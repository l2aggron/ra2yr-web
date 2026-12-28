import type { TeamHouse } from "../team/Team";

/**
 * HouseClass::IsHumanControlled 0x50B730 (c:225012-225021): the human flag (+0x1EC); in a
 * campaign also PlayerControl (+0x1ED). The spec cited 0x50B6F0 before 1.6b-1; that is
 * ControlledByPlayer.
 * +0x1EC is 0 from the constructor (c:207841) and set to 1 only for a session player
 * (c:537823) and the campaign player house (c:539893), so a neutral house is not human. The
 * port's skirmish `@@NEUTRAL@@` house has `isAi` false, hence the `isNeutral` test.
 */
export function isHumanControlled(house: TeamHouse, isCampaign: boolean): boolean {
    return (!house.isAi && !house.isNeutral) || (isCampaign && house.isInPlayerControl);
}
