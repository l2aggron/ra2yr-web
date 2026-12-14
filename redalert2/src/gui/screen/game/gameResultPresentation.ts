import { GameResultType } from '@/gui/screen/game/component/GameResultPopup';

export interface GameResultPresentationInput {
    isCampaign: boolean;
    isVictory: boolean;
    isObserver: boolean;
}

export interface GameResultPresentation {
    /** The grfxtxt.shp frame of the result popup. */
    frame: GameResultType;
    /** The EVA line played with the popup; none for an observer. */
    eva?: string;
}

/**
 * The result frame and EVA line at the flag (SPEC-HSCN-66, SPEC-END-11).
 * Retail Flag_To_Win 0x4FC9E0: in a campaign TXT_SCENARIO_WON with argument 0 and
 * EVA_MissionAccomplished (c:213719-213724), else TXT_VICTORIOUS with argument 2 and
 * EVA_YouAreVictorious (c:213709-213715). Flag_To_Lose 0x4FCBD0: in a campaign TXT_SCENARIO_LOST
 * with argument 1 and EVA_MissionFailed (c:213836-213841), else TXT_LOST with argument 3 and no
 * EVA line for an observer (c:213825-213832). The arguments 0..3 are read as the GameResultType
 * frames by their order (planner's reading, not traced in the code). An observer gets the defeat
 * frame and no line, as before this change.
 * Port fork: Scenario::ClearScreen (c:213721), which retail runs before the campaign win text,
 * is not carried over.
 */
export function gameResultPresentation({ isCampaign, isVictory, isObserver }: GameResultPresentationInput): GameResultPresentation {
    const victory = isVictory && !isObserver;
    if (isCampaign) {
        return {
            frame: victory ? GameResultType.SpVictory : GameResultType.SpDefeat,
            eva: isObserver ? undefined : (victory ? 'EVA_MissionAccomplished' : 'EVA_MissionFailed'),
        };
    }
    return {
        frame: victory ? GameResultType.MpVictory : GameResultType.MpDefeat,
        eva: isObserver ? undefined : (victory ? 'EVA_YouAreVictorious' : 'EVA_YouHaveLost'),
    };
}
