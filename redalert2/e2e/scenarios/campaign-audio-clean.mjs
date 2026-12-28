// Task campaign-audio-crackle: what the game's own sound graph does while a campaign mission runs.
//
//   E2E_VIDEO=0 E2E_GAME_SPEED=6 bun run e2e campaign-audio-clean
//
// A probe under the Web Audio prototypes counts the things a player hears as crackle: a gain or a pan
// that jumps under a playing sound, a sound cut off at full level, a repeat that starts late and piles
// up on the next one, and samples of the final mix above full scale. The page stays muted (Playwright's
// --mute-audio), so the probe sees the mix and the speakers get nothing.
//
// Env: E2E_CAC_BUILT=1 runs against a served `dist` instead of the dev server;
// E2E_CAC_SECONDS (default 45) is the play time, E2E_CAC_MASTER=1 puts every slider at its top.
import { markAction, caption, revealCast, frameCast } from '../lib/game.mjs';

export const description = 'a campaign mission at speed 6: no jump, cut, pile-up or clipping in the mix';
export const boot = 'mission';
export const mission = process.env.E2E_MISSION || 'all01umd.map';
const SECONDS = Number(process.env.E2E_CAC_SECONDS ?? 45);

function installProbe() {
    const probe = window.__audioProbe = { jumps: 0, panJumps: 0, cuts: 0, late: [], sources: 0, playing: 0, maxPlaying: 0,
        clipped: 0, peak: 0, blocks: 0, contexts: [], base: [], stalls: [] };
    const next = new WeakMap(), owner = new WeakMap(), live = new Set();
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (to, ...rest) {
        next.set(this, to);
        if (to instanceof AudioDestinationNode && this.context instanceof AudioContext) {
            const ctx = this.context;
            probe.contexts.push(ctx);
            probe.base.push([performance.now(), ctx.currentTime]);
            const code = `registerProcessor('mix-probe', class extends AudioWorkletProcessor {
                constructor() { super(); this.p = 0; this.c = 0; this.n = 0; }
                process([input]) {
                    for (const ch of input) for (const v of ch) { const a = Math.abs(v); if (a > this.p) this.p = a; if (a > 1) this.c++; }
                    if (++this.n === 100) { this.port.postMessage([this.p, this.c]); this.p = this.c = this.n = 0; }
                    return true;
                } });`;
            ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))).then(() => {
                const tap = new AudioWorkletNode(ctx, 'mix-probe', { numberOfOutputs: 0 });
                tap.port.onmessage = ({ data: [peak, clipped] }) => {
                    probe.blocks++; probe.clipped += clipped; probe.peak = Math.max(probe.peak, peak);
                };
                connect.call(this, tap);
            }).catch((error) => { probe.error = String(error); });
        }
        return connect.call(this, to, ...rest);
    };
    const audible = (source) => {
        for (let node = next.get(source); node; node = next.get(node)) {
            if (node instanceof GainNode) return node.gain.value > 0.02;
        }
        return false;
    };
    const { start, stop } = AudioBufferSourceNode.prototype;
    AudioBufferSourceNode.prototype.start = function (when = 0, ...rest) {
        const now = this.context.currentTime;
        probe.sources++;
        const rec = { from: Math.max(when, now), to: Math.max(when, now) + (this.loop ? Infinity : this.buffer.duration / this.playbackRate.value) };
        owner.set(this, rec); live.add(this);
        for (let node = next.get(this), i = 0; node && i < 2; node = next.get(node), i++) {
            if (node.gain) owner.set(node.gain, rec);
            if (node.pan) owner.set(node.pan, rec);
        }
        if (when && when < now - 0.02) probe.late.push([+(now - when).toFixed(3), +this.buffer.duration.toFixed(3), audible(this)]);
        for (const s of live) if (owner.get(s).to < now) live.delete(s);
        probe.playing = live.size; probe.maxPlaying = Math.max(probe.maxPlaying, live.size);
        return start.call(this, when, ...rest);
    };
    AudioBufferSourceNode.prototype.stop = function (when = 0) {
        const rec = owner.get(this), now = this.context.currentTime;
        if (rec && when <= now && rec.from < now && rec.to > now + 0.01 && audible(this)) probe.cuts++;
        live.delete(this);
        return stop.call(this, when);
    };
    const value = Object.getOwnPropertyDescriptor(AudioParam.prototype, 'value');
    Object.defineProperty(AudioParam.prototype, 'value', {
        ...value,
        set(v) {
            const rec = owner.get(this);
            const old = value.get.call(this);
            if (rec) {
                const now = window.__audioProbe.contexts.at(-1)?.currentTime ?? 0;
                if (rec.from < now && rec.to > now && Math.abs(old - v) > 0.005) probe[this.minValue === -1 ? 'panJumps' : 'jumps']++;
            }
            value.set.call(this, v);
        },
    });
    let last = performance.now();
    setInterval(() => { const now = performance.now(); if (now - last > 150) probe.stalls.push(Math.round(now - last)); last = now; }, 20);
}

export async function beforeMission(page) {
    await page.addInitScript(installProbe); // the built game opens faster than an unawaited script registers
}

const read = (page) => page.evaluate(() => {
    const p = window.__audioProbe, ctx = p.contexts.at(-1), [w, c] = p.base.at(-1) ?? [0, 0];
    return { ...p, contexts: p.contexts.length, base: undefined, late: p.late.length, lateAudible: p.late.filter((l) => l[2]).length,
        lateWorst: p.late.sort((a, b) => b[0] - a[0]).slice(0, 5), stalls: p.stalls.length, stallWorst: Math.max(0, ...p.stalls),
        state: ctx?.state, wall: (performance.now() - w) / 1000, clock: ctx ? ctx.currentTime - c : 0,
        tick: window.__ra2debug.game.currentTick };
});

export async function run({ page, config, expect, section, log }) {
    const home = await page.evaluate(() => {
        window.__e2eCast = {};
        const at = window.__ra2debug.game.map.getStartViewLocation();
        return at ? { rx: at.x, ry: at.y } : null;
    });
    // The framing helpers import source modules, which the built game does not serve.
    if (!process.env.E2E_CAC_BUILT) {
        await revealCast(page, [], { extraTiles: [home] });
        await frameCast(page, [], { extraTiles: [home] });
    }
    await markAction(page, { caption: `campaign-audio-clean: ${mission} at speed ${config.gameSpeed}\nthe mission's own sounds` });
    if (process.env.E2E_CAC_MASTER) {
        await page.evaluate(() => { const m = window.__ra2debug.gameScreen.mixer; for (let c = 0; c < 7; c++) m.setVolume(c, 1); });
    }
    section(`${SECONDS} s of play, the camera scrolls to both sides`);
    await page.mouse.click(400, 300);
    await page.evaluate(async () => {
        // The built game has no source modules: there the list of held sounds stays empty.
        const { WorldSound } = await import('/src/engine/sound/WorldSound.ts').catch(() => ({}));
        if (!WorldSound) return;
        const clean = WorldSound.prototype.cleanOldInstances;
        WorldSound.prototype.cleanOldInstances = function () { window.__worldSound = this; return clean.call(this); };
    });
    const before = await read(page);
    const { width, height } = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    for (let i = 0; i < SECONDS / 5; i++) {
        await page.mouse.move(i % 2 ? 1 : width - 2, height / 2);
        await page.waitForTimeout(1200);
        await page.mouse.move(width / 3, height / 2);
        await page.waitForTimeout(3800);
        if (i === 3) await caption(page, 'campaign-audio-clean: jumps, cuts, late repeats and clipping are counted');
    }
    const after = await read(page);
    const held = await page.evaluate(() => {
        const rows = {};
        for (const { spec, volume, loop } of window.__worldSound?.soundInstances ?? []) {
            const row = rows[spec.name] ??= { loop, all: 0, heard: 0 };
            row.all++;
            if (volume > 0) row.heard++;
        }
        return Object.entries(rows).sort((a, b) => b[1].all - a[1].all).slice(0, 25);
    });
    log(`  world sounds held: ${held.map(([name, r]) => `${name}${r.loop ? ' loop' : ''} ${r.heard}/${r.all}`).join(', ')}`);
    log(`  before ${JSON.stringify(before)}`);
    log(`  after  ${JSON.stringify(after)}`);
    expect(after.state === 'running' && after.blocks > before.blocks && after.sources > before.sources,
        'the mission played sounds and the probe heard the mix', { sources: after.sources - before.sources, blocks: after.blocks });
    const wall = after.wall - before.wall, clock = after.clock - before.clock;
    expect(after.maxPlaying <= 100, 'AC-1 at most 100 sound sources play at once', after.maxPlaying);
    log(`  audio clock ${clock.toFixed(1)} s in ${wall.toFixed(1)} s of wall time, ${((after.sources - before.sources) / wall).toFixed(0)} new sources a second`);
    expect(clock > wall * 0.98, 'AC-2 the audio clock keeps up with the wall clock', { clock, wall });
    expect(after.jumps + after.panJumps === 0, 'AC-3 no gain or pan jumps under a playing sound', { jumps: after.jumps, pan: after.panJumps });
    expect(after.cuts === 0, 'AC-4 no sound is cut off at full level', after.cuts);
    expect(after.clipped === 0, 'AC-5 the mix stays inside full scale', { clipped: after.clipped, peak: after.peak });
}
