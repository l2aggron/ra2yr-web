import { describe, test, expect } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
    AudioCapture, audioWindow, clipArgs, ctxAt, cutArgs, cutPlan, fileZero, flashOnsets, floorOf, isAudioError,
    levelsFromPcm, markedPlan, markerOnsets, onsetAt, onsetCheck, parseFrameLevels, peakIn, phasesInCut, pickEndFlash, videoEndWall,
} from './audio.mjs';

test('AC-20: the cut plan puts the first frame lead seconds before the action mark', () => {
    // Action mark 10.0 s before the video's end, scenario returned 2.0 s before it.
    const endWall = 1_000_000;
    const plan = cutPlan({ endWall, tail: 10, keep: 8, lead: 0.8 });
    expect(plan.by).toBe('end');
    expect(plan.seekFromEnd).toBe(10.8);
    expect(plan.duration).toBe(8.8);
    expect(plan.startWall).toBe(endWall - 10_800);
});

test('AC-20: the end mark places the cut in the raw video: the white frame minus the wall seconds back', () => {
    // The white page went up at wall 100 000 and its first frame is 80.040 s
    // into the raw video; the cut starts at wall 60 000.
    expect(markedPlan({ flashS: 80.04, markerWall: 100_000, startWall: 60_000, duration: 30.25 }))
        .toEqual({ startS: 40.04, duration: 30.25, startWall: 60_000, by: 'marker' });
});

test('AC-20: context time at a wall time is read off the page\'s clock samples, also past their ends', () => {
    // The context ran 2 % slow from wall 1000 on.
    const clock = [[0, 10], [1000, 11], [2000, 11.98]];
    expect(ctxAt(clock, 500)).toBeCloseTo(10.5, 9);
    expect(ctxAt(clock, 1500)).toBeCloseTo(11.49, 9);
    expect(ctxAt(clock, 3000)).toBeCloseTo(12.96, 9);
    expect(ctxAt(clock, -1000)).toBeCloseTo(9, 9);
    expect(ctxAt([[0, 5]], 2000)).toBe(7);
    expect(ctxAt([], 0)).toBe(null);
});

test('AC-20: the cut\'s audio seeks to the context second of its first frame and stretches by the context rate', () => {
    const clock = [[0, 10], [1000, 11], [2000, 11.98]];
    // File t=0 is context second 9.5.
    expect(audioWindow({ clock, ctxZero: 9.5, startWall: 1000, durationS: 1 })).toEqual({ seek: 1.5, tempo: 0.98 });
    // A file that began after the cut start: a negative seek.
    expect(audioWindow({ clock, ctxZero: 10.5, startWall: 0, durationS: 1 }).seek).toBe(-0.5);
});

test('AC-20: the beeps put the file\'s t=0 on the context clock; the end beep wins, the start beep measures drops', () => {
    const markers = { start: { ctxTime: 21.0 }, end: { wall: 99_000, ctxTime: 97.0 } };
    // Beeps 1.0 s and 76.95 s into the file: 50 ms of frames lost between them.
    const zero = fileZero(markers, [1.0, 76.95]);
    expect(zero.ctxZero).toBeCloseTo(20.05, 9);
    expect(zero.fromStart).toBeCloseTo(20.0, 9);
    expect(zero.dropMs).toBe(50);
    expect(fileZero({ start: { ctxTime: 21.0 }, end: null }, [1.0]).ctxZero).toBe(20);
    expect(fileZero(markers, []).ctxZero).toBe(null);
});

test('AC-19: with audio the cut maps the video and the audio, seeking the audio input', () => {
    const plan = { startS: 40.04, duration: 8.8, startWall: 0 };
    const args = cutArgs({ raw: 'raw.webm', target: 'out.webm', plan, crop: 'crop=2:2:0:0', audio: { file: 'a.webm', seek: 3.25, tempo: 1 } });
    const joined = args.join(' ');
    expect(joined).toContain('-ss 40.040 -i raw.webm -ss 3.250 -i a.webm -t 8.800');
    expect(joined).toContain('-map 0:v:0 -map 1:a:0');
    expect(joined).toContain('-c:a libopus');
    expect(joined).not.toContain('adelay');
    expect(joined).not.toContain('atempo');
    expect(args.at(-1)).toBe('out.webm');
});

test('AC-20: a context clock that ran slow across the cut stretches the audio back onto the wall clock', () => {
    const plan = { startS: 1, duration: 3, startWall: 0 };
    const args = cutArgs({ raw: 'r', target: 't', plan, audio: { file: 'a', seek: -0.49, tempo: 0.98 } });
    expect(args.join(' ')).toContain('-af atempo=0.98,adelay=500:all=1');
});

test('AC-19: an audio track that began after the cut start is delayed into place', () => {
    const plan = { seekFromEnd: 4, duration: 3, startWall: 0 };
    const args = cutArgs({ raw: 'r', target: 't', plan, audio: { file: 'a', seek: -0.25, tempo: 1 } });
    expect(args.join(' ')).toContain('-af adelay=250:all=1');
    expect(args).not.toContain('-ss');
});

test('without audio the cut is the video-only command it always was', () => {
    const plan = { seekFromEnd: 4, duration: 3, startWall: 0 };
    const args = cutArgs({ raw: 'r', target: 't', plan });
    expect(args).not.toContain('-map');
    expect(args).not.toContain('-c:a');
    expect(args.join(' ')).toBe('-v error -y -sseof -4.0 -i r -t 3.0 -c:v libvpx -deadline good -cpu-used 4 -threads 4 -crf 10 -b:v 2M t');
});

test('a deck clip re-encodes both streams from a start second', () => {
    expect(clipArgs({ source: 's', target: 't', fromS: 1.5, lengthS: 4 }).join(' '))
        .toBe('-v error -y -ss 1.500 -i s -t 4.000 -c:v libvpx -deadline good -cpu-used 4 -threads 4 -crf 10 -b:v 2M -c:a libopus -b:a 128k t');
});

test('AC-24: levels find a burst over silence, its onset and its peak', () => {
    const rate = 1000;
    const samples = new Int16Array(3000); // 3 s
    for (let i = 1500; i < 1800; i++) samples[i] = i % 2 ? 16384 : -16384; // -6 dBFS square, 1.5..1.8 s
    const track = levelsFromPcm(samples, rate, 10);
    expect(track.levels.length).toBe(300);
    expect(floorOf(track)).toBe(-120);
    expect(onsetAt(track, 1.0, 2.0, -40)).toBeCloseTo(1.5, 5);
    const peak = peakIn(track, 1.5, 2.0);
    expect(peak.db).toBeCloseTo(-6.02, 1);
    expect(peakIn(track, 0, 1.4).db).toBe(-120);
    expect(onsetAt(track, 1.9, 3.0, -40)).toBe(null);
});

test('the sidecar: phase wall times become seconds of the cut, clamped to it', () => {
    const plan = { startWall: 10_000, duration: 20 };
    const phases = [
        { id: 'a', startWall: 9_000, endWall: 14_000 },
        { id: 'b', startWall: 14_000, endWall: 40_000 },
    ];
    expect(phasesInCut(phases, plan)).toEqual([
        { id: 'a', startS: 0, endS: 4 },
        { id: 'b', startS: 4, endS: 20 },
    ]);
});

test('AC-19: the capture keeps the stream with data, writes it in order, and names the others', () => {
    const capture = new AudioCapture();
    capture.receive({ type: 'context', doc: 'd1', ctx: 0, wall: 1, state: 'suspended' });
    capture.receive({ type: 'context', doc: 'd1', ctx: 1, wall: 2, state: 'running' });
    capture.receive({ type: 'begin', doc: 'd1', ctx: 0, wall: 100 });
    capture.receive({ type: 'chunk', doc: 'd1', ctx: 0, seq: 1, data: Buffer.from('BB').toString('base64') });
    capture.receive({ type: 'chunk', doc: 'd1', ctx: 0, seq: 0, data: Buffer.from('AA').toString('base64') });
    const { chosen, others, covers } = capture.pick(150, 500);
    expect(chosen.key).toBe('d1:0');
    expect(covers).toBe(true);
    expect(others.map((stream) => stream.key)).toEqual(['d1:1']);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'audio-capture-test-'));
    try {
        const file = path.join(dir, 'a.webm');
        expect(AudioCapture.write(chosen, file)).toEqual({ chunks: 2, gaps: 0 });
        expect(fs.readFileSync(file, 'utf8')).toBe('AABB');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
    // A recorder that began after the window opened does not cover it.
    expect(capture.pick(50, 500).covers).toBe(false);
});

test('without the end mark the video end is the close start plus Playwright\'s 1 s pad', () => {
    const close = { closing: 1000, closedAt: 1700 };
    expect(videoEndWall(close)).toBe(2000);
    expect(videoEndWall(close, 'closedAt', 0)).toBe(1700);
    expect(cutPlan({ endWall: 2000, tail: 1, keep: 0.5, lead: 0.8 }).by).toBe('end');
});

test('AC-20: frame levels parse from ffmpeg metadata print, and a flash is its first lit frame', () => {
    const text = [
        'frame:0    pts:40      pts_time:0.04',
        'lavfi.signalstats.YAVG=33.8',
        'frame:1    pts:80      pts_time:0.08',
        'lavfi.signalstats.YAVG=234.9',
        'frame:2    pts:120     pts_time:0.12',
        'lavfi.signalstats.YAVG=235',
        'frame:3    pts:160     pts_time:0.16',
        'lavfi.signalstats.YAVG=40.1',
        'frame:4    pts:200     pts_time:0.2',
        'lavfi.signalstats.YAVG=230.0',
    ].join('\r\n');
    const frames = parseFrameLevels(text);
    expect(frames).toEqual([
        { t: 0.04, y: 33.8 }, { t: 0.08, y: 234.9 }, { t: 0.12, y: 235 }, { t: 0.16, y: 40.1 }, { t: 0.2, y: 230 },
    ]);
    expect(flashOnsets(frames)).toEqual([0.08, 0.2]);
    // A bright game scene under the bar is not a flash.
    expect(flashOnsets([{ t: 0, y: 150 }, { t: 0.04, y: 170 }])).toEqual([]);
});

/** A 3 s track at 1 kHz: -6 dBFS from `burstS` for 0.3 s, plus whatever `extra` writes. */
const trackWith = (burstS, extra = () => {}) => {
    const samples = new Int16Array(3000);
    for (let i = Math.round(burstS * 1000); i < Math.round(burstS * 1000) + 300; i++) samples[i] = i % 2 ? 16384 : -16384;
    extra(samples);
    return levelsFromPcm(samples, 1000, 10);
};

test('AC-24: the bar is 20 dB over the floor but never under -70 dBFS', () => {
    const track = trackWith(1.5);
    expect(onsetCheck(track, 1.5, { floorDb: -120 }).thresholdDb).toBe(-70);
    expect(onsetCheck(track, 1.5, { floorDb: -60 }).thresholdDb).toBe(-40);
});

test('AC-24: a sound that starts at its logged moment over a quiet pre-window passes, with its margins', () => {
    const result = onsetCheck(trackWith(1.52), 1.5, { floorDb: -120 });
    expect(result.ok).toBe(true);
    expect(result.onsetMs).toBe(20);
    expect(result.preDb).toBe(-120);
    expect(result.preMarginDb).toBe(50);
    expect(result.peakMarginDb).toBeCloseTo(64, 0);
});

test('AC-24: a silent sound riding on an earlier one fails on the pre-window, though the level is high', () => {
    // The burst began 200 ms before the logged start: nothing new starts there.
    const result = onsetCheck(trackWith(1.3), 1.5, { floorDb: -120 });
    expect(result.peakDb).toBeGreaterThan(-10);
    expect(result.preDb).toBeGreaterThan(result.thresholdDb);
    expect(result.ok).toBe(false);
});

test('AC-24: a quiet tail under -70 dBFS no longer counts as the sound', () => {
    // -80 dBFS after the start: over a -120 floor by 40 dB, under the -70 bar.
    const result = onsetCheck(trackWith(2.9, (samples) => {
        for (let i = 1500; i < 2000; i++) samples[i] = i % 2 ? 3 : -3;
    }), 1.5, { floorDb: -120 });
    expect(result.peakDb).toBeLessThan(-70);
    expect(result.onsetMs).toBe(null);
    expect(result.ok).toBe(false);
});

test('AC-19: a recreated context wins the pick over an older stream with more bytes', () => {
    const capture = new AudioCapture();
    const chunk = (ctx, seq, size) => capture.receive({
        type: 'chunk', doc: 'd1', ctx, seq, data: Buffer.alloc(size, 1).toString('base64'),
    });
    capture.receive({ type: 'begin', doc: 'd1', ctx: 0, wall: 100 });
    chunk(0, 0, 900);
    capture.receive({ type: 'begin', doc: 'd1', ctx: 1, wall: 5_000 });
    chunk(1, 0, 100);
    const { chosen, covers, others } = capture.pick(6_000, 9_000);
    expect(chosen.key).toBe('d1:1');
    expect(covers).toBe(true);
    expect(others.map((stream) => stream.key)).toEqual(['d1:0']);
    // A window that opened before the newer one began: the older stream covers it.
    expect(capture.pick(4_000, 9_000).chosen.key).toBe('d1:0');
});

test('audio errors are matched by a decode message or by the sound code as their source, nothing else', () => {
    expect(isAudioError({ text: 'EncodingError: Unable to decode audio data' })).toBe(true);
    expect(isAudioError({ text: 'Failed to decode wav file Error: x' })).toBe(true);
    expect(isAudioError({ text: 'TypeError: x is undefined', url: 'http://h/src/engine/sound/AudioSystem.ts' })).toBe(true);
    expect(isAudioError({ text: 'TypeError: y', stack: 'at handleEnterObjectSound (SoundHandler.ts:480)' })).toBe(true);
    expect(isAudioError({ text: 'Failed to load resource: 404', url: 'http://h/src/gui/Map.ts' })).toBe(false);
    expect(isAudioError({ text: 'WebGL: INVALID_OPERATION' })).toBe(false);
});

test('AC-20: marker beeps are the rising edges of the high-passed track, one per beep', () => {
    const samples = new Int16Array(10_000); // 10 s at 1 kHz
    const beep = (fromS) => {
        for (let i = fromS * 1000; i < fromS * 1000 + 50; i++) samples[i] = i % 2 ? 8000 : -8000;
    };
    beep(1.0);
    beep(9.2);
    const track = levelsFromPcm(samples, 1000, 5);
    expect(markerOnsets(track, -40)).toEqual([1.0, 9.2]);
});


describe('mark plausibility', () => {
    test('one beep found while both beeps were sent places no audio: it cannot tell which beep it heard', () => {
        const zero = fileZero({ start: { ctxTime: 1 }, end: { ctxTime: 60 } }, [59]);
        expect(zero.ctxZero).toBeNull();
    });
    test('one beep with only the start marker still anchors on it', () => {
        expect(fileZero({ start: { ctxTime: 1 } }, [0.5]).ctxZero).toBeCloseTo(0.5);
    });
    test('the end mark is the flash nearest its expected place, within the window', () => {
        expect(pickEndFlash([10, 20.1, 23.2], 23.0)).toBe(23.2);
        expect(pickEndFlash([10, 20.1], 23.0)).toBeNull();
        expect(pickEndFlash([22.4, 23.5], 23.0)).toBe(23.5);
    });
});
