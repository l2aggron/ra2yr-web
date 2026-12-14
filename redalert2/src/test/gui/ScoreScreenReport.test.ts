import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { ScoreScreen } from '@/gui/screen/mainMenu/score/ScoreScreen';

// Task lan-score-report (8.4d). A LAN game has no WOL service, so the score
// screen must not ask one for a game report.

const strings = { get: (k: string) => k };

function makeScreen(wolService?: any) {
    const applied: any[] = [];
    const scoreTable = { applyOptions: (fn: any) => { const o: any = {}; fn(o); applied.push(o); } };
    const jsxRenderer = {
        render: (el: any) => {
            // Hand the HtmlView's innerRef the fake table, as the real view does on mount.
            const view = el.children?.[1] ?? el.props?.children?.[1];
            view?.props?.innerRef?.(scoreTable);
            return [{}];
        },
    };
    const screen: any = new ScoreScreen(strings, jsxRenderer, wolService as any);
    screen.controller = {
        toggleMainVideo: () => {},
        setSidebarButtons: () => {},
        showSidebarButtons: () => {},
        setMainComponent: () => {},
        hideSidebarButtons: async () => {},
    };
    return { screen: screen as ScoreScreen, applied };
}

const params = (game: any = { id: 'g1' }): any => ({
    game,
    localPlayer: {},
    singlePlayer: false,
    tournament: false,
    returnTo: { screenType: 0, params: {} },
});

describe('ScoreScreen game report', () => {
    afterEach(() => { (console.error as any).mockRestore?.(); });

    test('AC-1: no WOL service, multiplayer: no report request and no console.error', async () => {
        const err = spyOn(console, 'error').mockImplementation(() => {});
        const { screen } = makeScreen(undefined);
        await screen.onEnter(params());
        await new Promise((r) => setTimeout(r, 50));
        expect(err).not.toHaveBeenCalled();
        await screen.onLeave();
    });

    test('AC-2: with a service, the report is polled until it is the game\'s, then applied', async () => {
        let calls = 0;
        const wol = {
            getLastGameReport: () => {
                calls++;
                if (calls === 1) return undefined;
                if (calls === 2) return { gameId: 'other' };
                return { gameId: 'g1', tag: 'mine' };
            },
        };
        const { screen, applied } = makeScreen(wol);
        await screen.onEnter(params());
        const t0 = Date.now();
        while (applied.length === 0 && Date.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 50));
        expect(calls).toBe(3);
        expect(applied).toHaveLength(1);
        expect(applied[0].gameReport.tag).toBe('mine');
        await screen.onLeave();
    });
});
