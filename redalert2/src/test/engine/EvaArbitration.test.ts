import { describe, expect, test, spyOn } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IniFile } from '@/data/IniFile';
import { SideType } from '@/game/SideType';
import { EvaSpecs, EvaPriority, VoxType } from '@/engine/sound/EvaSpecs';
import { Eva } from '@/engine/sound/Eva';

// Task eva-arbitration (yr-port 1.8c): retail VoxClass arbitration, PlayIndex 0x752480,
// enqueue 0x752590, service 0x752760, IsPlaying 0x7529E0. One test per AC-1..AC-20 of
// kflow/tasks/ACTIVE/eva-arbitration/eva-arbitration.md. The wav of each test line is its
// section name in lower case (Russian column, Nod side).
const line = (name: string, type?: string, priority?: string) =>
    `[${name}]\nRussian=${name.toLowerCase()}\n` +
    (type !== undefined ? `Type=${type}\n` : '') +
    (priority !== undefined ? `Priority=${priority}\n` : '');
const LINES: Array<[string, string?, string?]> = [
    ['A'], ['B'], ['C'], ['D'],
    ['Imp', undefined, 'IMPORTANT'],
    ['Crit', undefined, 'CRITICAL'],
    ['Q1', 'QUEUE'], ['Q2', 'QUEUE'], ['Q3', 'QUEUE'], ['Q4', 'QUEUE'],
    ['QLow1', 'QUEUE', 'LOW'], ['QLow2', 'QUEUE', 'LOW'], ['QCrit', 'QUEUE', 'CRITICAL'],
    ['QI', 'QUEUED_INTERRUPT'],
    ['I1', 'INTERRUPT'], ['I2', 'INTERRUPT'], ['I3', 'INTERRUPT'],
];
const EVA_INI = '[DialogList]\n' + LINES.map(([n], i) => `${i}=${n}`).join('\n') + '\n\n' +
    LINES.map(([n, t, p]) => line(n, t, p)).join('\n');
const specsOf = (ini: string) => new EvaSpecs(SideType.Nod).readIni(new IniFile(ini));

interface FakeHandle { wav: string; playing: boolean; stopped: boolean; isPlaying(): boolean; stop(): void }

/** Eva on a fake integer clock, fake playback handles and a renderer whose frames the test drives. */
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
    const eva = new Eva(specsOf(EVA_INI) as any, sound as any, renderer as any, () => clock);
    eva.init();
    const r = {
        eva, handles,
        get clock() { return clock; },
        /** Set the clock and run one renderer frame (the retail message pump). */
        at(t: number) { clock = t; frame(t); },
        /** Set the clock without a frame. */
        set(t: number) { clock = t; },
        started: () => [...eva.playedSounds],
        last: () => handles[handles.length - 1],
        /** End the playing line now and let services run until the queue is empty. */
        drain() {
            for (let i = 0; i < 50; i++) {
                const playing = handles.find((h) => h.playing);
                if (playing) {
                    playing.playing = false;
                    r.at(clock);
                }
                r.at(clock + 501);
            }
            return r.started();
        },
    };
    return r;
}

describe('evamd Type= (AC-1, AC-2)', () => {
    test('1.8c AC-1 STANDARD, QUEUE, INTERRUPT, QUEUED_INTERRUPT in any case map to VoxType 0..3', () => {
        const specs = specsOf('[DialogList]\n0=S\n1=Q\n2=I\n3=X\n\n' +
            line('S', 'standard') + line('Q', 'Queue') + line('I', 'INTERRUPT') + line('X', 'queued_Interrupt'));
        expect(specs.getSpec('S')!.type).toBe(VoxType.Standard);
        expect(specs.getSpec('Q')!.type).toBe(VoxType.Queue);
        expect(specs.getSpec('I')!.type).toBe(VoxType.Interrupt);
        expect(specs.getSpec('X')!.type).toBe(VoxType.QueuedInterrupt);
        expect([VoxType.Standard, VoxType.Queue, VoxType.Interrupt, VoxType.QueuedInterrupt]).toEqual([0, 1, 2, 3]);
    });
    test('1.8c AC-1 Priority= LOW, NORMAL, IMPORTANT, CRITICAL in any case map to 0..3 (retail c:699625-699649)', () => {
        const specs = specsOf('[DialogList]\n0=L\n1=N\n2=I\n3=C\n\n' +
            line('L', undefined, 'low') + line('N', undefined, 'Normal') + line('I', undefined, 'IMPORTANT') + line('C', undefined, 'critical'));
        expect(['L', 'N', 'I', 'C'].map((n) => specs.getSpec(n)!.priority)).toEqual([0, 1, 2, 3]);
        expect([EvaPriority.Low, EvaPriority.Normal, EvaPriority.Important, EvaPriority.Critical]).toEqual([0, 1, 2, 3]);
    });
    test('1.8c AC-1 a numeric or unknown Priority= keeps NORMAL and warns once each; a Queue line of it plays', () => {
        const warn = spyOn(console, 'warn').mockImplementation(() => undefined);
        try {
            const specs = specsOf('[DialogList]\n0=Num\n1=Bad\n\n' +
                line('Num', 'QUEUE', '2') + line('Bad', 'QUEUE', 'URGENT'));
            expect(specs.getSpec('Num')!.priority).toBe(EvaPriority.Normal);
            expect(specs.getSpec('Bad')!.priority).toBe(EvaPriority.Normal);
            expect(warn).toHaveBeenCalledTimes(2);
            let played = 0;
            const sound = {
                getWavFile: (n: string) => ({ n }),
                audioSystem: { playWavFile: () => { played++; return { isPlaying: () => true, stop: () => undefined }; } },
            };
            const renderer = { onFrame: { subscribe: () => undefined, unsubscribe: () => undefined } };
            const eva = new Eva(specs as any, sound as any, renderer as any, () => 0);
            eva.play('Num');
            expect(played).toBe(1);
        } finally {
            warn.mockRestore();
        }
    });
    test('1.8c AC-2 an absent or unknown Type= yields Standard; the unknown one warns once', () => {
        const warn = spyOn(console, 'warn').mockImplementation(() => undefined);
        try {
            const specs = specsOf('[DialogList]\n0=N\n1=U\n\n' + line('N') + line('U', 'BOGUS'));
            expect(specs.getSpec('N')!.type).toBe(VoxType.Standard);
            expect(specs.getSpec('U')!.type).toBe(VoxType.Standard);
            expect(warn).toHaveBeenCalledTimes(1);
        } finally {
            warn.mockRestore();
        }
    });
});

describe('PlayIndex 0x752480 and the service 0x752760 (AC-3..AC-20)', () => {
    test('1.8c AC-3 play of the current line is ignored with any type', () => {
        const r = rig();
        r.eva.play('A');
        const aHandle = r.last();
        r.eva.play('Q1');
        for (const type of [VoxType.Standard, VoxType.Queue, VoxType.Interrupt, VoxType.QueuedInterrupt]) {
            r.eva.play('A', type);
        }
        expect(r.started()).toEqual(['a']);
        expect(aHandle.stopped).toBe(false);
        expect(r.drain()).toEqual(['a', 'q1']);
    });
    test('1.8c AC-4 an Interrupt stops the playing line', () => {
        const r = rig();
        r.eva.play('A');
        const a = r.last();
        r.at(100);
        r.eva.play('B', VoxType.Interrupt);
        expect(a.stopped).toBe(true);
    });
    test('1.8c AC-5 an Interrupt discards the waiting lines (pending slot and Queue lists)', () => {
        const r = rig();
        r.eva.play('A');
        r.eva.play('C');
        r.eva.play('Q1');
        r.at(100);
        r.eva.play('B', VoxType.Interrupt);
        expect(r.drain()).toEqual(['a', 'b']);
    });
    test('1.8c AC-6 the interrupting line does not start at the clock of the stop', () => {
        const r = rig();
        r.eva.play('A');
        r.at(1000);
        r.eva.play('B', VoxType.Interrupt);
        r.at(1000);
        expect(r.eva.isPlaying()).toBe(true);
        expect(r.started()).toEqual(['a']);
    });
    test('1.8c AC-7 the interrupting line starts at the first service one ms later', () => {
        const r = rig();
        r.eva.play('A');
        r.at(1000);
        r.eva.play('B', VoxType.Interrupt);
        r.at(1001);
        expect(r.started()).toEqual(['a', 'b']);
    });
    test('1.8c AC-6b an Interrupt inside the gap after a natural end starts its line in that play() call', () => {
        // Retail's stop callback 0x407A30 writes the end time only while the stream still plays
        // (c:6781-6785); after a natural end the recorded end stays, and the gap is cleared to 0.
        const r = rig();
        r.set(0);
        r.eva.play('A');
        r.last().playing = false;
        r.at(200); // the end is seen at 200, inside A's 500 ms gap, so A stays current
        r.set(300);
        r.eva.play('B', VoxType.Interrupt);
        expect(r.started()).toEqual(['a', 'b']);
    });
    test('1.8c AC-8 three Interrupt lines at one clock with nothing playing start the first and the second only', () => {
        const r = rig();
        r.set(1000);
        r.eva.play('I1', VoxType.Interrupt);
        r.eva.play('I2', VoxType.Interrupt);
        r.eva.play('I3', VoxType.Interrupt);
        expect(r.drain()).toEqual(['i1', 'i2']);
    });
    test('1.8c AC-9 two Standard lines of equal priority behind a playing line: only the first starts', () => {
        const r = rig();
        r.eva.play('A');
        r.eva.play('B');
        r.eva.play('C');
        expect(r.drain()).toEqual(['a', 'b']);
    });
    test('1.8c AC-10 a higher-priority Standard line replaces the waiting one', () => {
        const r = rig();
        r.eva.play('A');
        r.eva.play('B');
        r.eva.play('Imp');
        expect(r.drain()).toEqual(['a', 'imp']);
    });
    test('1.8c AC-11 a CRITICAL Standard line starts next, ahead of the waiting one', () => {
        const r = rig();
        r.eva.play('A');
        r.eva.play('B');
        r.eva.play('Crit');
        expect(r.drain()[1]).toBe('crit');
    });
    test('1.8c AC-12 a critical or QueuedInterrupt start discards the waiting Standard line', () => {
        const critical = rig();
        critical.eva.play('A');
        critical.eva.play('B');
        critical.eva.play('Crit');
        expect(critical.drain()).toEqual(['a', 'crit']);
        const queuedInterrupt = rig();
        queuedInterrupt.eva.play('A');
        queuedInterrupt.eva.play('B');
        queuedInterrupt.eva.play('QI');
        expect(queuedInterrupt.drain()).toEqual(['a', 'qi']);
    });
    test('1.8c AC-13 four distinct Queue lines behind a playing line all start', () => {
        const r = rig();
        r.eva.play('A');
        for (const q of ['Q1', 'Q2', 'Q3', 'Q4']) {
            r.eva.play(q);
        }
        expect(r.drain()).toEqual(['a', 'q1', 'q2', 'q3', 'q4']);
    });
    test('1.8c AC-14 Queue lines start CRITICAL first, then LOW in call order', () => {
        const r = rig();
        r.eva.play('A');
        r.eva.play('QLow1');
        r.eva.play('QCrit');
        r.eva.play('QLow2');
        expect(r.drain()).toEqual(['a', 'qcrit', 'qlow1', 'qlow2']);
    });
    test('1.8c AC-15 a Queue line played again while it waits starts once', () => {
        const r = rig();
        r.eva.play('A');
        r.eva.play('Q1');
        r.eva.play('Q1');
        expect(r.drain()).toEqual(['a', 'q1']);
    });
    test('1.8c AC-16 a QueuedInterrupt line does not stop the playing line', () => {
        const r = rig();
        r.eva.play('A');
        const a = r.last();
        r.eva.play('QI');
        expect(a.stopped).toBe(false);
        expect(r.drain()).toEqual(['a', 'qi']);
    });
    test('1.8c AC-17 with QueuedInterrupt, critical, pending and Queue lines waiting, QueuedInterrupt starts first', () => {
        const r = rig();
        r.eva.play('A');
        r.eva.play('B');
        r.eva.play('Q1');
        r.eva.play('Crit');
        r.eva.play('QI');
        expect(r.drain()[1]).toBe('qi');
    });
    test('1.8c AC-18 no waiting line starts within 500 ms of the end', () => {
        const r = rig();
        r.eva.play('A');
        r.eva.play('B');
        r.last().playing = false;
        r.at(2000);
        for (const t of [2000, 2001, 2250, 2499, 2500]) {
            r.at(t);
            expect(r.started()).toEqual(['a']);
        }
        r.at(2501);
        expect(r.started()).toEqual(['a', 'b']);
    });
    test('1.8c AC-19 a line that ended at t plays again at t+501 (no repeat block)', () => {
        const r = rig();
        r.eva.play('A');
        r.last().playing = false;
        r.at(1000);
        r.at(1501);
        r.eva.play('A');
        expect(r.started()).toEqual(['a', 'a']);
        const source = readFileSync(join(import.meta.dir, '../../engine/sound/Eva.ts'), 'utf8');
        expect(source).not.toMatch(/5000|lastEvaEventBySpec/);
    });
    test('1.8c AC-20 isPlaying counts a waiting line and starts it after the gap with no frame', () => {
        const r = rig();
        r.eva.play('A');
        r.eva.play('B');
        r.last().playing = false;
        r.set(1000);
        expect(r.eva.isPlaying()).toBe(true);
        r.set(1501);
        expect(r.eva.isPlaying()).toBe(true);
        expect(r.started()).toEqual(['a', 'b']);
        r.last().playing = false;
        r.set(1600);
        expect(r.eva.isPlaying()).toBe(false);
    });
});
