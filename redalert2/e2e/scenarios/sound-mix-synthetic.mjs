// Task campaign-audio-crackle: the game's own AudioSystem renders pure tones into a buffer, and the
// samples are read back. No game sound is used and nothing reaches the speakers (OfflineAudioContext).
//
//   E2E_VIDEO=0 E2E_GAME_SPEED=6 bun run e2e sound-mix-synthetic
//
// A tone is smooth: its second difference is tiny. A jump of the gain or a cut shows as a spike of it.
export const description = 'pure tones through the real mixer: no click on a volume, pan or stop, no clipping';
export const boot = 'menu';

export async function run({ page, expect, log }) {
    const r = await page.evaluate(async () => {
        const { AudioSystem } = await import('/src/engine/sound/AudioSystem.ts');
        const { Mixer } = await import('/src/engine/sound/Mixer.ts');
        const { ChannelType: C } = await import('/src/engine/sound/ChannelType.ts');
        const RATE = 48000;
        const tone = (hz, seconds, level = 0.5) => {
            const n = Math.round(seconds * 22050), view = new DataView(new ArrayBuffer(44 + n * 2));
            const text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
            text(0, 'RIFF'); view.setUint32(4, 36 + n * 2, true); text(8, 'WAVEfmt '); view.setUint32(16, 16, true);
            view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, 22050, true);
            view.setUint32(28, 44100, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
            text(36, 'data'); view.setUint32(40, n * 2, true);
            for (let i = 0; i < n; i++) view.setInt16(44 + 2 * i, Math.round(32767 * level * Math.sin(2 * Math.PI * hz * i / 22050)), true);
            const bytes = new Uint8Array(view.buffer);
            return { getData: () => bytes };
        };
        const RealContext = window.AudioContext;
        const render = async (seconds, master, play, steps = []) => {
            const ctx = new OfflineAudioContext(2, seconds * RATE, RATE);
            const mixer = new Mixer();
            mixer.setVolume(C.Master, master);
            const system = new AudioSystem(mixer);
            window.AudioContext = function () { return ctx; };
            try { system.initialize(); } finally { window.AudioContext = RealContext; }
            const handle = play(system);
            await new Promise((resolve) => setTimeout(resolve, 200)); // decodeAudioData
            for (const [at, step] of steps) ctx.suspend(at).then(() => { step(handle); ctx.resume(); });
            return (await ctx.startRendering()).getChannelData(0);
        };
        const click = (x) => {
            let worst = 0;
            for (let i = 0.05 * RATE; i < x.length; i++) worst = Math.max(worst, Math.abs(x[i] - 2 * x[i - 1] + x[i - 2]));
            return worst;
        };
        const peak = (x) => x.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
        const one = (system) => system.playWavFile(tone(110, 1), C.Voice);
        const steps = (fn) => Array.from({ length: 30 }, (_, i) => [0.1 + i * 0.016, (h) => fn(h, i)]);
        const crowd = (system) => {
            for (let i = 0; i < 12; i++) system.playWavFile(tone(200 + 37 * i, 1, 0.8), C.Effect);
            for (const hz of [90, 300, 350, 500]) system.playWavFile(tone(hz, 1, 0.8), C.Voice);
        };
        const pure = await render(0.8, 1, one);
        return {
            pure: click(pure), purePeak: peak(pure.slice(0.1 * RATE)),
            volume: click(await render(0.8, 1, one, steps((h, i) => h.setVolume(1 - i * 0.02)))),
            pan: click(await render(0.8, 1, one, steps((h, i) => h.setPan(i * 0.03)))),
            stop: click(await render(0.8, 1, one, [[0.302, (h) => h.stop()]])),
            crowd: peak((await render(0.9, 1, crowd)).slice(0.05 * RATE)),
        };
    });
    log(`  ${JSON.stringify(r)}`);
    expect(Math.abs(r.purePeak - 0.5 * Math.SQRT1_2) < 0.01, 'AC-5 a sound below the limit passes unchanged', r.purePeak);
    // Before the fix: volume 0.0071, pan 0.0108, stop 0.1349.
    expect(r.volume < 0.001, 'AC-3 a volume step makes no click', r.volume);
    expect(r.pan < 0.001, 'AC-3 a pan step makes no click', r.pan);
    expect(r.stop < 0.003, 'AC-4 a stop makes no click', r.stop);
    expect(r.crowd <= 1, 'AC-5 sixteen loud tones at full sliders stay inside full scale', r.crowd);
}
