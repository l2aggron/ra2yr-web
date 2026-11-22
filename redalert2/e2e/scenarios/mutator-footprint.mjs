// The Genetic Mutator's footprint and launch, in one grouped scene -- the live
// half of yr-genetic-mutator-retail AC-12 (and AC-2, AC-3, AC-4, AC-7, AC-8,
// AC-11; kflow/specs/superweapons.md SPEC-SW-6..-14, -33..-39).
//
// Retail: SuperClass::Launch @0x6CC390 case 9 (SuperClass_Launch_0x6CC390.c:771-839)
// puts [General] IonBlast=RING1 on the target cell, says EVA_GeneticMutatorActivated,
// plays [AudioVisual] GeneticMutatorActivateSound there, and -- with retail's
// MutateExplosion=yes -- detonates [SpecialWeapons] MutateExplosionWarhead for a
// literal 10000. [MutateExplosion] is CellSpread=5, PercentAtMax=1 and Verses
// 100% against the three infantry armours only. Its InfDeath=9 turns each human
// it kills into the GENDEATH animation, whose MakeInfantry=0 makes
// [General] AnimToInfantry[0] = BRUTE for the killer's house
// (InfantryClass_ReceiveDamage_0x517FA0.c:347-357). A NotHuman type (:221-239)
// and a JumpJet type (:178-183) skip that arm and simply die.
//
// One flat open area, speed 6 = 60 ticks/s. The cast, by distance from the
// target cell T (the man's measured distance is printed and is what decides):
//   GIs (enemy) at 0, 3 and 5 cells on the axes and one on the (3,3) diagonal
//   (4.24 cells, a clear margin inside 5); one GI at 6 cells; an own-house GI; an enemy Attack Dog; an
//   enemy Rocketeer on the ground; an enemy Rhino; an enemy Tesla Reactor; an
//   enemy IFV with a GI aboard; an enemy Battle Bunker with a GI inside.
// The weapon is granted the way a crate does and armed through the sidebar's
// own call (lib/superweapon.mjs `arm`), then fired through ActionsApi -- the
// action a click in the armed mode queues -- so SuperWeaponsTrait raises the
// SuperWeaponActivateEvent the EVA line and the sound hang off.
//
// Asserted: every man within CellSpread 5 dies, the 6-cell man keeps his HP;
// nothing that is not infantry on the cell layer loses HP (Rhino, reactor, IFV
// and its passenger, bunker and its occupant); one Brute per human victim,
// owned by the firer; the dog and the Rocketeer die and leave no Brute; on the
// launch a RING1 TriggerAnim on T and an anim_RING1 node in the scene, the EVA
// line, and GeneticMutatorActivateSound.
//
// Run:  E2E_PORT=<port> E2E_GAME_SPEED=6 E2E_VIDEO=1 bun run e2e mutator-footprint
import {
    ObjectType, EventType, spawnCast, spawnOnTile, boardTransport, orFail,
    markAction, caption, frameCast, revealCast,
} from '../lib/game.mjs';
import { toSkirmish } from '../lib/browser.mjs';
import { arm, dropMode } from '../lib/superweapon.mjs';
import { SuperWeaponType } from '../../src/game/type/SuperWeaponType.ts';

// Pinned, like crush-matrix: the area search needs open ground near a fixed start.
export const boot = 'menu';
const SCENE_MAP = 'bayopigs.map';
const SCENE_START_POS = 0;

export const description =
    'The Genetic Mutator fired into a mixed group: CellSpread 5, infantry only, a Brute per human, '
    + 'dog and Rocketeer simply die, RING1 + EVA + activate sound (AC-2, AC-3, AC-4, AC-7, AC-8, AC-11, AC-12)';

const POLL_MS = 200;
const TICKS_PER_SECOND = 60;
const W = 14;
const H = 10;
/** T, the target cell, inside the area. */
const TX = 5;
const TY = 3;
const CELL_SPREAD = 5;
const SPECIAL = 'GeneticConverterSpecial';
const secs = (ticks) => `${(ticks / TICKS_PER_SECOND).toFixed(2)} s`;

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
 * Tap the engine: a per-tick HP trace of every cast member and the hidden
 * occupants, every ObjectDestroy and ObjectSpawn, every TriggerAnim, every
 * worldSound.playEffect and every EVA line.
 */
const installTaps = (page, types) => page.evaluate(([t]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const state = { trace: {}, destroys: [], spawns: [], anims: [], sounds: [], evas: [], ring: null, tracing: false };
    window.__mutator = state;
    const original = game.update.bind(game);
    game.update = (...args) => {
        const result = original(...args);
        if (state.tracing) {
            const all = { ...window.__e2eCast, ...(window.__e2eInside ?? {}) };
            for (const [key, unit] of Object.entries(all)) {
                if (key === 'game' || !unit?.healthTrait) continue;
                (state.trace[key] ??= []).push({
                    tick: game.currentTick,
                    hp: unit.isDestroyed ? 0 : unit.healthTrait.getHitPoints(),
                    alive: !!unit.isSpawned && !unit.isDestroyed || (!unit.isDestroyed && !unit.isSpawned && key in (window.__e2eInside ?? {})),
                });
            }
            if (state.ring === null) {
                let found = null;
                debug.worldScene.scene.traverse((object) => {
                    if (found || object.name !== 'anim_RING1') return;
                    let shown = true;
                    for (let node = object; node; node = node.parent) if (node.visible === false) { shown = false; break; }
                    if (shown) found = { tick: game.currentTick, x: Math.round(object.position.x), z: Math.round(object.position.z) };
                });
                if (found) state.ring = found;
            }
        }
        return result;
    };
    game.events.subscribe(t.destroy, (event) => {
        const target = event.target;
        state.destroys.push({ tick: game.currentTick, id: target.id, name: target.name, infDeathType: target.infDeathType ?? null,
            killer: event.attackerInfo?.obj ? `${event.attackerInfo.obj.name}#${event.attackerInfo.obj.id}` : null,
            weapon: event.attackerInfo?.weapon?.rules?.name ?? null });
    });
    state.hits = [];
    game.events.subscribe(t.attacked, (event) => {
        if (state.tracing) return;
        state.hits.push({ tick: game.currentTick, target: `${event.target?.name}#${event.target?.id}`,
            by: event.attacker?.obj ? `${event.attacker.obj.name}#${event.attacker.obj.id}` : null,
            weapon: event.attacker?.weapon?.rules?.name ?? null });
    });
    game.events.subscribe(t.spawn, (event) => {
        const target = event.gameObject;
        if (!target?.isInfantry?.()) return;
        state.spawns.push({ tick: game.currentTick, id: target.id, name: target.name, owner: target.owner?.name,
            ownerIsLocal: target.owner === debug.localPlayer, veteran: target.veteranLevel ?? null,
            rx: target.tile?.rx, ry: target.tile?.ry });
    });
    game.events.subscribe(t.anim, (event) => {
        state.anims.push({ tick: game.currentTick, name: event.name, rx: event.tile?.rx, ry: event.tile?.ry });
    });
    const handler = debug.gameScreen?.playerUi?.soundHandler;
    const worldSound = handler?.worldSound;
    const eva = handler?.eva;
    if (typeof worldSound?.playEffect !== 'function' || typeof eva?.play !== 'function') {
        return { ticksPerSecond: game.speed.value * 15, sound: false };
    }
    const play = worldSound.playEffect.bind(worldSound);
    worldSound.playEffect = (name, at, ...rest) => {
        const p = at?.position?.worldPosition ?? at;
        state.sounds.push({ tick: game.currentTick, name: String(name), x: p ? Math.round(p.x) : null, z: p ? Math.round(p.z) : null });
        return play(name, at, ...rest);
    };
    const say = eva.play.bind(eva);
    eva.play = (name, ...rest) => {
        state.evas.push({ tick: game.currentTick, name: String(name) });
        return say(name, ...rest);
    };
    return { ticksPerSecond: game.speed.value * 15, sound: true };
}, [types]);

const snapshot = (page) => page.evaluate(() => ({ tick: window.__ra2debug.game.currentTick, ...window.__mutator }));

/** Freeze every enemy (and own) actor: no legs, no guns, no orders. */
const freezeAll = (page) => page.evaluate(() => {
    const all = { ...window.__e2eCast, ...(window.__e2eInside ?? {}) };
    for (const [key, unit] of Object.entries(all)) {
        if (key === 'game' || !unit) continue;
        // A garrisoned bunker shoots through its own attackTrait (measured
        // 2026-11-22: it killed the own-house GI before the launch).
        unit.attackTrait?.setDisabled(true);
        if (!unit.unitOrderTrait) continue;
        unit.unitOrderTrait.cancelAllTasks();
        unit.moveTrait?.setDisabled(true);
    }
    return true;
});

/** Pull a member that is now inside something off the visible cast. */
const hide = (page, key) => page.evaluate((name) => {
    window.__e2eInside ??= {};
    window.__e2eInside[name] = window.__e2eCast[name];
    delete window.__e2eCast[name];
    return true;
}, key);

/** Every cast member's state at this moment, with its measured distance from T. */
const census = (page, target) => page.evaluate(async ([rx, ry]) => {
    const { Coords } = await import('/src/game/Coords.ts');
    const game = window.__ra2debug.game;
    const tile = game.map.tiles.getByMapCoords(rx, ry);
    const centre = Coords.tile3dToWorld(rx + 0.5, ry + 0.5, tile.z);
    const rows = {};
    const all = { ...window.__e2eCast, ...(window.__e2eInside ?? {}) };
    for (const [key, unit] of Object.entries(all)) {
        if (key === 'game' || !unit?.healthTrait) continue;
        const p = unit.position.worldPosition;
        rows[key] = {
            key, id: unit.id, name: unit.name, owner: unit.owner?.name,
            hp: unit.isDestroyed ? 0 : unit.healthTrait.getHitPoints(),
            maxHp: unit.healthTrait.maxHitPoints ?? unit.rules.strength,
            alive: !unit.isDestroyed,
            inside: key in (window.__e2eInside ?? {}),
            dist: unit.isBuilding() ? null : Number((Math.hypot(p.x - centre.x, p.y - centre.y, p.z - centre.z) / Coords.LEPTONS_PER_TILE).toFixed(3)),
            elev: Number((unit.tileElevation ?? 0).toFixed(2)), zone: unit.zone,
            infDeathType: unit.infDeathType ?? null,
        };
    }
    return { tick: game.currentTick, centre: { x: Math.round(centre.x), z: Math.round(centre.z) }, rows };
}, [target.rx, target.ry]);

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
    const T = { rx: x0 + TX, ry: y0 + TY };
    const at = (dx, dy) => ({ rx: T.rx + dx, ry: T.ry + dy });
    log(`  area ${W}x${H} from ${x0},${y0} (${area.score} tiles from the start); target T = ${T.rx},${T.ry}`);
    const taps = await installTaps(page, { destroy: EventType.ObjectDestroy, spawn: EventType.ObjectSpawn, anim: EventType.TriggerAnim, attacked: EventType.ObjectAttacked });
    expect(taps.ticksPerSecond === TICKS_PER_SECOND, 'the game runs at speed 6 (60 ticks per second)', taps);
    expect(taps.sound, 'the world sound and the EVA are reachable on __ra2debug.gameScreen.playerUi.soundHandler', taps);

    section('AC-12 - staging the cast around the target cell');
    const cast = await spawnCast(page, {
        gi0: ['E1', ObjectType.Infantry, 0, 0, 'enemy'],
        gi3: ['E1', ObjectType.Infantry, 0, -3, 'enemy'],
        gi5: ['E1', ObjectType.Infantry, -5, 0, 'enemy'],
        diag4: ['E1', ObjectType.Infantry, 3, 3, 'enemy'],
        gi6: ['E1', ObjectType.Infantry, 6, 0, 'enemy'],
        own: ['E1', ObjectType.Infantry, -1, 1],
        dog: ['DOG', ObjectType.Infantry, 1, -1, 'enemy'],
        rocketeer: ['JUMPJET', ObjectType.Infantry, -1, -1, 'enemy'],
        tank: ['HTNK', ObjectType.Vehicle, 2, 0, 'enemy'],
        ifv: ['FV', ObjectType.Vehicle, -2, 2, 'enemy'],
        passenger: ['E1', ObjectType.Infantry, -3, 3, 'enemy'],
        occupant: ['E1', ObjectType.Infantry, -4, -1, 'enemy'],
    }, { anchor: T, freeze: ['gi0', 'gi3', 'gi5', 'diag4', 'gi6', 'own', 'dog', 'rocketeer', 'tank', 'ifv', 'passenger', 'occupant'] });
    log(`  cast ${JSON.stringify(cast)}`);
    const reactor = orFail(await spawnOnTile(page, 'NAPOWR', ObjectType.Building, at(2, -3), { house: 'enemy' }), 'NAPOWR');
    const bunker = orFail(await spawnOnTile(page, 'NABNKR', ObjectType.Building, at(-3, -3), { house: 'enemy' }), 'NABNKR');
    await page.evaluate(([r, b]) => {
        const game = window.__ra2debug.game;
        window.__e2eCast.reactor = game.getObjectById(r);
        window.__e2eCast.bunker = game.getObjectById(b);
        return true;
    }, [reactor.id, bunker.id]);
    // Both occupants belong to the enemy (AI) house, which the local player
    // cannot order, so both entries are scripted. boardTransport's fallback
    // reproduces EnterTransportTask; the garrison reproduces
    // GarrisonBuildingTask.onEnter (limbo, units.push, updateOccupantWeapons).
    const boarded = await boardTransport(page, 'passenger', 'ifv', { log, polls: 1 });
    await hide(page, 'passenger');
    const garrisoned = await page.evaluate(() => {
        const game = window.__ra2debug.game;
        const unit = window.__e2eCast.occupant;
        const building = window.__e2eCast.bunker;
        unit.unitOrderTrait.cancelAllTasks();
        const controlGroup = game.getUnitSelection().getOrCreateSelectionModel(unit).getControlGroupNumber();
        game.limboObject(unit, { selected: false, controlGroup });
        // A garrisoned bunker shoots the own-house GI (measured 2026-11-22:
        // UCPara every 28 ticks), and Building.update re-enables its
        // attackTrait on every tick (Building.ts:224), so a plain setDisabled
        // does not hold. Pin this one instance off for the scene.
        building.garrisonTrait.units.push(unit);
        building.garrisonTrait.updateOccupantWeapons(game);
        const attack = building.attackTrait;
        if (!attack) throw new Error('the garrisoned bunker has no attackTrait to pin off');
        attack.setDisabled(true);
        attack.setDisabled = () => {};
        return building.garrisonTrait.units.length;
    });
    log(`  occupant scripted into the bunker: ${garrisoned} inside`);
    expect(garrisoned === 1, 'setup: one enemy GI is inside the Battle Bunker', { garrisoned });
    await hide(page, 'occupant');
    await freezeAll(page);
    // The Rocketeer is spawned on the ground and frozen there: the case the wiki
    // calls "grounded jumpjet infantry" (cnc-wiki-genetic-mutator-wikitext.md:121).
    const ground = await page.evaluate(() => {
        const r = window.__e2eCast.rocketeer;
        return { elev: r.tileElevation, zone: r.zone, jumpJet: r.rules.jumpJet, isHuman: r.rules.isHuman, dogHuman: window.__e2eCast.dog.rules.isHuman };
    });
    log(`  rocketeer ${JSON.stringify(ground)}; passenger boarded by ${boarded.route}`);
    expect(ground.elev === 0 && ground.jumpJet === true, 'setup: the Rocketeer stands on the ground (tileElevation 0) and is JumpJet=yes', ground);
    expect(ground.dogHuman === false, 'setup: [DOG] is NotHuman', ground);

    const corners = [{ rx: x0, ry: y0 }, { rx: x0 + W - 1, ry: y0 + H - 1 }, T];
    const revealed = await revealCast(page, null, { extraTiles: corners });
    expect(revealed.clear, 'every actor and the target cell are out of the shroud', revealed);
    const framed = await frameCast(page, null, { extraTiles: corners });
    log(`  framed ${JSON.stringify({ zoom: framed.zoom, box: framed.box, margin: framed.margin })}`);
    expect(framed.visible, 'every actor and the target cell are inside the viewport', framed);
    expect(framed.shrouded.length === 0, 'frameCast agrees nobody is in the black', framed);
    await markAction(page, { caption: 'mutator-footprint AC-12\nGIs at 0, 3, 5, 4.2 (diagonal) and 6 cells; own GI, dog, Rocketeer,\nRhino, reactor, loaded IFV, garrisoned bunker' });

    const before = await census(page, T);
    const staging = await snapshot(page);
    log(`  hits during staging: ${JSON.stringify(staging.hits)}`);
    table('  the cast before the launch', Object.values(before.rows), ['key', 'id', 'name', 'owner', 'hp', 'dist', 'elev', 'inside']);
    expect(Object.values(before.rows).every((row) => row.alive && row.hp === row.maxHp),
        'setup: every cast member is alive at full HP before the launch (nobody was shot during staging)', before.rows);

    section('AC-11 - the launch: RING1, EVA line, GeneticMutatorActivateSound');
    await caption(page, 'mutator-footprint AC-11\nGenetic Mutator fired at the centre GI:\nRING1 flash, EVA line, GeneticMutatorActivateSound');
    const armed = await arm(page, SPECIAL);
    expect(armed.armed, 'the Genetic Mutator is armed through the sidebar call', armed);
    await dropMode(page);
    await page.evaluate(() => {
        const state = window.__mutator;
        state.trace = {}; state.destroys = []; state.spawns = []; state.anims = []; state.sounds = []; state.evas = []; state.ring = null;
        state.tracing = true;
        return true;
    });
    const fired = await page.evaluate(([type, rx, ry]) => {
        const game = window.__ra2debug.game;
        window.__ra2debug.actionsApi.activateSuperWeapon(type, { rx, ry });
        return game.currentTick;
    }, [SuperWeaponType.GeneticConverter, T.rx, T.ry]);
    // The deaths come on the launch tick; GENDEATH lasts 60 ticks; the Brutes
    // land on the next. 40 ticks in, nothing the Brutes do can have touched HP.
    const early = await waitTicks(page, fired, 40);
    const mid = await census(page, T);
    const launch = await snapshot(page);
    const launchTick = launch.anims.find((a) => a.name === 'RING1')?.tick ?? null;
    log(`  fired at tick ${fired}; RING1 TriggerAnim ${JSON.stringify(launch.anims)}; scene ${JSON.stringify(launch.ring)}`);
    log(`  sounds ${JSON.stringify(launch.sounds.filter((s) => /Mutator/i.test(s.name)))}; evas ${JSON.stringify(launch.evas)}`);
    const ring = launch.anims.filter((a) => a.name === 'RING1');
    expect(ring.length === 1 && ring[0].rx === T.rx && ring[0].ry === T.ry, 'AC-11: one RING1 TriggerAnim on the target cell', launch.anims);
    expect(launch.ring !== null, 'AC-11: an anim_RING1 node is drawn in the world scene', launch.ring);
    const eva = launch.evas.filter((e) => e.name === 'EVA_GeneticMutatorActivated');
    expect(eva.length === 1, 'AC-11: the EVA line EVA_GeneticMutatorActivated plays once', launch.evas);
    // [GENDEATH] carries StartSound=GeneticMutatorActivate too (artmd.ini), so
    // every mutation replays the same sample from its death animation (the
    // deaths land on the launch tick too, so a tick alone cannot tell them
    // apart). The launch's own play is the one at the target cell's centre;
    // the GENDEATH plays land at world 0,0 (known gap, stub
    // anim-startsound-at-origin).
    const atCentre = (s) => s.x === before.centre.x && s.z === before.centre.z;
    const sound = launch.sounds.filter((s) => s.name === 'GeneticMutatorActivate' && s.tick === launchTick && atCentre(s));
    const deathAnimSounds = launch.sounds.filter((s) => s.name === 'GeneticMutatorActivate' && !atCentre(s));
    log(`  GENDEATH StartSound plays (not the launch's): ${JSON.stringify(deathAnimSounds)}`);
    expect(sound.length === 1 && sound[0].x === before.centre.x && sound[0].z === before.centre.z,
        'AC-11: GeneticMutatorActivateSound (GeneticMutatorActivate) plays once on the launch tick, at the target cell\'s centre', { sound, centre: before.centre });
    expect(launchTick !== null && sound[0]?.tick === launchTick && eva[0]?.tick === launchTick,
        'AC-11: the flash, the EVA line and the sound share the launch tick', { launchTick, sound: sound[0], eva: eva[0] });

    section('AC-2 / AC-3 - the footprint: CellSpread 5, infantry only');
    await caption(page, 'mutator-footprint AC-2 / AC-3\nevery man within CellSpread 5 dies, the 6-cell man is unhurt;\nRhino, reactor, IFV, bunker and the men inside keep their HP');
    await page.waitForTimeout(1500);
    const rows = Object.values(mid.rows).map((row) => ({ ...row, hpBefore: before.rows[row.key].hp }));
    table(`  ${early - fired} ticks (${secs(early - fired)}) after the launch`, rows, ['key', 'name', 'dist', 'hpBefore', 'hp', 'alive', 'infDeathType']);
    const men = ['gi0', 'gi3', 'gi5', 'diag4', 'own', 'dog', 'rocketeer'];
    for (const key of men) {
        const row = mid.rows[key];
        expect(before.rows[key].dist <= CELL_SPREAD, `AC-2: ${key} stood within CellSpread ${CELL_SPREAD} (measured ${before.rows[key].dist})`, before.rows[key]);
        expect(!row.alive, `AC-2: ${key} (${row.name}, ${before.rows[key].dist} cells) died in the blast`, row);
    }
    const deathTicks = launch.destroys.filter((d) => men.some((k) => before.rows[k].id === d.id)).map((d) => d.tick - fired);
    log(`  deaths at +${JSON.stringify(deathTicks)} ticks after the launch`);
    expect(before.rows.gi6.dist > CELL_SPREAD, `AC-2: gi6 stood outside CellSpread ${CELL_SPREAD} (measured ${before.rows.gi6.dist})`, before.rows.gi6);
    expect(mid.rows.gi6.alive && mid.rows.gi6.hp === before.rows.gi6.hp, 'AC-2: the GI at 6 cells is alive at full HP', mid.rows.gi6);
    for (const key of ['tank', 'reactor', 'ifv', 'passenger', 'bunker', 'occupant']) {
        expect(mid.rows[key].alive && mid.rows[key].hp === before.rows[key].hp,
            `AC-3: ${key} (${mid.rows[key].name}) kept its HP (${before.rows[key].hp} -> ${mid.rows[key].hp})`, mid.rows[key]);
    }
    const lost = Object.entries(launch.trace).filter(([key, list]) => !men.includes(key)
        && list.some((row) => row.hp < before.rows[key].hp));
    expect(lost.length === 0, 'AC-3: no non-victim lost a single HP on any tick of the first 40', lost.map(([key]) => key));

    section('AC-4 / AC-7 / AC-8 - the Brutes: one per human, owned by the firer');
    await caption(page, 'mutator-footprint AC-4 / AC-7 / AC-8\none Brute per human victim, owned by the firer;\nthe dog and the Rocketeer die with no Brute');
    const late = await waitTicks(page, fired, 150);
    const after = await snapshot(page);
    const brutes = after.spawns.filter((s) => s.name === 'BRUTE');
    table(`  Brutes spawned within ${late - fired} ticks (${secs(late - fired)})`,
        brutes.map((b) => ({ ...b, tick: b.tick - fired, at: `${b.rx - T.rx},${b.ry - T.ry}` })), ['id', 'tick', 'owner', 'ownerIsLocal', 'veteran', 'at']);
    const humans = ['gi0', 'gi3', 'gi5', 'diag4', 'own'];
    expect(brutes.length === humans.length, `AC-4: exactly ${humans.length} Brutes appear, one per human victim (dog and Rocketeer leave none)`, brutes);
    expect(brutes.every((b) => b.ownerIsLocal), 'AC-4: every Brute is owned by the firing house (the local player)', brutes);
    const victimTiles = await page.evaluate((keys) => keys.map((key) => {
        const unit = window.__e2eCast[key];
        return { key, rx: unit.tile.rx, ry: unit.tile.ry };
    }), [...humans, 'dog', 'rocketeer']);
    // The product spawns on the victim's own tile (AnimToInfantryTrait.ts:149).
    const onTile = (b, v) => b.rx === v.rx && b.ry === v.ry;
    for (const v of victimTiles.filter((t) => humans.includes(t.key))) {
        expect(brutes.filter((b) => onTile(b, v)).length === 1, `AC-4: exactly one Brute stands on ${v.key}'s death cell`, { victim: v, brutes });
    }
    const dogTile = victimTiles.find((t) => t.key === 'dog');
    const rocketeerTile = victimTiles.find((t) => t.key === 'rocketeer');
    const exact = (b, v) => b.rx === v.rx && b.ry === v.ry;
    expect(!brutes.some((b) => exact(b, dogTile)), 'AC-7: no Brute on the dog\'s death cell', { dogTile, brutes });
    expect(!brutes.some((b) => exact(b, rocketeerTile)), 'AC-8: no Brute on the Rocketeer\'s death cell', { rocketeerTile, brutes });
    expect(mid.rows.rocketeer.infDeathType === 3, 'AC-8: the Rocketeer died the InfantryExplode death (InfDeathType.ExplodeAlt = 3), not the mutation', mid.rows.rocketeer);
    expect(mid.rows.dog.infDeathType === 9, 'AC-7: the dog kept InfDeath 9 and so plays its Die1 (non-human), with no GENDEATH product', mid.rows.dog);
    const firstBrute = Math.min(...brutes.map((b) => b.tick));
    log(`  first Brute at +${firstBrute - fired} ticks (${secs(firstBrute - fired)}) after the launch`);
    await page.waitForTimeout(1500);
}
