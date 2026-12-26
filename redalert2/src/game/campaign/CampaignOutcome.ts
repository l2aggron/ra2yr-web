import type { MapBasic } from '@/data/map/MapBasic';
import type { MissionEntry } from '../gameopts/CampaignGameOpts';
import type { GameOpts } from '../gameopts/GameOpts';

type Outcome =
    | { kind: 'next'; scenario: string; showScore: boolean }
    | { kind: 'menu'; showScore: boolean }
    | { kind: 'askReplay'; showScore: false };

export function campaignOutcome(won: boolean, basic: MapBasic, next: string): Outcome {
    if (!won) return { kind: 'askReplay', showScore: false };
    const showScore = !basic.skipScore;
    if (basic.oneTimeOnly || basic.endOfGame) return { kind: 'menu', showScore };
    return { kind: 'next', scenario: basic.skipMapSelect ? basic.nextScenario : next, showScore };
}

interface CampaignActions {
    score(onContinue?: () => void): void;
    askReplay(): Promise<boolean>;
    menu(): void;
    start(entry: MissionEntry): void;
}

export async function finishCampaign(opts: GameOpts, won: boolean, basic: MapBasic,
    next: () => string, getGlobal: (id: string) => boolean, actions: CampaignActions): Promise<boolean> {
    const campaign = opts.campaign;
    if (!campaign) return false;

    // ceiling: play Win or Lose here when row 2.3 adds movies.
    const result = campaignOutcome(won, basic, won && !basic.skipMapSelect ? next() : campaign.scenario);
    const entry = { ...campaign, speed: opts.gameSpeed };
    if (result.kind === 'askReplay') {
        if (await actions.askReplay()) actions.start(entry);
        else actions.menu();
        return true;
    }

    let onContinue: (() => void) | undefined;
    if (result.kind === 'next') {
        // Snapshot before leaving GameScreen disposes the triggers.
        const globals: number[] = [];
        for (let id = 0; id < 50; id++) {
            if (getGlobal(String(id))) globals.push(id);
        }
        // ceiling: all 14 YR maps have [Basic] CarryOverMoney=0. Apply the
        // multiplier and CarryOverCap here for maps that transfer credits.
        onContinue = () => actions.start({ ...entry, scenario: result.scenario, carryOver: { globals } });
    }
    // ceiling: row 2.4 replaces the shared score. Row 2.3 adds PostScore,
    // PreMapSelect and FinalMovie before the final credits and menu.
    if (result.showScore) actions.score(onContinue);
    else if (onContinue) onContinue();
    else actions.menu();
    return true;
}
