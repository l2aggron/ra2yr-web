import type { GameMap } from '@/game/GameMap';
import type { Techno } from '@/game/gameobject/Techno';

// SPEC-HSCN-72. Entry latch or FootClass +0x320 (0x4DA1D0, 0x6EC300).
// A unit that stands outside with the latch set may still plan its way back (FindPath, c:39189-39195).
// ceiling: ground movement has no IsTrain, loaner byte or Retreat task.
export function allowOffMap(unit: Techno, map: GameMap): boolean {
    return unit.inPlayfield === false || !map.isWithinBounds(unit.tile) || hasScriptedExit(unit, map);
}

export function hasScriptedExit(unit: Techno, map: GameMap): boolean {
    const team = unit.team;
    if (!team?.isRunning) return false;
    const line = team.type.script?.lines[team.cursor];
    if (line?.action !== 3) return false;
    const waypoint = map.getTileAtWaypoint(line.argument);
    return !!waypoint && !map.isWithinBounds(waypoint);
}
