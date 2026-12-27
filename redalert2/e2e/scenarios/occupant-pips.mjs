// The occupancy pip row a selected building draws over its front edge, read
// slot by slot off the mesh the PipOverlay builds, in two buildings that count
// men two different ways.
//
// 1. A Bio Reactor ([YAPOWR] Passengers=5, PipScale=Passengers) is filled one
//    GI at a time. Retail draws no row while it is empty, and with N men aboard
//    five slots: the first N pips.shp frame 7, the rest frame 6
//    (PERSON_EMPTY_PIP). A sixth man is refused and the row stays as it was.
//    SPEC-BIOR-21 (kflow/specs/bio-reactor.md).
// 2. A garrisonable civilian building is offered E1, E2, INIT, GGI in that
//    order. Retail draws each occupied slot from that occupant's own OccupyPip
//    (E1 PersonBlue 11, E2 PersonRed 10, INIT PersonPurple 12) and the rest of
//    MaxNumberOccupants as frame 6. yr-occupy-pips AC-10.
//    The Guardian GI does not get in: retail rulesmd.ini [GGI] reads
//    `Occupier=no;yes` (the INI value is `no`), and E1, E2 and INIT are the only
//    [InfantryTypes] with Occupier=yes. So the fourth entrant is asserted as a
//    refusal that leaves the row as it was; GGI's own frame (no OccupyPip key ->
//    PersonWhite 9) is read off the rules the game loaded, but no legal retail
//    entry can put it in a slot -- that path is pinned by
//    src/test/game/OccupantPips.test.ts only.
//
// Why grouped: both rows come out of the one function
// (PipOverlay.createBuildingOccupationInfo), split only by which trait holds
// the men, so one boot shows both branches side by side.
//
// The probe reads `pipOverlay.pipsSprite.userData.pipFrames` -- the pips.shp
// frame each slot was actually drawn with, after the out-of-range fallback --
// and also renders the scene twice, with the row and without it, to count the
// pixels the row really paints. The row is only rebuilt while the building is
// selected (PipOverlay selection-level gate), so the building under test stays
// selected for its whole phase. After every step a PNG crop of the building and
// its row, upscaled 3x with no smoothing, lands in the run's E2E_OUT_DIR.
//
// Retail reference: TechnoClass::DrawPips 0x709A90, pip table 0x81B958,
// InfantryTypeClass::LoadFromINI 0x5240F5 (OccupyPip).
import fs from 'node:fs';
import path from 'node:path';
import {
    ObjectType, OrderType,
    spawnCast, spawnOnTile, castSelect, orderUnits, orFail,
    markAction, caption, frameCast, revealCast,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const description =
    'Occupancy pip rows: a Bio Reactor filled man by man (frames 7/6) and a civilian garrison '
    + 'showing each occupant\'s OccupyPip';

const POLL_MS = 100;
/** How long one man gets to walk into a building before the scenario gives up. */
const ENTRY_POLLS = 140;
/** How long an entry retail refuses is watched before it counts as refused. */
const REFUSAL_POLLS = 40;
/** Time after an entry for the selected building's overlay to rebuild its row. */
const SETTLE_MS = 400;

const REACTOR_CAPACITY = 5;         // [YAPOWR] Passengers=5
const OCCUPIED = 7;                 // SPEC-BIOR-21: an occupied reactor slot
const EMPTY = 6;                    // PERSON_EMPTY_PIP
/** The four garrison entrants, in order, with the frame retail's table gives each. */
const GARRISON_ENTRANTS = [
    ['E1', 11],      // OccupyPip=PersonBlue
    ['E2', 10],      // OccupyPip=PersonRed
    ['INIT', 12],    // OccupyPip=PersonPurple
    ['GGI', 9],      // no OccupyPip: PersonWhite; Occupier=no, so retail refuses him
];
/** How many of GARRISON_ENTRANTS retail lets in (Occupier=yes). */
const GARRISON_ADMITTED = 3;
/** Garrisonable civilian buildings; the first that spawns with art and room for four is used. */
// Not CACITY01..04: retail left their Palette=City commented out, so the unit palette turns them to noise.
const BLOCK_CANDIDATES = ['CANEWY01', 'CAWASH04',
    'CALA04', 'CARUS01', 'CASEAT02', 'CAEGYP02', 'CAWA2A'];
const CROP_SCALE = 3;

// ---------------------------------------------------------------- page probes

/** What the building's pip row holds now, off the mesh the overlay drew. */
const pipProbe = ([key]) => {
    const debug = window.__ra2debug;
    const building = window.__e2eCast[key];
    const renderable = debug.renderableManager.getRenderableByGameObject(building);
    const sprite = renderable?.pipOverlay?.pipsSprite;
    const holder = building.garrisonTrait ?? building.absorbTrait;
    return {
        tick: debug.game.currentTick,
        selected: debug.unitSelection.getSelectedUnits().some((unit) => unit.id === building.id),
        row: !!sprite,
        attached: !!sprite?.parent,
        visible: sprite ? !!sprite.visible : null,
        frames: sprite?.userData?.pipFrames ?? null,
        men: holder?.units.length ?? 0,
        crew: holder?.units.map((unit) => unit.name) ?? [],
        occupyPips: building.garrisonTrait?.units.map((unit) => unit.rules.occupyPip) ?? null,
        slots: building.garrisonTrait ? building.rules.maxNumberOccupants : building.rules.passengers,
    };
};

/**
 * Render the world scene now, with the pip row and without it, in one page task
 * (no tick runs in between), and return a PNG crop of the building plus its row
 * and the number of pixels the row changes inside its own box.
 *
 * `page.screenshot` captures the WebGL canvas black on this machine, so the
 * pixels come from `gl.readPixels` right after an explicit render -- the route
 * building-selection-box.mjs and lib/buildingPixels.mjs take.
 */
const cropProbe = ([key, scale]) => {
    const debug = window.__ra2debug;
    const building = window.__e2eCast[key];
    const renderable = debug.renderableManager.getRenderableByGameObject(building);
    const sprite = renderable.pipOverlay.pipsSprite;
    const three = debug.renderer.renderer;
    const gl = three.getContext();
    const worldScene = debug.worldScene;
    const camera = worldScene.camera;
    const Vector3 = camera.position.constructor;
    const ratio = debug.renderer.pixelRatio ?? three.getPixelRatio();
    const vp = worldScene.viewport;
    const canvasHeight = three.domElement.height;
    const top = Math.round(vp.y * ratio);
    const rect = {
        x: Math.round(vp.x * ratio),
        width: Math.max(1, Math.round(vp.width * ratio)),
        height: Math.min(Math.max(1, Math.round(vp.height * ratio)), Math.max(1, canvasHeight - top)),
    };
    rect.y = canvasHeight - top - rect.height;
    camera.updateMatrixWorld(true);
    const root = renderable.get3DObject();
    root.updateWorldMatrix(true, true);
    // Viewport pixels (device), y down.
    const px = (v) => {
        const p = v.clone().project(camera);
        return [(p.x + 1) / 2 * rect.width, (1 - p.y) / 2 * rect.height];
    };
    // The building's box: its foundation on the ground and Height levels above it.
    const foundation = building.getFoundation();
    const base = new Vector3().setFromMatrixPosition(root.matrixWorld);
    const rise = (building.art.height ?? 0) * 128 * (Math.cos(Math.PI / 4) / Math.cos(Math.PI / 6));
    const points = [];
    for (const [a, b] of [[0, 0], [foundation.width, 0], [0, foundation.height], [foundation.width, foundation.height]]) {
        const x = (building.tile.rx + a) * 256;
        const z = (building.tile.ry + b) * 256;
        points.push(px(new Vector3(x, base.y, z)), px(new Vector3(x, base.y + rise, z)));
    }
    let rowBox = null;
    if (sprite) {
        sprite.updateWorldMatrix(true, false);
        sprite.geometry.computeBoundingBox();
        const bb = sprite.geometry.boundingBox.clone().applyMatrix4(sprite.matrixWorld);
        const corners = [];
        for (const x of [bb.min.x, bb.max.x]) for (const y of [bb.min.y, bb.max.y]) for (const z of [bb.min.z, bb.max.z]) {
            corners.push(px(new Vector3(x, y, z)));
        }
        points.push(...corners);
        rowBox = {
            x0: Math.min(...corners.map((c) => c[0])), x1: Math.max(...corners.map((c) => c[0])),
            y0: Math.min(...corners.map((c) => c[1])), y1: Math.max(...corners.map((c) => c[1])),
        };
    }
    const pad = Math.round(16 * ratio);
    const x0 = Math.max(0, Math.floor(Math.min(...points.map((p) => p[0]))) - pad);
    const y0 = Math.max(0, Math.floor(Math.min(...points.map((p) => p[1]))) - pad);
    const x1 = Math.min(rect.width, Math.ceil(Math.max(...points.map((p) => p[0]))) + pad);
    const y1 = Math.min(rect.height, Math.ceil(Math.max(...points.map((p) => p[1]))) + pad);
    const box = { x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) };

    const draw = (showRow) => {
        if (sprite) sprite.visible = showRow;
        worldScene.meshBatchManager?.updateMeshes(camera);
        three.setViewport(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
        three.setScissor(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
        three.setScissorTest(true);
        three.clear();
        three.render(worldScene.scene, camera);
        three.setScissorTest(false);
        const pixels = new Uint8Array(box.width * box.height * 4);
        // GL rows run bottom-up from the canvas bottom.
        gl.readPixels(rect.x + box.x, rect.y + (rect.height - box.y - box.height), box.width, box.height,
            gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return pixels;
    };
    const was = sprite ? sprite.visible : null;
    let shown;
    let bare;
    try {
        // The first draw after a visibility toggle can still show the previous batch state: discard one.
        draw(true);
        shown = draw(true);
        if (sprite) {
            draw(false);
            bare = draw(false);
        }
    } finally {
        if (sprite) sprite.visible = was;
        worldScene.meshBatchManager?.updateMeshes(camera);
        three.setScissorTest(false);
        debug.renderer.render();
    }
    let rowPixels = 0;
    let purplePixels = 0;
    if (sprite && rowBox) {
        for (let i = 0; i < shown.length; i += 4) {
            const col = (i / 4) % box.width;
            const rowFromBottom = Math.floor(i / 4 / box.width);
            const x = box.x + col;
            const y = box.y + (box.height - 1 - rowFromBottom);
            if (x < rowBox.x0 - 1 || x > rowBox.x1 + 1 || y < rowBox.y0 - 1 || y > rowBox.y1 + 1) continue;
            if (shown[i] !== bare[i] || shown[i + 1] !== bare[i + 1] || shown[i + 2] !== bare[i + 2]) {
                rowPixels++;
                // The body of PersonPurple is (168,0,168) in the YR sheet; the RA2 sheet has a red man there.
                if (shown[i] > 100 && shown[i + 2] > 100 && shown[i + 1] < 60) purplePixels++;
            }
        }
    }
    // Flip into a canvas, then upscale with no smoothing so each pip pixel stays a crisp block.
    const flat = document.createElement('canvas');
    flat.width = box.width;
    flat.height = box.height;
    flat.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(shown), box.width, box.height), 0, 0);
    const out = document.createElement('canvas');
    out.width = box.width * scale;
    out.height = box.height * scale;
    const ctx = out.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.translate(0, out.height);
    ctx.scale(1, -1);
    ctx.drawImage(flat, 0, 0, out.width, out.height);
    return {
        png: out.toDataURL('image/png'),
        box: `${box.x},${box.y} ${box.width}x${box.height} (device px)`,
        rowPixels,
        purplePixels,
        sheetFrames: renderable.pipOverlay.constructor.pipsFile.numImages,
        zoom: worldScene.cameraZoom.getZoom(),
    };
};

/** Where one cast unit is: on the map, inside a building, or gone. */
const unitProbe = ([key, index]) => {
    const unit = window.__e2eCast[key][index];
    return {
        id: unit.id,
        name: unit.name,
        spawned: !!unit.isSpawned,
        destroyed: !!unit.isDestroyed,
        tile: unit.tile ? `${unit.tile.rx},${unit.tile.ry}` : '-',
    };
};

const absorbCount = ([key]) => window.__e2eCast[key].absorbTrait.getPassengerCount();
const occupantCount = ([key]) => window.__e2eCast[key].garrisonTrait.units.length;

// ------------------------------------------------------------- page utilities

const addToCast = (page, key, id) => page.evaluate(([name, objectId]) => {
    const object = window.__ra2debug.game.getObjectById(objectId);
    if (!object) throw new Error(`no object #${objectId} to register as '${name}'`);
    window.__e2eCast[name] = object;
    return { key: name, id: object.id, name: object.name, tile: `${object.tile.rx},${object.tile.ry}` };
}, [key, id]);

const castIds = (page, key) => page.evaluate((name) => {
    const member = window.__e2eCast[name];
    return (Array.isArray(member) ? member : [member]).map((unit) => unit.id);
}, key);

/** The tile `spawnCast` measures its offsets from -- the MCV. */
const castAnchor = (page) => page.evaluate(() => {
    const anchor = window.__ra2debug.localPlayer.getOwnedObjects()
        .find((object) => object.isUnit?.() && object.isSpawned);
    return { rx: anchor.tile.rx, ry: anchor.tile.ry };
});

/** The first candidate that spawns with a renderable and room for every entrant. */
async function spawnBlock(page, tile, log) {
    for (const name of BLOCK_CANDIDATES) {
        const spawned = await spawnOnTile(page, name, ObjectType.Building, tile);
        if (spawned.error) {
            log(`  ${name}: ${spawned.error}`);
            continue;
        }
        await page.waitForTimeout(400);
        const state = await page.evaluate((id) => {
            const debug = window.__ra2debug;
            const building = debug.game.getObjectById(id);
            if (!building) return { gone: true };
            const foundation = building.getFoundation();
            return {
                foundation: `${foundation.width}x${foundation.height}`,
                renderable: !!debug.renderableManager.getRenderableByGameObject(building),
                garrison: !!building.garrisonTrait,
                maxOccupants: building.rules.maxNumberOccupants,
            };
        }, spawned.id);
        log(`  ${name}: ${JSON.stringify(state)}`);
        if (state.renderable && state.garrison && state.maxOccupants >= GARRISON_ENTRANTS.length) {
            return { ...spawned, ...state };
        }
        await page.evaluate((id) => {
            const debug = window.__ra2debug;
            debug.game.destroyObject(debug.game.getObjectById(id), undefined, true);
        }, spawned.id);
    }
    throw new Error(`none of ${BLOCK_CANDIDATES.join(', ')} gave a usable garrisonable building`);
}

/** Order one man into `buildingKey` and poll until the building counts him. */
async function walkIn(page, unitId, buildingKey, countOf, polls, log, label) {
    const buildingId = await page.evaluate((name) => window.__e2eCast[name].id, buildingKey);
    const before = await page.evaluate(countOf, [buildingKey]);
    const startTick = await page.evaluate(() => window.__ra2debug.game.currentTick);
    await orderUnits(page, [unitId], OrderType.Occupy, buildingId);
    for (let poll = 0; poll < polls; poll++) {
        await page.waitForTimeout(POLL_MS);
        const count = await page.evaluate(countOf, [buildingKey]);
        if (count > before) {
            const ticks = (await page.evaluate(() => window.__ra2debug.game.currentTick)) - startTick;
            log(`  ${label} entered ${buildingKey} after ${ticks} ticks -> ${count} inside`);
            return { entered: true, count, ticks };
        }
    }
    const ticks = (await page.evaluate(() => window.__ra2debug.game.currentTick)) - startTick;
    log(`  ${label} did NOT enter ${buildingKey} in ${ticks} ticks (still ${before} inside)`);
    return { entered: false, count: before, ticks };
}

const same = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);

export async function run({ page, config, expect, table, section, log }) {
    const speed = await gameSpeedState(page);
    const tps = speed.ticksPerSecond;
    const secs = (ticks) => `${ticks} ticks (${(ticks / tps).toFixed(2)} s)`;
    section('the speed the harness set');
    expect(speed.speed === 4 && config.gameSpeed === 6, 'the game runs at speed 6', speed);

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const cropDir = path.join(config.outDir, `occupant-pips-${stamp}`);
    fs.mkdirSync(cropDir, { recursive: true });
    const crops = [];
    const saveCrop = async (key, file) => {
        const crop = await page.evaluate(cropProbe, [key, CROP_SCALE]);
        const target = path.join(cropDir, file);
        fs.writeFileSync(target, Buffer.from(crop.png.split(',')[1], 'base64'));
        crops.push(target);
        log(`  crop ${target}: box ${crop.box}, zoom ${crop.zoom}, the row paints ${crop.rowPixels} px`);
        return crop;
    };

    // ------------------------------------------------------------- the stage
    // A start location sits in a map corner; the stage leans along the
    // screen-x diagonal away from the nearer edge so frameCast can centre it
    // (the layout of yuri-power-garrison.mjs). No foundation covers the MCV's
    // tile at either lean.
    const anchor = await castAnchor(page);
    const lean = await page.evaluate(([rx, ry]) => {
        const size = window.__ra2debug.game.map.mapBounds.getFullSize();
        return rx - ry > size.width / 2 - size.height / 2 ? -1 : 1;
    }, [anchor.rx, anchor.ry]);
    const LEAN = 4 * lean;
    const at = (dx, dy) => ({ rx: anchor.rx + dx + LEAN, ry: anchor.ry + dy - LEAN });
    const cell = (dx, dy) => [dx + LEAN, dy - LEAN];
    const where = await page.evaluate(() => ({
        map: window.__ra2debug.game.gameOpts?.mapName ?? null,
        theater: window.__ra2debug.game.map.getTheaterType(),
    }));
    log(`  map ${where.map} (theater ${where.theater}); cast anchor ${anchor.rx},${anchor.ry}, lean ${LEAN}`);

    const cast = await spawnCast(page, {
        gis: [
            ['E1', ObjectType.Infantry, ...cell(-6, -1)],
            ['E1', ObjectType.Infantry, ...cell(-6, 0)],
            ['E1', ObjectType.Infantry, ...cell(-6, 1)],
            ['E1', ObjectType.Infantry, ...cell(-5, -1)],
            ['E1', ObjectType.Infantry, ...cell(-5, 0)],
            ['E1', ObjectType.Infantry, ...cell(-5, 1)],
        ],
        crew: [
            [GARRISON_ENTRANTS[0][0], ObjectType.Infantry, ...cell(-1, -3)],
            [GARRISON_ENTRANTS[1][0], ObjectType.Infantry, ...cell(0, -3)],
            [GARRISON_ENTRANTS[2][0], ObjectType.Infantry, ...cell(-1, -2)],
            [GARRISON_ENTRANTS[3][0], ObjectType.Infantry, ...cell(0, -2)],
        ],
    });
    log(`  cast ${JSON.stringify(cast)}`);
    const giIds = await castIds(page, 'gis');
    const crewIds = await castIds(page, 'crew');

    const reactor = orFail(await spawnOnTile(page, 'YAPOWR', ObjectType.Building, at(-4, -3)),
        'spawn the Bio Reactor');
    await addToCast(page, 'reactor', reactor.id);
    log(`  reactor ${reactor.name}#${reactor.id} at ${reactor.tile.rx},${reactor.tile.ry}`);
    const block = await spawnBlock(page, at(2, -8), log);
    await addToCast(page, 'block', block.id);
    log(`  the garrisonable building is ${block.name}#${block.id} `
        + `(${block.foundation}, MaxNumberOccupants=${block.maxOccupants})`);

    const revealed = await revealCast(page);
    const framed = await frameCast(page);
    section('framing');
    expect(revealed.clear, 'every actor is out of the shroud', revealed);
    expect(framed.visible, 'every actor is on screen', framed);
    await castSelect(page, 'reactor');
    await markAction(page, { caption: 'occupant-pips: the Bio Reactor\'s row (SPEC-BIOR-21)\nempty: no row' });
    const startTick = await page.evaluate(() => window.__ra2debug.game.currentTick);
    // Let the buildup finish so the reactor is a finished building with its overlay.
    await page.waitForTimeout(2500);

    // ------------------------------------------------- the Bio Reactor's row
    section('the Bio Reactor\'s row (SPEC-BIOR-21)');
    const reactorRows = [];
    const empty = await page.evaluate(pipProbe, ['reactor']);
    reactorRows.push({ men: 0, ...empty, frames: JSON.stringify(empty.frames) });
    expect(empty.selected, 'the reactor is selected, so its row is drawn when it has one', empty);
    expect(empty.slots === REACTOR_CAPACITY, `[YAPOWR] Passengers=${REACTOR_CAPACITY} (SPEC-BIOR-21)`, { slots: empty.slots });
    expect(empty.men === 0 && (!empty.row || !empty.frames || empty.frames.length === 0),
        'SPEC-BIOR-21: an empty Bio Reactor draws no pip row', empty);
    await saveCrop('reactor', 'bior-pips-0.png');

    for (let n = 1; n <= REACTOR_CAPACITY; n++) {
        await caption(page, `occupant-pips: the Bio Reactor's row (SPEC-BIOR-21)\n`
            + `man ${n} of ${REACTOR_CAPACITY}: ${n} x frame 7, ${REACTOR_CAPACITY - n} x frame 6`);
        const entry = await walkIn(page, giIds[n - 1], 'reactor', absorbCount, ENTRY_POLLS, log, `GI ${n}`);
        expect(entry.entered, `GI ${n} walks into the reactor`, entry);
        if (!entry.entered) break;
        await castSelect(page, 'reactor');
        await page.waitForTimeout(SETTLE_MS);
        const row = await page.evaluate(pipProbe, ['reactor']);
        const wanted = [...Array(n).fill(OCCUPIED), ...Array(REACTOR_CAPACITY - n).fill(EMPTY)];
        reactorRows.push({ men: n, ...row, frames: JSON.stringify(row.frames) });
        expect(row.row && row.attached && row.visible,
            `SPEC-BIOR-21: with ${n} aboard the selected reactor shows its row`, row);
        expect(same(row.frames, wanted),
            `SPEC-BIOR-21: with ${n} aboard the row is ${JSON.stringify(wanted)}`,
            { drawn: row.frames, wanted, men: row.men });
        const crop = await saveCrop('reactor', `bior-pips-${n}.png`);
        expect(crop.rowPixels > 0, `SPEC-BIOR-21: the ${n}-man row paints pixels on screen`, { rowPixels: crop.rowPixels });
    }

    await caption(page, 'occupant-pips: the Bio Reactor\'s row (SPEC-BIOR-21)\na sixth man is refused: the row stays 7 7 7 7 7');
    const full = await page.evaluate(pipProbe, ['reactor']);
    const sixth = await walkIn(page, giIds[5], 'reactor', absorbCount, REFUSAL_POLLS, log, 'the sixth GI');
    await castSelect(page, 'reactor');
    await page.waitForTimeout(SETTLE_MS);
    const afterSixth = await page.evaluate(pipProbe, ['reactor']);
    const sixthState = await page.evaluate(unitProbe, ['gis', 5]);
    reactorRows.push({ men: '6th', ...afterSixth, frames: JSON.stringify(afterSixth.frames) });
    table('  the reactor\'s row, man by man', reactorRows, ['men', 'tick', 'selected', 'row', 'visible', 'frames']);
    expect(!sixth.entered && afterSixth.men === REACTOR_CAPACITY,
        'SPEC-BIOR-21 (SPEC-BIOR-5): a sixth man is refused by Passengers=5', { ...sixth, men: afterSixth.men });
    expect(sixthState.spawned && !sixthState.destroyed, 'and he is still standing on the map', sixthState);
    expect(same(afterSixth.frames, full.frames) && same(afterSixth.frames, Array(REACTOR_CAPACITY).fill(OCCUPIED)),
        'SPEC-BIOR-21: after the refusal the row is unchanged, five x frame 7',
        { before: full.frames, after: afterSixth.frames });
    await saveCrop('reactor', 'bior-pips-6-refused.png');

    // ------------------------------------------------------ the garrison's row
    section('the garrison\'s row (yr-occupy-pips AC-10)');
    await castSelect(page, 'block');
    await caption(page, `occupant-pips: the garrison's row (yr-occupy-pips AC-10)\n`
        + `${block.name}: E1, E2, INIT, GGI in that order`);
    await page.waitForTimeout(SETTLE_MS);
    const slots = block.maxOccupants;
    const garrisonRows = [];
    const emptyBlock = await page.evaluate(pipProbe, ['block']);
    garrisonRows.push({ men: 0, ...emptyBlock, frames: JSON.stringify(emptyBlock.frames) });
    expect(!emptyBlock.row || !emptyBlock.frames || emptyBlock.frames.length === 0,
        'yr-occupy-pips AC-10: the empty garrison draws no pip row', emptyBlock);

    const loadedPips = await page.evaluate(() => window.__e2eCast.crew.map((unit) => ({
        name: unit.name, occupyPip: unit.rules.occupyPip,
    })));
    table('  OccupyPip as the rules the game loaded resolve it', loadedPips, ['name', 'occupyPip']);
    expect(loadedPips.every((man, i) => man.name === GARRISON_ENTRANTS[i][0] && man.occupyPip === GARRISON_ENTRANTS[i][1]),
        'yr-occupy-pips AC-10: the loaded rules give E1 11, E2 10, INIT 12, GGI 9',
        { loaded: loadedPips.map((man) => `${man.name}:${man.occupyPip}`),
            wanted: GARRISON_ENTRANTS.map(([name, frame]) => `${name}:${frame}`) });

    for (let k = 1; k <= GARRISON_ADMITTED; k++) {
        const [name] = GARRISON_ENTRANTS[k - 1];
        await caption(page, `occupant-pips: the garrison's row (yr-occupy-pips AC-10)\n`
            + `${name} enters: slot ${k} shows its OccupyPip, ${slots - k} slots stay frame 6`);
        const entry = await walkIn(page, crewIds[k - 1], 'block', occupantCount, ENTRY_POLLS, log, name);
        expect(entry.entered, `${name} walks into ${block.name}`, entry);
        if (!entry.entered) break;
        await castSelect(page, 'block');
        await page.waitForTimeout(SETTLE_MS);
        const row = await page.evaluate(pipProbe, ['block']);
        const wanted = [...GARRISON_ENTRANTS.slice(0, k).map(([, frame]) => frame), ...Array(slots - k).fill(EMPTY)];
        garrisonRows.push({ men: k, ...row, frames: JSON.stringify(row.frames) });
        expect(row.row && row.attached && row.visible,
            `yr-occupy-pips AC-10: with ${k} inside the selected garrison shows its row`, row);
        expect(same(row.frames, wanted),
            `yr-occupy-pips AC-10: after ${row.crew.join(', ')} the row is ${JSON.stringify(wanted)}`,
            { drawn: row.frames, wanted, crew: row.crew });
        const crop = await saveCrop('block', `garrison-pips-${k}.png`);
        expect(crop.rowPixels > 0, `yr-occupy-pips AC-10: the ${k}-man row paints pixels on screen`,
            { rowPixels: crop.rowPixels });
        expect((crop.purplePixels > 0) === (name === 'INIT'),
            `yr-occupy-pips AC-11: the row ${name === 'INIT' ? 'shows a purple man' : 'has no purple man yet'}`,
            { purplePixels: crop.purplePixels });
        if (k === 1) expect(crop.sheetFrames === 21, 'yr-occupy-pips AC-11: the pips come from the 21-frame YR sheet',
            { sheetFrames: crop.sheetFrames });
    }

    const [refusedName] = GARRISON_ENTRANTS[GARRISON_ADMITTED];
    await caption(page, `occupant-pips: the garrison's row (yr-occupy-pips AC-10)\n`
        + `${refusedName} is refused (Occupier=no): the row stays as it was`);
    const occupier = await page.evaluate((i) => !!window.__e2eCast.crew[i].rules.occupier, GARRISON_ADMITTED);
    const beforeRefusal = await page.evaluate(pipProbe, ['block']);
    const refusal = await walkIn(page, crewIds[GARRISON_ADMITTED], 'block', occupantCount, REFUSAL_POLLS, log,
        refusedName);
    await castSelect(page, 'block');
    await page.waitForTimeout(SETTLE_MS);
    const afterRefusal = await page.evaluate(pipProbe, ['block']);
    const refusedState = await page.evaluate(unitProbe, ['crew', GARRISON_ADMITTED]);
    garrisonRows.push({ men: `${refusedName}?`, ...afterRefusal, frames: JSON.stringify(afterRefusal.frames) });
    table('  the garrison\'s row, man by man', garrisonRows, ['men', 'tick', 'crew', 'frames']);
    expect(!occupier && !refusal.entered && refusedState.spawned,
        `yr-occupy-pips AC-10: ${refusedName} is refused, [${refusedName}] Occupier=no in the loaded rules`,
        { occupier, ...refusal, unit: refusedState });
    const keptRow = [...GARRISON_ENTRANTS.slice(0, GARRISON_ADMITTED).map(([, frame]) => frame),
        ...Array(slots - GARRISON_ADMITTED).fill(EMPTY)];
    expect(same(afterRefusal.frames, beforeRefusal.frames) && same(afterRefusal.frames, keptRow),
        `yr-occupy-pips AC-10: after the refusal the row is unchanged, ${JSON.stringify(keptRow)}`,
        { before: beforeRefusal.frames, after: afterRefusal.frames });
    await saveCrop('block', `garrison-pips-${GARRISON_ADMITTED + 1}-refused.png`);

    const endTick = await page.evaluate(() => window.__ra2debug.game.currentTick);
    section('timing and artefacts');
    log(`  the action ran ${secs(endTick - startTick)} at game speed 6 (${tps} ticks/s)`);
    log(`  PNG crops (${CROP_SCALE}x, no smoothing):`);
    for (const file of crops) log(`    ${file}`);
}
