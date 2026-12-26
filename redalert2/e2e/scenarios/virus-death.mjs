// The Virus kill, the Brute's punch kill and the Genetic Mutator's death cell, in
// one grouped scene -- the live half of yr-infdeath-virus-mutate-brute AC-12
// (and AC-3, AC-7, AC-9, AC-10; kflow/specs/infantry-death.md).
//
// Retail (InfantryClass::ReceiveDamage @0x517FA0, InfantryClass_ReceiveDamage_0x517FA0.c):
//   - InfDeath 8 (:286-301): `new AnimClass([General] InfantryVirus = VIRUSD)` at
//     the victim's location, owned by the killer's house, with NO LightConvert,
//     so it is drawn with ANIM.PAL. [VIRUSD] SpawnsParticle=VirusCloud1,
//     NumParticles=3 (artmd.ini): at its middle frame three particles enter the
//     global gas system, each pulsing Damage=5 / Warhead=VirusGas every MaxDC=30
//     frames on everything in its own cell (kflow/specs/gas-clouds.md).
//   - InfDeath 9 (:303-363): the GENDEATH anim, owned by the killer and given
//     the killer's colour-scheme LightConvert; it marks its cell's occupation
//     bits (:368) and AnimClass::Update re-marks them every frame until the
//     product is placed (AnimClass_Update_0x423AC0.c:83-88, :510).
//   - InfDeath 10 (:382-389): one `new AnimClass(InfantryBrute = BRUTDIE)`.
//
// One flat open area, speed 6 = 60 ticks/s. Three stages, left to right:
//   a) a VIRUS (own house) shoots an enemy GI that shares its cell with an enemy
//      bystander GI: VIRUSD is played in the simulation on that cell, its three
//      particles appear at +30 ticks, and the bystander loses HP to the cloud;
//      the renderer draws VIRUSD once, unremapped.
//   b) a BRUTE (own house) punches an enemy GI: BRUTDIE is drawn.
//   c) the Genetic Mutator is fired at a lone enemy GI with an own IFV parked
//      next to him; on the death tick the IFV is ordered onto the death cell. It
//      must not enter before the Brute appears (+60 ticks), and GENDEATH is drawn
//      in the firing house's colours.
//
// Run:  E2E_PORT=<port> E2E_GAME_SPEED=6 E2E_VIDEO=1 bun run e2e virus-death
import {
    ObjectType, OrderType, EventType, spawnCast, markAction, caption, frameCast, revealCast, castAttack,
} from '../lib/game.mjs';
import { toSkirmish } from '../lib/browser.mjs';
import { arm, dropMode } from '../lib/superweapon.mjs';
import { SuperWeaponType } from '../../src/game/type/SuperWeaponType.ts';

// Pinned, like mutator-footprint: the area search needs open ground near a fixed start.
export const boot = 'menu';
const SCENE_MAP = 'bayopigs.map';
const SCENE_START_POS = 0;

export const description =
    'Virus kill: VIRUSD in the sim, a cloud that hurts a bystander, untinted; Brute punch: BRUTDIE; '
    + 'Genetic Mutator: GENDEATH in the killer colours and its cell held until the Brute lands (AC-3, AC-7, AC-9, AC-10, AC-12)';

const POLL_MS = 100;
const TICKS_PER_SECOND = 60;
const W = 19;
const H = 8;
/** Stage c's target cell T, relative to the area origin. */
const TX = 16;
const TY = 4;
/** [GENDEATH] has no Rate and 60 frames: the Brute lands 60 ticks after the death. */
const GENDEATH_TICKS = 60;
const SPECIAL = 'GeneticConverterSpecial';
const secs = (ticks) => `${(ticks / TICKS_PER_SECOND).toFixed(2)} s`;
const at = (ticks) => `${ticks} ticks (${secs(ticks)})`;

/** Nearest flat, empty, passable W x H block to the start (tracks and feet both). */
const findArea = (page) => page.evaluate(([w, h]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const anchor = debug.localPlayer.getOwnedObjects().find((object) => object.isUnit?.() && object.isSpawned);
    const track = game.rules.getObject('HTNK', 7).speedType;
    const foot = game.rules.getObject('E1', 3).speedType;
    const ok = (rx, ry) => {
        const tile = game.map.tiles.getByMapCoords(rx, ry);
        return !!tile && game.map.getObjectsOnTile(tile).length === 0
            && game.map.terrain.getPassableSpeed(tile, track, false, false) > 0
            && game.map.terrain.getPassableSpeed(tile, foot, false, false) > 0;
    };
    let best = null;
    for (let dx = -90; dx <= 90; dx++) {
        for (let dy = -90; dy <= 90; dy++) {
            const score = Math.max(Math.abs(dx), Math.abs(dy));
            if (score < 3 || (best && score >= best.score)) continue;
            const x0 = anchor.tile.rx + dx;
            const y0 = anchor.tile.ry + dy;
            if (!game.map.tiles.getByMapCoords(x0, y0)) continue;
            const z = game.map.tiles.getByMapCoords(x0, y0).z;
            let clear = true;
            for (let i = 0; i < w && clear; i++) {
                for (let j = 0; j < h && clear; j++) {
                    clear = ok(x0 + i, y0 + j) && game.map.tiles.getByMapCoords(x0 + i, y0 + j).z === z;
                }
            }
            if (clear) best = { x0, y0, score };
        }
    }
    if (!best) throw new Error(`no flat empty ${w}x${h} area near the start`);
    return best;
}, [W, H]);

/**
 * Tap the engine: deaths (with the reaction each one triggers), Brute spawns,
 * every GasCloudTrait call, the gas particle count on the Virus victim's cell,
 * every hit on the bystander, every renderer death anim, and the IFV's cell on
 * every tick of stage c.
 */
const installTaps = (page, types, T) => page.evaluate(([t, target]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    // Until spawnCast returns there is no cast yet: its own spawns fire these events.
    const cast = () => window.__e2eCast ?? {};
    const state = { destroys: [], spawns: [], plays: [], singles: [], particles: [], hits: [], renders: [], ifv: [], ordered: null, tracing: false };
    window.__vd = state;
    window.__vdRenders = [];
    const gas = game.gasCloudTrait;
    const play = gas.playAnimation.bind(gas);
    gas.playAnimation = (name, tile, world, owner) => {
        state.plays.push({ tick: game.currentTick, name, rx: tile.rx, ry: tile.ry, owner: owner?.name ?? null, ownerIsLocal: owner === debug.localPlayer });
        return play(name, tile, world, owner);
    };
    const single = gas.spawnParticleOf.bind(gas);
    gas.spawnParticleOf = (name, tile, world) => {
        state.singles.push({ tick: game.currentTick, name, rx: tile.rx, ry: tile.ry });
        return single(name, tile, world);
    };
    const original = game.update.bind(game);
    game.update = (...args) => {
        // The tick this update ran as: the number the events inside it carry.
        const tick = game.currentTick;
        const result = original(...args);
        if (state.tracing && cast().victim) {
            const victim = cast().victim;
            const onCell = gas.system.particles.filter((p) => p.tile?.rx === victim.tile.rx && p.tile?.ry === victim.tile.ry).length;
            state.particles.push({ tick, onCell, total: gas.system.particles.length });
            const ifv = cast().ifv;
            if (ifv?.tile) state.ifv.push({ tick, rx: ifv.tile.rx, ry: ifv.tile.ry });
        }
        return result;
    };
    game.events.subscribe(t.destroy, (event) => {
        const target = event.target;
        const c = cast();
        const key = Object.keys(c).find((k) => c[k] === target) ?? null;
        state.destroys.push({ tick: game.currentTick, key, id: target.id, name: target.name,
            infDeathType: target.infDeathType ?? null, rx: target.tile?.rx, ry: target.tile?.ry,
            remapHouse: target.deathAnimRemapHouse?.name ?? null,
            remapIsLocal: target.deathAnimRemapHouse === debug.localPlayer });
        // Each shooter stops after its one kill, so nothing else dies by a gun.
        if (key === 'victim') c.virus.attackTrait.setDisabled(true);
        if (key === 'punched') {
            c.brute.unitOrderTrait.cancelAllTasks();
            c.brute.attackTrait.setDisabled(true);
            c.brute.moveTrait.setDisabled(true);
        }
        // The death tick of stage c: order the IFV onto the death cell.
        if (key === 'mutant') {
            debug.actionsApi.orderUnits([c.ifv.id], t.move, target.tile.rx, target.tile.ry);
            state.ordered = { tick: game.currentTick, rx: target.tile.rx, ry: target.tile.ry };
        }
    });
    game.events.subscribe(t.attacked, (event) => {
        if (!cast().bystander || event.target !== cast().bystander) return;
        state.hits.push({ tick: game.currentTick, by: event.attacker?.obj ? `${event.attacker.obj.name}#${event.attacker.obj.id}` : null,
            house: event.attacker?.player?.name ?? null, weapon: event.attacker?.weapon?.rules?.name ?? null,
            hp: event.target.healthTrait.getHitPoints() });
    });
    game.events.subscribe(t.spawn, (event) => {
        const target = event.gameObject;
        if (target?.name !== 'BRUTE' || !cast().brute || target === cast().brute) return;
        state.spawns.push({ tick: game.currentTick, id: target.id, rx: target.tile?.rx, ry: target.tile?.ry, ownerIsLocal: target.owner === debug.localPlayer });
    });
    const manager = debug.renderableManager;
    const createAnim = manager.createAnim.bind(manager);
    manager.createAnim = (anim, ...rest) => {
        const renderable = createAnim(anim, ...rest);
        const name = String(anim);
        if (['VIRUSD', 'GENDEATH', 'BRUTDIE'].includes(name)) {
            state.renders.push({ tick: game.currentTick, name, index: window.__vdRenders.length });
            window.__vdRenders.push({ name, renderable });
        }
        return renderable;
    };
    return { ticksPerSecond: game.speed.value * 15, target };
}, [types, T]);

const snapshot = (page) => page.evaluate(() => ({ tick: window.__ra2debug.game.currentTick, ...window.__vd }));

const hp = (page, key) => page.evaluate((k) => {
    const unit = window.__e2eCast[k];
    return { hp: unit.isDestroyed ? 0 : unit.healthTrait.getHitPoints(), alive: !unit.isDestroyed };
}, key);

/**
 * The palette of a drawn death anim against the anim's own palette (a fresh,
 * never-added renderable of the same art) and against that palette remapped
 * by the local player's colour.
 */
const paletteCheck = (page, name) => page.evaluate((wanted) => {
    const debug = window.__ra2debug;
    const record = window.__vdRenders.find((r) => r.name === wanted);
    if (!record) return { drawn: false };
    const base = debug.renderableManager.renderableFactory.createAnim(wanted);
    const remapped = base.palette.clone();
    remapped.remap(debug.localPlayer.color);
    const same = (a, b) => a.colors.length === b.colors.length && a.colors.every((c, i) => c.r === b.colors[i].r && c.g === b.colors[i].g && c.b === b.colors[i].b);
    const drawn = record.renderable.palette;
    // The unit palette in the local player's colours: what retail's scheme +0x30C holds.
    const unit = debug.renderableManager.renderableFactory.theater.getPalette(2 /* PaletteType.Unit */).clone();
    unit.remap(debug.localPlayer.color);
    const sample = (p) => p.colors.slice(16, 20).map((c) => [c.r, c.g, c.b]);
    return { drawn: true, equalsBase: same(drawn, base.palette), equalsRemapped: same(drawn, remapped), equalsUnit: same(drawn, unit), unitDiffers: !same(unit, remapped),
        remapDiffers: !same(base.palette, remapped), drawnSample: sample(drawn), baseSample: sample(base.palette) };
}, name);

async function waitUntil(page, probe, { timeoutTicks = 600, label = 'condition' } = {}) {
    const start = await page.evaluate(() => window.__ra2debug.game.currentTick);
    for (;;) {
        await page.waitForTimeout(POLL_MS);
        const value = await page.evaluate(probe);
        if (value) return value;
        const tick = await page.evaluate(() => window.__ra2debug.game.currentTick);
        if (tick - start > timeoutTicks) throw new Error(`${label} did not happen within ${timeoutTicks} ticks`);
    }
}

async function waitTicks(page, since, ticks) {
    for (;;) {
        await page.waitForTimeout(POLL_MS);
        const tick = await page.evaluate(() => window.__ra2debug.game.currentTick);
        if (tick - since >= ticks) return tick;
    }
}

export async function run({ page, expect, section, log, table }) {
    await page.evaluate((pos) => localStorage.setItem('_r_lastStartPos', String(pos)), SCENE_START_POS);
    const speed = await toSkirmish(page, { map: process.env.E2E_MAP ?? SCENE_MAP });
    log(`  skirmish running at speed 6 (x${speed.speed} = ${speed.ticksPerSecond} ticks/s)`);
    const area = await findArea(page);
    const { x0, y0 } = area;
    const origin = { rx: x0, ry: y0 };
    const T = { rx: x0 + TX, ry: y0 + TY };
    log(`  area ${W}x${H} from ${x0},${y0} (${area.score} tiles from the start); stage c target T = ${T.rx},${T.ry}`);
    const taps = await installTaps(page, { destroy: EventType.ObjectDestroy, spawn: EventType.ObjectSpawn, attacked: EventType.ObjectAttacked, move: OrderType.Move }, T);
    expect(taps.ticksPerSecond === TICKS_PER_SECOND, 'the game runs at speed 6 (60 ticks per second)', taps);

    section('AC-12 - staging the three scenes');
    const cast = await spawnCast(page, {
        // a) the Virus scene: victim and bystander share one cell.
        virus: ['VIRUS', ObjectType.Infantry, 0, 4],
        victim: ['E1', ObjectType.Infantry, 5, 4, 'enemy'],
        bystander: ['E1', ObjectType.Infantry, 5, 4, 'enemy'],
        // b) the Brute scene.
        brute: ['BRUTE', ObjectType.Infantry, 8, 2],
        punched: ['E1', ObjectType.Infantry, 9, 2, 'enemy'],
        // c) the mutation scene: a lone GI on T, an own IFV parked next to him.
        mutant: ['E1', ObjectType.Infantry, TX, TY, 'enemy'],
        ifv: ['FV', ObjectType.Vehicle, TX + 1, TY],
    }, { anchor: origin, freeze: ['virus', 'victim', 'bystander', 'brute', 'punched', 'mutant', 'ifv'] });
    log(`  cast ${JSON.stringify(cast)}`);
    const sharing = await page.evaluate(() => {
        const c = window.__e2eCast;
        // The IFV must be free to drive, but must not shoot the mutant first.
        c.ifv.moveTrait.setDisabled(false);
        return { same: c.victim.tile === c.bystander.tile, virusHuman: c.victim.rules.isHuman,
            ifvCrusher: !!c.ifv.rules.crusher, spread: c.game.rules.getWarhead('Virus').cellSpread };
    });
    expect(sharing.same, 'setup: the Virus victim and the bystander stand on one cell', sharing);
    expect(sharing.spread === 0, 'setup: [Virus] has no CellSpread, so the shot kills only its target', sharing);

    const corners = [{ rx: x0, ry: y0 }, { rx: x0 + W - 1, ry: y0 + H - 1 }, T];
    const revealed = await revealCast(page, null, { extraTiles: corners });
    expect(revealed.clear, 'every actor is out of the shroud', revealed);
    const framed = await frameCast(page, null, { extraTiles: corners });
    log(`  framed ${JSON.stringify({ zoom: framed.zoom, box: framed.box, margin: framed.margin })}`);
    expect(framed.visible, 'every actor is inside the viewport', framed);
    expect(framed.shrouded.length === 0, 'frameCast agrees nobody is in the black', framed);
    await markAction(page, { caption: 'virus-death AC-12\nleft: Virus vs a GI sharing a cell with a bystander\nmiddle: Brute vs a GI; right: Genetic Mutator target, own IFV beside it' });

    // ---- a) the Virus kill ------------------------------------------------
    section('AC-7 - the Virus kill plays VIRUSD in the simulation; its cloud hurts the bystander');
    await caption(page, 'virus-death AC-7 / AC-10\nthe Virus kills the GI: VIRUSD (untinted) and its gas cloud;\nthe cloud hurts the bystander on the same cell');
    const bystanderBefore = await hp(page, 'bystander');
    await page.evaluate(() => {
        const state = window.__vd;
        state.tracing = true;
        window.__e2eCast.virus.attackTrait.setDisabled(false);
        return true;
    });
    const weapon = await castAttack(page, 'virus', 'victim');
    log(`  the Virus fires ${weapon}`);
    const death = await waitUntil(page, () => window.__vd.destroys.find((d) => d.key === 'victim') ?? null, { label: 'the Virus kill' });
    await waitTicks(page, death.tick, 120);
    const a = await snapshot(page);
    const virusPlays = a.plays.filter((p) => p.name === 'VIRUSD' && p.tick === death.tick);
    log(`  victim died at tick ${death.tick} (InfDeath ${death.infDeathType}); gas plays ${JSON.stringify(a.plays)}; singles ${JSON.stringify(a.singles)}`);
    expect(death.infDeathType === 8, 'AC-7: the victim died InfDeath 8 (Virus)', death);
    expect(virusPlays.length === 1 && virusPlays[0].rx === death.rx && virusPlays[0].ry === death.ry,
        'AC-7: on the death tick the simulation plays VIRUSD once, on the victim\'s cell', a.plays);
    expect(virusPlays[0]?.ownerIsLocal, 'AC-7: the VIRUSD animation is owned by the killer\'s house (the local player)', virusPlays[0]);
    const firstParticles = a.particles.find((p) => p.onCell > 0);
    const emittedAfter = firstParticles ? firstParticles.tick - death.tick : null;
    log(`  first particles on the victim's cell at +${emittedAfter === null ? '-' : at(emittedAfter)}: ${JSON.stringify(firstParticles)}`);
    expect(firstParticles?.onCell === 3, 'AC-7: the cloud is three particles on the victim\'s cell ([VIRUSD] NumParticles=3)', firstParticles);
    // Middle frame 30 of 60 (GasCloudTrait: start + floor(60 / 2)).
    expect(emittedAfter === 30, 'AC-7: they appear at VIRUSD\'s middle frame, 30 ticks (0.50 s) after the death', { emittedAfter });
    const bystanderAfter = await hp(page, 'bystander');
    // A gas pulse is the only hit with no attacking object and no weapon
    // (GasParticle.applyDamageTick passes `{ player: house }`).
    const gasHits = a.hits.filter((h) => h.by === null && h.weapon === null);
    table('  hits on the bystander', a.hits.map((h) => ({ ...h, after: at(h.tick - death.tick) })), ['after', 'by', 'house', 'weapon', 'hp']);
    expect(bystanderAfter.hp < bystanderBefore.hp, `AC-7: the bystander lost HP to the cloud (${bystanderBefore.hp} -> ${bystanderAfter.hp})`, { bystanderBefore, bystanderAfter });
    expect(gasHits.length > 0 && gasHits.length === a.hits.length && gasHits.every((h) => !h.house),
        'AC-7: every hit on the bystander is a gas pulse: no attacking object, no weapon, no house (gas-clouds SPEC-GAS-10)', a.hits);
    const firstPulse = gasHits[0] && firstParticles ? gasHits[0].tick - firstParticles.tick : null;
    log(`  first gas pulse ${gasHits[0] ? at(gasHits[0].tick - death.tick) : '-'} after the death, ${firstPulse === null ? '-' : at(firstPulse)} after the emission`);
    expect(firstPulse === 30, 'AC-7: the first pulse lands MaxDC=30 ticks (0.50 s) after the emission (gas-clouds SPEC-GAS-7)', { firstPulse, hit: gasHits[0] });
    const virusRenders = a.renders.filter((r) => r.name === 'VIRUSD');
    expect(virusRenders.length === 1, 'AC-7: the renderer draws VIRUSD exactly once for the kill (no second copy)', a.renders);
    const virusPalette = await paletteCheck(page, 'VIRUSD');
    log(`  VIRUSD palette ${JSON.stringify(virusPalette)}`);
    expect(virusPalette.drawn && virusPalette.equalsBase && !virusPalette.equalsRemapped,
        'AC-10: VIRUSD is drawn with its own palette, not remapped to the killer\'s colour', virusPalette);

    // ---- b) the Brute punch -----------------------------------------------
    section('AC-3 - the Brute\'s punch kill plays BRUTDIE');
    await caption(page, 'virus-death AC-3\nthe Brute punches the GI ([Battering], InfDeath=10):\nBRUTDIE plays, nothing is created');
    await page.evaluate(() => {
        const brute = window.__e2eCast.brute;
        brute.attackTrait.setDisabled(false);
        brute.moveTrait.setDisabled(false);
        return true;
    });
    const punch = await castAttack(page, 'brute', 'punched');
    log(`  the Brute swings ${punch}`);
    const punched = await waitUntil(page, () => window.__vd.destroys.find((d) => d.key === 'punched') ?? null, { label: 'the punch kill' });
    await waitTicks(page, punched.tick, 30);
    const b = await snapshot(page);
    const bruteRenders = b.renders.filter((r) => r.name === 'BRUTDIE');
    log(`  punched GI died at tick ${punched.tick} (InfDeath ${punched.infDeathType}); renders ${JSON.stringify(b.renders)}`);
    expect(punched.infDeathType === 10, 'AC-3: the punched GI died InfDeath 10 (Brute)', punched);
    expect(bruteRenders.length === 1 && bruteRenders[0].tick - punched.tick <= 2, 'AC-3: BRUTDIE is drawn for the kill', bruteRenders);
    expect(b.spawns.length === 0, 'AC-3: the punch kill creates no unit', b.spawns);
    await page.waitForTimeout(800);

    // ---- c) the mutation's held cell and its tint -------------------------
    section('AC-9 / AC-10 - GENDEATH holds its cell and wears the killer\'s colours');
    await caption(page, 'virus-death AC-9 / AC-10\nGenetic Mutator kills the GI: GENDEATH in the firing house colours;\nthe IFV ordered onto the death cell must wait for the Brute');
    const armed = await arm(page, SPECIAL);
    expect(armed.armed, 'the Genetic Mutator is armed through the sidebar call', armed);
    await dropMode(page);
    const fired = await page.evaluate(([type, rx, ry]) => {
        window.__ra2debug.actionsApi.activateSuperWeapon(type, { rx, ry });
        return window.__ra2debug.game.currentTick;
    }, [SuperWeaponType.GeneticConverter, T.rx, T.ry]);
    const mutated = await waitUntil(page, () => window.__vd.destroys.find((d) => d.key === 'mutant') ?? null, { label: 'the mutation kill' });
    // The IFV is judged BEFORE the Brute is awaited: with the hold gone the IFV
    // parks on the cell, the Brute never lands, and a throwing wait would hide
    // this assertion's own failure.
    const heldUntil = mutated.tick + GENDEATH_TICKS;
    await waitTicks(page, mutated.tick, GENDEATH_TICKS - 1);
    const held = await snapshot(page);
    const during = held.ifv.filter((s) => s.tick > mutated.tick && s.tick < heldUntil);
    const entered = during.filter((s) => s.rx === T.rx && s.ry === T.ry);
    const cells = [...new Set(held.ifv.filter((s) => s.tick >= mutated.tick).map((s) => `${s.rx - T.rx},${s.ry - T.ry}`))];
    log(`  IFV cells relative to T from the death on: ${JSON.stringify(cells)}; ${during.length} ticks sampled during GENDEATH`);
    expect(during.length >= GENDEATH_TICKS - 2, 'AC-9: the IFV was sampled on every tick of GENDEATH', { sampled: during.length });
    expect(entered.length === 0, 'AC-9: the IFV did not enter the death cell while GENDEATH played', entered.slice(0, 5));
    const brute = await waitUntil(page, () => window.__vd.spawns[0] ?? null, { label: 'the Brute', timeoutTicks: 300 });
    await waitTicks(page, brute.tick, 30);
    const c = await snapshot(page);
    const sinceDeath = brute.tick - mutated.tick;
    log(`  fired at ${fired}; mutant died at ${mutated.tick} (InfDeath ${mutated.infDeathType}); IFV ordered at ${JSON.stringify(c.ordered)}; Brute at ${JSON.stringify(brute)}`);
    expect(mutated.infDeathType === 9, 'AC-9: the GI died InfDeath 9 (Mutate)', mutated);
    expect(c.ordered && c.ordered.tick === mutated.tick, 'AC-9: the IFV was ordered onto the death cell on the death tick', c.ordered);
    expect(brute.rx === T.rx && brute.ry === T.ry && brute.ownerIsLocal, 'AC-9: the Brute lands on the death cell, owned by the firing house', brute);
    expect(sinceDeath === GENDEATH_TICKS, `AC-9: the Brute lands on schedule, ${at(GENDEATH_TICKS)} after the death (not delayed by the IFV)`, { sinceDeath });
    const gendeath = c.renders.filter((r) => r.name === 'GENDEATH');
    const tint = await paletteCheck(page, 'GENDEATH');
    log(`  GENDEATH renders ${JSON.stringify(gendeath)}; palette ${JSON.stringify(tint)}; victim remap house ${mutated.remapHouse}`);
    expect(mutated.remapIsLocal, 'AC-10: the mutation recorded the firing house on the victim for the remap', mutated);
    expect(tint.drawn && tint.unitDiffers && tint.equalsUnit && !tint.equalsRemapped,
        'AC-10: GENDEATH is drawn with the unit palette in the firing house\'s colours, not with ANIM.PAL', tint);
    await page.waitForTimeout(1500);
}
