import { expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { readCampaigns } from '@/game/campaign/CampaignList';
import { nextScenario } from '@/game/campaign/MissionProgression';
import { MapBasic } from '@/data/map/MapBasic';
import { campaignOutcome, finishCampaign } from '@/game/campaign/CampaignOutcome';
import { createCampaignGameOpts, parseMissionEntry, startMission } from '@/game/gameopts/CampaignGameOpts';

test('fixture AC-2 merges ids regardless of case and applies defaults', () => {
    const ini = new IniFile('[Battles]\n1=A\n2=B\n3=a\n[A]\nScenario=start.map\n[B]\nFinalMovie=LAST\nDebugOnly=yes');
    const list = readCampaigns(ini);
    expect(list.map(entry => entry.id)).toEqual(['A', 'B']);
    expect(list[0]).toMatchObject({ scenario: 'START.MAP', cd: -1, finalMovie: -1, debugOnly: false });
    expect(list[1]).toMatchObject({ finalMovie: 'LAST', debugOnly: true });
});

test('fixture AC-4..6 matches case, takes the first link and stops at a gap', () => {
    const ini = new IniFile('[GDI]\n1=A\n2=B\n4=C\n[A]\nScenario=a.map\n3=C\n2=B\n[B]\nScenario=b.map\n[C]\nScenario=c.map\n1=A');
    expect(nextScenario(ini, 'GDI', 'A.MAP')).toBe('c.map');
    expect(nextScenario(ini, 'GDI', 'B.MAP')).toBe('B.MAP');
    expect(nextScenario(ini, 'GDI', 'c.map')).toBe('c.map');
    expect(nextScenario(ini, 'Nod', 'a.map')).toBe('a.map');
    for (let i = 3; i <= 100; i++) ini.getSection('GDI')!.set(String(i), 'B');
    ini.getSection('GDI')!.set('101', 'C');
    expect(nextScenario(ini, 'GDI', 'c.map')).toBe('c.map');
});

test('fixture AC-7..10 score and terminal flags', () => {
    const basic = new MapBasic();
    expect(campaignOutcome(true, basic, 'b')).toEqual({ kind: 'next', scenario: 'b', showScore: true });
    basic.oneTimeOnly = true;
    expect(campaignOutcome(true, basic, 'b')).toEqual({ kind: 'menu', showScore: true });
    expect(campaignOutcome(false, basic, 'b')).toEqual({ kind: 'askReplay', showScore: false });
    basic.oneTimeOnly = false;
    basic.endOfGame = true;
    expect(campaignOutcome(true, basic, 'b').kind).toBe('menu');
    basic.endOfGame = false;
    basic.skipMapSelect = basic.skipScore = true;
    basic.nextScenario = 'direct';
    expect(campaignOutcome(true, basic, 'b')).toEqual({ kind: 'next', scenario: 'direct', showScore: false });
});

function fixture(answer = false, basic = new MapBasic()) {
    const opts = createCampaignGameOpts('a.map', 4, 2);
    const campaign = { ...opts.campaign!, campaignId: 'A', carryOver: { globals: [3] } };
    opts.campaign = campaign;
    const actions: unknown[] = [];
    let proceed: (() => void) | undefined;
    const ui = {
        score: (callback?: () => void) => { actions.push('score'); proceed = callback; },
        askReplay: async () => { actions.push('ask'); return answer; },
        menu: () => { actions.push('menu'); },
        start: (entry: unknown) => { actions.push(entry); },
    };
    const finish = (won: boolean) => finishCampaign(opts, won, basic, () => 'b.map',
        id => [0, 49, 50].includes(Number(id)), ui);
    return { opts, campaign, actions, finish, proceed: () => proceed?.() };
}

test('fixture AC-8,14 Continue carries the winning globals and settings', async () => {
    const f = fixture();
    expect(await f.finish(true)).toBe(true);
    expect(f.actions).toEqual(['score']);
    f.proceed();
    expect(f.actions[1]).toEqual({ ...f.campaign, scenario: 'b.map', speed: 4, carryOver: { globals: [0, 49] } });
});

test('fixture AC-9 a final win has no next mission, SkipScore acts at once', async () => {
    for (const [flags, expected] of [
        [{ endOfGame: true }, ['score', 'menu']],
        [{ endOfGame: true, skipScore: true }, ['menu']],
        [{ oneTimeOnly: true }, ['score', 'menu']],
    ] as const) {
        const f = fixture(false, Object.assign(new MapBasic(), flags));
        await f.finish(true);
        f.proceed();
        expect(f.actions).toEqual([...expected]);
    }
    const f = fixture(false, Object.assign(new MapBasic(), { skipScore: true }));
    await f.finish(true);
    expect(f.actions).toEqual([expect.objectContaining({ scenario: 'b.map' })]);
});

test('fixture AC-10..12,15 yes reuses incoming globals and settings', async () => {
    const f = fixture(true);
    await f.finish(false);
    expect(f.actions).toEqual(['ask', { ...f.campaign, speed: 4 }]);
});

test('fixture AC-13 no returns home', async () => {
    const f = fixture();
    await f.finish(false);
    expect(f.actions).toEqual(['ask', 'menu']);
});

test('fixture AC-16 non-campaign results bypass campaign actions', async () => {
    const f = fixture();
    delete f.opts.campaign;
    expect(await f.finish(true)).toBe(false);
    expect(await f.finish(false)).toBe(false);
    expect(f.actions).toEqual([]);
});

const battles = () => new IniFile('[Battles]\n1=ALL1\n2=SOV1\n[ALL1]\nScenario=all01umd.map\n[SOV1]\nScenario=sov01umd.map');

test('fixture AC-17 campaign start passes the first map and settings to createGame', () => {
    const entry = parseMissionEntry('?campaign=sov1&speed=3&difficulty=hard', battles);
    expect(entry).toEqual({ campaignId: 'SOV1', scenario: 'SOV01UMD.MAP', speed: 3, difficulty: 2 });
    expect(parseMissionEntry('?campaign=ALL1', battles)?.scenario).toBe('ALL01UMD.MAP');
    let options;
    startMission({ createGame: (_id, _time, _server, _name, opts) => { options = opts; } }, entry!);
    expect(options).toMatchObject({ mapName: 'SOV01UMD.MAP', gameSpeed: 3,
        campaign: { campaignId: 'SOV1', scenario: 'SOV01UMD.MAP', difficulty: 2 } });
});

test('fixture AC-17 unknown campaigns and unsafe missions reach the refusal handler', () => {
    expect(() => parseMissionEntry('?campaign=missing', battles)).toThrow('missing');
    expect(() => parseMissionEntry('?mission=../x.map&campaign=ALL1', battles)).toThrow('?mission=');
});
