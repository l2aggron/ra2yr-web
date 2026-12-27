// The Floating Disc's visible behaviours, decided from engine and render
// state: the permaspin turns 11.25 degrees EVERY tick, idle and while firing
// (the aim is ignored), and a shot is retail's DiskLaser -- a charge sweeping
// round a 16-point ring hugging the disc, then the beam from the target-side
// point to the target, and the hit landing on the beam's tick, not the shot's.
//
// Discharges yr-disk-spin-and-laser AC-1 (live half), AC-2, AC-5, AC-6:
//   SPEC-TSPIN-2/3  facing advances 11.25 deg per tick, idle and under attack
//   SPEC-LASER-2    the beam is in the scene, LaserInnerColor d800b8 inside
//                   LaserOuterColor 500058
//   SPEC-LASER-10   the sim link steps exactly every 2 ticks: 8 ring steps of
//                   2 segments 240 leptons from the disc FLH, starting opposite
//                   the target, then the beam from the target-side point to the
//                   target 16 ticks after the first step; 17 meshes drawn
//   SPEC-LASER-11   the victim takes the hit on the beam's tick, exactly
// Retail: DiskLaserClass::Fire 0x4A71A0 / Update 0x4A7340, MapClass::DamageArea
// 0x489280, UnitClass::UpdateRotation 0x736A8E. Runs at game speed 6 (60 ticks/s).
import {
    ObjectType, spawnCast, castAttack, markAction, revealCast, frameCast, caption,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const description =
    'Floating Disc: permaspin 11.25 deg per tick idle and firing; DiskLaser ring sweep then beam to the target';

const RING_RADIUS = 240;
const STEP_TICKS = 2;
const EXIT_TICKS = 16;
const FLH_HEIGHT = 75;

/** Record the disc's facing and every fx_laser mesh on each rendered frame. */
const startWatch = (page) => page.evaluate(() => {
    const screenHex = ({ r, g, b }) => [r, g, b]
        .map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
    // The rows of the beam's cross-section as hex, or the one colour of a plain line.
    const rowsOf = ({ uniforms }) => {
        const data = uniforms.map.value?.image.data;
        if (!data) return screenHex(uniforms.color.value);
        return Array.from({ length: data.length / 4 }, (_, i) =>
            screenHex({ r: data[i * 4] / 255, g: data[i * 4 + 1] / 255, b: data[i * 4 + 2] / 255 })).join(' ');
    };
    const debug = window.__ra2debug;
    const game = debug.game;
    const disc = window.__e2eCast.disc;
    const victim = window.__e2eCast.victim;
    const seen = { facings: [], meshes: new Map(), phase: 'idle', steps: [], hits: [] };
    window.__e2eWatch = seen;
    // Sim-side record, on the tick each thing happens: the DiskLaser link's
    // steps (DiskLaserStepEvent) and the hits the victim takes (InflictDamageEvent).
    const point = (v) => [v.x, v.y, v.z];
    seen.unsubscribe = game.events.subscribe((event) => {
        if (window.__e2eWatch !== seen) return;
        if (Array.isArray(event.segments) && 'final' in event && event.firer === disc) {
            seen.steps.push({
                tick: game.currentTick, step: event.step, final: event.final, discAt: point(disc.position.worldPosition),
                segments: event.segments.map((g) => ({ from: point(g.from), to: point(g.to), durationTicks: g.durationTicks, endIntensity: g.endIntensity })),
            });
        }
        else if (event.target === victim && 'damageHitPoints' in event) {
            seen.hits.push({ tick: game.currentTick, damage: event.damageHitPoints, fromDisc: event.attacker?.obj === disc });
        }
    });
    const visibleChain = (object) => {
        for (let node = object; node; node = node.parent) if (node.visible === false) return false;
        return true;
    };
    const step = () => {
        if (window.__e2eWatch !== seen) return;
        const tick = game.currentTick;
        const last = seen.facings[seen.facings.length - 1];
        if (!last || last.tick !== tick) seen.facings.push({ tick, facing: disc.turretTrait.facing, phase: seen.phase });
        debug.worldScene.scene.traverse((object) => {
            if (object.name !== 'fx_laser') return;
            let record = seen.meshes.get(object.uuid);
            if (!record) {
                const p = object.geometry.attributes.position.array;
                record = {
                    firstSeen: tick, firstVisible: null, lastVisible: null,
                    from: [p[0], p[2]], to: [p[p.length - 3], p[p.length - 1]],
                    rows: rowsOf(object.material),
                    discAt: [disc.position.worldPosition.x, disc.position.worldPosition.z],
                };
                seen.meshes.set(object.uuid, record);
            }
            if (visibleChain(object)) {
                if (record.firstVisible === null) record.firstVisible = tick;
                record.lastVisible = tick;
            }
        });
        requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    return true;
});
const setPhase = (page, phase) => page.evaluate((p) => { window.__e2eWatch.phase = p; }, phase);
const stopWatch = (page) => page.evaluate(() => {
    const seen = window.__e2eWatch;
    window.__e2eWatch = undefined;
    seen.unsubscribe();
    const t = window.__e2eCast.victim.position.worldPosition;
    return { facings: seen.facings, meshes: [...seen.meshes.values()], steps: seen.steps, hits: seen.hits, target: [t.x, t.z] };
});

export async function run({ page, config, expect, section, log }) {
    const speed = await gameSpeedState(page);
    section('the speed the harness set');
    expect(speed.speed === 4 && config.gameSpeed === 6, 'the game runs at speed 6 (60 ticks/s -> multiplier 4)', speed);

    const cast = await spawnCast(page, {
        disc: ['DISK', ObjectType.Vehicle, 0, 6],
        victim: ['HTNK', ObjectType.Vehicle, 5, 6, 'enemy'],
    }, { freeze: ['victim'] });
    log(`  cast ${JSON.stringify(cast)}`);
    const revealed = await revealCast(page);
    const framed = await frameCast(page);
    section('framing');
    expect(revealed.clear, 'every actor is out of the shroud', revealed);
    expect(framed.visible, 'every actor is on screen', framed);
    await markAction(page, { caption: 'disc-spin-ring\nAC-1 spin per tick · AC-2/AC-5 DiskLaser ring and beam' });

    await caption(page, 'Phase 1 · AC-1 · idle permaspin: 11.25 deg per tick (SPEC-TSPIN-2)');
    await startWatch(page);
    await page.waitForTimeout(1500);

    await caption(page, 'Phase 2 · AC-2/AC-5 · the DiskLaser ring sweep, then the beam (SPEC-LASER-10)'
        + '\nthe spin ignores the aim (SPEC-TSPIN-3)');
    await setPhase(page, 'firing');
    await castAttack(page, 'disc', 'victim');
    await page.waitForTimeout(2500);
    const seen = await stopWatch(page);

    // ------------------------------------------------------------- the spin
    section('the permaspin (AC-1; SPEC-TSPIN-2, -3)');
    const steps = [];
    for (let i = 1; i < seen.facings.length; i++) {
        const a = seen.facings[i - 1];
        const b = seen.facings[i];
        steps.push({ phase: b.phase, ticks: b.tick - a.tick, delta: (((b.facing - a.facing) % 360) + 360) % 360 });
    }
    for (const phase of ['idle', 'firing']) {
        const own = steps.filter((s) => s.phase === phase);
        const bad = own.filter((s) => Math.abs(s.delta - ((11.25 * s.ticks) % 360)) > 1e-6);
        log(`  ${phase}: ${own.length} frame pairs, ${own.reduce((n, s) => n + s.ticks, 0)} ticks, ${bad.length} off-rate`);
        expect(own.length >= 30, `${phase}: enough frames watched`, { frames: own.length });
        expect(bad.length === 0, `${phase}: the facing advances exactly 11.25 degrees per elapsed tick`, { bad: bad.slice(0, 5) });
    }

    // ------------------------------------------------- the sim link (exact)
    section('the DiskLaser link in the simulation (AC-5, AC-6; SPEC-LASER-10, -11)');
    const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
    const xz = (p) => [p[0], p[2]];
    expect(seen.steps.length >= 9, 'the shot ran its link to the end (9 steps)', { steps: seen.steps.length });
    const shot = seen.steps.slice(0, 9);
    const t0 = shot[0]?.tick;
    const beamTick = shot[8]?.tick;
    log(`  link steps at ticks ${shot.map((s) => s.tick).join(', ')}; hits at ${seen.hits.map((h) => `${h.tick} (${h.damage})`).join(', ')}`);
    expect(shot.map((s) => s.step).join() === '0,1,2,3,4,5,6,7,8' && shot.map((s) => s.final).join() === 'false,false,false,false,false,false,false,false,true',
        'steps 0..7 are ring steps and step 8 is the beam', { steps: shot.map((s) => [s.step, s.final]) });
    expect(shot.every((s, i) => s.tick - t0 === i * STEP_TICKS) && beamTick - t0 === EXIT_TICKS,
        'a step exactly every 2 ticks: the beam 16 ticks after the first step', { offsets: shot.map((s) => s.tick - t0) });
    const ringSteps = shot.slice(0, 8);
    const offRing = ringSteps.flatMap((s) => s.segments.flatMap((g) => [g.from, g.to])
        .filter((p) => Math.abs(dist(xz(p), xz(s.discAt)) - RING_RADIUS) > 1 || Math.abs(p[1] - (s.discAt[1] + FLH_HEIGHT)) > 1e-6));
    expect(ringSteps.every((s) => s.segments.length === 2) && offRing.length === 0,
        'every ring step is 2 segments, every end 240 leptons round the disc at FLH height 75', { off: offRing.slice(0, 3) });
    expect(ringSteps.map((s) => s.segments[0].durationTicks).join() === '8,7,6,5,4,3,2,1'
        && ringSteps.every((s) => s.segments.every((g) => g.endIntensity === 0.5)),
        'segment k lives 8 - k ticks and fades to 0.5', { durations: ringSteps.map((s) => s.segments[0].durationTicks) });
    const beam = shot[8]?.segments[0];
    expect(shot[8]?.segments.length === 1 && dist(xz(beam.to), seen.target) < 1e-6 && beam.endIntensity === 0,
        'the beam ends on the target and fades to 0', { beam, target: seen.target });
    const centre = xz(shot[0].discAt);
    const toTarget = [seen.target[0] - centre[0], seen.target[1] - centre[1]];
    const dot = (p) => (p[0] - centre[0]) * toTarget[0] + (p[1] - centre[1]) * toTarget[1];
    expect(dot(xz(shot[0].segments[0].from)) < 0, 'the sweep opens on the side of the disc opposite the target',
        { dot: dot(xz(shot[0].segments[0].from)) });
    expect(dot(xz(beam.from)) > 0, 'and the beam leaves from the target side of the ring', { dot: dot(xz(beam.from)) });
    // The first shot's hits: everything the disc dealt the victim before the
    // second shot could start (ROF 80 ticks).
    const discHits = seen.hits.filter((h) => h.fromDisc && h.tick < t0 + 80);
    expect(discHits.length === 1, 'the victim takes exactly one hit from the shot', { hits: seen.hits });
    expect(discHits[0]?.tick === beamTick, 'the hit lands on the beam tick (16 ticks after the first step), not when the shot is fired',
        { hitTick: discHits[0]?.tick, beamTick, firstStep: t0 });

    // ------------------------------------------------------------ the beam
    section('the DiskLaser ring and beam on screen (AC-2, AC-5; SPEC-LASER-2, -10)');
    const meshes = seen.meshes.filter((m) => m.firstSeen >= t0 && m.firstSeen <= beamTick + 4);
    expect(meshes.length === 17, 'the shot drew exactly 17 laser meshes: 16 ring segments and the beam', { meshes: meshes.length });
    expect(meshes.every((m) => m.rows === '500058 d800b8 500058'),
        'all three retail pixels wide: LaserInnerColor d800b8 between two lines of LaserOuterColor 500058',
        { rows: [...new Set(meshes.map((m) => m.rows))] });
    expect(meshes.every((m) => m.firstVisible !== null), 'every mesh became visible',
        { hidden: meshes.filter((m) => m.firstVisible === null).length });
    const exits = meshes.filter((m) => dist(m.to, seen.target) < 1.5);
    expect(exits.length === 1, 'exactly one mesh ends on the target (the beam)', { exits: exits.length, target: seen.target });
    const ring = meshes.filter((m) => !exits.includes(m));
    const offScreenRing = ring.filter((m) => [m.from, m.to].some((p) => Math.abs(dist(p, m.discAt) - RING_RADIUS) > 1.5));
    expect(ring.length === 16 && offScreenRing.length === 0, '16 drawn ring segments, every end 240 leptons from the disc',
        { ring: ring.length, off: offScreenRing.length });
    // The mesh appears on the first rendered frame after its step's tick;
    // frames sample ticks, so the drawn beam may trail the sim tick a little.
    expect(exits[0] && exits[0].firstSeen >= beamTick && exits[0].firstSeen - beamTick <= 4,
        'the beam is drawn on (or a frame after) the beam tick', { drawn: exits[0]?.firstSeen, beamTick });
}
