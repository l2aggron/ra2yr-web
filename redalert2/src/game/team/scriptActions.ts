import type { Team } from "@/game/team/Team";
import type { ScriptLine } from "@/game/team/TeamTypes";

/**
 * The action table of the script stepper: the switch of TeamClass::Update 0x6E9140
 * (c:617728-618193) on the action id of the current line (yr-port 1.6c, SPEC-TEAM-29).
 * Spec: kflow/specs/teams-scripts.md SPEC-TEAM-29..33. `c:N` is a line of
 * kflow/sources/gamemd-decompile/RA2YR_ReSource/decompile-results/gamemd.exe.c.
 *
 * Retail calls 22 out-of-line handlers as (&line, first): ids 0, 1, 3, 8, 9, 10, 11, 14, 15, 16, 42,
 * 46, 47, 48, 51, 53, 54, 55, 56, 57, 58 and 59. Row 1.6d plugs them into their slots here. The
 * other ids are inline in the switch; this table holds 5, 6 and 49. Row 1.6e adds 7, 12, 23, 38, 39
 * and 40; row 3.3 the rest.
 * The default case (2, an id above 64, the -1 of the cursor -1) returns without setting +0x80
 * (c:618192-618193). A slot with no handler does the same: the line never completes. Stalling is
 * the safe reading; skipping a line could reach a `49` early.
 * This module imports Team as a type only, so Team.ts can import the table without a cycle.
 */

/** A handler: the team, its current line and first-call (on for a new line and for the +0x81 restart). */
export type ScriptAction = (team: Team, line: ScriptLine, firstCall: boolean) => void;

/** The ids 0..64 of the switch. */
export const SCRIPT_ACTION_COUNT = 65;

/**
 * Action 5, Guard Area (c:617746-617756, SPEC-TEAM-33). On the first call the guard timer starts:
 * +0x58 = the current frame, +0x60 = 15 x the argument (an int32 imul). Then the regroup form runs on
 * every call, its result ignored, and the line completes in the same call once the timer has no time
 * left. So `5,10` completes at the update where `tick - start = 150`, and an argument of 0 or less
 * completes on the first call.
 */
function guardArea(team: Team, line: ScriptLine, firstCall: boolean): void {
    if (firstCall) {
        team.guardTimer = { start: team.game.currentTick, left: Math.imul(15, line.argument) };
    }
    team.regroup();
    if (team.guardTimeLeft() === 0) {
        team.stepCompleted = true;
    }
}

/**
 * Action 6, Jump To Line # (c:617757-617760, 0x6915A0; SPEC-TEAM-31): the cursor becomes
 * `argument - 2` and the line completes, so the next update runs line `argument - 1` (1-based
 * argument). The end-of-script test is unsigned, so `6,0` (or any jump past the end) deletes the team
 * at the next update.
 */
function jumpToLine(team: Team, line: ScriptLine): void {
    team.cursor = (line.argument - 2) | 0;
    team.stepCompleted = true;
}

/**
 * Action 49, Register Success (c:618068-618071, SPEC-TEAM-32): the line completes and +0x84 goes on.
 * The only reader of +0x84 is the destructor's AITrigger success (row 3.4).
 */
function registerSuccess(team: Team): void {
    team.stepCompleted = true;
    team.isSuccess = true;
}

/** The 65 slots, by action id; an empty slot never completes its line. */
export const scriptActions: readonly (ScriptAction | undefined)[] = Object.freeze(
    Array.from({ length: SCRIPT_ACTION_COUNT }, (_, id): ScriptAction | undefined => {
        switch (id) {
            case 5:
                return guardArea;
            case 6:
                return jumpToLine;
            case 49:
                return registerSuccess;
            default:
                return undefined;
        }
    }),
);
