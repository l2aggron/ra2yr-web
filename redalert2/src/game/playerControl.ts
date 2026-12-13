import type { Player } from './Player';

/**
 * Does `player` (the issuing or local house) control `house`'s objects?
 *
 * Retail HouseClass::ControlledByPlayer 0x50B6F0 and ControlledByHuman
 * 0x50B730 (gamemd.exe.c:225001-225020; map-houses-research Q3): outside a
 * campaign the house must be the player house; in a campaign a house passes
 * when it is human or has IsInPlayerControl (house+0x1ED, a map house's
 * `PlayerControl=`). So in a campaign the human selects, orders and sees
 * through every `PlayerControl=yes` house (select 0x5F4520 c:418088-418095,
 * cursor actions 0x700600 / 0x6FFEC0, sight 0x6FB170 c:631127-631151).
 * A campaign has one human, so "the human controls it" is "the house passes".
 *
 * ceiling: these GUI ownership sites still compare the owner with the local
 * player: SelectNextUnitCmd (lines 23, 61), TargetLines (117, 131),
 * WaypointLines (127), SoundHandler (665), the sell and repair modes, the
 * sidebar, credits and radar; UnitSelectionHandler select-by-type and the
 * veteran/health navigation (selectByType and its siblings, ~230-325,
 * `owner = this.player`), so the T key and those cycles skip the units of
 * `PlayerControl=yes` houses; DefaultActionHandler
 * `canCollapseMultipleSelection` (~48, `unit.owner === target.owner`), so a
 * click on a unit inside a selection mixed across controlled houses does
 * not collapse the selection to it. Their retail callers were not read
 * (map-houses-research Q3, "Sidebar, credits and radar sharing between
 * player-controlled houses" under "Not read"). Upgrade path: route each one
 * through this function once its retail caller is read.
 */
export function controlsHouse(player: Player | undefined, house: Player, isCampaign: boolean): boolean {
    return house === player || (isCampaign && !!player && !player.isAi && house.isInPlayerControl);
}
