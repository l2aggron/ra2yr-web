import type { MapBasic } from '@/data/map/MapBasic';
import type { MissionEntry } from '../gameopts/CampaignGameOpts';
import type { CampaignOpts, GameOpts } from '../gameopts/GameOpts';

export function replayEntry(campaign: CampaignOpts, speed: number): MissionEntry {
    return { ...campaign, speed };
}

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
    play?(name: string): Promise<void>;
    score(onContinue?: () => void): void;
    askReplay(): Promise<boolean>;
    menu(): void;
    start(entry: MissionEntry): void;
}

export async function finishCampaign(opts: GameOpts, won: boolean, basic: MapBasic,
    next: () => string, getGlobal: (id: string) => boolean, actions: CampaignActions): Promise<boolean> {
    const campaign = opts.campaign;
    if (!campaign) return false;

    const movie = won ? basic.win : basic.lose;
    if (movie) await actions.play?.(movie);
    const result = campaignOutcome(won, basic, won && !basic.skipMapSelect ? next() : campaign.scenario);
    const entry = replayEntry(campaign, opts.gameSpeed);
    if (result.kind === 'askReplay') {
        if (await actions.askReplay()) actions.start(entry);
        else actions.menu();
        return true;
    }

    let advance = () => actions.menu();
    if (result.kind === 'next') {
        // Snapshot before leaving GameScreen disposes the triggers.
        const globals: number[] = [];
        for (let id = 0; id < 50; id++) {
            if (getGlobal(String(id))) globals.push(id);
        }
        // ceiling: all 14 YR maps have [Basic] CarryOverMoney=0. Apply the
        // multiplier and CarryOverCap here for maps that transfer credits.
        advance = () => actions.start({ ...entry, scenario: result.scenario, carryOver: { globals } });
    }
    // ceiling: FinalMovie is empty in both YR campaigns. Credits remain absent.
    const onContinue = async () => {
        if (basic.postScore) await actions.play?.(basic.postScore);
        if (basic.preMapSelect) await actions.play?.(basic.preMapSelect);
        advance();
    };
    if (result.showScore) actions.score(onContinue);
    else await onContinue();
    return true;
}
