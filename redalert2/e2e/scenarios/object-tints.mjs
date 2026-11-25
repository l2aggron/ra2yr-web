// Object tints as retail draws them -- task yr-object-tints-retail (yr-port
// 5.4t), SPEC-ICC-30..35, SPEC-BSRK-13. Atomic: one row, one fixed view, one
// Iron Curtain.
//
// Retail gives a techno's blit a brightness and a tint word. Under the Iron
// Curtain the brightness runs a pulse (the stage automaton @0x70E5A0 in the
// simulation, the curve @0x70E380 in the draw): an opening flash to 2x, a fall
// to 0.2x, a 0.2x <-> 0.5x breath every 24 ticks, and a closing flash over the
// last 30 ticks. The tint word of a curtained vehicle is [ColorAdd]
// IronCurtainColor, which stock rules set to 0 = None: the tank goes dark, not
// red. A berserk unit carries BerserkColor=4, HighRed.
//
// The row, left to right (offsets in tiles from the corridor start), all the
// local player's own, all frozen (no moving, no shooting):
//   +1  C  Grizzly, untouched        -- the control: light = base light
//   +4  T  Grizzly under the curtain -- AC-16, AC-17
//   +7  B  Grizzly, berserk          -- AC-18
//   +9  I  GI, berserk               -- AC-18 (the sprite path)
// The curtain is put on T the way IronCurtainEffect does it
// (`invulnerableTrait.setActiveFor(IronCurtainDuration, tick)`); the berserk
// through `berserkTrait.refresh`, the call a Psychedelic warhead makes.
//
// Two series are recorded for T. `sim`: one row per simulation tick, read in
// the trait's own tick, so no tick is missed. `frames`: one row per rendered
// frame, read after the renderable's update, with the light it just wrote.
//
// Red: E2E_TINT_BREAK=renderer makes the three renderables skip the tint; the
// light stays at the base and every light expectation fails, while the
// simulation's stage series still holds.
import { installProbe, stageCorridor } from '../lib/targeting.mjs';
import { caption, frameCast, markAction, revealCast } from '../lib/game.mjs';

export const description =
    'Object tints: a tank under the Iron Curtain follows retail\'s brightness pulse tick by tick with no colour, '
    + 'a berserk tank and a berserk GI are tinted HighRed';

const TANK = 'MTNK';
const GI = 'E1';
const CORRIDOR = 10;
const BERSERK_TICKS = Number(process.env.E2E_TINT_BERSERK_TICKS ?? 1200);
const BREAK = process.env.E2E_TINT_BREAK ?? '';
const HIGH_RED = 24 / 31;
const LIGHT_CEILING = 2;
const EPS = 1e-6;

/** The curve @0x70E380, in 1/256ths (gamemd.exe.c:644398-644431). */
function factor(stage, rem) {
    switch (stage) {
        case 1: return Math.trunc(((12 - rem) * 256) / 6);
        case 2: case 8: return 512;
        case 3: return Math.trunc((461 * rem + 1020) / 20);
        case 4: return Math.trunc((1024 - 77 * rem) / 8);
        case 5: return Math.trunc((77 * rem + 816) / 16);
        case 6: return 51;
        case 7: return Math.trunc((3072 - 461 * rem) / 6);
        case 9: return Math.trunc(((rem + 20) * 256) / 20);
        default: return 256;
    }
}

/** The light the renderer owes for a base light under factor `f`. */
const litBy = (base, f) => (f > 256 ? Math.min(LIGHT_CEILING, (base * f) / 256) : (base * f) / 256);

/**
 * The stage runs a curtain of `duration` ticks goes through when its stage 3
 * rolled `roll`: [stage, ticks] in order, from the automaton's rules, in
 * closed form. Tick `duration` itself ends the curtain (stage 0).
 */
function expectedRuns(duration, roll) {
    const runs = [[1, 6], [2, 4], [3, 20 + roll]];
    let tick = 30 + roll; // the last tick of stage 3
    // The breath repeats while 54 or more curtain ticks are left when a stage 5 ends.
    do {
        runs.push([4, 8], [5, 16]);
        tick += 24;
    } while (duration - (tick + 1) >= 54);
    const closing = duration - 30; // the tick stage 7 starts on
    runs.push([6, closing - (tick + 1)], [7, 6], [8, 4], [9, 20]);
    return runs;
}

const runLengths = (series) => {
    const runs = [];
    for (const stage of series) {
        if (runs.length && runs[runs.length - 1][0] === stage) runs[runs.length - 1][1]++;
        else runs.push([stage, 1]);
    }
    return runs;
};

const episode = (page, corridor, how) => page.evaluate(async ([rx, ry, TANK, GI, berserkTicks, how]) => {
    const api = window.__aq;
    const game = api.game;
    const manager = window.__ra2debug.renderableManager;
    const C = api.spawn(TANK, api.me, rx + 1, ry);
    const T = api.spawn(TANK, api.me, rx + 4, ry);
    const B = api.spawn(TANK, api.me, rx + 7, ry);
    const I = api.spawn(GI, api.me, rx + 9, ry);
    for (const unit of [C, T, B, I]) api.freeze(unit);
    api.cast({ C, T, B, I });
    await api.waitTicks(30);
    const renderables = { C: manager.getRenderableByGameObject(C), T: manager.getRenderableByGameObject(T),
        B: manager.getRenderableByGameObject(B), I: manager.getRenderableByGameObject(I) };
    for (const [key, renderable] of Object.entries(renderables)) {
        if (!renderable) throw new Error(`no renderable for ${key}`);
    }
    if (how === 'renderer') {
        for (const key of ['T', 'B', 'I']) renderables[key].applyObjectTint = () => undefined;
    } else if (how) {
        throw new Error(`unknown E2E_TINT_BREAK=${how}`);
    }

    // The simulation side: one row per tick, written inside the trait's tick.
    const trait = T.invulnerableTrait;
    // NotifyTick.onTick is Symbol('onTick') (src/game/gameobject/trait/interface/NotifyTick.ts).
    const tickKey = Object.getOwnPropertySymbols(Object.getPrototypeOf(trait)).find((sym) => sym.description === 'onTick');
    if (!tickKey) throw new Error('InvulnerableTrait has no NotifyTick.onTick method');
    const traitTick = trait[tickKey];
    const sim = [];
    let recording = false;
    trait[tickKey] = function (...args) {
        const out = traitTick.apply(this, args);
        if (recording) sim.push([this.tintStage, this.tintTicks, this.isActive() ? 1 : 0]);
        return out;
    };
    // The renderer side: one row per rendered frame, after the light is written.
    const frames = [];
    const renderT = renderables.T;
    const update = renderT.update;
    renderT.update = function (...args) {
        const out = update.apply(this, args);
        if (recording) {
            frames.push({ tick: game.currentTick, stage: trait.tintStage, rem: trait.tintTicks, active: trait.isActive(),
                light: this.vxlExtraLight.toArray(), base: this.baseVxlExtraLight.toArray(),
                shp: this.shpExtraLight.toArray(), shpBase: this.baseShpExtraLight.toArray() });
        }
        return out;
    };

    const lights = () => ({
        control: { light: renderables.C.vxlExtraLight.toArray(), base: renderables.C.baseVxlExtraLight.toArray() },
        tank: { light: renderables.B.vxlExtraLight.toArray(), base: renderables.B.baseVxlExtraLight.toArray() },
        gi: { light: renderables.I.extraLight.toArray(), base: renderables.I.baseExtraLight.toArray() },
        berserk: { tank: B.berserkTrait.isActive(), gi: I.berserkTrait.isActive() },
    });

    window.__tintPhase = 'berserk';
    B.berserkTrait.refresh(berserkTicks, game);
    I.berserkTrait.refresh(berserkTicks, game);
    await api.waitTicks(90);
    const berserkAlone = lights();

    const duration = game.rules.combatDamage.ironCurtainDuration;
    const t0 = game.currentTick;
    trait.setActiveFor(duration, game.currentTick);
    recording = true;
    window.__tintPhase = 'open';
    let duringCurtain = null;
    while (trait.isActive()) {
        await api.sleep(20);
        const stage = trait.tintStage;
        window.__tintPhase = stage <= 3 ? 'open' : stage <= 6 ? 'breath' : 'close';
        if (!duringCurtain && stage >= 4) duringCurtain = lights();
    }
    const tEnd = game.currentTick;
    window.__tintPhase = 'after';
    await api.waitTicks(30);
    recording = false;
    trait[tickKey] = traitTick;
    renderT.update = update;
    const after = { light: renderT.vxlExtraLight.toArray(), base: renderT.baseVxlExtraLight.toArray(), stage: trait.tintStage };
    const out = {
        duration, ticks: tEnd - t0, sim, frames, berserkAlone, duringCurtain, after,
        ironCurtainColor: game.rules.audioVisual.ironCurtainColor, berserkColor: game.rules.audioVisual.berserkColor,
        berserkEntry: game.rules.colorAdd[game.rules.audioVisual.berserkColor],
    };
    for (const unit of [C, T, B, I]) api.kill(unit);
    return out;
}, [corridor.rx, corridor.ry, TANK, GI, BERSERK_TICKS, how]);

export async function run({ page, expect, table, section, log }) {
    const corridor = await installProbe(page, CORRIDOR);
    const { speed, rate } = await page.evaluate(() => ({
        speed: window.__ra2debug.game.gameOpts.gameSpeed,
        rate: window.__ra2debug.game.speed.value * 15,
    }));
    const seconds = (ticks) => +(ticks / rate).toFixed(2);
    log(`  game speed ${speed}, sim rate ${rate} ticks/s`);
    log(`  free corridor at ${corridor.rx},${corridor.ry} (+0..+${CORRIDOR})`);
    if (BREAK) log(`  BREAK=${BREAK}: this run is expected to go red`);

    const staged = await stageCorridor(page, corridor, CORRIDOR, { revealCast, frameCast });
    log(`  framed: zoom ${staged.frame.zoom.got}, box ${JSON.stringify(staged.frame.box)}, `
        + `visible ${staged.frame.visible}, shrouded ${staged.reveal.shrouded.length}`);
    expect(staged.reveal.clear, 'the whole row is out of the shroud', { shrouded: staged.reveal.shrouded });
    expect(staged.frame.visible, 'the whole row is in the viewport', staged.frame);
    expect(speed === 6, 'the match runs at game speed 6', { speed });
    await markAction(page, {
        caption: 'object-tints: retail object tints (AC-16, AC-17, AC-18); speed 6\n'
            + 'left to right: control tank, tank for the Iron Curtain, berserk tank, berserk GI',
    });

    const running = episode(page, corridor, BREAK);
    const captions = {
        berserk: 'AC-18 berserk tank and berserk GI (right): BerserkColor=4, HighRed\nthe control tank (left) keeps its normal light',
        open: 'AC-16 Iron Curtain on the second tank: opening flash\nbrightness 1x -> 2x, then falls to 0.2x (stages 1-3, about 30 ticks)',
        breath: 'AC-16, AC-17 under the curtain: brightness breathes 0.2x <-> 0.5x every 24 ticks\nno colour: stock IronCurtainColor=0. AC-18 berserk units stay HighRed',
        close: 'AC-16 closing flash, the last 30 ticks: 0.2x -> 2x -> back to 1x',
        after: 'Curtain over: the tank is back at its normal light',
    };
    let shown = '';
    let done = false;
    // The rejection itself is re-raised by `await running` below, which fails
    // the scenario; this branch only ends the caption loop without leaving an
    // unhandled rejection behind.
    running.finally(() => { done = true; }).catch(() => undefined);
    while (!done) {
        const phase = await page.evaluate(() => window.__tintPhase ?? '').catch((err) => {
            // A failed poll costs one caption update; a dead page fails `running` too.
            log(`  caption poll failed: ${err?.message ?? err}`);
            return '';
        });
        if (phase && phase !== shown && captions[phase]) {
            shown = phase;
            await caption(page, captions[phase]);
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const row = await running;
    await caption(page, 'object-tints: done');

    // --- the simulation series -------------------------------------------
    section('the curtain in the simulation (one row per tick)');
    const curtained = row.sim.filter(([, , active]) => active === 1);
    const runs = runLengths(curtained.map(([stage]) => stage));
    const stageThree = runs.find(([stage]) => stage === 3);
    const roll = stageThree ? stageThree[1] - 20 : null;
    const want = roll === null ? [] : expectedRuns(row.duration, roll);
    const breaths = runs.filter(([stage]) => stage === 4).length;
    table('  stage runs', runs.filter((run, index) => index < 5 || index >= runs.length - 6)
        .map(([stage, ticks]) => ({ stage, ticks, seconds: seconds(ticks) })), ['stage', 'ticks', 'seconds']);
    log(`  curtain ${row.duration} ticks (${seconds(row.duration)} s), measured ${row.ticks}; stage 3 rolled ${roll}; `
        + `${breaths} breaths of 24 ticks (${seconds(24)} s); ${curtained.length} curtained ticks recorded`);

    // --- the rendered series ----------------------------------------------
    section('the curtain in the renderer (one row per frame)');
    const lit = row.frames.filter((frame) => frame.active);
    const perStage = new Map();
    let worst = { error: 0, frame: null };
    let worstSprite = { error: 0, frame: null };
    let worstGrey = { spread: 0, frame: null };
    let ceilingFrames = 0;
    for (const frame of lit) {
        const f = factor(frame.stage, frame.rem);
        const entry = perStage.get(frame.stage) ?? { stage: frame.stage, frames: 0, minRatio: Infinity, maxRatio: -Infinity };
        const ratio = frame.light[1] / frame.base[1];
        entry.frames++;
        entry.minRatio = Math.min(entry.minRatio, ratio);
        entry.maxRatio = Math.max(entry.maxRatio, ratio);
        perStage.set(frame.stage, entry);
        const ratios = [0, 1, 2].map((channel) => frame.light[channel] / frame.base[channel]);
        for (let channel = 0; channel < 3; channel++) {
            const owed = litBy(frame.base[channel], f);
            if (owed === LIGHT_CEILING && f > 256) ceilingFrames++;
            const error = Math.abs(frame.light[channel] - owed);
            if (error > worst.error) worst = { error, frame: { ...frame, f, owed, channel } };
            const owedSprite = litBy(1 + frame.shpBase[channel], f) - 1;
            const spriteError = Math.abs(frame.shp[channel] - owedSprite);
            if (spriteError > worstSprite.error) worstSprite = { error: spriteError, frame: { ...frame, f, owedSprite, channel } };
        }
        // A colour would move one channel's ratio away from the others. The
        // ceiling clips per channel, so only unclipped frames are compared.
        if (f <= 256) {
            const spread = Math.max(...ratios) - Math.min(...ratios);
            if (spread > worstGrey.spread) worstGrey = { spread, frame: { ...frame, ratios } };
        }
    }
    const stageRows = [...perStage.values()].sort((a, b) => a.stage - b.stage);
    table('  light ratio by stage (green channel, light / base)',
        stageRows.map((entry) => ({ ...entry, minRatio: +entry.minRatio.toFixed(4), maxRatio: +entry.maxRatio.toFixed(4) })),
        ['stage', 'frames', 'minRatio', 'maxRatio']);
    const ticksSeen = new Set(lit.map((frame) => frame.tick)).size;
    const baseLight = lit.length ? lit[0].base.map((value) => +value.toFixed(4)) : null;
    log(`  ${lit.length} frames over ${ticksSeen} distinct ticks of ${row.duration} (${(100 * ticksSeen / row.duration).toFixed(0)} %); `
        + `base light ${JSON.stringify(baseLight)}; channel samples at the 2x ceiling: ${ceilingFrames}`);
    log(`  worst light error ${worst.error.toExponential(2)}, worst sprite-light error ${worstSprite.error.toExponential(2)}, `
        + `worst channel spread ${worstGrey.spread.toExponential(2)}`);

    section('berserk');
    const ratioOf = (sample, sprite = false) => [0, 1, 2].map((channel) => (sprite
        ? (1 + sample.light[channel]) / (1 + sample.base[channel])
        : sample.light[channel] / sample.base[channel]));
    const berserkRows = [];
    for (const [when, sample] of [['before the curtain', row.berserkAlone], ['during the curtain', row.duringCurtain]]) {
        if (!sample) continue;
        berserkRows.push({ when, unit: 'control tank', r: ratioOf(sample.control)[0], g: ratioOf(sample.control)[1], b: ratioOf(sample.control)[2] });
        berserkRows.push({ when, unit: 'berserk tank', r: ratioOf(sample.tank)[0], g: ratioOf(sample.tank)[1], b: ratioOf(sample.tank)[2] });
        berserkRows.push({ when, unit: 'berserk GI', r: ratioOf(sample.gi, true)[0], g: ratioOf(sample.gi, true)[1], b: ratioOf(sample.gi, true)[2] });
    }
    table('  light / base per channel', berserkRows.map((entry) => ({ ...entry, r: +entry.r.toFixed(4), g: +entry.g.toFixed(4), b: +entry.b.toFixed(4) })),
        ['when', 'unit', 'r', 'g', 'b']);
    log(`  BerserkColor=${row.berserkColor} -> [ColorAdd] ${JSON.stringify(row.berserkEntry)}; IronCurtainColor=${row.ironCurtainColor}`);

    section('expectations');
    // The tick that ends the curtain is the 750th; the 749 before it are curtained.
    expect(row.duration === 750 && curtained.length === row.duration - 1,
        'the curtain lasts IronCurtainDuration=750 ticks',
        { duration: row.duration, curtainedTicks: curtained.length, polled: row.ticks, seconds: seconds(row.duration) });
    expect(roll !== null && roll >= -5 && roll <= 5,
        'AC-16 (sim): stage 3 lasts 20 + Random(-5, 5) ticks', { stageThreeTicks: stageThree?.[1] ?? null, roll });
    expect(JSON.stringify(runs) === JSON.stringify(want),
        'AC-16 (sim): the stage series is 1x6, 2x4, 3x(20+roll), 4x8 and 5x16 while 54 ticks are left, 6 to the last 30, 7x6, 8x4, 9x20',
        { got: runs.slice(0, 6), gotTail: runs.slice(-5), want: want.slice(0, 6), wantTail: want.slice(-5), runs: runs.length, wantRuns: want.length });
    const lastSim = row.sim[row.sim.length - 1];
    expect(!!lastSim && lastSim[0] === 0 && lastSim[2] === 0 && row.after.stage === 0,
        'AC-16 (sim): the stage is 0 once the curtain is over', { lastSim, after: row.after.stage });
    const longStages = [1, 3, 4, 5, 6, 7, 9];
    expect(lit.length > 0 && longStages.every((stage) => perStage.has(stage)),
        'AC-16: the renderer was sampled in every stage of 6 ticks or more',
        { frames: lit.length, stages: stageRows.map((entry) => `${entry.stage}:${entry.frames}`).join(' ') });
    expect(lit.length > 0 && worst.error < EPS,
        'AC-16: on every rendered frame the tank\'s voxel light is base x f(stage, ticks left)/256, capped at 2',
        { worstError: worst.error, at: worst.frame });
    expect(lit.length > 0 && worstSprite.error < EPS,
        'AC-16: and its sprite light follows the same factor', { worstError: worstSprite.error, at: worstSprite.frame });
    const breathStages = stageRows.filter((entry) => entry.stage === 4 || entry.stage === 5);
    expect(breathStages.length === 2 && breathStages.every((entry) => entry.minRatio >= 51 / 256 - EPS && entry.maxRatio <= 128 / 256 + EPS),
        'AC-16: in the breath the light stays between 51/256 and 128/256 of the base', { breathStages });
    expect(lit.length > 0 && worstGrey.spread < EPS && row.ironCurtainColor === 0,
        'AC-17 (numbers): the curtain changes no channel more than another -- stock IronCurtainColor=0 adds no colour',
        { ironCurtainColor: row.ironCurtainColor, worstSpread: worstGrey.spread, at: worstGrey.frame });
    const afterError = Math.max(...[0, 1, 2].map((channel) => Math.abs(row.after.light[channel] - row.after.base[channel])));
    expect(afterError < EPS, 'AC-16: after the curtain the tank is back at its base light', row.after);

    const closeTo = (value, target) => Math.abs(value - target) < EPS;
    for (const [when, sample] of [['before the curtain', row.berserkAlone], ['during the curtain', row.duringCurtain]]) {
        expect(!!sample && sample.berserk.tank && sample.berserk.gi, `the tank and the GI are berserk ${when}`, sample?.berserk ?? null);
        if (!sample) continue;
        const tank = ratioOf(sample.tank);
        const gi = ratioOf(sample.gi, true);
        const control = ratioOf(sample.control);
        expect(closeTo(tank[0], 1 + HIGH_RED) && closeTo(tank[1], 1) && closeTo(tank[2], 1),
            `AC-18 (numbers) ${when}: the berserk tank's red light is raised by HighRed (x${(1 + HIGH_RED).toFixed(4)}), green and blue are untouched`,
            { ratio: tank, entry: row.berserkEntry });
        expect(closeTo(gi[0], 1 + HIGH_RED) && closeTo(gi[1], 1) && closeTo(gi[2], 1),
            `AC-18 (numbers) ${when}: the berserk GI's sprite light carries the same tint`, { ratio: gi });
        expect(control.every((value) => closeTo(value, 1)), `${when}: the control tank keeps its base light`, { ratio: control });
    }
}
