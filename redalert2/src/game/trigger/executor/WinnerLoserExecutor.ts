import { TriggerExecutor } from '@/game/trigger/TriggerExecutor';
/**
 * Trigger actions 1 (Winner) and 2 (Loser), retail 0x6DD8B0 case 1 c:609875-609880 and case 2
 * c:609881-609888. The raw action value (TAction+144, params[1]) is compared with the HouseType of
 * the local house (HouseClass_Player->Type+0xB8). Winner: equal -> Flag_To_Win (c:609887), else
 * Flag_To_Lose (LABEL_60, c:610395-610396). Loser: the other way round. There is no branch on
 * GameMode, so the actions end a skirmish too, and the value is never resolved through the action
 * house (0x6E45E0, triggerHouse.ts actionHouse): 8997, -1 and 4475+ never match.
 * SPEC-HSCN-29, SPEC-HSCN-30, SPEC-HSCN-65.
 */
export class WinnerLoserExecutor extends TriggerExecutor {
    private winnerOnEqual: boolean;
    constructor(action: any, trigger: any, winnerOnEqual: boolean) {
        super(action, trigger);
        this.winnerOnEqual = winnerOnEqual;
    }
    execute(context: any): void {
        const value = Number(this.action.params[1]);
        // A lobby observer has no country: NaN never equals the value.
        const localHouseType = Number(context.localPlayer?.country?.id);
        if ((value === localHouseType) === this.winnerOnEqual) {
            context.flagToWin();
        }
        else {
            context.flagToLose();
        }
    }
}
