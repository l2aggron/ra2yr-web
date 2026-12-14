// Yuri's Revenge sounds, heard (task yr-missing-yr-sounds, round 2: AC-23..AC-25,
// over the round-1 AC-4/5/7/8/10/11/13/15). Grouped: one scene, five phases,
// one per review-deck card, each separated by quiet so a listener can tell the
// sounds apart.
//
//   1 slave-miner-deploy      AC-11, AC-15  own Slave Miner, deploy KEY (D):
//                             SlaveMinerDeployVoice, then on the refinery's
//                             arrival SlaveMinerDeploy -- and no BuildingSlam.
//   2 grinder-bio-reactor     AC-8, AC-10   a GI enters a Grinder: GrinderGrinding;
//                             another enters a Bio Reactor: BioReactorEnter.
//   3 dominator-reveal        AC-4, AC-5    Psychic Dominator launch:
//                             PsychicDominatorActivate; Psychic Reveal launch:
//                             PsychicRevealActivate.
//   4 robot-tank-deactivated  AC-13         a Robot Tank with no Robot Control
//                             Center, selected: RobotTankSelectDeactivated.
//   5 force-shield            AC-7          Force Shield launch on the Grinder:
//                             ForceShieldStarting.
//
// Every phase asserts AC-23 (the game started the sound, from the log on
// `Sound.playWithOptions`, lib/audio.mjs; and no audio decode or playback
// error reached the page's console in the phase) in `run`, and AC-24 after
// the save: the recorded track makes an ONSET within 500 ms of that start --
// it crosses max(floor + 20 dB, -70 dBFS) there, and stayed under that bar for
// the 300 ms before (lib/audio.mjs `onsetCheck`), so a sound cannot pass on
// another one's tail or on an EVA line. The sounds that belong to one unit
// (SlaveMinerDeploy, GrinderGrinding, BioReactorEnter) count only when they
// fall within TIE_MS of that unit's own morph or entry event, so another
// player's miner or grinder cannot stand in for ours.
// The sidecar `<recording>.phases.json` holds each card's span in seconds of
// the cut; the per-card clips go to `<out>/yr-sounds/deck/<card>.webm`.
//
// The player's country lacks the Yuri cast, so everything is spawned through
// the debug bridge; the superweapons are granted Ready (lib/superweapon.mjs
// `arm`, the mode then dropped) and fired through `ActionsApi`, the call the
// armed click makes. Music and ambient are muted through the mixer, the miner
// deploys with ore inside its short scan (a refinery without would relocate
// and deploy again mid-run), and the Dominator's strike cell is kept
// outside its warhead's blast of every building (it razes them). The unit
// orders go through `ActionsApi`, which plays no acknowledgement, so the only
// voices are the ones under test; the deploy goes through the D key, the robot
// tank's selection through `UnitSelectionHandler.selectSingleUnit`, the call a
// click on it makes.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ChannelType } from '../../src/engine/sound/ChannelType.ts';
import { SuperWeaponType } from '../../src/game/type/SuperWeaponType.ts';
import { EventType } from '../../src/game/event/EventType.ts';
import {
    LandType, ObjectType, OrderType, caption, frameCast, markAction, orFail, orderUnits, revealCast, revealMap,
} from '../lib/game.mjs';
import { arm, dropMode } from '../lib/superweapon.mjs';
import {
    audioState, clipArgs, floorOf, installSoundLog, muteChannels, onsetCheck, phasesInCut, readSoundLog,
    readTrackLevels, waitForSound, watchAudioErrors,
} from '../lib/audio.mjs';

// The lobby rolls the seat otherwise, and the layout is staged around it: a
// roll onto start 1 of the default map (MCV at 52,97) failed the staging (run
// of 2026-12-14); start 2 (MCV at 65,20) is the seat the scene was tuned on.
export const startPos = 2;

export const description = "Yuri's Revenge sounds, one captioned phase per review card, with the audio track checked";

const SCENARIO = 'yr-sounds';
/** Quiet before a phase's first action and after its last sound. */
const QUIET_BEFORE_MS = 1500;
const QUIET_AFTER_MS = 2500;
/** AC-24: the window after a logged start in which the track must rise. */
const RISE_WINDOW_S = 0.5;
/** AC-24: how far above the track's floor counts as a rise; the bar never drops under MIN_ONSET_DB. */
const RISE_DB = 20;
const MIN_ONSET_DB = -70;
/** AC-24: the span before a logged start that must stay under the bar. */
const PRE_WINDOW_S = 0.3;
/** AC-23: a unit's sound and that unit's own event (same tick) lie at most this far apart. */
const TIE_MS = 300;
/**
 * Phase 1's hold between the deploy voice and the morph. The miner turns to
 * facing 180 before it morphs (MorphIntoTask's TurnTask): at its own ROT the
 * deploy sound started ~460 ms after the voice, and at a quarter of it the
 * turn's move sound still ran into the deploy sound (runs of 2026-12-14) --
 * AC-24 could not hear it start. So the turn is frozen (ROT 0 on this miner,
 * no spin, no move sound) until the voice has died away, then released
 * facing 180.
 */
const MINER_HOLD_MS = 3000;
/** A clip opens this much before its phase and runs this much past it. */
const CLIP_PAD_S = 0.3;

/** What `run` hands `afterRecording`. */
const state = { phases: [], checks: [] };

/**
 * Stage the scene in one evaluate. The Dominator's strike cell comes first:
 * open ground on the line from the MCV toward the map centre, with no building
 * within its blast. The cast is then built between it and the MCV -- two
 * buildings, a miner on a cell its refinery fits, a robot tank, two GIs -- with
 * every building kept outside that blast, and the Psychic Reveal cell beside
 * them. Laid out on the MCV-to-centre axis so the frame sits inward, away
 * from the map edge that clamps the camera.
 */
const stage = (page, cfg) => page.evaluate((c) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const me = debug.localPlayer;
    const mcv = me.getOwnedObjects().find((o) => o.isUnit?.() && o.isSpawned && o.isVehicle?.());
    if (!mcv) return { error: 'the local player owns no spawned vehicle to anchor the scene on' };
    const size = game.map.mapBounds.getLocalSize();
    const centre = { rx: size.x + size.width / 2, ry: size.y + size.height / 2 };
    const toCentre = { x: centre.rx - mcv.tile.rx, y: centre.ry - mcv.tile.ry };
    const length = Math.hypot(toCentre.x, toCentre.y) || 1;
    // Unit vectors: `v` from the MCV toward the map centre, `perp` across it.
    const v = { x: toCentre.x / length, y: toCentre.y / length };
    const perp = { x: -v.y, y: v.x };
    const at = (from, alongV, alongPerp) => ({
        rx: Math.round(from.rx + v.x * alongV + perp.x * alongPerp),
        ry: Math.round(from.ry + v.y * alongV + perp.y * alongPerp),
    });
    const tileAt = (rx, ry) => game.map.tiles.getByMapCoords(Math.round(rx), Math.round(ry));
    const worker = game.getConstructionWorker(me);
    const canPlace = (name, tile, normalizedTile) => {
        if (!tile) return false;
        try {
            return !!worker.canPlaceAt(name, tile, { ignoreAdjacent: true, ignoreShroud: true, normalizedTile });
        } catch (error) {
            // canPlaceAt walks the foundation and throws past the map edge; that
            // cell simply is not a candidate.
            return false;
        }
    };
    const ring = (from, min, max, ok) => {
        for (let r = min; r <= max; r++) {
            for (let dx = -r; dx <= r; dx++) {
                for (let dy = -r; dy <= r; dy++) {
                    if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
                    const tile = tileAt(from.rx + dx, from.ry + dy);
                    if (tile && ok(tile)) return tile;
                }
            }
        }
        return null;
    };
    const reserved = [];
    const isReserved = (tile) => reserved.some((box) =>
        tile.rx >= box.rx0 && tile.rx <= box.rx1 && tile.ry >= box.ry0 && tile.ry <= box.ry1);
    const bare = (tile) => c.land.includes(tile.landType) && !isReserved(tile)
        && !game.map.tileOccupation.getGroundObjectsOnTile(tile).some((o) => !o.isSmudge?.());
    const noneNear = (tile, radius, which) => {
        for (let dx = -radius; dx <= radius; dx++) {
            for (let dy = -radius; dy <= radius; dy++) {
                const near = tileAt(tile.rx + dx, tile.ry + dy);
                if (near && game.map.tileOccupation.getObjectsOnTile(near).some(which)) return false;
            }
        }
        return true;
    };
    const distance = (a, b) => Math.max(Math.abs(a.rx - b.rx), Math.abs(a.ry - b.ry));

    // The Dominator's damage half: [General] DominatorWarhead, whose CellSpread
    // (stock [DominatorWH] CellSpread=7, 100% against wood and steel) razes the
    // buildings around the strike -- ours and the map's: a run with the strike
    // 6 cells from the cast set the base-under-attack siren and three building
    // deaths off over the card's sound (2026-12-14). Read live, plus a cell.
    const blast = Math.ceil(game.rules.getWarhead(game.rules.general.dominatorWarhead).cellSpread) + 1;
    const strikeOk = (t) => bare(t)
        && noneNear(t, c.strikeEmptyRadius, (o) => o.isTechno?.())
        && noneNear(t, blast, (o) => o.isBuilding?.());
    let dominate = null;
    for (const d of c.strikeDistances) {
        dominate = ring(at(mcv.tile, d, 0), 0, 8, strikeOk);
        if (dominate) break;
    }
    if (!dominate) {
        return { error: `no open cell ${c.strikeDistances.join('/')} cells from the MCV at ${mcv.tile.rx},${mcv.tile.ry}`
            + ` toward the map centre has no building within ${blast}` };
    }
    reserved.push({ rx0: dominate.rx - 2, ry0: dominate.ry - 2, rx1: dominate.rx + 2, ry1: dominate.ry + 2 });
    const hub = at(dominate, -c.hubFromStrike, 0);

    const outsideBlast = (tile, width, height) => {
        for (let dx = 0; dx < width; dx++) {
            for (let dy = 0; dy < height; dy++) {
                if (distance({ rx: tile.rx + dx, ry: tile.ry + dy }, dominate) < blast) return false;
            }
        }
        return true;
    };
    const foundationOf = (name) => {
        const rules = game.rules.getObject(name, c.buildingType);
        const art = game.art?.getObject?.(name, c.buildingType) ?? worker.art?.getObject?.(name, c.buildingType);
        return art?.foundation ?? { width: rules.foundationWidth ?? 4, height: rules.foundationHeight ?? 4 };
    };
    const spawnBuilding = (name, from) => {
        const f = foundationOf(name);
        const tile = ring(from, 0, 6, (t) => canPlace(name, t, true) && outsideBlast(t, f.width, f.height));
        if (!tile) return { error: `no cell within 6 of ${from.rx},${from.ry} takes ${name} outside the blast` };
        const building = game.createObject(c.buildingType, name);
        game.changeObjectOwner(building, me);
        game.spawnObject(building, tile);
        const placed = building.getFoundation();
        reserved.push({ rx0: tile.rx - 1, ry0: tile.ry - 1, rx1: tile.rx + placed.width, ry1: tile.ry + placed.height });
        return building;
    };
    const spawnUnit = (name, type, from, min, max) => {
        const tile = ring(from, min, max, bare);
        if (!tile) return { error: `no bare cell within ${max} of ${from.rx},${from.ry} for ${name}` };
        const unit = game.createUnitForPlayer(game.rules.getObject(name, type), me);
        game.spawnObject(unit, tile);
        unit.unitOrderTrait.cancelAllTasks();
        reserved.push({ rx0: tile.rx, ry0: tile.ry, rx1: tile.rx, ry1: tile.ry });
        return unit;
    };
    const centreOf = (building) => {
        const f = building.getFoundation();
        return { rx: building.tile.rx + Math.floor(f.width / 2), ry: building.tile.ry + Math.floor(f.height / 2) };
    };

    const grinder = spawnBuilding(c.grinder, at(hub, 0, -5));
    if (grinder.error) return grinder;
    const bio = spawnBuilding(c.bio, at(hub, 0, 4));
    if (bio.error) return bio;
    // The miner's cell: one its refinery fits on, judged the way DeployOrder
    // judges it (the vehicle's cell, not normalised), on the MCV's side of the
    // hub, its refinery (up to 4x4 around the cell) outside the blast too.
    const refinery = game.rules.getObject(c.miner, c.vehicleType).deploysInto;
    // Ore inside the refinery's short scan keeps it where it deployed: a
    // refinery with none in its short scan and some in its long one undeploys,
    // drives and deploys again (SlaveMinerTrait.tickDeployed) -- a second
    // SlaveMinerDeploy in the grinder card (runs of 2026-12-14; clearing the
    // ore around it did not stop it). Its slaves are parked after the deploy,
    // so the ore is not mined.
    const oreWithin = (tile, radius) => {
        for (let dx = -radius; dx <= radius; dx++) {
            for (let dy = -radius; dy <= radius; dy++) {
                if (tileAt(tile.rx + dx, tile.ry + dy)?.landType === c.tiberium) return true;
            }
        }
        return false;
    };
    const minerFits = (t) => bare(t) && canPlace(refinery, t, false) && distance(t, dominate) >= blast + 3;
    const oreReach = game.rules.general.slaveMinerShortScan - 2;
    const minerTile = ring(at(hub, -4, 0), 0, 8, (t) => minerFits(t) && oreWithin(t, oreReach))
        ?? ring(at(hub, -4, 0), 0, 6, minerFits);
    if (!minerTile) {
        const near = at(hub, -4, 0);
        return { error: `no cell near ${near.rx},${near.ry} takes ${refinery} outside the blast` };
    }
    const minerByOre = oreWithin(minerTile, oreReach);
    // Its footprint and a margin stay clear of every later spawn.
    reserved.push({ rx0: minerTile.rx - 3, ry0: minerTile.ry - 3, rx1: minerTile.rx + 3, ry1: minerTile.ry + 3 });
    const miner = game.createUnitForPlayer(game.rules.getObject(c.miner, c.vehicleType), me);
    game.spawnObject(miner, minerTile);
    miner.unitOrderTrait.cancelAllTasks();
    // Parked: a human's idle miner with ore inside its short scan drives off and
    // deploys on its own (SlaveMinerTrait.tickMobile); a disabled move trait
    // keeps it from waking. Phase 1 releases it right before the key press.
    miner.moveTrait.setDisabled(true);
    // Units take no damage from the Dominator's warhead (Verses 0% against
    // infantry and armour), and a GI that is still out by phase 3 is not the
    // point; only the capture cell itself is reserved.
    const robo = spawnUnit(c.robo, c.vehicleType, at(hub, 3, 0), 0, 4);
    if (robo.error) return robo;
    const giGrinder = spawnUnit(c.infantry, c.infantryType, centreOf(grinder), 2, 4);
    if (giGrinder.error) return giGrinder;
    const giBio = spawnUnit(c.infantry, c.infantryType, centreOf(bio), 2, 4);
    if (giBio.error) return giBio;
    // The Psychic Reveal does no harm: any open cell beside the scene.
    const reveal = ring(at(hub, 6, 6), 0, 6, (t) => bare(t) && noneNear(t, 1, (o) => o.isTechno?.()));
    if (!reveal) return { error: 'no open cell beside the scene for the Psychic Reveal' };

    window.__e2eCast = { game, grinder, bio, miner, robo, giGrinder, giBio };
    const row = (o) => ({ id: o.id, name: o.name, rx: o.tile.rx, ry: o.tile.ry });
    return {
        startLocation: me.startLocation, mcv: { rx: mcv.tile.rx, ry: mcv.tile.ry }, hub, refinery, dominatorBlast: blast,
        minerByOre,
        grinder: row(grinder), bio: row(bio), miner: row(miner), robo: row(robo),
        giGrinder: row(giGrinder), giBio: row(giBio),
        dominate: { rx: dominate.rx, ry: dominate.ry }, reveal: { rx: reveal.rx, ry: reveal.ry },
        minerBox: [{ rx: minerTile.rx - 2, ry: minerTile.ry - 2 }, { rx: minerTile.rx + 3, ry: minerTile.ry + 3 }],
    };
}, cfg);

/** Wait until every cast building has finished its build-up. */
async function buildingsReady(page, keys, timeoutMs = 15_000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        const status = await page.evaluate((wanted) => wanted.map((key) => window.__e2eCast[key].buildStatus), keys);
        if (status.every((value) => value === 1 /* BuildStatus.Ready -- BuildStatus.ts */)) return status;
        if (Date.now() > deadline) return status;
        await page.waitForTimeout(250);
    }
}

export async function run({ page, config, expect, section, log }) {
    state.phases = [];
    state.checks = [];
    await installSoundLog(page);
    const audioErrors = watchAudioErrors(page);
    // Every deploy, undeploy, placement and building entry, with who did it: a
    // sound card's stray SlaveMinerDeploy says nothing about whose it was, and
    // AC-23 ties each unit's sound to its own event (TIE_MS).
    await page.evaluate((types) => {
        window.__e2eMorphs = [];
        window.__ra2debug.game.events.subscribe((event) => {
            if (event.type === types.enter) {
                const { source, target } = event;
                window.__e2eMorphs.push({
                    what: 'enter', name: source?.name, id: source?.id, owner: source?.owner?.name,
                    tile: source?.tile ? `${source.tile.rx},${source.tile.ry}` : null,
                    target: target?.name, targetId: target?.id, wall: Date.now(),
                });
                return;
            }
            if (event.type !== types.deploy && event.type !== types.place) return;
            const o = event.type === types.deploy ? event.unit : event.target;
            window.__e2eMorphs.push({
                what: event.type === types.deploy ? event.deployType : 'place',
                name: o?.name, id: o?.id, owner: o?.owner?.name, tile: o?.tile ? `${o.tile.rx},${o.tile.ry}` : null,
                from: event.deployedFrom?.name, fromId: event.deployedFrom?.id, wall: Date.now(),
            });
        });
    }, { deploy: EventType.UnitDeployUndeploy, place: EventType.BuildingPlace, enter: EventType.EnterObject });
    log(`  muted: ${JSON.stringify(await muteChannels(page, [ChannelType.Music, ChannelType.Ambient]))}`);
    if (config.video) {
        const audio = await audioState(page);
        expect(audio.game?.destination === 'GainNode' && audio.game?.state === 'running',
            "the game's AudioContext is tapped and running", audio);
    }

    section('the scene');
    const staged = await stage(page, {
        grinder: 'YAGRND', bio: 'YAPOWR', miner: 'SMIN', robo: 'ROBO', infantry: 'E1',
        buildingType: ObjectType.Building, vehicleType: ObjectType.Vehicle, infantryType: ObjectType.Infantry,
        land: [LandType.Clear, LandType.Road, LandType.Rough],
        tiberium: LandType.Tiberium,
        // The strike cell's distances from the MCV toward the map centre, in
        // the order tried, and the hub's back from it; the blast keeps the
        // buildings at least 9 away.
        strikeDistances: [22, 18, 26, 30],
        hubFromStrike: 12,
        strikeEmptyRadius: 4,
    });
    if (staged?.error) log(`  staging failed: ${JSON.stringify(staged.error)}`);
    const scene = orFail(staged, 'staging the Yuri scene');
    const localName = await page.evaluate(() => window.__ra2debug.localPlayer.name);
    log(`  ${JSON.stringify(scene)}`);
    await revealMap(page);
    const extraTiles = [scene.dominate, scene.reveal, ...scene.minerBox];
    const revealed = await revealCast(page, null, { extraTiles });
    expect(revealed.clear, 'every cast member and strike cell is out of the shroud', revealed.shrouded);
    const framed = await frameCast(page, null, { extraTiles, padding: 0.8 });
    expect(framed.visible, 'every cast member and strike cell is on screen', framed);
    const ready = await buildingsReady(page, ['grinder', 'bio']);
    log(`  build status grinder/bio: ${ready.join('/')}`);
    // Let the build-up and spawn sounds die out before the first card opens.
    await page.waitForTimeout(3000);
    await markAction(page, {
        caption: `${SCENARIO}\nfive phases, one per review card\nAC-23 the game plays the sound, AC-24 the track holds it`,
    });

    /**
     * One card: caption, quiet, the action, the sounds it must start, quiet.
     * `sounds` are the AC-23 names in the order the phase expects them.
     */
    const phase = async (id, text, act) => {
        section(`${id}: ${text.split('\n')[0]}`);
        await caption(page, `${SCENARIO} · ${id}\n${text}`);
        const entry = { id, caption: text, startWall: Date.now(), endWall: null, sounds: [] };
        state.phases.push(entry);
        await page.waitForTimeout(QUIET_BEFORE_MS);
        await act(entry);
        await page.waitForTimeout(QUIET_AFTER_MS);
        entry.endWall = Date.now();
        entry.log = await readSoundLog(page, entry.startWall);
        log(`  sounds started: ${entry.log.map((s) => `${s.name}@+${s.wall - entry.startWall}ms`
            + `${s.started ? '' : '(no playback)'} v${Number(s.volume).toFixed(2)}`).join(', ')}`);
        const morphs = await page.evaluate((since) => window.__e2eMorphs.filter((m) => m.wall >= since), entry.startWall);
        if (morphs.length) {
            log(`  deploys, placements and entries: ${morphs.map((m) => `${m.what} ${m.name}#${m.id}`
                + `${m.from ? ` from ${m.from}#${m.fromId}` : ''}${m.target ? ` into ${m.target}#${m.targetId}` : ''}`
                + ` of ${m.owner} at ${m.tile}@+${m.wall - entry.startWall}ms`).join(', ')}`);
        }
        // `started` only says a playback handle came back; a decode that fails
        // later reaches nothing but the console (AudioSystem.decodeFile).
        const errors = audioErrors.since(entry.startWall);
        expect(errors.length === 0, `AC-23: no audio decode or playback error in the page during ${id}`, errors);
    };
    /**
     * AC-23 for one sound: wait for its start, note it for AC-24. With `tie`
     * (`{ what, match }`), only a start within TIE_MS of a `__e2eMorphs` entry
     * whose fields equal `match` counts: the sound of THAT unit, not of any.
     */
    const heard = async (entry, name, ac, sinceWall, timeoutMs = 15_000, tie = null) => {
        let hit;
        let events = [];
        if (!tie) {
            hit = await waitForSound(page, name, { sinceWall, timeoutMs });
        } else {
            const deadline = Date.now() + timeoutMs;
            for (;;) {
                const hits = (await readSoundLog(page, sinceWall)).filter((s) => s.name === name);
                events = await page.evaluate(([since, match]) => window.__e2eMorphs.filter((m) => m.wall >= since
                    && Object.entries(match).every(([key, value]) => m[key] === value)), [sinceWall, tie.match]);
                hit = hits.find((s) => events.some((m) => Math.abs(m.wall - s.wall) <= TIE_MS)) ?? null;
                if (hit || Date.now() > deadline) {
                    if (!hit && hits.length) log(`  ${name} played ${hits.length} time(s), none within ${TIE_MS} ms of ${tie.what}`);
                    break;
                }
                await page.waitForTimeout(100);
            }
        }
        const tied = tie ? ` within ${TIE_MS} ms of ${tie.what}` : '';
        expect(!!hit && hit.started && hit.volume > 0, `AC-23 (${ac}): the game played ${name}${tied}`,
            hit ? { ...hit, ...(tie ? { tiedTo: events.map((m) => ({ ...m, dtMs: m.wall - hit.wall })) } : {}) }
                : { timeoutMs, ...(tie ? { events } : {}) });
        if (hit) {
            entry.sounds.push({ name, wall: hit.wall, volume: hit.volume, ac });
            state.checks.push({ phase: entry.id, name, wall: hit.wall, ac });
        }
        return hit;
    };

    await phase('slave-miner-deploy',
        'Slave Miner, deploy key D: SlaveMinerDeployVoice, then SlaveMinerDeploy\nno BuildingSlam (AC-23, AC-24, AC-11, AC-15)',
        async (entry) => {
            const before = await page.evaluate(() => {
                const miner = window.__e2eCast.miner;
                const selection = window.__ra2debug.unitSelection;
                miner.unitOrderTrait.cancelAllTasks();
                miner.moveTrait.setDisabled(false);
                // SCRIPTED hold (MINER_HOLD_MS): ROT 0 as an own property over
                // the shared rules freezes the turn the morph waits on.
                const rot = miner.rules.rot;
                miner.rules = Object.create(miner.rules, { rot: { value: 0, enumerable: true } });
                // Selected silently: the select voice is not this card's sound.
                selection.deselectAll();
                selection.addToSelection(miner);
                return {
                    tile: [miner.tile.rx, miner.tile.ry], spawned: miner.isSpawned, direction: miner.direction,
                    rot: { own: rot, scripted: miner.rules.rot },
                    selected: selection.getSelectedUnits().map((u) => u.name),
                };
            });
            log(`  miner ${JSON.stringify(before)}; SCRIPTED: its turn is held (ROT ${before.rot.own} -> 0) for`
                + ` ${MINER_HOLD_MS} ms after the voice, so the deploy sound starts in quiet`);
            // D with nothing selected throws in the game (SoundHandler.handleOrderPushed
            // -> canTakeOrders(undefined)), so the press waits on a real selection.
            expect(before.selected.length === 1 && before.selected[0] === 'SMIN',
                'the parked Slave Miner is the selection the D key acts on', before);
            if (before.selected[0] !== 'SMIN') return null;
            const pressed = Date.now();
            await page.keyboard.press('d');
            let voice = await waitForSound(page, 'SlaveMinerDeployVoice', { sinceWall: pressed, timeoutMs: 2000 });
            if (!voice) {
                // The route is setup, not the check: the command the key is bound
                // to runs the same handler. Said, so the card does not claim a key press.
                log('  the D key press reached no deploy command in 2 s -- SCRIPTED: running the DeployObject'
                    + ' key command (CombatantUi.handleDeploy) directly');
                await page.evaluate(() => window.__ra2debug.worldInteraction.keyboardHandler.executeCommand('DeployObject'));
            }
            voice = await heard(entry, 'SlaveMinerDeployVoice', 'AC-11', pressed, 3000);
            await page.waitForTimeout(MINER_HOLD_MS);
            // Released already facing the morph's 180: a turn would start the
            // miner's move sound (MoveSoundFxPlugin plays it while spinning),
            // which ran 380 ms into the deploy sound's quiet window (run of
            // 2026-12-14). The facing jumps in the tick the vehicle morphs.
            const released = await page.evaluate(() => {
                const miner = window.__e2eCast.miner;
                miner.rules = Object.getPrototypeOf(miner.rules);
                miner.direction = 180;
                return { rot: miner.rules.rot, direction: miner.direction };
            });
            log(`  turn released: ${JSON.stringify(released)}`);
            const deploy = await heard(entry, 'SlaveMinerDeploy', 'AC-15', pressed, 20_000, {
                what: `our Slave Miner #${scene.miner.id} turning into its refinery`,
                match: { what: 'place', fromId: scene.miner.id, owner: localName },
            });
            await page.waitForTimeout(1500);
            const after = await page.evaluate(([since, refinery]) => ({
                slams: (window.__ra2debug.sound.__e2eSoundLog ?? []).filter((s) => s.wall >= since && s.name === 'BuildingSlam').length,
                refineries: window.__ra2debug.localPlayer.getOwnedObjects()
                    .filter((o) => o.name === refinery && o.isSpawned).map((o) => [o.tile.rx, o.tile.ry]),
            }), [pressed, scene.refinery]);
            expect(after.refineries.length === 1, `the miner deployed into ${scene.refinery}`, after);
            expect(!!deploy && after.slams === 0, 'AC-15: the morph played no BuildingSlam', after);
            await dropSelection(page);
            // The refinery's slaves would harvest the nearby ore and tick CreditUp
            // through the later cards; parked, they stand by in the scene.
            const parked = await page.evaluate(() => {
                const slaves = window.__ra2debug.localPlayer.getOwnedObjects()
                    .filter((o) => o.isUnit?.() && o.isSpawned && o.rules?.slaved);
                for (const slave of slaves) {
                    slave.unitOrderTrait.cancelAllTasks();
                    slave.moveTrait?.setDisabled(true);
                }
                return slaves.length;
            });
            log(`  slaves parked: ${parked}`);
            return voice;
        });

    await phase('grinder-bio-reactor',
        'a GI enters the Grinder: GrinderGrinding\n(AC-23, AC-24, AC-8; the Bio Reactor follows, AC-10)',
        async (entry) => {
            const ids = await page.evaluate(() => {
                const cast = window.__e2eCast;
                return { gi: cast.giGrinder.id, grinder: cast.grinder.id, gi2: cast.giBio.id, bio: cast.bio.id };
            });
            let since = Date.now();
            await orderUnits(page, [ids.gi], OrderType.Occupy, ids.grinder);
            await heard(entry, 'GrinderGrinding', 'AC-8', since, 30_000, {
                what: `our GI #${ids.gi} entering the Grinder #${ids.grinder}`,
                match: { what: 'enter', id: ids.gi, targetId: ids.grinder },
            });
            await page.waitForTimeout(QUIET_AFTER_MS);
            await caption(page, `${SCENARIO} · grinder-bio-reactor\na GI enters the Bio Reactor: BioReactorEnter`
                + '\n(AC-23, AC-24, AC-10)');
            await page.waitForTimeout(1000);
            since = Date.now();
            await orderUnits(page, [ids.gi2], OrderType.Occupy, ids.bio);
            await heard(entry, 'BioReactorEnter', 'AC-10', since, 30_000, {
                what: `our GI #${ids.gi2} entering the Bio Reactor #${ids.bio}`,
                match: { what: 'enter', id: ids.gi2, targetId: ids.bio },
            });
        });

    await phase('dominator-reveal',
        `Psychic Dominator launched at ${scene.dominate.rx},${scene.dominate.ry}: PsychicDominatorActivate`
            + '\n(AC-23, AC-24, AC-4; Psychic Reveal follows, AC-5; EVA muted for this card)',
        async (entry) => {
            // SCRIPTED: EVA's launch line (Eva.ts, on the Voice channel)
            // started ~80 ms before each activation sound (Effect channel) and
            // filled AC-24's quiet window (run of 2026-12-14); muted through
            // the mixer, as music and ambient are, for this card only.
            log(`  SCRIPTED: Voice channel (EVA) muted: ${JSON.stringify(await muteChannels(page, [ChannelType.Voice]))}`);
            await launch(page, 'PsychicDominatorSpecial', SuperWeaponType.PsychicDominator, scene.dominate, log);
            await heard(entry, 'PsychicDominatorActivate', 'AC-4', entry.startWall, 10_000);
            await page.waitForTimeout(QUIET_AFTER_MS + 1500);
            await caption(page, `${SCENARIO} · dominator-reveal\nPsychic Reveal launched at ${scene.reveal.rx},${scene.reveal.ry}:`
                + ' PsychicRevealActivate\n(AC-23, AC-24, AC-5; EVA muted for this card)');
            await page.waitForTimeout(1000);
            const since = Date.now();
            await launch(page, 'PsychicRevealSpecial', SuperWeaponType.PsychicReveal, scene.reveal, log);
            await heard(entry, 'PsychicRevealActivate', 'AC-5', since, 10_000);
            // EVA's line is queued past the activation sound; let it play out muted.
            await page.waitForTimeout(QUIET_AFTER_MS);
            const voice = await page.evaluate((channel) => {
                window.__ra2debug.mixer.setMuted(channel, false);
                return window.__ra2debug.mixer.isMuted(channel);
            }, ChannelType.Voice);
            log(`  Voice channel unmuted: muted=${voice}`);
        });

    await phase('robot-tank-deactivated',
        'Robot Tank, no Robot Control Center, selected: RobotTankSelectDeactivated\n(AC-23, AC-24, AC-13)',
        async (entry) => {
            const offline = await page.evaluate(() => window.__e2eCast.robo.robotControlTrait?.isOffline() ?? null);
            expect(offline === true, 'the Robot Tank is offline (no Robot Control Center)', offline);
            await dropSelection(page);
            const since = Date.now();
            await page.evaluate(() => {
                const debug = window.__ra2debug;
                debug.worldInteraction.unitSelectionHandler.selectSingleUnit(window.__e2eCast.robo);
            });
            await heard(entry, 'RobotTankSelectDeactivated', 'AC-13', since, 3000);
        });

    await phase('force-shield',
        'Force Shield launched on the Grinder: ForceShieldStarting\n(AC-23, AC-24, AC-7)',
        async (entry) => {
            await dropSelection(page);
            await launch(page, 'ForceShieldSpecial', SuperWeaponType.ForceShield, scene.grinder, log);
            await heard(entry, 'ForceShieldStarting', 'AC-7', entry.startWall, 10_000);
        });

    await caption(page, `${SCENARIO}\nall five phases done`);
    await page.waitForTimeout(1000);
    // One deploy only: a refinery that relocates plays SlaveMinerDeploy again
    // inside a later card, where the owner would take it for that card's sound.
    const ours = await page.evaluate((miner) => window.__e2eMorphs
        .filter((m) => m.from === miner && m.owner === window.__ra2debug.localPlayer.name), scene.miner.name);
    expect(ours.length === 1, `the Slave Miner deployed once and its refinery stayed (ore in its short scan: ${scene.minerByOre})`, ours);
    audioErrors.stop();
}

/** Clear the selection without the user-selection event, so nothing speaks. */
const dropSelection = (page) => page.evaluate(() => { window.__ra2debug.unitSelection.deselectAll(); return true; });

/** Grant `special` Ready, leave the armed mode, and fire it through ActionsApi. */
async function launch(page, special, type, tile, log) {
    const armed = await arm(page, special);
    await dropMode(page);
    log(`  ${special}: granted ${armed.granted}, status ${armed.status}; firing at ${tile.rx},${tile.ry}`);
    await page.evaluate(([kind, rx, ry]) => window.__ra2debug.actionsApi.activateSuperWeapon(kind, { rx, ry }),
        [type, tile.rx, tile.ry]);
}

export async function afterRecording({ recording, config, expect, section, log, table }) {
    if (!config.video) {
        log('  (no recording: AC-24 and the deck clips need E2E_VIDEO on)');
        return;
    }
    section('AC-24 and the deck: the saved recording');
    expect(!!recording?.plan && !!recording.audio, 'AC-19: the cut was saved with its audio track', recording);
    if (!recording?.plan) return;
    const track = readTrackLevels(config.ffmpeg, recording.file);
    expect(!track.error, 'AC-19: the saved recording has an audio stream ffmpeg decodes', track.error);
    if (track.error) return;
    const floor = floorOf(track);
    const rows = state.checks.map((check) => {
        const atS = (check.wall - recording.plan.startWall) / 1000;
        const result = onsetCheck(track, atS, { floorDb: floor, riseDb: RISE_DB, minDb: MIN_ONSET_DB,
            windowS: RISE_WINDOW_S, preS: PRE_WINDOW_S });
        // What else the game started in the quiet window, EVA included: the
        // name to blame when the pre-window is loud.
        const phase = state.phases.find((p) => p.id === check.phase);
        const before = (phase?.log ?? []).filter((s) => s.wall < check.wall && s.wall >= check.wall - PRE_WINDOW_S * 1000 - 500)
            .map((s) => `${s.name}@${s.wall - check.wall}ms`);
        return {
            phase: check.phase, sound: check.name, ac: check.ac,
            atS: Number(atS.toFixed(3)),
            barDb: Number(result.thresholdDb.toFixed(1)),
            preDb: Number(result.preDb.toFixed(1)),
            onsetMs: result.onsetMs,
            peakDb: Number(result.peakDb.toFixed(1)),
            preMarginDb: Number(result.preMarginDb.toFixed(1)),
            peakMarginDb: Number(result.peakMarginDb.toFixed(1)),
            ok: result.ok,
            startedBefore: before.join(' ') || '-',
        };
    });
    log(`  track ${track.seconds.toFixed(2)} s, floor ${floor.toFixed(1)} dBFS (10th percentile of 10 ms windows);`
        + ` bar = max(floor + ${RISE_DB}, ${MIN_ONSET_DB}) dBFS`);
    table(`  AC-24: onset in the ${RISE_WINDOW_S * 1000} ms after each logged start, quiet ${PRE_WINDOW_S * 1000} ms before it`, rows,
        ['phase', 'sound', 'ac', 'atS', 'barDb', 'preDb', 'onsetMs', 'peakDb', 'preMarginDb', 'peakMarginDb', 'startedBefore']);
    for (const row of rows) {
        expect(row.ok, `AC-24: ${row.sound} makes an onset over ${row.barDb} dBFS within ${RISE_WINDOW_S * 1000} ms`
            + ` of its start, the ${PRE_WINDOW_S * 1000} ms before it under the bar`, row);
    }

    const phases = phasesInCut(state.phases, recording.plan).map((span, index) => ({
        ...span,
        caption: state.phases[index].caption,
        sounds: rows.filter((row) => row.phase === span.id),
    }));
    const sidecar = recording.file.replace(/\.webm$/, '.phases.json');
    fs.writeFileSync(sidecar, `${JSON.stringify({
        recording: path.basename(recording.file), cutStartWall: recording.plan.startWall,
        durationS: recording.plan.duration, floorDb: Number(floor.toFixed(1)), phases,
    }, null, 2)}\n`);
    log(`  sidecar: ${sidecar}`);

    const deckDir = path.join(config.outDir, SCENARIO, 'deck');
    fs.mkdirSync(deckDir, { recursive: true });
    for (const span of phases) {
        const fromS = Math.max(0, span.startS - CLIP_PAD_S);
        const lengthS = Math.min(recording.plan.duration, span.endS + CLIP_PAD_S) - fromS;
        const target = path.join(deckDir, `${span.id}.webm`);
        const result = spawnSync(config.ffmpeg, clipArgs({ source: recording.file, target, fromS, lengthS }),
            { encoding: 'utf8' });
        const ok = !result.error && result.status === 0;
        expect(ok, `deck clip ${span.id} (${fromS.toFixed(1)}..${(fromS + lengthS).toFixed(1)} s)`,
            ok ? target : (result.error?.message ?? String(result.stderr).trim().slice(0, 200)));
    }
}
