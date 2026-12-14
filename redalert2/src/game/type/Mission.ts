import { asciiLower } from "@/game/team/TeamTypes";

/**
 * Retail Mission (YRpp GeneralDefinitions.h `Mission`), in the order of the
 * mission name table off_816CAC (gamemd.exe.asm:1764169-1764202), which
 * MissionClass::LoadFromINI (asm:754582) walks to read one rules section per
 * mission. The value indexes the MissionControlClass table at 0xA8E3A8
 * (GetMissionControl 0x5B3A00, 0x20 bytes a record).
 */
export enum Mission {
    Sleep = 0,
    Attack = 1,
    Move = 2,
    QMove = 3,
    Retreat = 4,
    Guard = 5,
    Sticky = 6,
    Enter = 7,
    Capture = 8,
    Eaten = 9,
    Harvest = 10,
    AreaGuard = 11,
    Return = 12,
    Stop = 13,
    Ambush = 14,
    Hunt = 15,
    Unload = 16,
    Sabotage = 17,
    Construction = 18,
    Selling = 19,
    Repair = 20,
    Rescue = 21,
    Missile = 22,
    Harmless = 23,
    Open = 24,
    Patrol = 25,
    ParadropApproach = 26,
    ParadropOverfly = 27,
    Wait = 28,
    AttackMove = 29,
    SpyplaneApproach = 30,
    SpyplaneOverfly = 31,
}

/** The rules section name of each mission, verbatim from off_816CAC. */
export const MISSION_INI_NAMES: readonly string[] = [
    "Sleep",
    "Attack",
    "Move",
    "QMove",
    "Retreat",
    "Guard",
    "Sticky",
    "Enter",
    "Capture",
    "Eaten",
    "Harvest",
    "Area Guard",
    "Return",
    "Stop",
    "Ambush",
    "Hunt",
    "Unload",
    "Sabotage",
    "Construction",
    "Selling",
    "Repair",
    "Rescue",
    "Missile",
    "Harmless",
    "Open",
    "Patrol",
    "Paradrop Approach",
    "Paradrop Overfly",
    "Wait",
    "Attack Move",
    "Spyplane Approach",
    "Spyplane Overfly",
];

/**
 * Retail MissionClass::FindIndex 0x5B3910 (c:362455-362473; ReSource names it
 * `LookupWaypointName`): the index of the name that `_strcmpi` finds equal to
 * `text` in off_816CAC, or -1. The walk ends at the address of the string
 * "Spyplane Overfly", which lies directly after the table's 32nd entry
 * (asm:1764169-1764203), so all 32 names are compared. `_strcmpi` lowers
 * ASCII letters only and compares whole strings: a padded name is no match.
 * No text at all (a line that ends before the field: `strtok` gives null)
 * is -1 as well (c:362460-362461).
 */
export function findMission(text: string | undefined): Mission | -1 {
    if (text === undefined) {
        return -1;
    }
    const wanted = asciiLower(text);
    return MISSION_INI_NAMES.findIndex((name) => asciiLower(name) === wanted);
}
