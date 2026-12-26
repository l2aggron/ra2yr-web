import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { TriggerExecutorFactory } from '@/game/trigger/TriggerExecutorFactory';
import { ScreenActionExecutor } from '@/game/trigger/executor/ScreenActionExecutor';
import { EventType } from '@/game/event/EventType';
import { Mixer } from '@/engine/sound/Mixer';
import { ChannelType as C } from '@/engine/sound/ChannelType';
import { SoundKey } from '@/engine/sound/SoundKey';
import { ChronoScreenEffect } from '@/gui/screen/game/ChronoScreenEffect';
import { RadarTransmission } from '@/gui/screen/game/RadarTransmission';
import { actionMovies, MovieHold } from '@/gui/screen/game/MoviePlayer';
import { SoloPlayTurnManager } from '@/network/gamestate/SoloPlayTurnManager';
import { IniFile } from '@/data/IniFile';
import { SideType } from '@/game/SideType';
import { EvaSpecs } from '@/engine/sound/EvaSpecs';
import { Eva } from '@/engine/sound/Eva';

for (const type of [100, 117]) test('radar AC-1,2 event ' + type, () => {
    const events: unknown[] = [];
    const action = new TriggerExecutorFactory().create({ type, params: [0, '3'] }, {});
    if (!(action instanceof ScreenActionExecutor)) throw Error('Missing radar executor');
    action.execute({ events: { dispatch: (event: unknown) => events.push(event) } });
    expect(events).toEqual([{ type: EventType.TriggerRadarMovie, index: 3, pausesGame: type === 117 }]);
});

test('radar AC-22,23 factors compose independently of mute and settings', () => {
    const m = new Mixer();
    m.setVolume(C.Effect, 0.8);
    const saved = m.serialize();
    m.setFactor(C.Effect, 0.5, 'a');
    m.setFactor(C.Effect, 0.5, 'b');
    expect(m.gain(C.Effect)).toBe(0.2);
    m.setMuted(C.Effect, true);
    m.setFactor(C.Effect, 1, 'a');
    expect(m.gain(C.Effect)).toBe(0);
    m.setMuted(C.Effect, false);
    expect(m.gain(C.Effect)).toBe(0.4);
    expect(m.serialize()).toBe(saved);
});

const line = 'EVA_IncomingTransmission';
function rig(open = false, music = false) {
    const log: string[] = [];
    let clock = 0, speaking = false;
    let frame!: (time: number) => void;
    const names = ['A', 'B', line];
    const specs = new EvaSpecs(SideType.Nod).readIni(new IniFile('[DialogList]\n' +
        names.map((n, i) => i + '=' + n).join('\n') + '\n' + names.map(n => '[' + n + ']\nRussian=' + n.toLowerCase()).join('\n')));
    const eva = new Eva(specs as any, {
        getWavFile: (name: string) => ({ name }),
        audioSystem: { playWavFile: () => {
            speaking = true;
            return { isPlaying: () => speaking, stop: () => { speaking = false; } };
        } },
    } as any, { onFrame: { subscribe: (f: typeof frame) => { frame = f; } } } as any, () => clock);
    eva.init();
    const mixer = new Mixer();
    mixer.setVolume(C.Voice, 0.6);
    mixer.setVolume(C.Master, 0.5);
    const chrono = new ChronoScreenEffect({ eva, mixer, sound: { play: () => undefined }, pauseGame() {}, resumeGame() {} });
    const turns = new SoloPlayTurnManager({}, {}, { dequeueAll: () => [] });
    const hold = new MovieHold({ turns, eva, chrono, menuOpen: () => false });
    const state = { open, music };
    const clips: { position: number; ended: boolean; failed: boolean; ready: boolean }[] = [];
    const radar = new RadarTransmission({
        eva, mixer, hold, available: () => state.open,
        audio: { musicPlaying: () => state.music, pauseMusic: () => log.push('pause'), resumeMusic: () => log.push('resume') },
        loop: key => { log.push(key === SoundKey.MovieOn ? 'on' : 'off'); return { stop: () => log.push('stop') }; },
        warn: name => log.push('missing ' + name),
        load(name) {
            const clip = { position: 0, ended: false, failed: name === 'missing', ready: true,
                play: (volume: number) => log.push(name + ' ' + volume), pause: () => log.push('held'),
                dispose: () => log.push('dispose ' + name) };
            clips.push(clip);
            return clip;
        },
    });
    function at(t: number) {
        clock = t;
        chrono.update(t, radar.announcing);
        frame(t);
        radar.update(t);
    }
    function begin(pause = false) {
        radar.enqueue('first', pause);
        at(0);
        at(1000);
        speaking = false;
        at(1100);
        at(1601);
    }
    return { at, begin, radar, log, eva, mixer, turns, hold, state, clips, endVoice: () => { speaking = false; } };
}

test('radar AC-4,5,6,16 waiting line cleared, current finishes, chrono cannot drain mute through the gap', () => {
    const r = rig();
    r.eva.play('A');
    r.at(1000);
    r.eva.play('B', 1);
    r.radar.enqueue('first', false);
    r.at(1010);
    expect(r.eva.isIdle('B')).toBe(true);
    expect(r.eva.isIdle(line)).toBe(false);
    r.radar.enqueue('second', false);
    r.at(1020);
    r.eva.play('B', 1);
    expect(r.eva.isIdle('B')).toBe(true);
    expect(r.eva.playedSounds).toEqual(['a']);
    r.endVoice();
    r.at(1100);
    r.at(1601);
    r.endVoice();
    r.at(1700);
    r.at(2199);
    expect(r.radar.phase).toBe('eva');
    r.at(2201);
    expect(r.radar.phase).toBe('opening');
    expect(r.eva.playedSounds).toEqual(['a', line.toLowerCase()]);
});

for (const open of [true, false]) test('radar AC-7..16,21,22,24 cover and queue open=' + open, () => {
    const r = rig(open);
    r.begin();
    const first = open ? 25 : 0;
    for (let i = first; i < 32; i++) {
        r.at(1601 + (i - first) * 64 + 63);
        expect(r.radar.frame).toBe(i);
    }
    const t = 1601 + (32 - first) * 64;
    r.at(t);
    expect(r.turns.moviePlaying).toBe(false);
    expect(r.log).toEqual(['pause', 'on', 'stop', 'first 0.3']);
    expect(r.mixer.gain(C.Effect)).toBe(0.5);
    r.state.open = !open;
    r.radar.enqueue('second', false);
    r.at(t + 1);
    expect(r.radar.phase).toBe('movie');
    r.clips[0].ended = true;
    r.at(t + 2);
    expect(r.radar.frame).toBe(25);
    r.at(t + 450);
    expect(r.log.slice(-4)).toEqual(['dispose first', 'on', 'stop', 'second 0.3']);
    expect(r.eva.playedSounds).toEqual([line.toLowerCase()]);
    r.clips[1].failed = true;
    r.at(t + 451);
    expect(r.log.slice(-3)).toEqual(['dispose second', 'resume', 'off']);
    expect(r.mixer.gain(C.Effect)).toBe(1);
    for (let i = 0; i < (open ? 32 : 7); i++) {
        r.at(t + 451 + i * 64);
        expect(r.radar.frame).toBe(open ? 32 - i : 25 + i);
    }
    r.at(t + 451 + (open ? 32 : 7) * 64);
    expect(r.radar.phase).toBe('idle');
    expect(r.radar.minimapVisible).toBe(!open);
    expect(r.log.at(-1)).toBe('stop');
});

for (const [phase, time] of Object.entries({ eva: 1000, fade: 2101, opening: 2601, movie: 3049, static: 3050, closing: 3051 })) {
    test('radar AC-27,28 dispose ' + phase, () => {
        const r = rig(true, true);
        if (phase === 'eva') {
            r.radar.enqueue('first', false);
            r.at(0);
            r.at(time);
            expect(r.radar.phase).toBe('eva');
            r.radar.dispose();
            expect((r.eva as any).muteCount).toBe(0);
            expect(r.eva.isIdle(line)).toBe(true);
            expect(r.log).toEqual(['dispose first']);
            return;
        }
        r.begin(true);
        r.at(2101);
        expect(r.mixer.gain(C.Music)).toBe(0.5);
        if (time >= 2601) r.at(2601);
        if (time >= 3049) r.at(3049);
        if (phase === 'static') r.radar.enqueue('next', false);
        if (time > 3049) r.clips[0].ended = true;
        r.at(time);
        expect(r.radar.phase).toBe(phase);
        r.radar.dispose();
        r.radar.dispose();
        expect([(r.eva as any).muteCount, (r.eva as any).pauseCount]).toEqual([0, 0]);
        expect(r.turns.moviePlaying).toBe(false);
        expect(r.mixer.gain(C.Music)).toBe(1);
        expect(r.mixer.gain(C.Effect)).toBe(1);
        expect(r.log.filter(x => x.startsWith('dispose'))).toHaveLength(r.clips.length);
    });
}

test('radar AC-29,31,32 gate and failed preload', () => {
    const r = rig();
    for (const flags of [[false,true,false,false], [true,false,false,false], [true,true,true,false], [true,true,false,true], [true,true,false,false]]) {
        const [campaign, solo, replay, resuming] = flags;
        r.radar.trigger('missing', false, { campaign, solo, replay, resuming });
    }
    r.at(1000);
    expect(r.log).toEqual(['missing missing', 'dispose missing']);
    expect(r.eva.isIdle(line)).toBe(true);
});

test('radar AC-33 action 10 holds playback without releasing 117', async () => {
    const r = rig(true);
    r.begin(true);
    expect(r.turns.moviePlaying).toBe(false);
    r.at(2049);
    expect(r.turns.moviePlaying).toBe(true);
    expect(r.mixer.gain(C.Effect)).toBe(0);
    let end!: () => void;
    actionMovies({ player: { play: () => new Promise<void>(resolve => { end = resolve; }) },
        movieAt: () => 'full', hold: r.hold, turns: r.turns, radar: r.radar })({ index: 0 });
    expect(r.log.at(-1)).toBe('held');
    end();
    await Promise.resolve();
    expect(r.log.at(-1)).toBe('first 0.3');
    expect(r.turns.moviePlaying).toBe(true);
    r.clips[0].ended = true;
    r.at(2050);
    expect(r.turns.moviePlaying).toBe(false);
});

test('radar AC-21 music pause keeps the media source and resumes once', async () => {
    const { AudioSystem } = await import('@/engine/sound/AudioSystem');
    const system = new AudioSystem(new Mixer());
    const media = {
        src: 'blob:track', currentTime: 17, paused: false, plays: 0,
        pause() { this.paused = true; },
        async play() { this.plays++; this.paused = false; },
    };
    Object.assign(system, { musicState: { source: { mediaElement: media }, playing: true }, musicUrl: media.src });
    expect(system.musicPlaying()).toBe(true);
    system.pauseMusic();
    expect(media.paused).toBe(true);
    expect(media.src).toBe('blob:track');
    system.resumeMusic();
    system.resumeMusic();
    expect(media.plays).toBe(1);
    expect(media.currentTime).toBe(17);
});

test('radar AC-25,30 hidden and menu holds preserve the video and cover clock', () => {
    const r = rig(true);
    r.begin();
    r.at(1665);
    r.radar.setHeld('hidden', true);
    r.at(6000);
    r.radar.setHeld('hidden', false);
    r.at(6200);
    expect(r.radar.frame).toBe(26);
    r.at(6584);
    const clip = r.radar.movie;
    expect(clip).toBe(r.clips[0]);
    r.radar.setHeld('menu', true);
    r.radar.setHeld('hidden', true);
    r.radar.setHeld('menu', false);
    expect(r.log.at(-1)).toBe('held');
    r.radar.setHeld('hidden', false);
    expect(r.radar.movie).toBe(clip);
    expect(r.log.slice(-2)).toEqual(['held', 'first 0.3']);
});

test('radar AC-27,30 the video keeps one texture through a pause and releases it on disposal', async () => {
    const { RadarVideo } = await import('@/gui/screen/game/RadarVideo');
    const video = { play: async () => {}, pause() {}, removeAttribute() {}, load() {} };
    const clip = Object.assign(Object.create(RadarVideo.prototype), { video, generation: 0 }) as InstanceType<typeof RadarVideo>;
    clip.play(0.3);
    const mesh = clip.mesh!;
    expect(mesh.material.map!.colorSpace).toBe('srgb');
    const released: string[] = [];
    mesh.material.map!.addEventListener('dispose', () => released.push('texture'));
    mesh.material.addEventListener('dispose', () => released.push('material'));
    mesh.geometry.addEventListener('dispose', () => released.push('geometry'));
    clip.pause();
    clip.play(0.3);
    expect(clip.mesh).toBe(mesh);
    clip.dispose();
    expect(released.sort()).toEqual(['geometry', 'material', 'texture']);
    expect(clip.mesh).toBeUndefined();
});

test('radar stalled 117 counts only unheld time since progress', () => {
    const r = rig(true);
    r.begin(true);
    r.at(2049);
    r.clips[0].position = 1;
    r.at(6049);
    r.at(7049);
    r.radar.setHeld('menu', true);
    r.at(17049);
    r.radar.setHeld('menu', false);
    r.at(18049);
    r.at(22048);
    expect(r.turns.moviePlaying).toBe(true);
    r.at(22049);
    expect(r.turns.moviePlaying).toBe(false);
    expect(r.log.slice(-4)).toEqual(['missing first', 'dispose first', 'resume', 'off']);
    expect(r.radar.phase).toBe('closing');
});

test('radar idle deadline skips to ready', () => {
    const r = rig();
    r.at(0);
    r.radar.enqueue('slow', true);
    r.clips[0].ready = false;
    r.radar.enqueue('next', false);
    r.at(10000);
    r.at(14999);
    expect(r.log).toEqual([]);
    r.at(15000);
    expect(r.log).toEqual(['missing slow', 'dispose slow']);
    expect(r.radar.phase).toBe('eva');
});

for (const next of [true, false]) test('radar static deadline with successor=' + next, () => {
    const r = rig(true);
    r.begin();
    r.at(2049);
    r.radar.enqueue('slow', true);
    r.clips[1].ready = false;
    if (next) r.radar.enqueue('next', false);
    r.clips[0].ended = true;
    r.at(2100);
    r.at(2548);
    r.at(7547);
    expect(r.log).not.toContain('missing slow');
    r.at(7548);
    expect(r.log).toContain('missing slow');
    expect(r.radar.phase).toBe(next ? 'movie' : 'closing');
    expect(r.log.at(-1)).toBe(next ? 'next 0.3' : 'off');
    expect(r.log.includes('resume')).toBe(!next);
});

test('radar error releases the movie before displaying the dialog', async () => {
    const globals = globalThis as any;
    const previousWindow = globals.window;
    globals.window ??= {};
    const previous = globals.THREE;
    globals.THREE = await import('three');
    const { GameScreen } = await import('@/gui/screen/game/GameScreen').finally(() => {
        if (!previousWindow) delete globals.window;
        if (previous === undefined) delete globals.THREE;
        else globals.THREE = previous;
    });
    const calls: string[] = [];
    const screen = Object.assign(Object.create(GameScreen.prototype), {
        radar: { dispose: () => calls.push('dispose') },
        pointer: { unlock() {} },
        errorHandler: { handle: () => calls.push('dialog') },
    });
    screen.handleError(new Error(), 'failed');
    expect(calls).toEqual(['dispose', 'dialog']);
});

test('radar rebuilt HUD restores the shared minimap', async () => {
    const { SidebarRadar } = await import('@/gui/screen/game/component/hud/SidebarRadar');
    const sidebar = Object.assign(Object.create(SidebarRadar.prototype), {
        minimapContainer: { add() {} }, props: { image: { width: 168, height: 110 } },
    });
    let visible = false;
    sidebar.setMinimap({ setVisible(value: boolean) { visible = value; }, setFitSize() {}, setZIndex() {} });
    expect(visible).toBe(true);
});

test('radar blocks minimap drag during transmission', async () => {
    const { Minimap } = await import('@/gui/screen/game/component/Minimap');
    let move!: () => void;
    const map = Object.assign(Object.create(Minimap.prototype), {
        disposables: { add() {} },
        pointerEvents: { addEventListener(_: unknown, type: string, callback: Function) {
            if (type === 'mousemove') move = () => callback({ intersection: { uv: 1 } });
        } },
    });
    map.setupListeners({});
    move();
    expect(map.queuedHoverUv).toBe(1);
    map.transmissionActive = true;
    expect(map.queuedHoverUv).toBeUndefined();
    move();
    expect(map.queuedHoverUv).toBeUndefined();
});

test('radar movie releases pressed HUD buttons before capture', async () => {
    const { WorldInteraction } = await import('@/gui/screen/game/worldInteraction/WorldInteraction');
    const calls: string[] = [];
    const world = Object.assign(Object.create(WorldInteraction.prototype), {
        enabled: true, document: { dispatchEvent: (event: Event) => calls.push(event.type) },
        capturePointer: (active: boolean) => calls.push('capture ' + active),
        teardownHandlers() {}, cancelMouseUp() {}, cancelKeyUp() {}, pointer: { setPointerType() {} },
    });
    world.setEnabled(false, 'movie');
    expect(calls).toEqual(['mouseup', 'capture true']);
});

test('radar late rejection leaves replacement music playing', async () => {
    const { AudioSystem } = await import('@/engine/sound/AudioSystem');
    const system = new AudioSystem(new Mixer());
    let reject!: () => void;
    const media = { paused: false, play: () => new Promise<void>((_, fail) => { reject = () => fail(new Error('old')); }) };
    const state = { source: { mediaElement: media }, playing: false };
    Object.assign(system, { musicState: state, musicUrl: 'blob:old' });
    const pending = (system as any).playOrResumeMusic();
    Object.assign(system, { musicUrl: 'blob:new' });
    state.playing = true;
    reject();
    await pending;
    expect(system.musicPlaying()).toBe(true);
});
