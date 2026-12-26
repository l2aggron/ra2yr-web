import { expect, test } from 'bun:test';
import * as menus from '@/gui/screen/game/GameMenu';
import { QuitConfirmScreen } from '@/gui/screen/game/gameMenu/QuitConfirmScreen';
import { MainMenuRoute } from '@/gui/screen/mainMenu/MainMenuRoute';
import { MainMenuScreenType } from '@/gui/screen/ScreenType';
import type { MissionEntry } from '@/game/gameopts/CampaignGameOpts';

const campaign = { scenario: 'fixture.map', difficulty: 2 as const, carryOver: { globals: [3, 49] } };

function dialog(mission: boolean, single: boolean, leave = false, observer = false) {
    const gameOpts = { campaign: mission ? campaign : undefined, gameSpeed: 5 };
    const menu = new menus.GameMenu(new Map(), { gameOpts }, { isObserver: observer }, {}, undefined, single);
    const screen = new QuitConfirmScreen({ get: key => key, has: () => leave });
    let buttons: { label: string; onClick(): void }[] = [];
    screen.setController({ setSidebarButtons: (list: typeof buttons) => buttons = list, showSidebarButtons() {} });
    (menu as any).controller = { goToScreen: (_: number, params: any) => screen.onEnter(params), close() {} };
    menu.open();
    return { menu, buttons, labels: buttons.map(button => button.label) };
}

test('AC-1 campaign quit returns home and plays termination', () => {
    expect(menus.quitRoute(true, false)).toEqual({
        kind: 'menu', route: new MainMenuRoute(MainMenuScreenType.Home, undefined), playTermination: true,
    });
});

test('AC-2 skirmish returns to its launcher', () => {
    const route = new MainMenuRoute(MainMenuScreenType.Home, { launcher: true });
    expect(menus.quitRoute(true, false, route)).toEqual({ kind: 'menu', route, playTermination: true });
});

test('AC-3 network quit scores even for a silent observer', () => {
    expect(menus.quitRoute(false, false).kind).toBe('score');
    expect(menus.quitRoute(false, true)).toEqual({ kind: 'score', playTermination: false });
});

test('AC-4 AC-6 AC-7 Restart dispatches the original entry without termination', () => {
    const { menu, buttons, labels } = dialog(true, true);
    expect(labels).toEqual(['GUI:Quit', 'GUI:Restart', 'GUI:ResumeMission']);
    let entry: MissionEntry | undefined;
    menu.onRestart.subscribe(value => entry = value);
    buttons[1].onClick();
    expect(entry).toEqual({ ...campaign, speed: 5 });
    expect(menus.quitRoute(true, false, undefined, entry)).toEqual({ kind: 'restart', entry, playTermination: false });
});

test('AC-6 the menu stays shut while the game is being left', () => {
    const menu = new menus.GameMenu(new Map(), { gameOpts: { campaign } }, { isObserver: false }, {}, undefined, true);
    let opened = 0;
    (menu as any).controller = { goToScreen: () => opened++ };
    menu.blocked = () => true;
    menu.open();
    expect(opened).toBe(0);
    menu.blocked = undefined;
    menu.open();
    expect(opened).toBe(1);
});

test('AC-5 skirmish and observers omit Restart, network keeps Observe', () => {
    expect(dialog(false, true, true).labels).toEqual(['GUI:Leave', 'GUI:ResumeMission']);
    expect(dialog(false, false).labels).toEqual(['GUI:Quit', 'GUI:Observe', 'GUI:ResumeMission']);
    expect(dialog(true, true, false, true).labels).toEqual(['GUI:Quit', 'GUI:ResumeMission']);
});
