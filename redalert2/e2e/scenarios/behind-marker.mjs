// What is drawn under a unit that a building hides, and under a flying Siege
// Chopper (task yr-behind-marker-not-animating, yr-port 5.5y; spec
// kflow/specs/behind-marker.md, SPEC-BEHIND-*).
//
// The report: "Soviet choppers: instead of a shadow under them there is the
// hidden-object marker, but it does not spin". Two anims draw the BEHIND shape
// under a unit, both from PipOverlay:
//
//   anim_BEHIND       the hidden-object marker, [AudioVisual] Behind=BEHIND:
//                     a loop over frames 1..17, one frame per 4 ticks. Drawn
//                     for a unit on a tile a building hides; never for an
//                     airborne unit. Retail: gamemd 0x70F1D0.
//   anim_FLYERHELPER  the flyer helper, [AudioVisual] FlyerHelper=FLYERHELPER,
//                     a key only this client's ra2cd.mix defines: Image=BEHIND
//                     held on frame 9, drawn on the ground under an airborne
//                     unit when the option "Show Flyer Helper" asks for it.
//                     Retail has no such key and draws nothing there.
//
// The static marker of the report is the flyer helper, which the option used
// to show for every selected flyer by default. One grouped run, one scene (a
// Nuclear Reactor as the wall, a tank and a Siege Chopper behind it):
//
//   act 1  AC-6  the tank's hidden-object marker is in the scene and its frame
//                moves between two samples 500 ms apart; over 3 s it visits
//                the whole loop 1..17 and never frame 0.
//   act 2  AC-7  the chopper flown over a hidden tile: every named object
//                drawn under it, its zone and its height, at take-off, in
//                flight, hovering, landing and deployed.
//          AC-8  with the options a new player gets, nothing marks the ground
//                under the selected airborne chopper. Turned on, the helper is
//                the BEHIND shape on frame 9 and holds it for 500 ms: what the
//                report describes. Landed behind the wall, the chopper gets
//                the cycling hidden-object marker like the tank.
//
// `page.screenshot` captures the WebGL canvas black on this machine, so every
// reading comes from the scene graph and the anim objects, not from pixels.
// Runs at game speed 6 (60 ticks/s); tick counts are printed next to seconds.
import {
    ObjectType, OrderType, spawnOnTile, orFail, castSelect, orderUnits, orderUnitsAtTile,
    markAction, caption, revealCast, frameCast,
} from '../lib/game.mjs';
import { addToCast } from '../lib/magnetron.mjs';
import { gameSpeedState } from '../lib/browser.mjs';
import { FlyerHelperMode } from '../../src/engine/renderable/entity/unit/FlyerHelperMode.ts';
import { ZoneType } from '../../src/game/gameobject/unit/ZoneType.ts';
import { SpeedType } from '../../src/game/type/SpeedType.ts';
import { Coords } from '../../src/game/Coords.ts';

export const description =
    'Hidden-object marker cycles under a hidden tank; nothing marks the ground under a flying Siege Chopper unless the flyer helper is turned on';

const WALL = 'NANRCT';
const SPOTS = [[6, 6], [8, 4], [4, 8], [10, 10], [-8, 6], [6, -8]];
const TICKS_PER_FRAME = 4;
const LOOP = 17;
const SAMPLE_GAP_MS = 500;

// In-page: the tiles the wall hides, and the three the scene stands on -- one
// for the tank, one for the chopper to hover over and land on, and an open one
// the chopper starts from, up-screen of the wall so the flight stays in view.
const survey = ([wallId, foot]) => {
    const game = window.__ra2debug.game;
    const wall = game.getObjectById(wallId);
    const map = game.map;
    const free = (tile) => !!tile
        && map.getGroundObjectsOnTile(tile).length === 0
        && map.terrain.getPassableSpeed(tile, foot, true, !!tile.onBridgeLandType) > 0;
    const hidden = map.tileOcclusion.calculateTilesForGameObject(wall).filter((tile) => tile.occluded && free(tile));
    const at = (tile) => ({ rx: tile.rx, ry: tile.ry });
    const apart = (a, b) => Math.max(Math.abs(a.rx - b.rx), Math.abs(a.ry - b.ry));
    const tank = hidden[0];
    const hover = tank && hidden.find((tile) => apart(tile, tank) >= 2);
    let open = null;
    for (let k = 6; hover && k <= 10 && !open; k++) {
        for (const [dx, dy] of [[-k, -k], [-k, -k + 2], [-k + 2, -k]]) {
            const tile = map.tiles.getByMapCoords(hover.rx + dx, hover.ry + dy);
            if (free(tile) && !tile.occluded) { open = tile; break; }
        }
    }
    return {
        hidden: hidden.map(at),
        tank: tank ? at(tank) : null,
        hover: hover ? at(hover) : null,
        open: open ? at(open) : null,
    };
};

// In-page: what the rules and the art say the two anims are, and the option.
const rulesProbe = ([animationType]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const audioVisual = game.rules.audioVisual;
    const art = (name) => {
        if (!name) return null;
        const section = game.art.getObject(name, animationType).art;
        const keys = {};
        for (const key of ['Image', 'Rate', 'Start', 'LoopStart', 'LoopEnd', 'LoopCount', 'Translucency']) {
            const value = section.getString(key);
            if (value) keys[key] = value;
        }
        return keys;
    };
    return {
        behind: audioVisual.behind,
        flyerHelper: audioVisual.flyerHelper,
        behindArt: art(audioVisual.behind),
        flyerHelperArt: art(audioVisual.flyerHelper),
        flyerHelperOption: debug.generalOptions.flyerHelper.value,
        hiddenObjectsOption: debug.generalOptions.hiddenObjects.value,
    };
};

// In-page: one cast member's state and the two markers of its PipOverlay.
// `drawn` means: attached to the world scene with every ancestor visible.
const probe = ([key]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const unit = window.__e2eCast[key];
    const renderable = debug.renderableManager.getRenderableByGameObject(unit);
    const overlay = renderable.pipOverlay;
    const scene = debug.worldScene.scene;
    const drawn = (object) => {
        if (!object) return false;
        let top = object;
        for (let node = object; node; node = node.parent) {
            if (node.visible === false) return false;
            top = node;
        }
        return top === scene;
    };
    const Vector3 = unit.position.worldPosition.constructor;
    const marker = (anim) => {
        if (!anim) return null;
        const object = anim.get3DObject();
        const props = anim.getAnimProps();
        return {
            name: object ? object.name : `anim_${anim.name}`,
            drawn: drawn(object),
            frame: anim.mainObj ? anim.mainObj.getFrame() : null,
            loop: props ? [props.start, props.loopStart, props.loopEnd, props.loopCount] : null,
            y: object && drawn(object) ? Math.round(object.getWorldPosition(new Vector3()).y) : null,
        };
    };
    const names = {};
    renderable.get3DObject().traverse((object) => {
        if (object.name && drawn(object)) names[object.name] = (names[object.name] ?? 0) + 1;
    });
    const unitY = unit.position.worldPosition.y;
    return {
        tick: game.currentTick,
        name: unit.name,
        zone: unit.zone,
        elevation: Number(unit.tileElevation.toFixed(2)),
        y: Math.round(unitY),
        tileZ: unit.tile.z,
        tile: [unit.tile.rx, unit.tile.ry],
        hiddenTile: !!unit.tile.occluded,
        deployed: !!unit.deployerTrait?.isDeployed(),
        landing: !!unit.deployerTrait?.isDescending(),
        selected: debug.unitSelection.getSelectedUnits().includes(unit),
        behind: marker(overlay.behindAnim),
        helper: marker(overlay.flyHelper),
        names,
    };
};

// In-page: the hidden-object marker's frame on every rendered frame for `ms`.
const lapProbe = ([key, ms]) => new Promise((resolve) => {
    const debug = window.__ra2debug;
    const unit = window.__e2eCast[key];
    const anim = debug.renderableManager.getRenderableByGameObject(unit).pipOverlay.behindAnim;
    const rows = [];
    const started = performance.now();
    const step = () => {
        const tick = debug.game.currentTick;
        const frame = anim.mainObj.getFrame();
        const last = rows[rows.length - 1];
        if (!last || last.tick !== tick || last.frame !== frame) rows.push({ tick, frame });
        if (performance.now() - started >= ms) resolve(rows);
        else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
});

const setFlyerHelper = (page, mode) => page.evaluate((value) => {
    window.__ra2debug.generalOptions.flyerHelper.value = value;
    return window.__ra2debug.generalOptions.flyerHelper.value;
}, mode);

const deselect = (page) => page.evaluate(() => {
    window.__ra2debug.unitSelection.deselectAll();
    return true;
});

const zoneName = (zone) => Object.keys(ZoneType).find((key) => ZoneType[key] === zone) ?? String(zone);
const modeName = (mode) => Object.keys(FlyerHelperMode).find((key) => FlyerHelperMode[key] === mode) ?? String(mode);
const seconds = (ticks) => (ticks / 60).toFixed(2);

/** One line a reader can quote: tick, state, and what is drawn under the unit. */
const line = (row, tick0) => {
    const marker = (m) => (m && m.drawn ? `${m.name} frame ${m.frame}${m.y === null ? '' : ` at y ${m.y}`}` : null);
    const under = [marker(row.helper), marker(row.behind)].filter(Boolean).join(' + ') || 'no marker';
    return `tick ${row.tick} (+${row.tick - tick0} ticks, ${seconds(row.tick - tick0)} s) ${row.name} zone ${zoneName(row.zone)}`
        + ` height ${row.elevation} cells (y ${row.y}) tile ${row.tile.join(',')}${row.hiddenTile ? ' hidden' : ' open'}`
        + `${row.selected ? ' selected' : ''}${row.deployed ? ' deployed' : ''}${row.landing ? ' landing' : ''}: ${under}`;
};

/** The frames a marker stepped through between two samples, round the loop. */
const stepsBetween = (a, b) => (((b - a) % LOOP) + LOOP) % LOOP;

/** Two probes SAMPLE_GAP_MS apart. */
async function pair(page, key) {
    const first = await page.evaluate(probe, [key]);
    await page.waitForTimeout(SAMPLE_GAP_MS);
    const second = await page.evaluate(probe, [key]);
    return [first, second];
}

/** Probe every `everyMs` until `until(row)` holds or `maxMs` runs out. */
async function watch(page, key, until, { everyMs = 100, maxMs = 20000 } = {}) {
    const rows = [];
    const started = Date.now();
    for (;;) {
        const row = await page.evaluate(probe, [key]);
        rows.push(row);
        if (until(row, rows) || Date.now() - started > maxMs) return rows;
        await page.waitForTimeout(everyMs);
    }
}

export async function run({ page, config, expect, section, log }) {
    const speed = await gameSpeedState(page);
    section('the speed the harness set');
    expect(speed.speed === 4 && config.gameSpeed === 6, 'the game runs at speed 6 (60 ticks/s -> multiplier 4)', speed);

    // ----------------------------------------------------------- the two anims
    section('the two anims that draw the BEHIND shape (SPEC-BEHIND-1, -6)');
    const rules = await page.evaluate(rulesProbe, [ObjectType.Animation]);
    log(`  [AudioVisual] Behind=${rules.behind} ${JSON.stringify(rules.behindArt)}`);
    log(`  [AudioVisual] FlyerHelper=${rules.flyerHelper} ${JSON.stringify(rules.flyerHelperArt)}`);
    log(`  options: Show Flyer Helper = ${modeName(rules.flyerHelperOption)}, Show Hidden Objects = ${rules.hiddenObjectsOption}`);
    expect(rules.behind === 'BEHIND' && rules.behindArt.Rate === '200' && rules.behindArt.LoopStart === '1'
        && rules.behindArt.LoopEnd === '18' && rules.behindArt.LoopCount === '-1',
        'the hidden-object marker is BEHIND: Rate 200, an endless loop over LoopStart 1 .. LoopEnd 18', rules.behindArt);
    expect(rules.flyerHelper === 'FLYERHELPER' && rules.flyerHelperArt.Image === 'BEHIND'
        && rules.flyerHelperArt.Start === '9' && rules.flyerHelperArt.LoopStart === '9' && rules.flyerHelperArt.LoopEnd === '9',
        'the flyer helper is the same BEHIND shape held on frame 9 (ra2cd.mix, not retail)', rules.flyerHelperArt);
    expect(rules.flyerHelperOption === FlyerHelperMode.Never,
        'AC-8: with untouched options Show Flyer Helper is Never, as retail draws no such marker',
        { option: modeName(rules.flyerHelperOption) });
    expect(rules.hiddenObjectsOption === true, 'Show Hidden Objects is on, the retail default', rules.hiddenObjectsOption);

    // ---------------------------------------------------------------- staging
    const anchor = await page.evaluate(() => {
        const unit = window.__ra2debug.localPlayer.getOwnedObjects().find((o) => o.isUnit?.() && o.isSpawned);
        window.__e2eCast = { game: window.__ra2debug.game };
        return { rx: unit.tile.rx, ry: unit.tile.ry };
    });
    let wall = null;
    let ground = null;
    for (const [dx, dy] of SPOTS) {
        const result = await spawnOnTile(page, WALL, ObjectType.Building, { rx: anchor.rx + dx, ry: anchor.ry + dy });
        if (result.error) { log(`  ${dx},${dy}: ${result.error}`); continue; }
        const found = await page.evaluate(survey, [result.id, SpeedType.Foot]);
        if (found.tank && found.hover && found.open) { wall = result; ground = found; break; }
        log(`  ${dx},${dy}: the wall hides ${found.hidden.length} free tiles, not enough ground for the scene`);
        await page.evaluate((id) => {
            const game = window.__ra2debug.game;
            game.unspawnObject(game.getObjectById(id));
        }, result.id);
    }
    orFail(wall, `spawn ${WALL} with free hidden tiles behind it`);
    await addToCast(page, 'wall', wall.id);
    const tank = orFail(await spawnOnTile(page, 'HTNK', ObjectType.Vehicle, ground.tank), 'spawn the tank');
    await addToCast(page, 'tank', tank.id);
    const chopper = orFail(await spawnOnTile(page, 'SCHP', ObjectType.Vehicle, ground.open), 'spawn the chopper');
    await addToCast(page, 'chopper', chopper.id);
    log(`  wall ${WALL} at ${wall.tile.rx},${wall.tile.ry} hides ${ground.hidden.length} free tiles;`
        + ` tank on ${ground.tank.rx},${ground.tank.ry}, chopper from ${ground.open.rx},${ground.open.ry}`
        + ` to ${ground.hover.rx},${ground.hover.ry}`);

    const revealed = await revealCast(page, null, { extraTiles: [ground.hover] });
    const framed = await frameCast(page, null, { extraTiles: [ground.hover] });
    section('framing');
    expect(revealed.clear, 'every actor and the hover tile are out of the shroud', revealed);
    expect(framed.visible, 'every actor and the hover tile are on screen', framed);
    await markAction(page, { caption: 'behind-marker\nAC-6 hidden-object marker cycles · AC-7/AC-8 what is under a flying Siege Chopper' });

    // ------------------------------------------------------- act 1: the tank
    section('act 1 -- a tank on a tile the wall hides (AC-6; SPEC-BEHIND-1..-3)');
    await caption(page, 'Act 1 · AC-6 · a tank behind the reactor: the hidden-object marker cycles'
        + '\nBEHIND frames 1..17, one frame per 4 ticks (SPEC-BEHIND-2, -3)');
    const [tankA, tankB] = await pair(page, 'tank');
    log(`  ${line(tankA, tankA.tick)}`);
    log(`  ${line(tankB, tankA.tick)}`);
    expect(tankA.zone === ZoneType.Ground && tankA.hiddenTile, 'the tank is on the ground on a hidden tile',
        { zone: zoneName(tankA.zone), hidden: tankA.hiddenTile });
    expect(tankA.behind?.drawn && tankB.behind?.drawn && tankA.behind.name === 'anim_BEHIND',
        'AC-6: anim_BEHIND is drawn under the tank', { a: tankA.behind, b: tankB.behind });
    const tankTicks = tankB.tick - tankA.tick;
    const tankSteps = stepsBetween(tankA.behind.frame, tankB.behind.frame);
    const tankWant = (tankTicks / TICKS_PER_FRAME) % LOOP;
    expect(tankA.behind.frame !== tankB.behind.frame,
        `AC-6: the marker frame changes between two samples ${SAMPLE_GAP_MS} ms apart`,
        { frames: [tankA.behind.frame, tankB.behind.frame], ticks: tankTicks, seconds: seconds(tankTicks) });
    // The marker runs on the render clock scaled by the game speed, the two
    // samples on the sim tick: they agree to within a frame and a half.
    expect(Math.min(Math.abs(tankSteps - tankWant), LOOP - Math.abs(tankSteps - tankWant)) <= 1.5,
        'AC-3 live: it stepped one frame per 4 ticks over the gap',
        { steps: tankSteps, ticks: tankTicks, wanted: Number(tankWant.toFixed(2)) });
    expect(tankA.helper === null, 'a ground unit has no flyer helper at all', tankA.helper);
    // A frame lasts 4 ticks (67 ms), shorter than a bridge round trip, so the
    // lap is recorded in the page, once per rendered frame.
    const lap = await page.evaluate(lapProbe, ['tank', 3000]);
    const lapFrames = [...new Set(lap.map((row) => row.frame))].sort((a, b) => a - b);
    const lapTicks = lap[lap.length - 1].tick - lap[0].tick;
    const lapSteps = lap.slice(1).reduce((sum, row, i) => sum + stepsBetween(lap[i].frame, row.frame), 0);
    const lapJumps = lap.slice(1).map((row, i) => stepsBetween(lap[i].frame, row.frame)).filter((step) => step > LOOP / 2);
    log(`  ${lap.length} rendered frames over ${lapTicks} ticks (${seconds(lapTicks)} s): marker frames ${lapFrames.join(',')};`
        + ` ${lapSteps} steps, ${(lapTicks / lapSteps).toFixed(2)} ticks per step`);
    expect(lapFrames.length === LOOP && lapFrames[0] === 1 && lapFrames[LOOP - 1] === LOOP,
        'AC-1/AC-2 live: over 3 s the marker shows every frame 1..17 and never frame 0 or 18',
        { frames: lapFrames, ticks: lapTicks });
    expect(lapJumps.length === 0, 'AC-1 live: from one rendered frame to the next it stays or steps forward, never back',
        { jumps: lapJumps.slice(0, 5), rendered: lap.length });
    expect(Math.abs(lapSteps - lapTicks / TICKS_PER_FRAME) <= 2,
        'AC-3 live: one step per 4 ticks over the whole lap',
        { steps: lapSteps, ticks: lapTicks, wanted: Number((lapTicks / TICKS_PER_FRAME).toFixed(2)) });

    // ---------------------------------------------------- act 2: the chopper
    section('act 2 -- the Siege Chopper (AC-7, AC-8; SPEC-BEHIND-5..-8)');
    await caption(page, 'Act 2 · AC-7 · a Siege Chopper as spawned, on the ground on an open tile');
    const parked = await page.evaluate(probe, ['chopper']);
    const t0 = parked.tick;
    log(`  ${line(parked, t0)}`);
    log(`    drawn under it: ${JSON.stringify(parked.names)}`);
    expect(parked.helper !== null && parked.helper.name === 'anim_FLYERHELPER',
        'the chopper (ConsideredAircraft=yes) carries a flyer helper anim', parked.helper);
    expect(!parked.helper.drawn && !parked.behind.drawn,
        'on the ground on an open tile nothing marks it', { helper: parked.helper, behind: parked.behind });

    await caption(page, 'Act 2 · AC-7/AC-8 · selected and flying to a tile behind the reactor'
        + '\ndefault options: no marker on the ground under it (SPEC-BEHIND-7)');
    await castSelect(page, ['chopper']);
    await orderUnitsAtTile(page, [chopper.id], OrderType.Move, ground.hover);
    let still = 0;
    const flight = await watch(page, 'chopper', (row, rows) => {
        const before = rows[rows.length - 2];
        const arrived = row.tile[0] === ground.hover.rx && row.tile[1] === ground.hover.ry;
        still = arrived && before && Math.abs(before.y - row.y) <= 2 && before.tile.join() === row.tile.join() ? still + 1 : 0;
        return still >= 5;
    });
    const airborne = flight.filter((row) => row.zone === ZoneType.Air);
    const firstAir = airborne[0];
    const peak = airborne.reduce((best, row) => (row.elevation > best.elevation ? row : best), airborne[0] ?? parked);
    const hover = flight[flight.length - 1];
    if (firstAir) log(`  take-off: ${line(firstAir, t0)}`);
    log(`  in flight: ${line(peak, t0)}`);
    log(`  hovering: ${line(hover, t0)}`);
    log(`    drawn under it: ${JSON.stringify(hover.names)}`);
    const helperSeen = airborne.filter((row) => row.helper.drawn);
    const behindSeen = airborne.filter((row) => row.behind.drawn);
    log(`  ${airborne.length} airborne samples over ${hover.tick - (firstAir?.tick ?? t0)} ticks`
        + ` (${seconds(hover.tick - (firstAir?.tick ?? t0))} s): flyer helper drawn in ${helperSeen.length}`
        + `${helperSeen.length ? ` (frames ${[...new Set(helperSeen.map((row) => row.helper.frame))].join(',')})` : ''},`
        + ` anim_BEHIND drawn in ${behindSeen.length}`);
    expect(airborne.length >= 10 && hover.zone === ZoneType.Air && hover.selected,
        'the chopper took off and hovers, selected', { samples: airborne.length, zone: zoneName(hover.zone) });
    expect(hover.hiddenTile && hover.elevation > 3,
        'AC-7: it hovers over a tile the wall hides, more than 3 cell heights up',
        { tile: hover.tile, hidden: hover.hiddenTile, elevation: hover.elevation, y: hover.y });
    expect(behindSeen.length === 0,
        'AC-7: anim_BEHIND is never drawn under the airborne chopper, hidden tile or not (SPEC-BEHIND-5)',
        { drawn: behindSeen.length, of: airborne.length });
    expect(helperSeen.length === 0,
        'AC-8: with untouched options no flyer helper is drawn under the selected airborne chopper (SPEC-BEHIND-7)',
        { drawn: helperSeen.length, of: airborne.length, frames: [...new Set(helperSeen.map((row) => row.helper.frame))] });

    // The marker of the report: the helper turned on.
    await caption(page, 'Act 2 · AC-8 · Show Flyer Helper = Selected (the old default)'
        + '\nthe static mark of the report: BEHIND held on frame 9 (SPEC-BEHIND-6, -8)');
    const untouched = rules.flyerHelperOption;
    await setFlyerHelper(page, FlyerHelperMode.Selected);
    await page.waitForTimeout(200);
    const [helpA, helpB] = await pair(page, 'chopper');
    log(`  Selected, selected: ${line(helpA, t0)}`);
    log(`  Selected, selected: ${line(helpB, t0)}`);
    log(`    drawn under it: ${JSON.stringify(helpB.names)}`);
    const groundWorldY = Math.round(Coords.tileHeightToWorld(helpA.tileZ));
    expect(helpA.helper.drawn && helpB.helper.drawn && !helpA.behind.drawn,
        'turned on, anim_FLYERHELPER is drawn under the selected airborne chopper and anim_BEHIND is not',
        { helper: helpB.helper, behind: helpB.behind });
    expect(helpA.helper.frame === 9 && helpB.helper.frame === 9 && helpA.helper.loop.join() === '9,9,9,-1',
        `it holds frame 9 across ${helpB.tick - helpA.tick} ticks (${seconds(helpB.tick - helpA.tick)} s): static by its art, not a stalled clock`,
        { frames: [helpA.helper.frame, helpB.helper.frame], loop: helpA.helper.loop });
    expect(helpA.helper.y < helpA.y && Math.abs(helpA.helper.y - groundWorldY) <= 1,
        'it lies on the ground under the chopper, where a shadow would be',
        { markerY: helpA.helper.y, groundY: groundWorldY, chopperY: helpA.y, elevation: helpA.elevation });
    await deselect(page);
    await page.waitForTimeout(200);
    const helpOff = await page.evaluate(probe, ['chopper']);
    log(`  Selected, deselected: ${line(helpOff, t0)}`);
    expect(!helpOff.helper.drawn, 'Selected: deselecting the chopper hides the helper', helpOff.helper);
    await setFlyerHelper(page, FlyerHelperMode.Always);
    await page.waitForTimeout(200);
    const helpAlways = await page.evaluate(probe, ['chopper']);
    log(`  Always, deselected: ${line(helpAlways, t0)}`);
    expect(helpAlways.helper.drawn && helpAlways.helper.frame === 9, 'Always: the helper is drawn without a selection, frame 9',
        helpAlways.helper);
    await setFlyerHelper(page, untouched);

    // Landing behind the wall.
    await caption(page, 'Act 2 · AC-7 · deploy: the chopper lands on the hidden tile'
        + '\nairborne: no hidden-object marker; landed: it cycles (SPEC-BEHIND-1, -5)');
    await castSelect(page, ['chopper']);
    await orderUnits(page, [chopper.id], OrderType.DeploySelected);
    const descent = await watch(page, 'chopper', (row) => row.zone === ZoneType.Ground && row.deployed);
    const landingRows = descent.filter((row) => row.zone === ZoneType.Air);
    const low = landingRows[landingRows.length - 1];
    const landed = descent[descent.length - 1];
    if (low) log(`  landing: ${line(low, t0)}`);
    log(`  landed: ${line(landed, t0)}`);
    expect(landed.zone === ZoneType.Ground && landed.deployed && landed.hiddenTile,
        'the chopper landed and deployed on the hidden tile',
        { zone: zoneName(landed.zone), deployed: landed.deployed, hidden: landed.hiddenTile });
    expect(landingRows.every((row) => !row.behind.drawn && !row.helper.drawn),
        'while it descends (zone Air) neither marker is drawn',
        { samples: landingRows.length, behind: landingRows.filter((row) => row.behind.drawn).length,
            helper: landingRows.filter((row) => row.helper.drawn).length });
    const [downA, downB] = await pair(page, 'chopper');
    log(`  deployed: ${line(downA, t0)}`);
    log(`  deployed: ${line(downB, t0)}`);
    log(`    drawn under it: ${JSON.stringify(downB.names)}`);
    const downTicks = downB.tick - downA.tick;
    expect(downA.behind.drawn && downB.behind.drawn && !downB.helper.drawn,
        'landed behind the wall, the chopper gets anim_BEHIND and no flyer helper', { behind: downB.behind, helper: downB.helper });
    expect(downA.behind.frame !== downB.behind.frame && downB.behind.frame >= 1 && downB.behind.frame <= LOOP,
        `AC-6: its marker frame changes between two samples ${SAMPLE_GAP_MS} ms apart`,
        { frames: [downA.behind.frame, downB.behind.frame], ticks: downTicks, seconds: seconds(downTicks) });
    await caption(page, 'behind-marker · done\nAC-6 the marker cycles · AC-7 nothing under the flying chopper · AC-8 helper is opt-in');
    await page.waitForTimeout(1500);
}
