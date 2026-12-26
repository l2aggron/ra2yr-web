import { expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { SoundKey } from '@/engine/sound/SoundKey';
import { SideType } from '@/game/SideType';
import { readRanking, missionScore, MissionTimer, scoreArt, animation } from '@/gui/screen/mainMenu/score/MissionScore';
import { MainMenuScreenType } from '@/gui/screen/ScreenType';
import { MissionScoreScreen } from '@/gui/screen/mainMenu/score/MissionScoreScreen';

const fixture = new IniFile(`[Ranking]
ParTimeEasy=01:02:03
ParTimeMedium=00:20:00
ParTimeHard=00:00:01
UnderParTitle=A
UnderParMessage=thanks
OverParTitle=B
OverParMessage=late`);
const score = (ms: number, difficulty = 2) => missionScore(readRanking(fixture), difficulty, ms, [
    { isInPlayerControl: true, getMissionKills: () => 2 },
    { isInPlayerControl: false, getMissionKills: () => 7 },
    { isInPlayerControl: true, getMissionKills: () => 3 },
]);

test('fixture AC-2 missing keys default separately', () => {
    expect(readRanking(new IniFile())).toEqual({
        par: [60, 60, 60], under: { title: 'GUI:NoUnderParTitle', message: 'GUI:NoUnderParMessage' },
        over: { title: 'GUI:NoOverParTitle', message: 'GUI:NoOverParMessage' },
    });
    expect(readRanking(new IniFile('[Ranking]\nOverParTitle=X')).over).toEqual({ title: 'X', message: 'GUI:NoOverParMessage' });
});
test('fixture AC-3 difficulty selects par', () => {
    expect([0, 1, 2].map(d => score(0, d).parTime)).toEqual(['01:02:03', '00:20:00', '00:00:01']);
});
test('fixture AC-4 retail ticks and uncapped hours', () => {
    expect([959, 960, 360001 * 960].map(ms => score(ms).yourTime)).toEqual(['00:00:00', '00:00:01', '100:00:01']);
});
test('fixture AC-5 menu, briefing and chrono screen pause and the win freezes time', () => {
    let now = 100;
    const timer = new MissionTimer(() => now);
    now += 500;
    timer.pause('menu');
    now += 3000;
    timer.resume('menu');
    now += 460;
    // The menu opens and closes while the chrono screen holds the game.
    timer.pause('chrono');
    now += 1000;
    timer.pause('menu');
    now += 1000;
    timer.resume('menu');
    now += 1000;
    expect(timer.elapsed()).toBe(960);
    timer.resume('chrono');
    now += 40;
    timer.stop();
    now += 2000;
    timer.pause('menu');
    timer.resume('menu');
    now += 500;
    expect(timer.elapsed()).toBe(1000);
});
test('fixture AC-6 below and equal including fractions', () => {
    for (const ms of [0, 960, 1919]) expect(score(ms)).toMatchObject({ title: 'A', message: 'thanks' });
});
test('fixture AC-7 one second over', () => {
    expect(score(1920)).toMatchObject({ title: 'B', message: 'late' });
});
test('fixture AC-8 all controlled houses', () => {
    expect(score(0).kills).toBe(5);
});
test('fixture AC-11 side art', () => {
    expect([SideType.GDI, SideType.Nod, SideType.Yuri].map(scoreArt)).toEqual([
        ['ascrbkmd.shp', 'ascore.pal', 'ascramd.shp'],
        ['sscrbkmd.shp', 'sscore.pal', 'sscramd.shp'],
        ['sycrbkmd.shp', 'yscore.pal', 'sycramd.shp'],
    ]);
});
test('fixture AC-12 emblem and typing share a clock', () => {
    expect([0, 99, 100, 4399, 4400, 5899, 5900].map(t => animation(t).frame)).toEqual([0, 0, 1, 43, 29, 43, 29]);
    expect(animation(15)).toEqual({ frame: 0, letters: 0, message: 3 });
    expect(animation(30)).toEqual({ frame: 0, letters: 1, message: 6 });
});
test('fixture AC-13,14 resize retains values, elapsed time and Continue', async () => {
    let now = 100, continued = 0;
    let tree: any, buttons: any;
    const routes: MainMenuScreenType[] = [];
    const screen = new MissionScoreScreen({ get: (key: string) => key }, { render: (node: any) => [node] },
        undefined, () => now, () => () => {});
    screen.setController({
        goToScreen(route: MainMenuScreenType) { routes.push(route); },
        toggleMainVideo() {}, setSidebarButtons(b: any) { buttons = b; }, showSidebarButtons() {},
        hideSidebarButtons() {}, setMainComponent(node: any) { tree = node; },
    });
    await screen.onEnter({ score: score(960), side: SideType.GDI, onContinue: () => continued++ });
    await screen.onLeave();
    now += 4500;
    await screen.onEnter();
    const [, emblem, view] = tree.props.children;
    expect(emblem.props.frame).toBe(30);
    expect(view.props.props.lines.map((line: any) => line.text)).toEqual([
        'A', 'thanks', 'GUI:HeadsTaken', '5', 'GUI:ParTime', 'GUI:YourTime', '00:00:01', '00:00:01',
    ]);
    expect(buttons).toHaveLength(1);
    buttons[0].onClick();
    expect(continued).toBe(1);
    expect(routes).toEqual([]);
    await screen.onLeave();
    // The last mission of a campaign has no next mission.
    await screen.onEnter({ score: score(960), side: SideType.GDI });
    buttons[0].onClick();
    expect(routes).toEqual([MainMenuScreenType.Home]);
    await screen.onLeave();
});
test('fixture AC-12,14 the clock drives emblem and text, and leaving stops sound and timer', async () => {
    let now = 0, tick = () => {}, cancelled = 0, stopped = 0, loops = 0, typed = 0;
    const frames: number[] = [];
    let lines: any[] = [], button: any;
    const screen = new MissionScoreScreen({ get: (key: string) => key }, { render: (node: any) => {
        const [, emblem, view] = node.props.children;
        emblem.ref.current = { setFrame: (frame: number) => frames.push(frame) };
        view.props.innerRef({ applyOptions: (fn: any) => { const o: any = {}; fn(o); lines = o.lines; } });
        return [node];
    } }, { play: (key: any) => {
        if (key === SoundKey.MessageCharTyped) typed++;
        else loops++;
        return { stop: () => stopped++ };
    } } as any, () => now, update => { tick = update; return () => cancelled++; });
    screen.setController({
        toggleMainVideo() {}, setSidebarButtons([b]: any) { button = b; }, showSidebarButtons() {},
        hideSidebarButtons() {}, setMainComponent() {}, goToScreen() {},
    } as any);
    await screen.onEnter({ score: score(960), side: SideType.GDI });
    now = 105;
    tick();
    expect(frames).toEqual([1]);
    expect(lines.find(line => line.id === 'heads').text).toBe('GUI');
    expect(typed).toBe(1);
    button.onClick();
    await screen.onLeave();
    // A resize during the slide-out leaves and enters again.
    await screen.onEnter();
    expect([loops, stopped, cancelled]).toEqual([1, 1, 1]);
});

test('fixture campaign result opens Load without advancing the campaign', async () => {
    let buttons: any[], route: MainMenuScreenType | undefined, continued = false;
    const screen = new MissionScoreScreen({ get: (key: string) => key }, { render: (node: any) => [node] },
        undefined, () => 0, () => () => {});
    screen.setController({
        goToScreen(target: MainMenuScreenType) { route = target; },
        toggleMainVideo() {}, setSidebarButtons(b: any[]) { buttons = b; }, showSidebarButtons() {},
        hideSidebarButtons() {}, setMainComponent() {},
    });
    await screen.onEnter({ score: score(960), side: SideType.GDI, allowLoad: true, onContinue: () => continued = true });
    buttons!.find(b => b.label === 'GUI:LoadGame').onClick();
    expect(route).toBe(MainMenuScreenType.LoadGame);
    expect(continued).toBeFalse();
    await screen.onLeave();
});
