import { expect, test, spyOn } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { Strings } from '@/data/Strings';
import { Engine } from '@/engine/Engine';
import { readCampaigns } from '@/game/campaign/CampaignList';
import * as mission from '@/game/campaign/MissionInfo';
import { GameMenu } from '@/gui/screen/game/GameMenu';
import { ScreenType } from '@/gui/screen/game/gameMenu/ScreenType';
import * as briefing from '@/gui/screen/game/gameMenu/BriefingScreen';
import * as loading from '@/gui/screen/game/loadingScreen/CampaignLoadingScreenApi';
import { LoadingScreenApiFactory, LoadingScreenType } from '@/gui/screen/game/loadingScreen/LoadingScreenApiFactory';

const ini = new IniFile('[A.MAP]\nBriefing=B\nLSLoadMessage=M\nLSLoadBriefing=L\nLS800BriefLocX=20\nLS800BriefLocY=20\nLS800BkgdName=A.SHP\nLS800BkgdPal=A.PAL\n[EMPTY.MAP]\n');
const strings = new Strings({ B: 'Orders', M: 'Title', L: 'One \n Two', 'Brief:Error': 'Missing',
    'GUI:Briefing': 'Briefing', 'GUI:Return': 'Return', 'STT:BriefingButtonReturn': 'Back',
    'STT:BriefingLabelContent': 'Orders help' });

test('AC-6 AC-7 campaign CD selects the load colour', () => {
    const list = readCampaigns(new IniFile('[Battles]\n1=ALL1\n2=SOV1\n[ALL1]\nCD=2\n[SOV1]\nCD=2'));
    expect(list.map(c => mission.missionLoadColor(c))).toEqual(['SovietLoad', 'SovietLoad']);
    expect(mission.missionLoadColor({ cd: 0 })).toBe('AlliedLoad');
    expect(mission.missionLoadColor()).toBe('AlliedLoad');
});

function view() {
    const info = mission.readMissionInfo(ini, 'a.map')!;
    const screen = new loading.CampaignLoadingScreen({
        info, strings, color: '#abc', viewport: { x: 0, y: 0 }, progressSrc: 'bar',
    });
    const nodes = screen.defineChildren().props.children;
    const html = nodes[3].props;
    html.innerRef({ applyOptions: (fn: Function) => fn(html.props) });
    return { screen, nodes, render: () => html.component(html.props).props };
}

test('AC-3 AC-4 AC-5 sprites and multiline objectives move together', () => {
    const { screen, nodes, render } = view();
    const positions: number[][] = [];
    expect(nodes.slice(0, 3).map((node: any) => {
        node.ref({ setPosition: (...point: number[]) => positions.push(point) });
        const { image, palette, x, y } = node.props;
        return [image, palette, x, y];
    })).toEqual([['ttlbr800.shp', 'ldscrn.pal', 0, 0], ['a.shp', 'a.pal', 0, 40],
        ['spldbrl.shp', 'spldbr.pal', 0, 560]]);
    const [title, text] = render().children;
    expect(title.props).toMatchObject({ children: 'Title', style: { left: 10, top: 10 } });
    expect(text.props).toMatchObject({ children: 'One \n Two', style: { left: 20, top: 60, width: 400 } });
    screen.updateViewport({ x: 13, y: 17 });
    expect(positions).toEqual([[13, 17], [13, 57], [13, 577]]);
    expect(render().style).toMatchObject({ left: 13, top: 17, color: '#abc' });
});

test('AC-8 clip the left part even when completion follows immediately', () => {
    const { screen, render } = view();
    for (const percent of [0, 50, 100]) {
        screen.onLoadProgress(percent);
        expect(render().children[2].props.style).toMatchObject({ left: 169, top: 567, width: 456 * percent / 100 });
    }
});

test('AC-9 absent section, empty name or missing file leaves a blank screen', async () => {
    const read = spyOn(Engine, 'getIni').mockReturnValue(ini);
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    const old = Engine.vfs;
    try {
        Engine.vfs = { fileExists: () => false } as any;
        for (const scenario of ['missing.map', 'empty.map', 'a.map']) {
            const api = new loading.CampaignLoadingScreenApi({ scenario, difficulty: 1 }, {} as any, strings, {} as any, {} as any);
            await api.start();
            api.dispose();
        }
        expect(warn).toHaveBeenCalledTimes(1);
    } finally {
        Engine.vfs = old;
        read.mockRestore();
        warn.mockRestore();
    }
});

function menuFixture(campaign: boolean, replay = false, solo = true) {
    const menu = new GameMenu(new Map(), { gameOpts: { gameSpeed: 4, campaign: campaign ? { scenario: 'a.map' } : undefined } },
        replay ? undefined : {}, undefined, undefined, solo);
    let click!: () => void;
    menu.init({ onOptButtonClick: { subscribe() {} }, onDiploButtonClick: { subscribe(fn: () => void) { click = fn; } } });
    const calls: any[] = [];
    (menu as any).controller = { goToScreen: (...args: any[]) => calls.push(args), getCurrentScreen: () => calls[calls.length - 1], close() {} };
    return { menu, click, calls };
}

test('AC-10 AC-11 briefing button, Return and missing key', () => {
    const { menu, click, calls } = menuFixture(true);
    const events: string[] = [];
    menu.onOpen.subscribe(() => events.push('open'));
    menu.onCancel.subscribe(() => events.push('cancel'));
    click();
    expect(calls[0][0]).toBe(ScreenType.Briefing);
    const read = spyOn(Engine, 'getIni').mockReturnValue(ini);
    try {
        let buttons: any[], content: any;
        const screen = new briefing.BriefingScreen(strings, { render: node => [node.props.component(node.props.props)] });
        screen.setController({ setSidebarButtons(b: any[]) { buttons = b; }, showSidebarButtons() {},
            toggleContentAreaVisibility() {}, setMainComponent(c: any) { content = c; } });
        screen.onEnter(calls[0][1]);
        expect(content.props.children[1].props.children).toBe('Orders');
        expect(buttons!).toMatchObject([{ label: 'Return', tooltip: 'Back', isBottom: true }]);
        buttons![0].onClick();
        expect(events).toEqual(['open', 'cancel']);
        screen.onEnter({ ...calls[0][1], scenario: 'empty.map' });
        expect(content.props.children[1].props.children).toBe('Missing');
        read.mockReturnValue(new IniFile('[A.MAP]\nBriefing=NoSuchLabel'));
        screen.onEnter(calls[0][1]);
        expect(content.props.children[1].props.children).toBe('Missing');
    } finally {
        read.mockRestore();
    }
});

test('AC-14 campaign tooltip', () => {
    expect(mission.diploTooltip(true)).toBe('Tip:BriefingButton');
    expect(mission.diploTooltip(false)).toBe('Tip:DiplomacyButton');
});

test('AC-15 campaign scoreboard key is silent', () => {
    const { menu, calls } = menuFixture(true);
    menu.openDiplo();
    expect(calls).toHaveLength(0);
});

test('AC-16 skirmish, LAN and replay retain diplomacy and loading APIs', () => {
    const factory = new LoadingScreenApiFactory({} as any, strings, {} as any, {} as any, {} as any, {} as any);
    for (const [type, name] of [[LoadingScreenType.SinglePlayer, 'Sp'], [LoadingScreenType.Lan, 'Lan'],
        [LoadingScreenType.Replay, 'Replay']] as const) {
        const { menu, click, calls } = menuFixture(type === LoadingScreenType.Replay, type === LoadingScreenType.Replay);
        click();
        menu.openDiplo();
        expect(calls.map(c => c[0])).toEqual([ScreenType.Diplo, ScreenType.Diplo]);
        expect(factory.create(type, {} as any).constructor.name).toBe(name + 'LoadingScreenApi');
    }
});

test('campaign speed AC-4..5 only a live solo campaign receives a speed control', () => {
    for (const [campaign, replay, solo] of [[true, false, true], [false, false, true],
        [false, false, false], [true, true, true], [true, false, false]]) {
        const { menu, calls } = menuFixture(campaign, replay, solo);
        let chosen = 4;
        menu.onSpeedChange = value => { chosen = value; };
        menu.open();
        const speed = calls[0][1].gameSpeed;
        if (campaign && !replay && solo) {
            expect(speed.value).toBe(4);
            speed.onChange(0);
            expect(chosen).toBe(0);
        } else expect(speed).toBeUndefined();
    }
});
