import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { SideType } from '@/game/SideType';
import { EvaSpecs, VoxType } from '@/engine/sound/EvaSpecs';
import { Eva } from '@/engine/sound/Eva';

// Task eva-mute-silence (yr-port 1.8k): retail VoxClass pause count (0x7535B0 ++, 0x753620 -- clamped
// at 0, service gate c:699282) and Silence 0x752A40 (c:699427-699446). AC-1..AC-9 of
// kflow/tasks/ACTIVE/eva-mute-silence/eva-mute-silence.md. The wav of each line is its lower-case name.
const NAMES = ['A', 'B', 'R', 'Other'];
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
        /** End the playing line and run services until the queue is empty. */
        drain(from: number) {
            let t = from;
            for (let i = 0; i < 20; i++) {
                const playing = handles.find((h) => h.playing);
                if (playing) {
                    playing.playing = false;
                }
                t += 501;
                clock = t;
                frame(t);
            }
        },
    };
}

describe('pause count (1.8k AC-1..AC-6)', () => {
    test('1.8k AC-1 while paused no waiting line starts, even after the gap', () => {
        const r = rig();
        r.eva.pause();
        r.eva.play('A');
        r.at(10000);
        r.at(20000);
        expect(r.started()).toEqual([]);
    });
    test('1.8k AC-2 resume to zero starts the waiting line at the next service', () => {
        const r = rig();
        r.eva.pause();
        r.eva.play('A');
        r.at(10000);
        r.eva.resume();
        r.at(10001);
        expect(r.started()).toEqual(['a']);
    });
    test('1.8k AC-3 two pauses and one resume still block', () => {
        const r = rig();
        r.eva.pause();
        r.eva.pause();
        r.eva.play('A');
        r.eva.resume();
        r.at(10000);
        expect(r.started()).toEqual([]);
    });
    test('1.8k AC-4 a resume at count 0 does not bank a credit: the next single pause blocks', () => {
        const r = rig();
        r.eva.resume();
        r.eva.pause();
        r.eva.play('A');
        r.at(10000);
        expect(r.started()).toEqual([]);
    });
    test('1.8k AC-5 while paused a played line counts as playing', () => {
        const r = rig();
        r.eva.pause();
        r.eva.play('B');
        expect(r.started()).toEqual([]);
        expect(r.eva.isPlaying()).toBe(true);
    });
    test('1.8k AC-6 while paused an Interrupt still stops the current line', () => {
        const r = rig();
        r.eva.play('A');
        expect(r.handles.length).toBe(1);
        r.eva.pause();
        r.eva.play('B', VoxType.Interrupt);
        expect(r.handles[0].stopped).toBe(true);
        expect(r.started()).toEqual(['a']);
    });
});

describe('Silence (1.8k AC-7..AC-9)', () => {
    test('1.8k AC-7 silence removes the line from the pending slot and a Queue list', () => {
        const r = rig();
        r.eva.play('A');
        r.eva.play('R');
        r.eva.play('R', VoxType.Queue);
        r.eva.silence('R');
        r.drain(0);
        expect(r.started()).toEqual(['a']);
    });
    test('1.8k AC-8 silence leaves the line that is current playing', () => {
        const r = rig();
        r.eva.play('R');
        expect(r.handles.length).toBe(1);
        r.eva.silence('R');
        expect(r.handles[0].stopped).toBe(false);
        expect(r.handles[0].playing).toBe(true);
    });
    test('1.8k AC-9 silence keeps the other waiting lines', () => {
        const r = rig();
        r.eva.play('A');
        r.eva.play('R');
        r.eva.play('Other', VoxType.Queue);
        r.eva.silence('R');
        r.drain(0);
        expect(r.started()).toEqual(['a', 'other']);
    });
});
