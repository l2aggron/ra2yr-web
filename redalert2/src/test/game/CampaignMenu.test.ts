import { expect, test, mock } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { Strings } from '@/data/Strings';
import { MainMenuScreenType as Menu } from '@/gui/screen/ScreenType';

const strings = new Strings({ 'GUI:SinglePlayer': 'Solo', 'GUI:Back': 'Back',
    'GUI:NewCampaign': 'k-campaign', 'GUI:LoadSavedGame': 'k-load', 'GUI:Skirmish': 'k-skirmish', 'GUI:MainMenu': 'k-main',
    TXT_FAST: 'Quick', TXT_EASY: 'k-easy', TXT_NORMAL: 'k-normal', TXT_HARD: 'k-hard' });
function sidebar() {
    return {
        buttons: [] as any[], goToScreen: mock(() => {}), showSidebarButtons() {}, toggleMainVideo() {},
        showVersion() {}, setMainComponent() {}, hideSidebarButtons() {},
        setSidebarButtons(buttons: any[]) { this.buttons = buttons; },
    };
}

test('fixture AC-1 AC-2 first button and slots in both shells', async () => {
    const { HomeScreen } = await import('@/gui/screen/mainMenu/main/HomeScreen');
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
    try {
        for (const search of ['', '?shell']) {
            Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { search } } });
            const screen = new HomeScreen(strings, {} as any, '');
            const menu = sidebar();
            screen.setController(menu as any);
            screen.onEnter();
            expect(menu.buttons.map(b => b.label)[0]).toBe('Solo');
            expect(menu.buttons.length).toBeLessThanOrEqual(9);
            expect(menu.buttons.some(b => ['Skirmish', 'Load Game'].includes(b.label))).toBe(false);
            menu.buttons[0].onClick();
            expect(menu.goToScreen).toHaveBeenCalledWith(Menu.SinglePlayer);
        }
    } finally {
        if (previous) Object.defineProperty(globalThis, 'window', previous);
        else Reflect.deleteProperty(globalThis, 'window');
    }
});

test('fixture AC-3 AC-4 single player routes in order', async () => {
    const { SinglePlayerScreen } = await import('@/gui/screen/mainMenu/main/SinglePlayerScreen');
    const screen = new SinglePlayerScreen(strings);
    const menu = sidebar();
    screen.setController(menu);
    screen.onEnter();
    expect(menu.buttons.map(b => b.label)).toEqual(['k-campaign', 'k-load', 'k-skirmish', 'k-main']);
    expect(menu.buttons[3].isBottom).toBe(true);
    for (const button of menu.buttons) button.onClick();
    expect(menu.goToScreen.mock.calls).toEqual([[Menu.CampaignSelect, undefined], [Menu.LoadGame, {}],
        [Menu.Skirmish, undefined], [Menu.Home, undefined]]);
});

test('fixture AC-15 lobby and load Back', async () => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
    if (!previous) Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { search: '' } } });
    try {
        const { SkirmishScreen } = await import('@/gui/screen/mainMenu/lobby/SkirmishScreen');
        const { LoadGameScreen } = await import('@/gui/screen/mainMenu/loadGame/LoadGameScreen');
        const lobby = sidebar();
        Object.assign(Object.create(SkirmishScreen.prototype), { controller: lobby, strings }).refreshSidebarButtons();
        lobby.buttons.find(b => b.label === 'Back').onClick();
        expect(lobby.goToScreen).toHaveBeenCalledWith(Menu.SinglePlayer);

        const controller = sidebar();
        const screen = new LoadGameScreen({}, strings, { render: () => [{}] }, { alert: async () => {} }, { loadList: async () => [] });
        screen.setController(controller);
        await screen.onEnter();
        controller.buttons.find(b => b.label === 'Back').onClick();
        expect(controller.goToScreen).toHaveBeenCalledWith(Menu.SinglePlayer);
        await screen.onLeave();
    } finally {
        if (!previous) Reflect.deleteProperty(globalThis, 'window');
    }
});

async function campaign(prefs = new Map<string, string>()) {
    const { CampaignSelectScreen } = await import('@/gui/screen/mainMenu/main/CampaignSelectScreen');
    const menu = sidebar();
    const createGame = mock((..._args: any[]) => {});
    const alert = mock(() => {});
    const play = mock(() => {});
    const frames = [mock(() => {}), mock(() => {})];
    let view: any;
    let controls: any;
    const renderer = { render(tree: any) {
        const [, ally, soviet, html] = tree.props.children;
        ally.ref({ setFrame: frames[0] });
        soviet.ref({ setFrame: frames[1] });
        view = html.props.props;
        controls = html.props.component(view).props.children;
        return [{}];
    }};
    const battles = new IniFile('[Battles]\n1=ALL1\n2=SOV1\n[ALL1]\nScenario=a.map\n[SOV1]\nScenario=b.map');
    let tick: (() => void) | undefined;
    let elapsed = 0;
    let period = 0;
    const advance = (ms: number) => {
        elapsed += ms;
        while (tick && elapsed >= period) {
            elapsed -= period;
            tick();
        }
    };
    const screen = new CampaignSelectScreen(strings, renderer as any, { createGame } as any,
        { getItem: (key: string) => prefs.get(key), setItem: (key: string, v: string) => { prefs.set(key, v); return true; } },
        { alert } as any, { play } as any, () => battles, (callback, ms) => {
            tick = callback;
            period = ms;
            elapsed = 0;
            return () => { tick = undefined; };
        });
    screen.setController(menu);
    screen.onEnter();
    const emblem = (index: number) => controls[0][index].props.children[0].props;
    const slider = () => controls[2].props.children[0].props;
    return { emblem, slider, speed: () => controls[3].props.children[0].props, advance, screen, menu, createGame, alert, play, frames, battles, view: () => view };
}

test('fixture AC-5 AC-6 AC-7 AC-8 both emblems use the selected difficulty at the default speed', async () => {
    for (const [id, scenario, difficulty] of [['ALL1', 'A.MAP', 2], ['SOV1', 'B.MAP', 0]] as const) {
        const c = await campaign();
        c.slider().onChange({ target: { valueAsNumber: difficulty } });
        c.emblem(id === 'ALL1' ? 0 : 1).onClick();
        expect(c.createGame.mock.calls[0][4]).toMatchObject({ gameSpeed: 4, campaign: { campaignId: id, scenario, difficulty } });
    }
});

test('fixture missing entry alerts without starting', async () => {
    const c = await campaign();
    c.battles.getSection('Battles')!.set('1', 'SOV1');
    c.view().onSelect('ALL1');
    expect(c.alert).toHaveBeenCalledTimes(1);
    expect(c.createGame).not.toHaveBeenCalled();
});

test('fixture missing scenario cannot start a game', async () => {
    const c = await campaign();
    c.battles.getSection('ALL1')!.set('Scenario', '');
    c.view().onSelect('ALL1');
    expect(c.createGame).not.toHaveBeenCalled();
    expect(c.alert).toHaveBeenCalledTimes(1);
});

test('fixture AC-13 leaving removes the emblems before the slide-out ends', async () => {
    const c = await campaign();
    const order: string[] = [];
    c.menu.setMainComponent = () => { order.push('component'); };
    c.menu.hideSidebarButtons = () => { order.push('sidebar'); };
    c.emblem(0).onPointerEnter();
    await c.screen.onLeave();
    expect(order).toEqual(['component', 'sidebar']);
    c.screen.onEnter();
    c.emblem(1).onPointerEnter();
    c.advance(100);
    expect(c.frames[1]).toHaveBeenLastCalledWith(1);
});

test('fixture AC-9 AC-10 AC-14 labels, saved slider and Back', async () => {
    const c = await campaign();
    expect(c.slider().value).toBe(1);
    expect([0, 1, 2].map(c.slider().getLabel)).toEqual(['k-easy', 'k-normal', 'k-hard']);
    c.slider().onChange({ target: { valueAsNumber: 2 } });
    c.menu.buttons.find(b => b.label === 'Back').onClick();
    expect(c.menu.goToScreen).toHaveBeenCalledWith(Menu.SinglePlayer);
    await c.screen.onLeave();
    c.screen.onEnter();
    expect(c.slider().value).toBe(2);
});

test('fixture AC-11 AC-12 AC-13 advance the menu clock, loop, cancel and reset', async () => {
    const c = await campaign();
    for (const [index, sound] of [[0, 'AlliedCampaignSelect'], [1, 'SovietCampaignSelect']] as const) {
        c.emblem(index).onPointerEnter();
        c.advance(99);
        expect(c.frames[index]).not.toHaveBeenCalledWith(1);
        c.advance(1);
        expect(c.frames[index]).toHaveBeenLastCalledWith(1);
        c.advance(399);
        expect(c.frames[index]).toHaveBeenLastCalledWith(4);
        expect(c.play).toHaveBeenCalledTimes(index);
        c.emblem(index).onPointerLeave();
        c.advance(500);
        expect(c.frames[index]).toHaveBeenLastCalledWith(0);
        expect(c.play).toHaveBeenCalledTimes(index);
        c.emblem(index).onPointerEnter();
        c.advance(500);
        expect(c.frames[index]).toHaveBeenLastCalledWith(0);
        c.advance(600);
        expect(c.frames[index]).toHaveBeenLastCalledWith(1);
        expect(c.play).toHaveBeenCalledTimes(index + 1);
        expect(c.play).toHaveBeenLastCalledWith(sound, expect.anything());
        c.emblem(index).onPointerLeave();
    }
});

test('campaign speed AC-1..3 names, strict preference and launch', async () => {
    const key = '_r_campSpeed';
    for (const bad of ['', ' ', ' 1', '01', '1.0', '2\n', '-1', '7', 'x']) {
        const c = await campaign(new Map([[key, bad]]));
        c.emblem(0).onClick();
        expect(c.createGame.mock.calls[0][4].gameSpeed).toBe(4);
    }
    const prefs = new Map<string, string>();
    const c = await campaign(prefs);
    expect(c.speed()).toMatchObject({ min: 0, max: 6, step: 1, value: 4, 'aria-label': 'Game Speed' });
    expect([0, 1, 2, 3, 4, 5, 6].map(c.speed().getLabel)).toEqual([
        'Slowest', 'Slower', 'Slow', 'Medium', 'Quick (classic)', 'Faster', 'Fastest',
    ]);
    for (const position of [6, 0]) {
        c.speed().onChange({ target: { valueAsNumber: position } });
        expect(prefs.get(key)).toBe(String(position));
        const fresh = await campaign(prefs);
        expect(fresh.speed().value).toBe(position);
        fresh.emblem(1).onClick();
        expect(fresh.createGame.mock.calls[0][4].gameSpeed).toBe(position);
    }
});
