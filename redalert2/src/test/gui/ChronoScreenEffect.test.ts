import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { SideType } from '@/game/SideType';
import { EvaSpecs } from '@/engine/sound/EvaSpecs';
import { Eva } from '@/engine/sound/Eva';
import { ChannelType } from '@/engine/sound/ChannelType';
import { SoundKey } from '@/engine/sound/SoundKey';
import { ChronoInputLock, ChronoScreenEffect, chronoGamePause } from '@/gui/screen/game/ChronoScreenEffect';
import { SoloPlayTurnManager } from '@/network/gamestate/SoloPlayTurnManager';
import { BoxedVar } from '@/util/BoxedVar';
import { GameSpeed } from '@/game/GameSpeed';

// Task chrono-screen-effect (yr-port 1.8l): the retail chrono screen 0x53B460 (start) / 0x53B560 (frame):
// phases N / 45 / N frames, two sounds, EVA mute pair, pause pair and the drain. AC-6..AC-20, AC-23..AC-25.
const OUT = SoundKey.LetsDoTheTimeWarpOutAgain;
const IN = SoundKey.LetsDoTheTimeWarpInAgain;
const TICK = 100;

function rig(onActiveChange?: (active: boolean) => void) {
    const log: string[] = [];
    const plays: Array<{ key: any; channel: any; handle: { stopped: boolean } }> = [];
    const eva = {
        stop: (clear: boolean) => log.push(`eva.stop(${clear})`),
        mute: () => log.push('eva.mute'),
        unmute: () => log.push('eva.unmute'),
    };
    const sound = {
        play: (key: any, channel: any) => {
            const handle = { stopped: false, stop() { this.stopped = true; } };
            plays.push({ key, channel, handle });
            log.push(`play(${key},${channel})`);
            return handle;
        },
    };
    const muted: Array<[any, boolean]> = [];
    const mixer = { setMuted: (c: any, m: boolean) => { muted.push([c, m]); log.push(`mixer(${c},${m})`); } };
    const calls = { pause: 0, resume: 0 };
    const fx = new ChronoScreenEffect({
        onActiveChange, eva: eva as any, sound: sound as any, mixer: mixer as any,
        pauseGame: () => { calls.pause++; }, resumeGame: () => { calls.resume++; },
    });
    const count = (s: string) => log.filter((l) => l === s).length;
    const steps = (n: number) => { for (let i = 0; i < n; i++) fx.step(); };
    return { fx, log, plays, muted, calls, count, steps };
}

describe('chrono picture', () => {
    test('AC-1 elapsed frames and restart', () => {
        const { fx, steps } = rig();
        expect(fx.whiteness).toBe(0);
        fx.start(90, TICK);
        steps(20);
        expect([fx.frame, fx.whiteness, fx.snapshot]).toEqual([20, 56 / 256, 1]);
        expect(fx.strength).toBeCloseTo(0.42);
        steps(70);
        expect([fx.frame, fx.strength, fx.whiteness, fx.snapshot]).toEqual([0, 0, 1, 1]);
        fx.start(90, TICK);
        expect([fx.snapshot, fx.frame]).toEqual([2, 0]);
    });
    test('AC-2 remaining frames', () => {
        const { fx, steps } = rig();
        fx.start(90, TICK);
        steps(135);
        expect([fx.snapshot, fx.frame, fx.whiteness]).toEqual([2, 90, 255 / 256]);
        steps(70);
        expect([fx.frame, fx.whiteness]).toEqual([20, 56 / 256]);
        expect(fx.strength).toBeCloseTo(0.42);
        steps(20);
        expect([fx.frame, fx.strength, fx.whiteness]).toEqual([0, 0, 0]);
    });
    test('AC-6 active edges only, no callback at disposal', () => {
        const changes: boolean[] = [];
        const { fx, steps } = rig(active => changes.push(active));
        fx.start(0, TICK);
        fx.start(1, TICK);
        fx.start(2, TICK);
        steps(48);
        expect(changes).toEqual([true]);
        steps(1);
        fx.start(1, TICK);
        fx.dispose();
        expect(changes).toEqual([true, false, true]);
    });
    test('AC-7 restore, save and change the script lock under chrono', () => {
        let locked = false;
        const input = new ChronoInputLock(value => locked = value);
        const { fx, steps } = rig(active => input.setActive(active));
        input.setInputLocked(true);
        fx.start(1, TICK);
        steps(47);
        expect(locked).toBe(true);
        fx.start(1, TICK);
        input.setInputLocked(false);
        expect(input.isInputLocked()).toBe(false);
        expect(locked).toBe(true);
        steps(47);
        expect(locked).toBe(false);
        fx.start(1, TICK);
        expect(locked).toBe(true);
        input.setInputLocked(true);
        steps(47);
        expect(locked).toBe(true);
    });
});

describe('start (1.8l AC-6..AC-9)', () => {
    test('1.8l AC-6 start with 0 or a negative count calls no dep method', () => {
        const r = rig();
        r.fx.start(0, TICK);
        r.fx.start(-5, TICK);
        expect(r.log).toEqual([]);
        expect(r.calls).toEqual({ pause: 0, resume: 0 });
        expect(r.fx.isActive()).toBe(false);
    });
    test('1.8l AC-7 start stops the EVA before it mutes it', () => {
        const r = rig();
        r.fx.start(3, TICK);
        expect(r.log.indexOf('eva.stop(true)')).toBeGreaterThanOrEqual(0);
        expect(r.log.indexOf('eva.stop(true)')).toBeLessThan(r.log.indexOf('eva.mute'));
    });
    test('1.8l AC-8 start plays LetsDoTheTimeWarpOutAgain on the Ui channel', () => {
        const r = rig();
        r.fx.start(3, TICK);
        expect(r.plays.length).toBe(1);
        expect(r.plays[0].key).toBe(OUT);
        expect(r.plays[0].channel).toBe(ChannelType.Ui);
    });
    test('1.8l AC-9 start mutes the Effect and Ambient channels', () => {
        const r = rig();
        r.fx.start(3, TICK);
        expect(r.muted).toContainEqual([ChannelType.Effect, true]);
        expect(r.muted).toContainEqual([ChannelType.Ambient, true]);
    });
});

describe('phases (1.8l AC-10..AC-16)', () => {
    test('1.8l AC-10 phase 1 lasts N frames, then phase 2', () => {
        const r = rig();
        r.fx.start(7, TICK);
        expect(r.fx.phase).toBe(1);
        r.steps(6);
        expect(r.fx.phase).toBe(1);
        r.steps(1);
        expect(r.fx.phase).toBe(2);
    });
    test('1.8l AC-11 pauseGame is called once at the 44th step of phase 2', () => {
        const r = rig();
        r.fx.start(4, TICK);
        r.steps(4 + 43);
        expect(r.calls.pause).toBe(0);
        r.steps(1);
        expect(r.calls.pause).toBe(1);
        r.steps(1);
        expect(r.calls.pause).toBe(1);
    });
    test('1.8l AC-12 the 45th step of phase 2 stops the Out handle', () => {
        const r = rig();
        r.fx.start(4, TICK);
        r.steps(4 + 44);
        expect(r.plays[0].handle.stopped).toBe(false);
        r.steps(1);
        expect(r.plays[0].handle.stopped).toBe(true);
    });
    test('1.8l AC-13 the 45th step of phase 2 plays LetsDoTheTimeWarpInAgain on the Ui channel', () => {
        const r = rig();
        r.fx.start(4, TICK);
        r.steps(4 + 44);
        expect(r.plays.length).toBe(1);
        r.steps(1);
        expect(r.plays.length).toBe(2);
        expect(r.plays[1].key).toBe(IN);
        expect(r.plays[1].channel).toBe(ChannelType.Ui);
        expect(r.fx.phase).toBe(3);
    });
    test('1.8l AC-14 resumeGame is called once at step 2N+45, not at 2N+44', () => {
        const r = rig();
        const n = 5;
        r.fx.start(n, TICK);
        r.steps(2 * n + 44);
        expect(r.calls.resume).toBe(0);
        r.steps(1);
        expect(r.calls.resume).toBe(1);
        r.steps(3);
        expect(r.calls.resume).toBe(1);
    });
    test('1.8l AC-15 the end of phase 3 calls eva.unmute and the effect becomes inactive', () => {
        const r = rig();
        r.fx.start(3, TICK);
        r.steps(2 * 3 + 44);
        expect(r.count('eva.unmute')).toBe(0);
        expect(r.fx.isActive()).toBe(true);
        r.steps(1);
        expect(r.count('eva.unmute')).toBe(1);
        expect(r.fx.isActive()).toBe(false);
        expect(r.plays[1].handle.stopped).toBe(true);
    });
    test('1.8l AC-16 the end of phase 3 unmutes the Effect and Ambient channels', () => {
        const r = rig();
        r.fx.start(3, TICK);
        r.steps(2 * 3 + 45);
        expect(r.muted).toContainEqual([ChannelType.Effect, false]);
        expect(r.muted).toContainEqual([ChannelType.Ambient, false]);
    });
});

describe('drain and clock (1.8l AC-17..AC-20)', () => {
    test('1.8l AC-17 while inactive update calls eva.unmute', () => {
        const r = rig();
        r.fx.update(0);
        r.fx.update(16);
        expect(r.count('eva.unmute')).toBe(2);
    });
    test('1.8l AC-18 while active update does not call eva.unmute', () => {
        const r = rig();
        r.fx.start(3, TICK);
        r.fx.update(0);
        r.fx.update(TICK * 2);
        expect(r.count('eva.unmute')).toBe(0);
    });
    test('1.8l AC-19 update runs exactly k steps for k periods plus less than one', () => {
        const r = rig();
        r.fx.start(50, TICK);
        r.fx.update(1000);
        expect(r.fx.framesLeft).toBe(50);
        r.fx.update(1000 + 4 * TICK + TICK / 2);
        expect(r.fx.framesLeft).toBe(46);
        r.fx.update(1000 + 5 * TICK - 1);
        expect(r.fx.framesLeft).toBe(46);
        r.fx.update(1000 + 5 * TICK);
        expect(r.fx.framesLeft).toBe(45);
    });
    test('1.8l AC-20 while held update runs no step, and none for the held time after release', () => {
        const r = rig();
        r.fx.start(50, TICK);
        r.fx.update(0);
        r.fx.setHeld(true);
        r.fx.update(10 * TICK);
        r.fx.update(20 * TICK);
        expect(r.fx.framesLeft).toBe(50);
        r.fx.setHeld(false);
        r.fx.update(20 * TICK + 1);
        expect(r.fx.framesLeft).toBe(50);
        r.fx.update(20 * TICK + 1 + 2 * TICK);
        expect(r.fx.framesLeft).toBe(48);
    });
});

describe('real Eva (1.8l AC-23)', () => {
    test('1.8l AC-23 start twice before the end leaves the Eva able to speak after the end and one update', () => {
        let clock = 0;
        const handles: Array<{ playing: boolean; isPlaying(): boolean; stop(): void }> = [];
        const evaSound = {
            getWavFile: (n: string) => ({ n }),
            audioSystem: { playWavFile: () => { const h = { playing: true, isPlaying() { return this.playing; }, stop() { this.playing = false; } }; handles.push(h); return h; } },
        };
        const renderer = { onFrame: { subscribe: () => undefined, unsubscribe: () => undefined } };
        const specs = new EvaSpecs(SideType.Nod).readIni(new IniFile('[DialogList]\n0=A\n\n[A]\nRussian=a\n'));
        const eva = new Eva(specs as any, evaSound as any, renderer as any, () => clock);
        const fx = new ChronoScreenEffect({
            eva, sound: { play: () => ({ stop: () => undefined }) } as any, mixer: { setMuted: () => undefined } as any,
            pauseGame: () => undefined, resumeGame: () => undefined,
        });
        fx.start(2, TICK);
        fx.start(2, TICK);
        for (let i = 0; i < 2 * 2 + 45; i++) fx.step();
        fx.update(0);
        eva.play('A');
        clock = 10000;
        expect(eva.isPlaying()).toBe(true);
        expect(eva.playedSounds).toEqual(['a']);
    });
});

describe('chronoGamePause (1.8l AC-24, AC-25)', () => {
    function game(speed: number) { return { desiredSpeed: { value: speed } }; }
    function evaSpy() { const log: string[] = []; return { log, pause: () => log.push('pause'), resume: () => log.push('resume') }; }
    test('1.8l AC-24 single player: pause sets desiredSpeed to EPSILON, resume restores it', () => {
        const g = game(6);
        const e = evaSpy();
        const p = chronoGamePause(true, g as any, e as any);
        p.pause();
        expect(g.desiredSpeed.value).toBe(Number.EPSILON);
        expect(e.log).toEqual(['pause']);
        p.resume();
        expect(g.desiredSpeed.value).toBe(6);
        expect(e.log).toEqual(['pause', 'resume']);
    });
    test('1.8l AC-25 not single player: pause calls eva.pause and leaves desiredSpeed unchanged', () => {
        const g = game(6);
        const e = evaSpy();
        const p = chronoGamePause(false, g as any, e as any);
        p.pause();
        expect(g.desiredSpeed.value).toBe(6);
        expect(e.log).toEqual(['pause']);
        p.resume();
        expect(g.desiredSpeed.value).toBe(6);
        expect(e.log).toEqual(['pause', 'resume']);
    });
});

describe('chronoGamePause with the solo turn manager (1.8l AC-29)', () => {
    test('1.8l AC-29 single player: after pause, one turn and resume, game.speed is back to the earlier speed', () => {
        // The real turn manager: a turn copies desiredSpeed into speed and the turn period follows speed. The game
        // loop runs no turn while the period is ~4.5e15 ms, so resume must force the turn that applies the speed.
        const game = {
            speed: new BoxedVar(6),
            desiredSpeed: new BoxedVar(6),
            currentTick: 0,
            status: undefined,
            update() { this.currentTick++; },
        };
        const mgr = new SoloPlayTurnManager(game, { name: 'p' }, { dequeueAll: () => [] });
        mgr.init();
        const eva = { pause() {}, resume() {} };
        const p = chronoGamePause(true, game, eva, () => mgr.doGameTurn(0));
        p.pause();
        mgr.doGameTurn(0);
        expect(game.speed.value).toBe(Number.EPSILON);
        p.resume();
        expect(game.speed.value).toBe(6);
        expect(mgr.getTurnMillis()).toBeCloseTo(1000 / (6 * GameSpeed.BASE_TICKS_PER_SECOND));
    });
});

test('campaign speed AC-8 changes only the speed restored after chrono', () => {
    const game = { desiredSpeed: { value: 4 } };
    const pause = chronoGamePause(true, game, { pause() {}, resume() {} });
    expect(pause.setSpeed(2)).toBe(false);
    pause.pause();
    expect(pause.setSpeed(1)).toBe(true);
    expect(game.desiredSpeed.value).toBe(Number.EPSILON);
    pause.resume();
    expect(game.desiredSpeed.value).toBe(1);
    expect(pause.setSpeed(2)).toBe(false);
});
