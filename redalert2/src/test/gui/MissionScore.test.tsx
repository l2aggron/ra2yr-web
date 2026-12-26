import { expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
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
test('fixture AC-5 menu and briefing pause and the win freezes time', () => {
    let now = 100;
    const timer = new MissionTimer(() => now);
    now += 500;
    timer.pause();
    now += 3000;
    timer.resume();
    now += 460;
    timer.pause();
    now += 3000;
    timer.resume();
    timer.stop();
    now += 2000;
    timer.resume();
    now += 500;
    expect(timer.elapsed()).toBe(960);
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
