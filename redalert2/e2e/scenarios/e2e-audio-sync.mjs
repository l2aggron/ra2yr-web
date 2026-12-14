// The recording's sound track (task yr-missing-yr-sounds, round 2: AC-19..AC-22).
// Atomic: one skirmish, one game sound played three times at marked moments.
//
// With E2E_VIDEO on, `launch` taps every AudioContext (lib/audio.mjs): the
// game's graph ends in a bus that feeds a MediaRecorder and, through a gain of
// exactly 0, the real output. The runner places the picture and the sound
// by the end mark (a white page and a beep in one task, after the scenario)
// and muxes them into the cut. This scenario plays a sound through the game's
// own `Sound.play` at three moments, and in the same JS task covers the page
// with a white overlay for FLASH_MS (a DOM overlay is in the recording, as
// lib/bodyLabels.mjs's tags are). After the save it finds, in the SAME saved
// file, each flash's first lit frame (ffmpeg signalstats) and each sound's
// onset in the track:
//
//   AC-19  the saved cut holds an audio stream (decoded by ffmpeg).
//   AC-20  each onset lies within ONSET_TOLERANCE_S of its flash -- picture
//          against sound. The cut must have been placed by the end mark
//          (`plan.by === 'marker'`); the onset against the wall clock is
//          printed beside it.
//   AC-21  every tapped context's path to the real output is a gain of 0, and
//          the game's context is one of them (its `destination` is the bus).
//   AC-22  with E2E_VIDEO off (run it as `E2E_VIDEO=0`), the page has no tap and
//          the game's context answers with the real AudioDestinationNode.
//
// The sound is picked in the page from SOUND_CANDIDATES: the first that
// sound.ini defines with samples, no Delay= (a random delay would move the onset
// on purpose) and no loop. Music and ambient are muted through the mixer, so
// the floor between the plays is the game's silence.
import { ChannelType } from '../../src/engine/sound/ChannelType.ts';
import { markAction } from '../lib/game.mjs';
import {
    audioState, flashOnsets, floorOf, installSoundLog, muteChannels, onsetAt, peakIn, readFrameLevels, readStreamStarts,
    readTrackLevels, waitForSound,
} from '../lib/audio.mjs';

export const description = 'recorded audio: the game sound track is in the cut, on time, and the machine stays silent';

/** AC-20's tolerance, from the task doc. */
const ONSET_TOLERANCE_S = 0.15;
/** How far above the track's floor an onset has to rise to count. */
const ONSET_RISE_DB = 20;
/** An onset is looked for from this long before its expected place. */
const ONSET_SEARCH_BEFORE_S = 0.5;
const SOUND_CANDIDATES = ['RobotTankSelectDeactivated', 'SlaveMinerDeployVoice', 'PsychicDominatorActivate',
    'BioReactorEnter', 'GrinderGrinding'];
const PLAYS = 3;
const GAP_MS = 2500;
/** How long the white overlay stays up at each play: several 25 fps frames even when the screencast stalls (150 ms lost two of three flashes, 2026-12-14). */
const FLASH_MS = 300;
/** A flash is matched to the onset nearest it within this window. */
const MATCH_WINDOW_S = 1.0;

/** What `run` hands `afterRecording`: the plays, by wall time. */
const state = { sound: null, plays: [] };

export async function run({ page, config, expect, section, log }) {
    state.sound = null;
    state.plays = [];
    await installSoundLog(page);
    const muted = await muteChannels(page, [ChannelType.Music, ChannelType.Ambient]);
    log(`  muted (Music ${ChannelType.Music}, Ambient ${ChannelType.Ambient}): ${JSON.stringify(muted)}`);
    const audio = await audioState(page);
    log(`  audio: ${JSON.stringify(audio)}`);

    if (!config.video) {
        section('AC-22: no recording, no tap');
        expect(audio.tap === null, 'AC-22: with E2E_VIDEO off the page has no audio tap', audio.tap);
        expect(audio.game?.realDestination === true,
            "AC-22: the game's AudioContext answers with the real AudioDestinationNode", audio.game);
        return;
    }

    section('AC-21: the tap and the game context');
    expect(!!audio.tap && audio.tap.length > 0, 'AC-21: the page has an audio tap with at least one context', audio.tap);
    expect(audio.game?.realDestination === false && audio.game?.destination === 'GainNode',
        "AC-21: the game's AudioContext is tapped (its destination is the bus)", audio.game);
    expect(audio.game?.state === 'running', "the game's AudioContext is running during the action", audio.game);
    expect((audio.tap ?? []).every((tap) => tap.monitorGain === 0),
        'AC-21: every tapped context reaches the real output only through a gain of 0',
        (audio.tap ?? []).map((tap) => ({ index: tap.index, monitorGain: tap.monitorGain })));
    expect((audio.tap ?? []).some((tap) => tap.recorder === 'recording'),
        'AC-19: a recorder is running', (audio.tap ?? []).map((tap) => tap.recorder));
    if ((audio.tap ?? []).length > 1) {
        log(`  NOTE: ${audio.tap.length} AudioContexts were tapped; the save muxes the latest one that began by the cut's start`);
    }

    const sound = await page.evaluate((candidates) => {
        const sound = window.__ra2debug.sound;
        for (const name of candidates) {
            const spec = sound.getSoundSpec(name);
            if (spec && spec.sounds.length && !spec.delay && !spec.loop) {
                return { name, volume: spec.volume, sounds: spec.sounds.length };
            }
        }
        return null;
    }, SOUND_CANDIDATES);
    expect(!!sound, 'a candidate sound is defined with samples, no delay and no loop', { candidates: SOUND_CANDIDATES });
    if (!sound) return;
    state.sound = sound;
    log(`  sound: ${JSON.stringify(sound)}`);

    await markAction(page, {
        caption: `e2e-audio-sync\nAC-19..AC-21: ${sound.name} plays ${PLAYS} times, ${GAP_MS / 1000} s apart`
            + '\nthe recorded track must hold each onset where the clock puts it',
    });
    for (let index = 0; index < PLAYS; index++) {
        const since = Date.now();
        // The overlay and the play share one task, so neither waits on the other.
        await page.evaluate(([name, channel, flashMs]) => {
            const flash = document.createElement('div');
            flash.style.cssText = 'position:fixed;inset:0;background:#fff;z-index:2147483647;pointer-events:none;';
            document.body.appendChild(flash);
            window.__ra2debug.sound.play(name, channel);
            setTimeout(() => flash.remove(), flashMs);
        }, [sound.name, ChannelType.Ui, FLASH_MS]);
        const logged = await waitForSound(page, sound.name, { sinceWall: since, timeoutMs: 2000 });
        expect(!!logged && logged.started, `play ${index + 1}: the game started ${sound.name}`, logged);
        if (logged) state.plays.push(logged);
        await page.waitForTimeout(GAP_MS);
    }
}

export async function afterRecording({ recording, config, expect, section, log, table }) {
    if (!config.video) return;
    section('AC-19, AC-20: the saved cut');
    expect(!!recording?.plan, 'the run saved a cut recording', recording);
    expect(!!recording?.audio, 'AC-19: the cut was muxed with the tapped audio', recording?.audio ?? recording?.close);
    if (!recording?.plan || !recording.audio) return;
    const track = readTrackLevels(config.ffmpeg, recording.file);
    expect(!track.error, 'AC-19: the saved recording has an audio stream ffmpeg decodes', track.error ?? {
        seconds: Number(track.seconds.toFixed(2)),
    });
    if (track.error) return;
    const video = readFrameLevels(config.ffmpeg, recording.file);
    expect(!video.error && video.frames.length > 0, 'AC-20: the saved recording has video frames ffmpeg reads',
        video.error ?? video.frames.length);
    if (video.error) return;
    const starts = readStreamStarts(config.ffmpeg, recording.file);
    expect(!starts.error, 'the stream start times of the saved recording are readable (ffprobe)', starts.error);
    if (starts.error) return;
    // The decoded PCM's sample 0 sits at the audio stream's start (a negative
    // start is the opus pre-skip, dropped by the decoder); a frame's pts is absolute.
    const audioStartS = Math.max(0, starts.audio ?? 0);
    const floor = floorOf(track);
    const threshold = Math.max(floor + ONSET_RISE_DB, -70);
    const flashes = flashOnsets(video.frames);
    const lumas = video.frames.map((frame) => frame.y).sort((a, b) => a - b);
    log(`  track: ${track.seconds.toFixed(2)} s, floor ${floor.toFixed(1)} dBFS, onset threshold ${threshold.toFixed(1)} dBFS;`
        + ` stream starts video ${starts.video} s, audio ${starts.audio} s;`
        + ` ${video.frames.length} frames, luma median ${lumas[Math.floor(lumas.length / 2)].toFixed(1)}, max ${lumas.at(-1).toFixed(1)};`
        + ` flashes at ${flashes.map((t) => t.toFixed(3)).join(', ')} s`);
    expect(recording.plan.by === 'marker', 'AC-20: the cut was placed by the end mark', recording.plan);
    log(`  close ${recording.close.ms} ms; cut by \`${recording.plan.by}\` from ${recording.plan.startS ?? '-'} s of the raw video;`
        + ` audio from ${recording.audio.seek} s of its file, tempo ${recording.audio.tempo},`
        + ` ${recording.audio.beeps} beep(s), ${recording.audio.dropMs ?? '?'} ms of frames lost between them`);
    const rows = state.plays.map((play, index) => {
        const expected = (play.wall - recording.plan.startWall) / 1000;
        const flash = flashes.find((t) => Math.abs(t - expected) <= MATCH_WINDOW_S) ?? null;
        const searchFrom = (flash ?? expected) - ONSET_SEARCH_BEFORE_S;
        const onsetInTrack = onsetAt(track, searchFrom - audioStartS, searchFrom - audioStartS + 1.5 + ONSET_SEARCH_BEFORE_S,
            threshold);
        const onset = onsetInTrack === null ? null : onsetInTrack + audioStartS;
        const offsetMs = onset === null || flash === null ? null : Math.round((onset - flash) * 1000);
        return {
            play: index + 1,
            expectedS: Number(expected.toFixed(3)),
            flashS: flash === null ? null : Number(flash.toFixed(3)),
            onsetS: onset === null ? null : Number(onset.toFixed(3)),
            offsetMs,
            wallErrorMs: onset === null ? null : Math.round((onset - expected) * 1000),
            pictureErrorMs: flash === null ? null : Math.round((flash - expected) * 1000),
            peakDb: Number(peakIn(track, expected - audioStartS, expected - audioStartS + 0.5).db.toFixed(1)),
        };
    });
    table(`  ${state.sound?.name}: flash on the picture vs onset in the track, same file (offset = onset - flash)`, rows,
        ['play', 'expectedS', 'flashS', 'onsetS', 'offsetMs', 'wallErrorMs', 'pictureErrorMs', 'peakDb']);
    expect(rows.length === PLAYS, `all ${PLAYS} plays were logged`, rows.length);
    expect(flashes.length === PLAYS, `AC-20: the picture holds ${PLAYS} flashes`, flashes);
    for (const row of rows) {
        expect(row.offsetMs !== null && Math.abs(row.offsetMs) <= ONSET_TOLERANCE_S * 1000,
            `AC-20: play ${row.play}: the sound's onset lies within ${ONSET_TOLERANCE_S * 1000} ms of its flash on the picture`,
            row);
    }
}
