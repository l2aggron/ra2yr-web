// yr-port row 1.5 win-lose, AC-13..AC-15: the result frame and EVA line at the flag.
// Retail Flag_To_Win 0x4FC9E0: in a campaign TXT_SCENARIO_WON with argument 0 and
// EVA_MissionAccomplished (c:213719-213724); outside a campaign TXT_VICTORIOUS with argument 2 and
// EVA_YouAreVictorious (c:213709-213715). Flag_To_Lose 0x4FCBD0: in a campaign TXT_SCENARIO_LOST with
// argument 1 and EVA_MissionFailed (c:213836-213841); outside, TXT_LOST with argument 3 and no EVA
// line for an observer (c:213825-213832). The arguments 0..3 are the GameResultType frames of
// grfxtxt.shp. Spec: kflow/specs/houses-scenario.md SPEC-HSCN-66, kflow/specs/game-end.md SPEC-END-11.
import { describe, expect, test } from 'bun:test';
import { GameResultType } from '@/gui/screen/game/component/GameResultPopup';
import { gameResultPresentation } from '@/gui/screen/game/gameResultPresentation';
import { ShpFile } from '@/data/ShpFile';
import { loadHeadlessEngine, locateGameRes } from '@/test/support/headlessGame';

describe('a campaign presents the single-player frames and the mission lines', () => {
    test('AC-13 a campaign win: SpVictory with EVA_MissionAccomplished', () => {
        expect(gameResultPresentation({ isCampaign: true, isVictory: true, isObserver: false }))
            .toEqual({ frame: GameResultType.SpVictory, eva: 'EVA_MissionAccomplished' });
    });

    test('AC-14 a campaign loss: SpDefeat with EVA_MissionFailed', () => {
        expect(gameResultPresentation({ isCampaign: true, isVictory: false, isObserver: false }))
            .toEqual({ frame: GameResultType.SpDefeat, eva: 'EVA_MissionFailed' });
    });
});

describe('AC-15 outside a campaign the presentation stays as before', () => {
    test('AC-15 a win: MpVictory with EVA_YouAreVictorious', () => {
        expect(gameResultPresentation({ isCampaign: false, isVictory: true, isObserver: false }))
            .toEqual({ frame: GameResultType.MpVictory, eva: 'EVA_YouAreVictorious' });
    });

    test('AC-15 a loss: MpDefeat with EVA_YouHaveLost', () => {
        expect(gameResultPresentation({ isCampaign: false, isVictory: false, isObserver: false }))
            .toEqual({ frame: GameResultType.MpDefeat, eva: 'EVA_YouHaveLost' });
    });

    for (const isVictory of [true, false]) {
        test(`AC-15 an observer (isVictory ${isVictory}): MpDefeat and no EVA line`, () => {
            const p = gameResultPresentation({ isCampaign: false, isVictory, isObserver: true });
            expect(p.frame).toBe(GameResultType.MpDefeat);
            expect(p.eva).toBeUndefined();
        });
    }
});

// The popup draws GameResultType as the frame index of grfxtxt.shp (GameResultPopup.ts), so the
// retail file needs at least the four frames 0..3 the enum names. Which picture each frame holds
// is not asserted here (SPEC-HSCN-66).
const gameRes = locateGameRes();
describe.skipIf(!gameRes.dir)('grfxtxt.shp holds a frame for every GameResultType', () => {
    test('AC-13..AC-15 the retail grfxtxt.shp has at least 4 frames', async () => {
        const engine = await loadHeadlessEngine(gameRes.dir!);
        const shp = new ShpFile(engine.vfs.openFile('grfxtxt.shp'));
        expect(shp.numImages).toBeGreaterThanOrEqual(GameResultType.MpDefeat + 1);
    }, 300_000);
});
