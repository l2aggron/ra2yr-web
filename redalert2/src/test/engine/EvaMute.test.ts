import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { SideType } from '@/game/SideType';
import { EvaSpecs, VoxType } from '@/engine/sound/EvaSpecs';
import { Eva } from '@/engine/sound/Eva';

// Task chrono-screen-effect (yr-port 1.8l): retail VoxClass mute count (`mute++` 0x753570, `mute--` 0x753580,
// both clamped at 0; PlayIndex drops the line while it is above 0, c:699085) and VoxStop 0x7529A0.
// AC-1..AC-5 of kflow/tasks/ACTIVE/chrono-screen-effect/chrono-screen-effect.md. The wav of each line is its lower-case name.
const NAMES = ['A', 'B', 'C'];
const EVA_INI = '[DialogList]\n' + NAMES.map((n, i) => `${i}=${n}`).join('\n') + '\n\n' +
    NAMES.map((n) => `[${n}]\nRussian=${n.toLowerCase()}\n`).join('\n');

interface FakeHandle { wav: string; playing: boolean; stopped: boolean; isPlaying(): boolean; stop(): void }

function rig() {
    let clock = 0;
    const handles: FakeHandle[] = [];
    const sound = {
        getWavFile: (n: string) => ({ n }),
        audioSystem: {
            playWavFile: (file: { n: string }) => {
                const handle: FakeHandle = {
                    wav: file.n, playing: true, stopped: false,
                    isPlaying() { return this.playing; },
                    stop() { this.stopped = true; this.playing = false; },
                };
                handles.push(handle);
                return handle;
            },
        },
    };
    let frame: (t: number) => void = () => undefined;
    const renderer = { onFrame: { subscribe: (h: any) => { frame = h; }, unsubscribe: () => undefined } };
    const specs = new EvaSpecs(SideType.Nod).readIni(new IniFile(EVA_INI));
    const eva = new Eva(specs as any, sound as any, renderer as any, () => clock);
    eva.init();
    return {
        eva, handles,
        at(t: number) { clock = t; frame(t); },
        started: () => [...eva.playedSounds],
    };
}

describe('mute count (1.8l AC-1..AC-3)', () => {
    test('1.8l AC-1 while muted play never starts the line, even after the gap', () => {
        const r = rig();
        r.eva.mute();
        r.eva.play('B');
        r.at(10000);
        r.at(20000);
        expect(r.started()).toEqual([]);
    });
    test('1.8l AC-2 unmute to zero lets a line played after that start', () => {
        const r = rig();
        r.eva.mute();
        r.eva.unmute();
        r.eva.play('B');
        r.at(10000);
        expect(r.started()).toEqual(['b']);
    });
    test('1.8l AC-3 unmute at zero does not bank a credit: the next single mute drops the line', () => {
        const r = rig();
        r.eva.unmute();
        r.eva.mute();
        r.eva.play('B');
        r.at(10000);
        expect(r.started()).toEqual([]);
    });
});

describe('stop (1.8l AC-4, AC-5)', () => {
    test('1.8l AC-4 stop(true) stops the handle of the playing line', () => {
        const r = rig();
        r.eva.play('A');
        r.eva.play('C', VoxType.Queue);
        expect(r.handles.length).toBe(1);
        r.eva.stop(true);
        expect(r.handles[0].stopped).toBe(true);
    });
    test('1.8l AC-5 stop(true) clears the waiting line', () => {
        const r = rig();
        r.eva.play('A');
        r.eva.play('C', VoxType.Queue);
        r.eva.stop(true);
        r.at(10000);
        r.at(20000);
        expect(r.started()).toEqual(['a']);
    });
});
