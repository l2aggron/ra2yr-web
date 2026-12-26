import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { MapBasic } from '@/data/map/MapBasic';
import { readMovieList, neededMovies, seedEntry, importMovies } from '@/game/campaign/Movies';
import { finishCampaign } from '@/game/campaign/CampaignOutcome';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { Mixer } from '@/engine/sound/Mixer';
import { ChannelType } from '@/engine/sound/ChannelType';
import { playWithSound, actionMovies, MovieHold } from '@/gui/screen/game/MoviePlayer';
import { ScreenActionExecutor } from '@/game/trigger/executor/ScreenActionExecutor';
import { TriggerExecutorFactory } from '@/game/trigger/TriggerExecutorFactory';
import { EventType } from '@/game/event/EventType';
import { SoloPlayTurnManager } from '@/network/gamestate/SoloPlayTurnManager';
import { MissionTimer } from '@/gui/screen/mainMenu/score/MissionScore';
import { GameMenu } from '@/gui/screen/game/GameMenu';

const list = readMovieList(new IniFile('[Movies]\n1=First\n4=Second\n5=FIRST\n8=Third\n9=Fourth\n10=Unused'));

test('fixture AC-1 order and duplicates', () => {
    expect(list.movieAt(0)).toBe('First');
    expect(list.movieAt(2)).toBe('Third');
    expect(list.hasMovie('SECOND')).toBe(true);
});

test('fixture import Basic and indexed actions', () => {
    const map = new IniFile('[Basic]\nIntro=first\nWin=<none>\n[Actions]\nx=3,10,0,1,0,0,0,0,A,100,0,2,0,0,0,0,A,117,0,3,0,0,0,0,A');
    expect(neededMovies(list, [map])).toEqual(['first', 'second', 'third', 'fourth']);
});

test('fixture import keeps archive names inside the movie folder', () => {
    const art = readMovieList(new IniFile('[Movies]\n1=../outside'));
    expect(neededMovies(art, [new IniFile('[Basic]\nIntro=../outside')])).toEqual([]);
});

test('fixture AC-5 seed', () => {
    expect(['movies', 'music'].filter(seedEntry)).toEqual(['music']);
});

test('fixture AC-4 missing tools or archive', () => {
    const warnings: string[] = [];
    for (const available of [false, true]) {
        importMovies(available, () => { throw Error('movmd03.mix'); }, message => warnings.push(message));
    }
    expect(warnings.join(' ')).toMatch(/ffmpeg.*movmd03/);
});

const basic = Object.assign(new MapBasic(), {
    intro: 'FIRST', brief: 'Second', win: 'Win', lose: 'Lose', postScore: 'Post', preMapSelect: 'Pre', endOfGame: true,
});

test('fixture AC-6,7 new mission and restart', () => {
    expect(list.before(basic, false)).toBe('FIRST');
    expect(list.before({ ...basic, intro: '<none>' }, false)).toBe('Second');
});

test('fixture AC-8 resume', () => expect(list.before(basic, true)).toBeUndefined());

for (const won of [true, false]) test('fixture AC-9,10 order won=' + won, async () => {
    const calls: string[] = [];
    let proceed: (() => void) | undefined;
    const ui = {
        play: async (name: string) => { calls.push(name); },
        score: (cb?: () => void) => { calls.push('score'); proceed = cb; },
        askReplay: async () => { calls.push('ask'); return true; },
        menu: () => calls.push('menu'),
        start: () => calls.push(list.before(basic, false)!),
    };
    await finishCampaign(createCampaignGameOpts('x.map'), won, basic, () => '', () => false, ui);
    if (won) {
        expect(calls).toEqual(['Win', 'score']);
        await proceed!();
        expect(calls).toEqual(['Win', 'score', 'Post', 'Pre', 'menu']);
    } else expect(calls).toEqual(['Lose', 'ask', 'FIRST']);
});

test('fixture AC-13,16 mute and restore after playback failure', async () => {
    const mixer = new Mixer();
    mixer.setVolume(ChannelType.Voice, 0.8);
    mixer.setVolume(ChannelType.Master, 0.5);
    const observed: unknown[] = [];
    await playWithSound(mixer, async volume => {
        observed.push(volume, mixer.isMuted(ChannelType.Master));
        throw Error('autoplay');
    }, () => observed.push('warn'));
    expect(observed).toEqual([0.4, true, 'warn']);
    expect(mixer.isMuted(ChannelType.Master)).toBe(false);
});

test('fixture AC-16 a tab switch during a movie neither unmutes the game nor leaves it muted', async () => {
    const mixer = new Mixer();
    // The tab is hidden when the movie starts and comes back while it plays.
    mixer.setMuted(ChannelType.Master, true);
    await playWithSound(mixer, async () => {
        mixer.setMuted(ChannelType.Master, false);
        expect(mixer.isMuted(ChannelType.Master)).toBe(true);
    }, () => {});
    expect(mixer.isMuted(ChannelType.Master)).toBe(false);
});

test('fixture AC-8,14 action 10 holds everything once and a resumed save plays nothing', async () => {
    const log: string[] = [];
    const ends: (() => void)[] = [];
    let resuming = true;
    const turns = new SoloPlayTurnManager({}, {}, { dequeueAll: () => [] });
    turns.isResuming = () => resuming;
    const hold = new MovieHold({
        turns, menuOpen: () => false,
        timer: { pause: () => log.push('timer-'), resume: () => log.push('timer+') },
        chrono: { setHeld: held => log.push('chrono ' + held) },
        eva: { pause: () => log.push('eva-'), resume: () => log.push('eva+') },
        input: { isEnabled: () => true, setEnabled: on => log.push('input ' + on) },
    });
    const onMovie = actionMovies({
        player: { play: name => { log.push(name); return new Promise<void>(resolve => ends.push(resolve)); } },
        movieAt: list.movieAt, turns, hold,
    });
    onMovie({ index: 0 });
    expect(log).toEqual([]);
    resuming = false;
    onMovie({ index: 99 });
    expect(log).toEqual([]);
    onMovie({ index: 0 });
    onMovie({ index: 1 });
    expect(turns.moviePlaying).toBe(true);
    ends[0]();
    await Promise.resolve();
    await Promise.resolve();
    expect(turns.moviePlaying).toBe(true);
    ends[1]();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(turns.moviePlaying).toBe(false);
    expect(log).toEqual(['timer-', 'chrono true', 'eva-', 'input false', 'First', 'Second',
        'input true', 'eva+', 'chrono false', 'timer+']);
});

test('fixture AC-15 action 10 emits the index', () => {
    const events: unknown[] = [];
    const action = new TriggerExecutorFactory().create({ type: 10, params: [0, '5'] }, {});
    if (!(action instanceof ScreenActionExecutor)) throw Error('Missing movie executor');
    action.execute({ events: { dispatch: (event: unknown) => events.push(event) } });
    expect(events).toEqual([{ type: EventType.TriggerMovie, index: 5 }]);
});

test('fixture AC-14 movie holds turns without releasing another pause', () => {
    const game = { currentTick: 0, desiredSpeed: { value: Number.EPSILON }, update() { this.currentTick++; } };
    const turns = new SoloPlayTurnManager(game, {}, { dequeueAll: () => [] });
    turns.setMoviePlaying('fullscreen', true);
    turns.doGameTurn(0);
    expect(game.currentTick).toBe(0);
    turns.setMoviePlaying('fullscreen', false);
    expect(game.desiredSpeed.value).toBe(Number.EPSILON);
    game.desiredSpeed.value = 1;
    turns.doGameTurn(1);
    expect(game.currentTick).toBe(1);
});

test('fixture AC-14 movie blocks the menu and briefing until playback ends', () => {
    const menu = new GameMenu(new Map(), { gameOpts: { campaign: {} } }, {}, {});
    let opened = 0;
    Object.assign(menu, { controller: { goToScreen: () => opened++ } });
    menu.blocked = () => true;
    menu.open();
    menu.openBriefing();
    expect(opened).toBe(0);
    menu.blocked = () => false;
    menu.openBriefing();
    expect(opened).toBe(1);
});

test('fixture AC-14 mission clock excludes movies and overlapping menu and chrono holds', () => {
    let now = 0;
    const timer = new MissionTimer(() => now);
    now = 10;
    timer.pause('movie');
    now = 30;
    expect(timer.elapsed()).toBe(10);
    timer.pause('menu');
    timer.pause('chrono');
    timer.resume('movie');
    now = 40;
    timer.resume('menu');
    now = 50;
    expect(timer.elapsed()).toBe(10);
    timer.resume('chrono');
    now = 60;
    expect(timer.elapsed()).toBe(20);
});
