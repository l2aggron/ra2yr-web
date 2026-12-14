/**
 * The parts of retail's event raise that do not belong to one trigger walk (triggerWalk.ts): where a
 * tag attaches (its list), which event kinds answer only the raise of their own kind, which kinds the
 * fired mask latches, and the order in which the logic loop raises the logic tags
 * (SPEC-TRIG-8..13, -91..97). Addresses are gamemd.exe 1.001; `c:` and `asm:` are lines of
 * kflow/sources/gamemd-decompile/RA2YR_ReSource/decompile-results/gamemd.exe.c and gamemd.exe.asm.
 */

/**
 * The attach flags of a tag: the OR over the events and the actions of every trigger of its chain
 * (TriggerType 0x7271E0 c:665441-665466, TagType 0x6E61F0 asm:1281013-1281035). At scenario start a
 * tag with bit 4 joins the map list, with bit 0x10 the logic list, with bit 8 the list of its house
 * (c:535506-535558).
 */
export const ATTACH_CELL = 1;
export const ATTACH_OBJECT = 2;
export const ATTACH_MAP = 4;
export const ATTACH_HOUSE = 8;
export const ATTACH_LOGIC = 0x10;

/** The event table 0x71F680 (asm:1375086-1375160), one kind list per flag. */
const EVENT_ATTACH: ReadonlyArray<readonly [number, ReadonlySet<number>]> = [
    [ATTACH_CELL, new Set([0, 1, 4, 8, 24, 25, 26, 31, 53, 54, 59])],
    [ATTACH_OBJECT, new Set([0, 1, 2, 4, 6, 7, 8, 29, 33, 34, 35, 38, 39, 40, 41, 42, 43, 44, 48, 49])],
    [ATTACH_MAP, new Set([8, 24])],
    [ATTACH_HOUSE, new Set([3, 5, 8, 9, 10, 11, 12, 15, 16, 17, 18, 19, 20, 21, 22, 30, 32, 52, 55, 56, 57, 58])],
    [ATTACH_LOGIC, new Set([8, 13, 14, 23, 27, 28, 36, 37, 45, 46, 47, 50, 51, 60, 61])],
];

/** The attach flags of one event kind (0x71F680). */
export function eventAttach(kind: number): number {
    let flags = 0;
    for (const [flag, kinds] of EVENT_ATTACH) {
        if (kinds.has(kind)) {
            flags |= flag;
        }
    }
    return flags;
}

/** The action kinds that attach to an object, the only flag an action gives (0x6E3EE0 asm:1276432-1276450). */
const OBJECT_ACTIONS: ReadonlySet<number> = new Set([14, 32, 60, 61, 62, 91, 111]);

/** The attach flags of one action kind (0x6E3EE0). */
export function actionAttach(kind: number): number {
    return OBJECT_ACTIONS.has(kind) ? ATTACH_OBJECT : 0;
}

/**
 * The event kinds that hold only in a raise of their own kind: HasOccured 0x71E940 returns false for
 * them when the raised kind differs (c:657504-657543). Kinds 19-22 stand in that switch too, but the
 * test before it leaves them out (c:657504). Every other kind is tested in a raise of any kind.
 */
export const RAISED_KIND_ONLY: ReadonlySet<number> = new Set([
    1, 2, 3, 4, 6, 7, 18, 23, 24, 25, 26, 29, 31, 33, 34, 35, 38, 39, 40, 41, 42, 43, 44, 48, 49, 50, 53, 54, 59,
]);

/**
 * The event kinds whose mask bit RegisterEvent sets when they hold while the persistent flag is set
 * (0x7264C0 c:664632-664633): StateA 0x71F950 (c:658145-658190) and StateB 0x71F9C0 (c:658194-658212).
 * StateA lists 1-4, 6, 7, 18-26, 29, 31, 33-35, 38-44, 48-50, 53, 54, 59; StateB takes out 1, 6, 31, 44, 59.
 */
export const LATCH_KINDS: ReadonlySet<number> = new Set([
    2, 3, 4, 7, 18, 19, 20, 21, 22, 23, 24, 25, 26, 29, 33, 34, 35, 38, 39, 40, 41, 42, 43, 48, 49, 50, 53, 54,
]);

/**
 * The gates of the logic loop, each read again at the tag it guards (0x55AFB0 reloads the Scenario
 * pointer after every raise group, c:291298, c:291309, c:291318).
 */
export interface LogicGates {
    /** Scenario+0x34BE: a crate was picked up (c:103908). */
    crate(): boolean;
    /** Scenario+0x34AA: a global or a local took a new value (c:538958, c:539077). */
    variable(): boolean;
    /** Scenario+0x34AB: the ambient light stepped (c:291501). */
    light(): boolean;
    /** The mission timer runs and has no time left (c:291319-291332). */
    missionTimer(): boolean;
}

/**
 * The tag loop of 0x55AFB0 (c:291289-291341): each logic tag, from index 0, gets the raises 50 (crate
 * gate), 27, 28, 36, 37 (variable gate), 45, 46 (light gate), 13, 51 (no gate) and 14 (mission-timer
 * gate), in that order. A raise that returns true ends the kinds of that tag (`goto LABEL_22`) and the
 * loop goes on to the next tag. What retail does after the loop (the timer stop c:291343-291364, the
 * flag clear c:291366-291369) is the caller's.
 */
export function runLogicLoop<T>(tags: readonly T[], gates: LogicGates, raise: (tag: T, kind: number) => boolean): void {
    for (let index = 0; index < tags.length; index++) {
        const tag = tags[index];
        if (gates.crate() && raise(tag, 50)) {
            continue;
        }
        if (gates.variable() && (raise(tag, 27) || raise(tag, 28) || raise(tag, 36) || raise(tag, 37))) {
            continue;
        }
        if ((gates.light() && (raise(tag, 45) || raise(tag, 46))) || raise(tag, 13) || raise(tag, 51)) {
            continue;
        }
        if (gates.missionTimer()) {
            raise(tag, 14);
        }
    }
}
