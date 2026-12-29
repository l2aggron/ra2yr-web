import { expect, test, mock, spyOn } from 'bun:test';
import { EngineType } from '@/engine/EngineType';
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
            const setItem = mock((_key: string, _value: string) => {});
            const replaceState = mock((_data: unknown, _title: string, _url: string) => {});
            const reload = mock(() => {});
            Object.defineProperty(globalThis, 'window', { configurable: true, value: {
                location: { search, href: 'https://test/?shell=1&edition=yr#/menu', reload },
                localStorage: { setItem }, history: { replaceState },
            } });
            const screen = new HomeScreen(strings, {} as any, '');
            const menu = sidebar();
            screen.setController(menu as any);
            screen.onEnter();
            expect(menu.buttons.map(b => b.label)[0]).toBe('Solo');
            const other = menu.buttons.find(b => b.tooltip === 'Switch to ' + b.label);
            other.onClick();
            expect(setItem.mock.calls).toEqual([['_r_edition', other.label === 'Red Alert 2' ? 'ra2' : 'yr']]);
            expect(replaceState).toHaveBeenCalledWith(null, '', 'https://test/?shell=1');
            expect(reload).toHaveBeenCalledTimes(1);
            expect(menu.buttons.some(b => b.label === 'Mods')).toBe(false);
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

async function campaign(prefs = new Map<string, string>(), edition = EngineType.YurisRevenge) {
    const { CampaignSelectScreen } = await import('@/gui/screen/mainMenu/main/CampaignSelectScreen');
    const menu = sidebar();
    const createGame = mock((..._args: any[]) => {});
    const alert = mock(() => {});
    const play = mock((_sound: string) => {});
    const frames = [mock(() => {}), mock(() => {}), mock(() => {})];
    let view: any;
    let sprites: any[] = [];
    let controls: any;
    const renderer = { render(tree: any) {
        const children = tree.props.children;
        const html = children.at(-1);
        sprites = children.slice(0, -1).map((node: any) => node.props);
        children.slice(1, -1).forEach((node: any, i: number) => node.ref({ setFrame: frames[i] }));
        view = html.props.props;
        controls = html.props.component(view).props.children;
        return [{}];
    }};
    const battles = new IniFile('[Battles]\n1=ALL1\n2=SOV1\n3=TUT1\n[TUT1]\nScenario=trn01t.map\n[ALL1]\nScenario=a.map\n[SOV1]\nScenario=b.map');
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
    const { Engine } = await import('@/engine/Engine');
    const engine = spyOn(Engine, 'getActiveEngine').mockReturnValue(edition);
    try { screen.onEnter(); } finally { engine.mockRestore(); }
    const emblem = (index: number) => controls[0][index].props.children[0].props;
    const slider = () => controls[2].props.children[0].props;
    return { sprites, controls, emblem, slider, speed: () => controls[3].props.children[0].props, advance, screen, menu, createGame, alert, play, frames, battles, view: () => view };
}

test('AC-12 classic sprites, hit boxes, tutorial and sliders', async () => {
    const c = await campaign(undefined, EngineType.RedAlert2);
    expect(c.sprites.map(s => s.image)).toEqual(['fsbkgdlg.shp', 'fsalg.shp', 'fsbclg.shp', 'fsslg.shp']);
    expect(c.sprites.every(s => s.palette === 'fsscrn.pal')).toBe(true);
    for (const [i, id, left, top, width, height] of [
        [0, 'ALL1', 30, 26, 570, 135], [1, 'TUT1', 82, 187, 468, 108], [2, 'SOV1', 98, 298, 444, 149],
    ] as const) {
        expect(c.emblem(i)['data-campaign']).toBe(id);
        expect(c.emblem(i).style).toMatchObject({ left, top, width, height });
        expect(c.sprites[i + 1]).toMatchObject({ x: left, y: top });
        expect(c.controls[0][i].props.children[1]).toBeFalsy();
    }
    expect(c.controls[2].props.style).toMatchObject({ left: 60, top: 490, width: 210 });
    expect(c.controls[3].props.style).toMatchObject({ left: 360, top: 490, width: 210 });
    c.emblem(1).onPointerEnter();
    c.advance(500);
    expect(c.play.mock.calls[0][0]).toBe('BootCampSelect');
    c.emblem(1).onClick();
    expect(c.createGame.mock.calls[0][4].campaign.scenario).toBe('TRN01T.MAP');
});

test('AC-13 expansion layout retains separate palettes, captions and sliders', async () => {
    const c = await campaign();
    expect(c.sprites.map(s => s.palette)).toEqual(['fsbkgdlg.pal', 'fsalg.pal', 'fsslg.pal']);
    expect(c.controls[0].map((f: any) => f.props.children[1].props.style.top)).toEqual([200, 494]);
    expect(c.controls.slice(2).map((f: any) => [f.props.style.left, f.props.style.top])).toEqual([[206, 228], [206, 289]]);
});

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
