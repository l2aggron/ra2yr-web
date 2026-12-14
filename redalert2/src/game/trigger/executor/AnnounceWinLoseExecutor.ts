import { TriggerExecutor } from '@/game/trigger/TriggerExecutor';
/**
 * Trigger actions 67 (Announce Win) and 68 (Announce Lose), retail 0x6DD8B0 case 0x43
 * c:610389-610391 (CheckWinCondition(HouseClass_Player, 1) = Flag_To_Win 0x4FC9E0) and case 0x44
 * c:610392-610396 (Flag_To_Lose 0x4FCBD0). The action value and the action house are never read.
 * The a2 = 1 argument skips the savour timer block (c:213654, c:213770), so Game.flagToWin and
 * flagToLose are called with armSavour false. SPEC-HSCN-31, SPEC-HSCN-68.
 */
export class AnnounceWinLoseExecutor extends TriggerExecutor {
    private win: boolean;
    constructor(action: any, trigger: any, win: boolean) {
        super(action, trigger);
        this.win = win;
    }
    execute(context: any): void {
        if (this.win) {
            context.flagToWin(false);
        }
        else {
            context.flagToLose(false);
        }
    }
}
