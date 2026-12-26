// The game's audio in a recording, and the numbers a scenario asserts on it.
//
// Playwright's `recordVideo` is video only. With E2E_VIDEO on, `launch` installs
// the tap below as an init script: every AudioContext's `destination` getter
// returns a bus GainNode instead of the hardware output. The bus feeds a
// MediaStreamAudioDestinationNode under a MediaRecorder (opus in webm, chunks
// shipped to Node through a binding) and, through a gain of exactly 0, the real
// destination -- so the graph stays connected the way the game built it while
// the machine plays nothing (AC-21). Playwright's own `--mute-audio` stays on;
// the recorder taps the graph, not the output device, so it hears through it.
//
// `saveVideo` cuts the picture and the sound from a mark in each: at the end
// of the take the page goes white and a beep enters the recorder in one task
// (`stop`); the cut's video starts the right number of wall seconds before the
// white frame (`markedPlan`), its audio the right number of context seconds
// before the beep (`fileZero`, `ctxAt`, `audioWindow`). One ffmpeg call muxes
// both (`cutArgs`). Without the marks the video is cut back from the file's
// end and saved without sound. e2e-audio-sync checks the result picture
// against sound (a flash on the page vs the onset in the track).
//
// After the save, `readTrackLevels` decodes the cut's audio and the pure
// helpers below (`onsetAt`, `peakIn`, `floorOf`) turn it into the onset and
// level a scenario checks a sound by.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

// libvpx defaults to one thread at its slowest speed: 46 s for a 12 s clip, 2.3 s with these flags.
const VIDEO_CODEC = ['-c:v', 'libvpx', '-deadline', 'good', '-cpu-used', '4', '-threads', '4', '-crf', '10', '-b:v', '2M'];

/** The name the page calls to hand Node a recorder event. */
export const AUDIO_BINDING = '__e2eAudioEvent';
/** MediaRecorder timeslice: the most a context close can cost. */
export const AUDIO_TIMESLICE_MS = 500;
export const AUDIO_MIME = 'audio/webm;codecs=opus';

/**
 * The init script, run in every document before the app's own code.
 *
 * Only `AudioContext` instances are tapped: an OfflineAudioContext renders to
 * a buffer, never to a device, and has no createMediaStreamDestination. The
 * recorder starts once its context is `running` -- a suspended context feeds
 * the stream nothing, and the file's t=0 has to be a moment we hold a wall time
 * for. `window.__e2eAudioTap` is the page-side handle: `status()` for a
 * scenario's checks, `stop()` for the runner's flush before the close.
 */
export function installAudioTap({
    binding, timesliceMs, mimeType, markerHz, markerS, markerGain, clockMs, flashMs, markGapMs,
}) {
    if (window.__e2eAudioTap) return;
    const descriptor = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'destination');
    const send = (message) => {
        const call = window[binding];
        if (typeof call !== 'function') {
            console.warn('[e2e audio tap] the binding is missing; dropped', message.type);
            return Promise.resolve();
        }
        return Promise.resolve(call(message)).catch((error) =>
            console.warn('[e2e audio tap] binding call failed', message.type, String(error)));
    };
    if (!descriptor?.get) {
        // Reported, not thrown: a page without the getter simply records no audio.
        console.warn('[e2e audio tap] BaseAudioContext.prototype.destination has no getter; no tap');
        return;
    }
    const realDestination = descriptor.get;
    // One id per document: a reload starts new contexts, and Node keys the
    // streams by document and context so a dead page's chunks never mix in.
    const doc = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const taps = new WeakMap();
    const list = [];
    const pending = new Set();
    const track = (promise) => {
        pending.add(promise);
        promise.finally(() => pending.delete(promise));
        return promise;
    };
    const toBase64 = (buffer) => {
        const bytes = new Uint8Array(buffer);
        let text = '';
        for (let at = 0; at < bytes.length; at += 0x8000) {
            text += String.fromCharCode.apply(null, bytes.subarray(at, at + 0x8000));
        }
        return btoa(text);
    };
    // A marker beep into the RECORDER's input only (the stream destination,
    // not the bus, so never the monitor), at context time `at`. Node finds it
    // in the file and so learns the file's t=0 on the context clock
    // (fileZero): no recorder event places it within 150 ms, and the context
    // clock itself falls behind the wall clock when rendering stalls (2.4 s
    // over a 77 s run, e2e-audio-sync 2026-12-14).
    const beep = (tap, at) => {
        const ctx = tap.ctx;
        const osc = ctx.createOscillator();
        osc.frequency.value = markerHz;
        const gain = ctx.createGain();
        gain.gain.value = markerGain;
        osc.connect(gain);
        gain.connect(tap.stream);
        osc.addEventListener('ended', () => { osc.disconnect(); gain.disconnect(); }, { once: true });
        osc.start(at);
        osc.stop(at + markerS);
    };
    // One (wall, context time) pair, read in one task -- the same now-to-now
    // relation a game sound started at `currentTime` has. Node maps the cut's
    // wall times onto the file through these (ctxAt).
    const sampleClock = (tap) => track(send({
        type: 'clock', doc, ctx: tap.index, wall: Date.now(), ctxTime: tap.ctx.currentTime,
    }));
    // Runs inside the `destination` getter and the statechange listener: a
    // throw here would reach the game's own audio graph, so it is reported
    // (console and Node) and the getter still hands out the bus.
    const startRecorderSafely = (tap) => {
        try {
            startRecorder(tap);
        } catch (error) {
            console.warn('[e2e audio tap] could not start the recorder of context', tap.index, String(error));
            track(send({ type: 'error', doc, ctx: tap.index, wall: Date.now(), error: `start: ${String(error)}` }));
        }
    };
    const startRecorder = (tap) => {
        if (tap.recorder || tap.ctx.state !== 'running') return;
        // 128 kb/s keeps opus fullband, so the marker beep above the game's
        // 11 kHz (22 kHz samples) survives the encoder.
        const recorder = new MediaRecorder(tap.stream.stream, { mimeType, audioBitsPerSecond: 128_000 });
        tap.recorder = recorder;
        tap.stopped = new Promise((resolve) => { recorder.addEventListener('stop', () => resolve(), { once: true }); });
        recorder.addEventListener('dataavailable', (event) => {
            if (!event.data || !event.data.size) return;
            const seq = tap.seq++;
            tap.bytes += event.data.size;
            track(event.data.arrayBuffer().then((buffer) =>
                send({ type: 'chunk', doc, ctx: tap.index, seq, data: toBase64(buffer) })));
        });
        recorder.addEventListener('start', () => {
            tap.startedWall = Date.now();
            track(send({ type: 'started', doc, ctx: tap.index, wall: tap.startedWall }));
        });
        recorder.addEventListener('error', (event) => {
            console.warn('[e2e audio tap] recorder error', String(event.error ?? event));
            track(send({ type: 'error', doc, ctx: tap.index, wall: Date.now(), error: String(event.error ?? event) }));
        });
        // The wall time of the start() call is the file's t=0; the `start`
        // event follows it by however long the recorder takes to come up.
        tap.beginWall = Date.now();
        recorder.start(timesliceMs);
        track(send({ type: 'begin', doc, ctx: tap.index, wall: tap.beginWall, mimeType }));
        // A second in: past the recorder's start-up (up to ~400 ms measured).
        // ceiling: a context that only starts running inside a scenario's
        // action puts this beep inside the cut; none of ours does.
        const at = tap.ctx.currentTime + 1.0;
        beep(tap, at);
        track(send({ type: 'marker', which: 'start', doc, ctx: tap.index, ctxTime: at }));
        sampleClock(tap);
        tap.clockTimer = setInterval(() => sampleClock(tap), clockMs);
    };
    const tapFor = (ctx) => {
        let tap = taps.get(ctx);
        if (tap) return tap;
        const real = realDestination.call(ctx);
        const bus = ctx.createGain();
        const monitor = ctx.createGain();
        monitor.gain.value = 0;
        bus.connect(monitor);
        monitor.connect(real);
        const stream = ctx.createMediaStreamDestination();
        bus.connect(stream);
        tap = {
            index: list.length, ctx, bus, monitor, stream, recorder: null, stopped: null, clockTimer: null,
            seq: 0, bytes: 0, reads: 0, beginWall: null, startedWall: null,
        };
        taps.set(ctx, tap);
        list.push(tap);
        track(send({ type: 'context', doc, ctx: tap.index, wall: Date.now(), state: ctx.state }));
        ctx.addEventListener('statechange', () => {
            track(send({ type: 'state', doc, ctx: tap.index, wall: Date.now(), state: ctx.state }));
            startRecorderSafely(tap);
        });
        startRecorderSafely(tap);
        return tap;
    };
    Object.defineProperty(BaseAudioContext.prototype, 'destination', {
        configurable: true,
        enumerable: descriptor.enumerable,
        get() {
            if (!(this instanceof AudioContext)) return realDestination.call(this);
            const tap = tapFor(this);
            tap.reads++;
            return tap.bus;
        },
    });
    window.__e2eAudioTap = {
        doc,
        /** What a scenario asserts AC-21 on: every tapped context and its monitor gain. */
        status: () => list.map((tap) => ({
            index: tap.index,
            state: tap.ctx.state,
            monitorGain: tap.monitor.gain.value,
            recorder: tap.recorder?.state ?? null,
            destinationReads: tap.reads,
            chunks: tap.seq,
            bytes: tap.bytes,
            beginWall: tap.beginWall,
            startedWall: tap.startedWall,
        })),
        /**
         * Mark the end of the take, stop every recorder and wait until its
         * last chunk has reached Node. The mark: in one task, a white page
         * (picture) and a beep at `currentTime` (sound) -- the same pair the
         * game's own sound and a scenario's flash make -- at one wall time.
         * Node finds the white frame in the raw video and the beep in the raw
         * audio and cuts both from there. After the scenario returned, so
         * outside the cut.
         */
        stop: async () => {
            const live = list.filter((tap) => tap.recorder && tap.recorder.state !== 'inactive');
            if (live.length) {
                // The cut ends where the scenario returned, right before this
                // call; the gap keeps the white page out of its last frames
                // (without it, the cut's last frame was white, 2026-12-14).
                await new Promise((resolve) => setTimeout(resolve, markGapMs));
                const flash = document.createElement('div');
                flash.style.cssText = 'position:fixed;inset:0;background:#fff;z-index:2147483647;pointer-events:none;';
                (document.body ?? document.documentElement).appendChild(flash);
                const wall = Date.now();
                for (const tap of live) {
                    const at = tap.ctx.currentTime;
                    beep(tap, at);
                    track(send({ type: 'marker', which: 'end', doc, ctx: tap.index, wall, ctxTime: at }));
                    sampleClock(tap);
                }
                track(send({ type: 'videoMarker', doc, wall }));
                await new Promise((resolve) => setTimeout(resolve, flashMs));
                flash.remove();
                // The beep has rendered and the recorder has its frames.
                await new Promise((resolve) => setTimeout(resolve, 300));
            }
            for (const tap of live) {
                clearInterval(tap.clockTimer);
                tap.recorder.stop();
            }
            await Promise.all(list.map((tap) => tap.stopped ?? Promise.resolve()));
            // A dataavailable fired by stop() queues its send after `stop`; let it land.
            await new Promise((resolve) => setTimeout(resolve, 50));
            await Promise.all([...pending]);
            return list.map((tap) => ({ index: tap.index, chunks: tap.seq, bytes: tap.bytes }));
        },
    };
}

/**
 * Node's side of the tap: every stream the page reported, by document and
 * context, with its chunks and the wall time its file starts at.
 */
export class AudioCapture {
    constructor() {
        this.streams = new Map();
        this.order = [];
        /** The wall time of the end mark's white page (`stop`), once the page made it. */
        this.videoMarker = null;
    }

    stream(doc, ctx) {
        const key = `${doc}:${ctx}`;
        let stream = this.streams.get(key);
        if (!stream) {
            stream = {
                key, doc, ctx, createdWall: null, beginWall: null, startedWall: null,
                markers: { start: null, end: null }, clock: [],
                states: [], chunks: new Map(), bytes: 0, errors: [],
            };
            this.streams.set(key, stream);
            this.order.push(stream);
        }
        return stream;
    }

    /** The binding's handler: one recorder event from the page. */
    receive(message) {
        if (!message || typeof message !== 'object') return;
        if (message.type === 'videoMarker') {
            this.videoMarker = { doc: message.doc, wall: message.wall };
            return;
        }
        const stream = this.stream(message.doc, message.ctx);
        switch (message.type) {
            case 'context': stream.createdWall = message.wall; stream.states.push([message.wall, message.state]); break;
            case 'state': stream.states.push([message.wall, message.state]); break;
            case 'begin': stream.beginWall = message.wall; break;
            case 'started': stream.startedWall = message.wall; break;
            case 'marker': stream.markers[message.which] = { wall: message.wall ?? null, ctxTime: message.ctxTime }; break;
            case 'clock': stream.clock.push([message.wall, message.ctxTime]); break;
            case 'chunk': {
                const bytes = Buffer.from(message.data, 'base64');
                stream.chunks.set(message.seq, bytes);
                stream.bytes += bytes.length;
                break;
            }
            case 'error': stream.errors.push(message.error); break;
            default: break;
        }
    }

    /**
     * Ask the page to stop its recorders and wait for the last chunks. Called
     * before the context closes; a page that is gone or does not answer within
     * `timeoutMs` is reported, and what already arrived is kept.
     */
    async flush(page, { log = console.log, timeoutMs = 5000 } = {}) {
        let timer;
        const deadline = new Promise((resolve) => { timer = setTimeout(() => resolve('timeout'), timeoutMs); });
        try {
            const result = await Promise.race([
                page.evaluate(() => window.__e2eAudioTap?.stop() ?? null),
                deadline,
            ]);
            if (result === 'timeout') log(`  (audio: the page did not stop its recorders within ${timeoutMs} ms)`);
            return result;
        } catch (error) {
            log(`  (audio: could not stop the recorders -- ${String(error).slice(0, 160)})`);
            return null;
        } finally {
            clearTimeout(timer);
        }
    }

    /**
     * The stream that recorded the window [fromWall, toWall]: of the streams
     * that hold data and began before `toWall`, the one that began LAST at or
     * before `fromWall` -- a context the game recreated (a reload, a new
     * AudioContext) leaves the older stream behind with more bytes but none of
     * the window. When none began by `fromWall`, the one with the most bytes.
     * The others are returned as `others` so the caller can say they exist
     * rather than drop them silently.
     */
    pick(fromWall, toWall) {
        const candidates = this.order.filter((stream) => stream.bytes > 0 && stream.beginWall !== null
            && stream.beginWall < toWall);
        const covering = candidates.filter((stream) => stream.beginWall <= fromWall)
            .sort((a, b) => b.beginWall - a.beginWall);
        const chosen = covering[0] ?? [...candidates].sort((a, b) => b.bytes - a.bytes)[0] ?? null;
        return {
            chosen,
            others: this.order.filter((stream) => stream !== chosen),
            covers: !!chosen && chosen.beginWall <= fromWall,
        };
    }

    /** Write a stream's chunks, in sequence order, as one webm file. */
    static write(stream, file) {
        const seqs = [...stream.chunks.keys()].sort((a, b) => a - b);
        const gaps = seqs.filter((seq, i) => seq !== i).length;
        fs.writeFileSync(file, Buffer.concat(seqs.map((seq) => stream.chunks.get(seq))));
        return { chunks: seqs.length, gaps };
    }
}

/** One line per stream, for the run log. */
export const describeStream = (stream) =>
    `ctx ${stream.ctx} of document ${stream.doc}: ${stream.bytes} B in ${stream.chunks.size} chunk(s), `
    + `recorder began ${stream.beginWall ? new Date(stream.beginWall).toISOString().slice(11, 23) : 'never'}`
    + (stream.errors.length ? `, errors: ${stream.errors.join('; ').slice(0, 160)}` : '');

/**
 * The cut in wall-clock terms, counted back from the video file's end
 * (`endWall`): the video is cut `seekFromEnd` seconds back from its end for
 * `duration` seconds, both rounded to 0.1 s as the cut always was.
 * `startWall` is the wall time of the cut's first frame. The fallback when the
 * end mark is not in the raw video (`markedPlan` is the cut with it).
 */
export function cutPlan({ endWall, tail, keep, lead }) {
    const seekFromEnd = Number((tail + lead).toFixed(1));
    const duration = Number((keep + lead).toFixed(1));
    return { seekFromEnd, duration, startWall: endWall - seekFromEnd * 1000, by: 'end' };
}

/**
 * The cut placed by the end mark: the white page whose first frame sits at
 * `flashS` seconds of the raw video was put up at `markerWall`, so the frame
 * of wall time `startWall` sits at `flashS - (markerWall - startWall) / 1000`.
 */
export function markedPlan({ flashS, markerWall, startWall, duration }) {
    return {
        startS: Number((flashS - (markerWall - startWall) / 1000).toFixed(3)),
        duration: Number(duration.toFixed(3)),
        startWall,
        by: 'marker',
    };
}

// How the picture and the sound are placed (task yr-missing-yr-sounds, round
// 2, measured by e2e-audio-sync on 2026-12-14).
//
// Neither file's own ends are on the wall clock closely enough. The video:
// Playwright pads the last frame by max(1 s, time since it) on stop
// (playwright-core lib/server/videoRecorder.js `stop`), so the end is about
// `closing` + 1 s -- its fallback anchor here -- but the flash on the picture
// still sat 34..187 ms off the wall clock over five runs. The audio: its t=0
// is neither the recorder's start() call nor its `start` event; over five
// runs the onset against the wall clock spread -342..+311 ms on either, and in
// one 77 s run the context clock fell 2.4 s behind the wall clock (beeps at
// both ends of the file). Onset minus flash, per run, with the video end on
// `closing` + 1 s: audio t=0 on start() -437..-36, on the `start` event
// -63..+213 ms; on `closedAt` + 0 the spread was wider still.
//
// So both are placed by a mark in the media themselves. At the end of the
// take (`__e2eAudioTap.stop`) the page goes white and a beep starts at
// `currentTime`, in one task, at one wall time; the cut's video starts at the
// white frame minus the wall seconds back to the cut start (`markedPlan`),
// and its audio at the beep minus the CONTEXT seconds back to it, read off
// (wall, currentTime) pairs the page samples every CLOCK_MS (`ctxAt`,
// `audioWindow`), and stretched by `tempo` when the context clock ran off the
// wall clock inside the cut. Measured with the marks (e2e-audio-sync, runs 7
// and 8 of 2026-12-14): onset minus flash -7/+133/+113 and -47/-27/-47 ms;
// the onset against the wall clock +16..+50 ms; the picture against the wall
// clock -97..+74 ms -- the screencast's frame delivery is what is left.

/** Which of the runner's close times the video file's end is counted from when there is no end mark. */
export const VIDEO_END_ANCHOR = 'closing';
/** Playwright's pad after the last frame (VideoRecorder.stop's 1 s minimum). */
export const VIDEO_END_PAD_MS = 1000;

/** The video file's end as a wall time: `anchor` ('closing' | 'closedAt') plus `padMs`. */
export const videoEndWall = ({ closing, closedAt }, anchor = VIDEO_END_ANCHOR, padMs = VIDEO_END_PAD_MS) =>
    (anchor === 'closing' ? closing : closedAt) + padMs;

/** The marker beep: a tone above anything the game's 22 kHz samples hold, 60 ms, at -12 dBFS. */
export const MARKER = { hz: 15_000, seconds: 0.06, gain: 0.25 };
/** How often the page samples (wall, context time), and how long the end mark's white page stays up. */
export const CLOCK_MS = 250;
export const END_FLASH_MS = 300;
/** How long after the scenario's return the end mark goes up: past the cut's last frame, with screencast jitter. */
export const END_MARK_GAP_MS = 500;

/**
 * The rising edges of a track (levels): each window that reaches
 * `thresholdDb` after at least `minGapS` under it. On the high-passed raw
 * audio these are the marker beeps.
 */
export function markerOnsets(track, thresholdDb = -40, minGapS = 0.5) {
    const onsets = [];
    let lastLoud = -Infinity;
    track.levels.forEach((level, index) => {
        if (level < thresholdDb) return;
        const atS = (index * track.windowMs) / 1000;
        if (atS - lastLoud > minGapS) onsets.push(atS);
        lastLoud = atS;
    });
    return onsets;
}

/**
 * The audio file's t=0 on the CONTEXT clock from its beeps: `markers` hold
 * each beep's context time (`{ start, end }`, `{ ctxTime }` or null),
 * `onsets` their seconds in the file (`markerOnsets`), the first the start
 * beep, the last the end beep. The end beep wins -- it is beside the cut; the
 * start beep stands in without it. `dropMs` is how far the two disagree:
 * frames the file lost between them.
 */
export function fileZero(markers, onsets) {
    // Both beeps were sent but one was found: it may be either, and taking the
    // end beep for the start one would misplace the audio by the whole take.
    const ambiguous = !!markers.start && !!markers.end && onsets.length === 1;
    const fromStart = markers.start && onsets.length >= 1 && !ambiguous ? markers.start.ctxTime - onsets[0] : null;
    const fromEnd = markers.end && onsets.length >= 2 ? markers.end.ctxTime - onsets.at(-1) : null;
    return {
        ctxZero: fromEnd ?? fromStart,
        fromStart,
        fromEnd,
        dropMs: fromStart !== null && fromEnd !== null ? Math.round((fromEnd - fromStart) * 1000) : null,
        beeps: onsets.length,
    };
}

/**
 * The context time at wall time `wall`, interpolated (extrapolated past the
 * ends) along `clock`, the page's `[wall, ctxTime]` samples in wall order.
 * Null without samples; a single sample extrapolates at the wall rate.
 */
export function ctxAt(clock, wall) {
    if (!clock.length) return null;
    if (clock.length === 1) return clock[0][1] + (wall - clock[0][0]) / 1000;
    let index = clock.findIndex(([at]) => at >= wall);
    if (index === -1) index = clock.length - 1;
    if (index === 0) index = 1;
    const [w0, c0] = clock[index - 1];
    const [w1, c1] = clock[index];
    return w1 === w0 ? c0 : c0 + ((c1 - c0) * (wall - w0)) / (w1 - w0);
}

/**
 * The audio of the cut [startWall, startWall + durationS]: `seek`, the file
 * second of its first frame (negative: the file starts later, delay it), and
 * `tempo`, the context seconds per wall second across the cut (1 when the
 * context clock kept time; the mux stretches the audio by it).
 */
export function audioWindow({ clock, ctxZero, startWall, durationS }) {
    const from = ctxAt(clock, startWall);
    const to = ctxAt(clock, startWall + durationS * 1000);
    return { seek: Number((from - ctxZero).toFixed(3)), tempo: Number(((to - from) / durationS).toFixed(5)) };
}

/** The marker beeps' seconds in `file`: its audio high-passed above the game's band (`markerOnsets`), or `{ error }`. */
export function readMarkerOnsets(ffmpeg, file) {
    const track = readTrackLevels(ffmpeg, file, { rate: 48000, windowMs: 5, filter: 'highpass=f=12000,highpass=f=12000' });
    if (track.error) return { error: track.error };
    return { onsets: markerOnsets(track) };
}

/**
 * The ffmpeg argument list for one cut: video, and the audio when there is
 * any. The video starts at `plan.startS` of the raw file (`markedPlan`) or
 * `plan.seekFromEnd` before its end (`cutPlan`); the audio (`{ file, seek,
 * tempo }`) at `seek` of its file, stretched by `tempo`.
 */
export function cutArgs({ raw, target, plan, crop = null, audio = null }) {
    const video = plan.startS != null ? ['-ss', plan.startS.toFixed(3)] : ['-sseof', `-${plan.seekFromEnd.toFixed(1)}`];
    const args = ['-v', 'error', '-y', ...video, '-i', raw];
    if (audio) {
        if (audio.seek > 0) args.push('-ss', audio.seek.toFixed(3));
        args.push('-i', audio.file);
    }
    args.push('-t', plan.startS != null ? plan.duration.toFixed(3) : plan.duration.toFixed(1));
    if (audio) args.push('-map', '0:v:0', '-map', '1:a:0');
    if (crop) args.push('-vf', crop);
    if (audio) {
        const tempo = audio.tempo ?? 1;
        const filters = [];
        if (Math.abs(tempo - 1) >= 1e-4) filters.push(`atempo=${tempo}`);
        // The delay is in seconds of the output, after the stretch.
        if (audio.seek < 0) filters.push(`adelay=${Math.round((-audio.seek / tempo) * 1000)}:all=1`);
        if (filters.length) args.push('-af', filters.join(','));
    }
    args.push(...VIDEO_CODEC);
    if (audio) args.push('-c:a', 'libopus', '-b:a', '128k');
    args.push(target);
    return args;
}

/**
 * Phases logged in wall time (`{ id, startWall, endWall }`) as seconds of the
 * cut (`{ id, startS, endS }`), clamped to [0, plan.duration].
 */
export function phasesInCut(phases, plan) {
    const toCut = (wall) => {
        const seconds = (wall - plan.startWall) / 1000;
        return Number(Math.min(plan.duration, Math.max(0, seconds)).toFixed(3));
    };
    return phases.map((phase) => ({ id: phase.id, startS: toCut(phase.startWall), endS: toCut(phase.endWall) }));
}

/** The ffmpeg argument list for a clip [fromS, fromS + lengthS] of a cut file. */
export function clipArgs({ source, target, fromS, lengthS }) {
    return ['-v', 'error', '-y', '-ss', fromS.toFixed(3), '-i', source, '-t', lengthS.toFixed(3),
        ...VIDEO_CODEC, '-c:a', 'libopus', '-b:a', '128k', target];
}

const SILENCE_DB = -120;

/**
 * RMS level per window, in dBFS, of signed 16-bit mono PCM. A window of digital
 * silence reads SILENCE_DB rather than -Infinity, so arithmetic on it stays finite.
 */
export function levelsFromPcm(samples, rate, windowMs = 10) {
    const size = Math.max(1, Math.round((rate * windowMs) / 1000));
    const levels = [];
    for (let at = 0; at + size <= samples.length; at += size) {
        let sum = 0;
        for (let i = at; i < at + size; i++) {
            const value = samples[i] / 32768;
            sum += value * value;
        }
        const rms = Math.sqrt(sum / size);
        levels.push(rms > 0 ? Math.max(SILENCE_DB, 20 * Math.log10(rms)) : SILENCE_DB);
    }
    return { windowMs, levels };
}

const windowIndex = (track, seconds) => Math.max(0, Math.floor((seconds * 1000) / track.windowMs));

/** The loudest window in [fromS, toS), with where it is. */
export function peakIn(track, fromS, toS) {
    let best = { db: SILENCE_DB, atS: null };
    const end = Math.min(track.levels.length, windowIndex(track, toS));
    for (let i = windowIndex(track, fromS); i < end; i++) {
        if (track.levels[i] > best.db) best = { db: track.levels[i], atS: (i * track.windowMs) / 1000 };
    }
    return best;
}

/** The track's quiet floor: the `fraction` quantile of its window levels. */
export function floorOf(track, fraction = 0.1) {
    if (!track.levels.length) return SILENCE_DB;
    const sorted = [...track.levels].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))];
}

/** The start of the first window in [fromS, toS) whose level reaches `thresholdDb`, or null. */
export function onsetAt(track, fromS, toS, thresholdDb) {
    const end = Math.min(track.levels.length, windowIndex(track, toS));
    for (let i = windowIndex(track, fromS); i < end; i++) {
        if (track.levels[i] >= thresholdDb) return (i * track.windowMs) / 1000;
    }
    return null;
}

/**
 * AC-24 for one logged start at `atS` seconds of the track: the sound has to
 * make an ONSET there, not ride on something already playing. The threshold is
 * `riseDb` over the floor but never below `minDb` (a digitally silent floor of
 * -120 dBFS would otherwise put the bar at -100, under any real sound's tail);
 * the `preS` before the start must stay under it, and the level must reach it
 * within `windowS` after. Margins are in dB (positive = clear of the bar).
 */
export function onsetCheck(track, atS, { floorDb, riseDb = 20, minDb = -70, windowS = 0.5, preS = 0.3 }) {
    const thresholdDb = Math.max(floorDb + riseDb, minDb);
    const pre = peakIn(track, atS - preS, atS);
    const peak = peakIn(track, atS, atS + windowS);
    const onsetS = onsetAt(track, atS, atS + windowS, thresholdDb);
    return {
        thresholdDb,
        preDb: pre.db,
        peakDb: peak.db,
        onsetMs: onsetS === null ? null : Math.round((onsetS - atS) * 1000),
        preMarginDb: thresholdDb - pre.db,
        peakMarginDb: peak.db - thresholdDb,
        ok: onsetS !== null && pre.db < thresholdDb,
    };
}

/**
 * Decode the first audio stream of `file` to mono PCM (through `filter`, an
 * ffmpeg audio filter, when given) and return its levels, or `{ error }` when
 * there is no audio stream or ffmpeg fails.
 */
export function readTrackLevels(ffmpeg, file, { rate = 16000, windowMs = 10, filter = null } = {}) {
    const result = spawnSync(ffmpeg, ['-v', 'error', '-i', file, '-map', '0:a:0', ...(filter ? ['-af', filter] : []),
        '-ac', '1', '-ar', String(rate), '-f', 's16le', '-'], { maxBuffer: 1024 * 1024 * 1024 });
    if (result.error) return { error: `${ffmpeg} did not run: ${result.error.message}` };
    if (result.status !== 0) return { error: `${ffmpeg} exited ${result.status}: ${String(result.stderr).trim().slice(0, 300)}` };
    const buffer = result.stdout;
    const samples = new Int16Array(buffer.buffer, buffer.byteOffset, Math.floor(buffer.length / 2));
    return { ...levelsFromPcm(samples, rate, windowMs), seconds: samples.length / rate };
}

/** Luma (YAVG, 16..235) a frame must reach to count as a flash frame. */
export const FLASH_LUMA = 180;

/**
 * ffmpeg arguments that print every video frame's pts and mean luma to
 * stdout; with `lastS`, only the file's last `lastS` seconds, pts kept absolute.
 */
export const frameLevelArgs = (file, lastS = null) => ['-v', 'error',
    ...(lastS ? ['-sseof', `-${lastS}`, '-copyts'] : []), '-i', file, '-map', '0:v:0',
    '-vf', 'signalstats,metadata=mode=print:key=lavfi.signalstats.YAVG:file=-', '-f', 'null', '-'];

/**
 * The `metadata=mode=print` output as `[{ t, y }]`: one entry per frame, `t`
 * its pts in seconds of the file, `y` its mean luma.
 */
export function parseFrameLevels(text) {
    const frames = [];
    let t = null;
    for (const line of String(text).split(/\r?\n/)) {
        const pts = /pts_time:(-?[\d.]+)/.exec(line);
        if (pts) {
            t = Number(pts[1]);
            continue;
        }
        const luma = /lavfi\.signalstats\.YAVG=(-?[\d.]+)/.exec(line);
        if (luma && t !== null) {
            frames.push({ t, y: Number(luma[1]) });
            t = null;
        }
    }
    return frames;
}

/** The pts of every frame that reaches `luma` after one that did not: each flash's first frame. */
/**
 * Of the flash onsets in the raw video, the end mark: the one nearest
 * `expectedS` (where the close clock puts the mark; measured error 34..187 ms)
 * and within `windowS` of it, else null -- a bright frame elsewhere (a play
 * flash, a white page a scenario left up) must not become the mark.
 */
export const END_MARK_WINDOW_S = 1.0;
export function pickEndFlash(onsets, expectedS, windowS = END_MARK_WINDOW_S) {
    let best = null;
    for (const t of onsets) {
        if (Math.abs(t - expectedS) <= windowS && (best === null || Math.abs(t - expectedS) < Math.abs(best - expectedS))) best = t;
    }
    return best;
}

export function flashOnsets(frames, luma = FLASH_LUMA) {
    const onsets = [];
    let lit = false;
    for (const frame of frames) {
        const now = frame.y >= luma;
        if (now && !lit) onsets.push(frame.t);
        lit = now;
    }
    return onsets;
}

/** Every video frame's pts and luma in `file` (its last `lastS` seconds with it; `parseFrameLevels`), or `{ error }`. */
export function readFrameLevels(ffmpeg, file, { lastS = null } = {}) {
    const result = spawnSync(ffmpeg, frameLevelArgs(file, lastS), { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    if (result.error) return { error: `${ffmpeg} did not run: ${result.error.message}` };
    if (result.status !== 0) return { error: `${ffmpeg} exited ${result.status}: ${String(result.stderr).trim().slice(0, 300)}` };
    return { frames: parseFrameLevels(result.stdout) };
}

/** The ffprobe beside `ffmpeg` (same directory, same extension), or bare `ffprobe`. */
export const ffprobeOf = (ffmpeg) => ffmpeg.replace(/ffmpeg(\.exe)?$/i, (_match, ext) => `ffprobe${ext ?? ''}`);

/**
 * `start_time` of the first video and the first audio stream of `file`, in
 * seconds: the decoded PCM's first sample sits at max(0, audio) -- a negative
 * audio start is the opus pre-skip the decoder drops -- and a frame's pts is
 * already absolute. `{ error }` when ffprobe fails.
 */
export function readStreamStarts(ffmpeg, file) {
    const ffprobe = ffprobeOf(ffmpeg);
    const result = spawnSync(ffprobe, ['-v', 'error', '-show_entries', 'stream=codec_type,start_time', '-of', 'json', file],
        { encoding: 'utf8' });
    if (result.error) return { error: `${ffprobe} did not run: ${result.error.message}` };
    if (result.status !== 0) return { error: `${ffprobe} exited ${result.status}: ${String(result.stderr).trim().slice(0, 300)}` };
    const streams = JSON.parse(result.stdout).streams ?? [];
    const start = (type) => {
        const stream = streams.find((s) => s.codec_type === type);
        return stream ? Number(stream.start_time) : null;
    };
    return { video: start('video'), audio: start('audio'), streams: streams.map((s) => s.codec_type) };
}

/**
 * Log every sound the game starts, in the page, from now on: `Sound.playWithOptions`
 * is the one call both the flat sounds (`Sound.play`) and the positional ones
 * (`WorldSound.playEffect`) go through, so wrapping it on the instance
 * `__ra2debug.sound` (wired in Gui.ts) hears all of them. Each entry carries the sound.ini name,
 * the channel, the volume it was asked at, whether a playback started, and the
 * wall time (`Date.now()`, the clock the recording is cut by).
 *
 * The plays that bypass sound.ini -- EVA (Eva.ts) and taunts call
 * `audioSystem.playWavFile` directly -- are logged too, as `wav:<file>` with
 * `direct: true`, so a sound in a scenario's quiet window can be named.
 */
export const installSoundLog = (page) => page.evaluate(() => {
    const sound = window.__ra2debug?.sound;
    if (!sound || typeof sound.playWithOptions !== 'function') {
        throw new Error('installSoundLog: __ra2debug.sound has no playWithOptions (Gui wires it)');
    }
    if (!sound.__e2eSoundLog) {
        const original = sound.playWithOptions;
        const entries = [];
        let inSpecPlay = 0;
        sound.playWithOptions = function playWithOptionsLogged(spec, channel, volume, pan, limit, loops) {
            inSpecPlay++;
            let handle;
            try {
                handle = original.call(this, spec, channel, volume, pan, limit, loops);
            } finally {
                inSpecPlay--;
            }
            entries.push({ name: spec?.name ?? null, channel, volume, wall: Date.now(), started: !!handle });
            return handle;
        };
        const audioSystem = sound.audioSystem ?? window.__ra2debug?.audioSystem;
        if (audioSystem && typeof audioSystem.playWavFile === 'function') {
            const playWavFile = audioSystem.playWavFile;
            audioSystem.playWavFile = function playWavFileLogged(file, channel, volume = 1, ...rest) {
                const handle = playWavFile.call(this, file, channel, volume, ...rest);
                if (!inSpecPlay) {
                    let name = file?.filename || file?.name || null;
                    if (!name && typeof file?.asFile === 'function') name = file.asFile().name || null;
                    entries.push({
                        name: `wav:${name ?? `channel${channel}`}`, direct: true, channel, volume, wall: Date.now(), started: !!handle,
                    });
                }
                return handle;
            };
        }
        sound.__e2eSoundLog = entries;
    }
    return sound.__e2eSoundLog.length;
});

/**
 * Whether a page console error or an uncaught page error concerns the game's
 * audio decode or playback. Narrow on purpose: the message names a decode
 * failure (`decodeAudioData`'s EncodingError "Unable to decode audio data",
 * AudioSystem's "Failed to decode wav file", an uninitialised audio system),
 * or the error was raised from the sound code (`src/engine/sound/`,
 * `SoundHandler`) by its console location or its stack.
 */
export const AUDIO_ERROR_TEXT = /Unable to decode audio data|EncodingError|Failed to decode wav file|audio system is not initialized|decodeAudioData/i;
export const AUDIO_ERROR_SOURCE = /engine\/sound\/|SoundHandler|AudioSystem/;
export const isAudioError = ({ text = '', url = '', stack = '' }) =>
    AUDIO_ERROR_TEXT.test(text) || AUDIO_ERROR_SOURCE.test(url) || AUDIO_ERROR_SOURCE.test(stack);

/**
 * Collect, from now on, every console error and page error of `page` that
 * `isAudioError` matches, with its wall time. `since(wall)` lists those at or
 * after `wall`; `stop()` detaches the listeners.
 */
export function watchAudioErrors(page) {
    const entries = [];
    const onConsole = (message) => {
        if (message.type() !== 'error') return;
        const text = message.text();
        const url = message.location()?.url ?? '';
        if (isAudioError({ text, url })) entries.push({ wall: Date.now(), kind: 'console', text: text.slice(0, 300), url });
    };
    const onPageError = (error) => {
        const text = String(error);
        const stack = String(error?.stack ?? '');
        if (isAudioError({ text, stack })) entries.push({ wall: Date.now(), kind: 'pageerror', text: text.slice(0, 300) });
    };
    page.on('console', onConsole);
    page.on('pageerror', onPageError);
    return {
        since: (wall) => entries.filter((entry) => entry.wall >= wall),
        stop: () => {
            page.off('console', onConsole);
            page.off('pageerror', onPageError);
        },
    };
}

/** The sounds logged since `sinceWall` (all of them by default). */
export const readSoundLog = (page, sinceWall = 0) => page.evaluate((since) =>
    (window.__ra2debug?.sound?.__e2eSoundLog ?? []).filter((entry) => entry.wall >= since), sinceWall);

/**
 * Wait until the game starts a sound called `name` at or after `sinceWall`;
 * returns that log entry, or null after `timeoutMs`.
 */
export async function waitForSound(page, name, { sinceWall = 0, timeoutMs = 10_000, pollMs = 100 } = {}) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        const hit = (await readSoundLog(page, sinceWall)).find((entry) => entry.name === name);
        if (hit) return hit;
        if (Date.now() > deadline) return null;
        await page.waitForTimeout(pollMs);
    }
}

/**
 * Mute the music and the ambient channels through the game's own mixer
 * (`Mixer.setMuted`, the call the game makes itself while a menu is up), so
 * a recording about one sound effect does not carry a soundtrack over it.
 * `channels` are ChannelType values; returns their muted flags as read back.
 */
export const muteChannels = (page, channels) => page.evaluate((wanted) => {
    const mixer = window.__ra2debug?.mixer;
    if (!mixer) throw new Error('muteChannels: no __ra2debug.mixer (Gui wires it)');
    for (const channel of wanted) mixer.setMuted(channel, true);
    return Object.fromEntries(wanted.map((channel) => [channel, mixer.isMuted(channel)]));
}, channels);

/**
 * The tap as the page sees it, plus the game's own AudioContext: its state and
 * whether its `destination` answers with the tap's bus (a GainNode) or with a
 * real AudioDestinationNode. `tap` is null when no tap is installed (AC-22).
 */
export const audioState = (page) => page.evaluate(() => {
    const context = window.__ra2debug?.audioSystem?.audioContext ?? null;
    const destination = context?.destination ?? null;
    return {
        tap: window.__e2eAudioTap ? window.__e2eAudioTap.status() : null,
        game: context ? {
            state: context.state,
            destination: destination?.constructor?.name ?? null,
            realDestination: destination instanceof AudioDestinationNode,
        } : null,
    };
});
