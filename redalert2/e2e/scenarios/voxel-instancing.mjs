// WebGL2 voxel instancing (task upstream-take, group G6).
//
//   AC-28  the renderer reports instancing on WebGL2 (core API, not the
//          WebGL1 ANGLE_instanced_arrays extension), the world's VxlBuilderFactory
//          therefore builds every voxel through VxlBatchedBuilder, and the
//          scene costs fewer draw calls per frame than the same scene built
//          per object.
//   AC-29  the batched path draws what the per-object path drew: remap colours,
//          multi-frame HVA animation, depth against sprite buildings, shadows,
//          health pips, infantry blob shadows, the sonic wave and translucent
//          (cloaked / submerged) voxels overlapping each other.
//
// ONE scene, grouped: tanks of both houses side by side, a Gattling Tank / Spy
// Plane / Siege Chopper (the HVA-animated voxels in the rules), a power plant
// with a tank in front of it and one behind it, three GIs, three Submarines
// overlapping, and a Dolphin firing its sonic wave at an
// enemy Destroyer. The scene is built twice: first with instancing on, then --
// after flipping `VxlBuilderFactory.useBatching` and `RenderableFactory
// .useMeshInstancing` in the page, which is the one cheap toggle there is --
// again with the per-object path, in the same cells, so a person watching the
// recording can compare the two halves frame for frame.
//
// AC-30..32 compare the submerged hulls against opaque and water references.
// AC-33/34 check the drawn SHP sector on the Dolphin's firing tick.
//
// Draw calls: `Renderer.render` renders every scene (world, UI) one after the
// other and three resets `info.render` on each `render()` call, so the page
// patches the instance: `info.autoReset = false`, `info.reset()` once per
// frame, and the frame total is read after the scenes are drawn.
import fs from 'node:fs';
import path from 'node:path';
import {
    EventType, ObjectType, LandType, castSelect, castAttack, markAction, revealCast, frameCast, caption,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const description =
    'Voxel instancing (AC-28..34): batched builders, draw calls vs the per-object path, one scene for the visual parity check';
export const map = 'bayopigs.map';

/** The map's own water is looked for this far from the MCV (tiles, Chebyshev). */
const WATER_REACH = 24;
/** Frames the draw-call average is taken over, as wall time. */
const DRAW_WINDOW_MS = 2000;
/** How long the cloak flags may take to rise (CloakDelay). */
const CLOAK_WAIT_MS = 20_000;
/** How long the Dolphin may take to close and fire. */
const SONIC_WAIT_MS = 25_000;

/**
 * Build the whole scene in the page and register it as `window.__e2eCast`
 * (so revealCast / frameCast / castSelect / castAttack work on it). Land cells
 * are claimed outward from the MCV in a fixed order, so building the scene a
 * second time puts everything in the same cells.
 */
const stageScene = (page) => page.evaluate(([WATER, VEHICLE, INFANTRY, BUILDING, AIRCRAFT, reach]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const map = game.map;
    const me = debug.localPlayer;
    const enemy = game.playerList.getCombatants().find((candidate) =>
        candidate !== me && !candidate.isObserver && !game.alliances.areAllied(candidate, me));
    if (!enemy) throw new Error('no enemy house in this skirmish');
    const mcv = me.getOwnedObjects().find((object) => object.isUnit?.() && object.isSpawned);
    if (!mcv) throw new Error('no owned unit to anchor the scene on');
    const origin = mcv.tile;
    const trackType = game.rules.getObject('MTNK', VEHICLE).speedType;
    const at = (rx, ry) => map.tiles.getByMapCoords(rx, ry);
    const free = (tile) => !!tile && map.mapBounds.isWithinBounds(tile)
        && !map.tileOccupation.getObjectsOnTile(tile).length;
    const flat = (tile) => free(tile) && tile.landType !== WATER && tile.z === origin.z
        && map.terrain.getPassableSpeed(tile, trackType, false, false) > 0;
    const cheb = (a, b) => Math.max(Math.abs(a.rx - b.rx), Math.abs(a.ry - b.ry));
    const landCells = map.tiles.getAll()
        .filter((tile) => cheb(tile, origin) >= 4 && cheb(tile, origin) <= 12 && flat(tile))
        .sort((a, b) => cheb(a, origin) - cheb(b, origin) || a.ry - b.ry || a.rx - b.rx);
    const taken = new Set();
    const key = (rx, ry) => `${rx},${ry}`;
    /** First block of w x h cells, all flat land and unclaimed; claims it. */
    const claim = (w, h, label) => {
        for (const tile of landCells) {
            let ok = true;
            for (let dx = 0; dx < w && ok; dx++) {
                for (let dy = 0; dy < h && ok; dy++) {
                    const cell = at(tile.rx + dx, tile.ry + dy);
                    if (!cell || taken.has(key(cell.rx, cell.ry)) || !flat(cell)) ok = false;
                }
            }
            if (!ok) continue;
            for (let dx = 0; dx < w; dx++) for (let dy = 0; dy < h; dy++) taken.add(key(tile.rx + dx, tile.ry + dy));
            return tile;
        }
        throw new Error(`no ${w}x${h} block of flat land for ${label} within ${12} tiles of the MCV`);
    };
    const members = { game };
    const place = (name, type, tile, owner) => {
        // A name is looked up under the given type, then as an aircraft (SPYP,
        // SCHP may be listed there).
        let rules;
        try {
            rules = game.rules.getObject(name, type);
        } catch {
            rules = game.rules.getObject(name, AIRCRAFT);
        }
        let unit;
        if (type === BUILDING) {
            unit = game.createObject(rules.type, rules.name);
            game.changeObjectOwner(unit, owner);
        } else {
            unit = game.createUnitForPlayer(rules, owner);
        }
        game.spawnObject(unit, tile);
        return unit;
    };
    const frozen = [];

    // 1. two houses, one Rhino each, side by side (remap colour).
    const pair = claim(2, 1, 'the two-house pair');
    members.rhinoMine = place('HTNK', VEHICLE, pair, me);
    members.rhinoEnemy = place('HTNK', VEHICLE, at(pair.rx + 1, pair.ry), enemy);
    // 2. a power plant with a tank in front of it and one behind it (depth
    //    between a voxel and a sprite building).
    const base = claim(4, 4, 'the power plant block');
    members.plant = place('GAPOWR', BUILDING, at(base.rx + 1, base.ry + 1), me);
    members.tankBehind = place('MTNK', VEHICLE, at(base.rx + 1, base.ry), me);
    members.tankFront = place('MTNK', VEHICLE, at(base.rx + 2, base.ry + 3), me);
    // 3. the HVA-animated voxels.
    members.hva = ['YTNK', 'SPYP', 'SCHP'].map((name) =>
        place(name, VEHICLE, claim(1, 1, name), me));
    // 4. infantry (blob shadows).
    const squad = claim(3, 1, 'the infantry squad');
    members.infantry = [0, 1, 2].map((dx) => place('E1', INFANTRY, at(squad.rx + dx, squad.ry), me));
    // 6. the water: a free 6x4 block of water, the nearest to the MCV.
    const water = (tile) => !!tile && tile.landType === WATER && free(tile);
    let block = null;
    for (const tile of map.tiles.getAll()) {
        if (!water(tile) || cheb(tile, origin) > reach) continue;
        let ok = true;
        for (let dx = 0; dx < 6 && ok; dx++) for (let dy = 0; dy < 4 && ok; dy++) ok = water(at(tile.rx + dx, tile.ry + dy));
        if (ok && (!block || cheb(tile, origin) < cheb(block, origin)
            || (cheb(tile, origin) === cheb(block, origin) && (tile.ry < block.ry || (tile.ry === block.ry && tile.rx < block.rx))))) {
            block = tile;
        }
    }
    let naval = null;
    if (block) {
        members.dolphin = place('DLPH', VEHICLE, at(block.rx, block.ry + 1), me);
        members.destroyer = place('DEST', VEHICLE, at(block.rx + 4, block.ry + 1), enemy);
        members.subs = [0, 1, 2].map((dx) => place('SUB', VEHICLE, at(block.rx + dx, block.ry + 3), me));
        members.dolphin.attackTrait.setDisabled(true);
        frozen.push(members.destroyer);
        naval = { rx: block.rx, ry: block.ry, fromMcv: cheb(block, origin) };
    }

    // Everything but the Dolphin stands still: an enemy Rhino spawned beside
    // ours would otherwise start a fight, and the aircraft would fly off.
    for (const unit of [members.rhinoMine, members.rhinoEnemy, members.tankBehind, members.tankFront,
        ...members.hva, ...members.infantry, ...(members.subs ?? []), ...frozen]) {
        unit.unitOrderTrait.cancelAllTasks();
        unit.moveTrait?.setDisabled(true);
        unit.attackTrait?.setDisabled(true);
    }
    window.__e2eCast = members;
    const row = (unit) => [unit.id, unit.name, unit.tile.rx, unit.tile.ry, unit.owner.name];
    const report = {};
    for (const [name, member] of Object.entries(members)) {
        if (name === 'game') continue;
        report[name] = Array.isArray(member) ? member.map(row) : row(member);
    }
    return { mcv: { rx: origin.rx, ry: origin.ry }, naval, report };
}, [LandType.Water, ObjectType.Vehicle, ObjectType.Infantry, ObjectType.Building, ObjectType.Aircraft, WATER_REACH]);

/** `{ key: [name, rx, ry] }` of a stage report: ids and owners dropped, so two builds compare. */
const cells = (report) => JSON.stringify(Object.entries(report).map(([key, value]) => [key,
    Array.isArray(value[0]) ? value.map((row) => row.slice(1, 4)) : value.slice(1, 4)]));

/** Remove every cast member from the game (silent: no wreck, no score). */
const clearScene = (page) => page.evaluate(() => {
    const cast = window.__e2eCast;
    const game = cast.game;
    let removed = 0;
    for (const [name, member] of Object.entries(cast)) {
        if (name === 'game') continue;
        for (const unit of Array.isArray(member) ? member : [member]) {
            game.destroyObject(unit, undefined, true);
            removed++;
        }
    }
    window.__e2eCast = { game };
    return removed;
});

/**
 * Patch `Renderer.render` once so the page keeps frame totals across ALL the
 * scenes it draws (see the header). Idempotent.
 */
const installDrawTap = (page) => page.evaluate(() => {
    const renderer = window.__ra2debug.worldView.renderer;
    if (window.__e2eDraw) return true;
    const info = renderer.renderer.info;
    info.autoReset = false;
    const original = renderer.render.bind(renderer);
    const tap = window.__e2eDraw = { frames: 0, calls: 0, triangles: 0 };
    renderer.render = () => {
        info.reset();
        original();
        tap.frames++;
        tap.calls += info.render.calls;
        tap.triangles += info.render.triangles;
    };
    return true;
});

/** Average draw calls and triangles per frame over `ms` of wall time. */
const drawCalls = async (page, ms) => {
    const before = await page.evaluate(() => ({ ...window.__e2eDraw }));
    await page.waitForTimeout(ms);
    const after = await page.evaluate(() => ({ ...window.__e2eDraw }));
    const frames = after.frames - before.frames;
    return {
        frames,
        calls: frames ? +((after.calls - before.calls) / frames).toFixed(2) : null,
        triangles: frames ? Math.round((after.triangles - before.triangles) / frames) : null,
    };
};

/** The renderer's own answer and the world factory's switches. */
const instancingState = (page) => page.evaluate(() => {
    const view = window.__ra2debug.worldView;
    const renderer = view.renderer;
    const factory = view.renderableManager.renderableFactory;
    return {
        webgl2: !!renderer.renderer.capabilities.isWebGL2,
        supportsInstancing: renderer.supportsInstancing(),
        useBatching: factory.vxlBuilderFactory.useBatching,
        useMeshInstancing: factory.useMeshInstancing,
    };
});

/** Flip the two switches the next spawns are built with. */
const setInstancing = (page, on) => page.evaluate((flag) => {
    const factory = window.__ra2debug.worldView.renderableManager.renderableFactory;
    factory.vxlBuilderFactory.useBatching = flag;
    factory.useMeshInstancing = flag;
    return { useBatching: factory.vxlBuilderFactory.useBatching, useMeshInstancing: factory.useMeshInstancing };
}, on);

/** Which builder class each voxel unit's renderable holds, by class name. */
const builderClasses = (page) => page.evaluate(() => {
    const cast = window.__e2eCast;
    const manager = window.__ra2debug.worldView.renderableManager;
    const counts = {};
    const perUnit = {};
    for (const [name, member] of Object.entries(cast)) {
        if (name === 'game') continue;
        for (const unit of Array.isArray(member) ? member : [member]) {
            const renderable = manager.renderablesByGameObject.get(unit);
            const builders = renderable?.vxlBuilders;
            const list = builders instanceof Map ? [...builders.values()]
                : Array.isArray(builders) ? builders : Object.values(builders ?? {});
            for (const builder of list) {
                const cls = builder.constructor.name;
                counts[cls] = (counts[cls] ?? 0) + 1;
                (perUnit[unit.name] ??= new Set()).add(cls);
            }
        }
    }
    return { counts, perUnit: Object.fromEntries(Object.entries(perUnit).map(([k, v]) => [k, [...v]])) };
});

/**
 * Which cast members are alive, in the world and on a tile; hit points of the
 * ones with a bar.
 */
const castHealth = (page) => page.evaluate(() => {
    const cast = window.__e2eCast;
    const world = cast.game.getWorld();
    const rows = [];
    for (const [name, member] of Object.entries(cast)) {
        if (name === 'game') continue;
        for (const unit of Array.isArray(member) ? member : [member]) {
            rows.push({
                key: name, name: unit.name, alive: world.hasObjectId(unit.id) && unit.isSpawned,
                hp: unit.healthTrait.getHitPoints(), max: unit.healthTrait.maxHitPoints,
            });
        }
    }
    return rows;
});

/** HVA-animated meshes of the cast: how many, and the matrix of the first of each unit. */
const hvaMatrices = (page) => page.evaluate(() => {
    const cast = window.__e2eCast;
    const manager = window.__ra2debug.worldView.renderableManager;
    const rows = [];
    for (const unit of cast.hva) {
        const renderable = manager.renderablesByGameObject.get(unit);
        const builders = renderable?.vxlBuilders;
        const list = builders instanceof Map ? [...builders.values()]
            : Array.isArray(builders) ? builders : Object.values(builders ?? {});
        const meshes = list.flatMap((builder) => builder.hvaAnimated ?? []);
        rows.push({
            name: unit.name,
            animated: meshes.length,
            frames: meshes.length ? Math.max(...meshes.map((m) => m.frameCount)) : 0,
            sections: meshes.map((m) => m.section.name),
            rotors: (renderable?.objectArt?.rotors ?? []).map((rotor) => rotor.name),
            matrices: meshes.map((m) => m.mesh.matrix.elements.map((v) => +v.toFixed(4)).join(',')),
        });
    }
    return rows;
});

function readHulls() {
    const { worldScene: world, renderer, worldView } = window.__ra2debug;
    const boats = window.__e2eCast.subs.map(unit => worldView.renderableManager.renderablesByGameObject.get(unit));
    const builders = boats.flatMap(boat => boat.vxlBuilders);
    const sections = builders.flatMap(builder => [...builder.sections.values()]).filter(mesh => mesh.visible);
    const three = renderer.renderer;
    const gl = three.getContext();
    const ratio = renderer.pixelRatio ?? three.getPixelRatio();
    const vp = world.viewport;
    const w = Math.round(vp.width * ratio), h = Math.round(vp.height * ratio);
    const left = Math.round(vp.x * ratio), bottom = three.domElement.height - Math.round(vp.y * ratio) - h;
    const centres = boats.map(boat => boat.getPosition().clone().project(world.camera));
    const xs = centres.map(p => Math.round((p.x + 1) * w / 2));
    const ys = centres.map(p => Math.round((p.y + 1) * h / 2));
    const pad = Math.ceil(64 * ratio * Math.max(1, world.camera.zoom));
    const x = Math.max(0, Math.min(...xs) - pad), y = Math.max(0, Math.min(...ys) - pad);
    const width = Math.min(w, Math.max(...xs) + pad) - x;
    const height = Math.min(h, Math.max(...ys) + pad) - y;
    const draw = () => {
        world.meshBatchManager?.updateMeshes(world.camera);
        three.setViewport(left / ratio, bottom / ratio, w / ratio, h / ratio);
        three.setScissor(left / ratio, bottom / ratio, w / ratio, h / ratio);
        three.setScissorTest(true);
        three.clear();
        three.render(world.scene, world.camera);
        const pixels = new Uint8Array(width * height * 4);
        gl.readPixels(left + x, bottom + y, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return pixels;
    };
    let actual, opaque, water;
    try {
        actual = draw();
        builders.forEach(builder => builder.setOpacity(1));
        opaque = draw();
        sections.forEach(mesh => mesh.visible = false);
        water = draw();
    } finally {
        sections.forEach(mesh => mesh.visible = true);
        builders.forEach(builder => builder.setOpacity(0.5));
        three.setScissorTest(false);
        world.meshBatchManager?.updateMeshes(world.camera);
        renderer.render();
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    const image = context.createImageData(width, height);
    for (let row = 0; row < height; row++) {
        image.data.set(actual.subarray(row * width * 4, (row + 1) * width * 4), (height - row - 1) * width * 4);
    }
    context.putImageData(image, 0, 0);
    const png = canvas.toDataURL().split(',')[1];
    const rgb = [0, 1, 2];
    const hull = i => rgb.some(c => Math.abs(opaque[i+c] - water[i+c]) > 16);
    const offsets = [-4, 4, -4 * width, 4 * width];
    let interior = 0, errors = 0;
    const samples = [];
    for (let i = 0; i < actual.length; i += 4) {
        // Keep the full rectangle for parity, and erode the silhouette for the blend check.
        const visible = hull(i) || rgb.some(c => Math.abs(actual[i+c] - water[i+c]) > 4);
        samples.push(actual[i], actual[i+1], actual[i+2], water[i], water[i+1], water[i+2], Number(visible));
        const column = (i / 4) % width;
        if (!column || column === width - 1 || !hull(i) || !offsets.every(offset => hull(i + offset))) continue;
        interior++;
        if (rgb.some(c => Math.abs(actual[i+c] - (opaque[i+c] + water[i+c]) / 2) > 4)) errors++;
    }
    return { interior, errors, png, samples, rect: [x, y, width, height, ...xs, ...ys] };
}

/** Keep the three reads in a single render tick, including the water animation. */
const submergedPixels = async (page, config, mode, expect) => {
    await page.waitForFunction(() => {
        const { subs } = window.__e2eCast;
        const manager = window.__ra2debug.worldView.renderableManager;
        return subs.length === 3 && subs.every(unit => unit.cloakableTrait.isCloaked()
            && manager.renderablesByGameObject.get(unit)?.lastCloakOpacity === 0.5);
    }, null, { timeout: CLOAK_WAIT_MS });
    await caption(page, 'AC-29/30/31/32: three submerged Submarines at half opacity, instancing ' + mode);
    const result = await page.evaluate(readHulls);
    fs.writeFileSync(path.join(config.outDir, 'submarines-' + mode + '.png'), Buffer.from(result.png, 'base64'));
    const { interior, errors } = result;
    expect(interior >= 30 && errors / interior < 0.02,
        'AC-32: interior RGB is half opaque hull and half water (' + mode + ')', { interior, errors });
    return { rect: result.rect, samples: result.samples };
};

function compareHulls(first, second, expect) {
    const same = JSON.stringify(first.rect) === JSON.stringify(second.rect);
    expect(same, 'AC-31: fixed submarine screen rectangle and projected centres', [first.rect, second.rect]);
    if (!same) return;
    let count = 0, sum = 0, over = 0;
    const a = first.samples, b = second.samples;
    for (let i = 0; i < a.length; i += 7) {
        // Mask open water. On the union of the two silhouettes subtract the
        // animated water's half contribution only where both show a hull.
        if (!a[i+6] && !b[i+6]) continue;
        let max = 0;
        for (let j = i; j < i+3; j++) {
            const water = a[i+6] && b[i+6] ? (a[j+3] - b[j+3]) / 2 : 0;
            const diff = Math.abs(a[j] - b[j] - water);
            sum += diff;
            max = Math.max(max, diff);
        }
        count++;
        if (max > 4) over++;
    }
    const mean = sum / (3 * count), share = over / count;
    expect(count >= 100 && mean < 1.5 && share < 0.03,
        'AC-31: mean RGB difference below 1.5 and under 3% of hull pixels differ by over 4', { count, mean, share });
}

const watchShot = page => page.evaluate(fire => {
    const { game, dolphin, destroyer } = window.__e2eCast;
    const { worldScene, worldView } = window.__ra2debug;
    const speed = game.desiredSpeed.value;
    game.desiredSpeed.value = 1;
    dolphin.attackTrait.setDisabled(false);
    let shot, result;
    const off = game.events.subscribe(event => {
        if (event.type === fire && event.gameObject === dolphin) shot = game.currentTick;
    });
    const sample = () => {
        // Game.update increments currentTick after dispatching WeaponFire.
        if (result || game.currentTick !== shot + 1) return;
        const vehicle = worldView.renderableManager.renderablesByGameObject.get(dolphin);
        const art = vehicle.objectArt;
        const frame = vehicle.shpRenderable.getFrame();
        const facing = vehicle.lastFiring
            ? Math.floor((frame - art.startFiringFrame) / art.firingFrames)
            : Math.floor((frame - art.startWalkFrame) / art.walkFrames);
        // Map +x points down-right. Undo the isometric vertical compression.
        const a = dolphin.position.worldPosition, b = destroyer.position.worldPosition;
        const dx = b.x - a.x, dy = b.z - a.z;
        const expected = (8 + Math.round(Math.atan2(dx - dy, -dx - dy) * 4 / Math.PI)) % 8;
        result = { shot, frame, facing, expected, dx, dy };
    };
    worldScene.onCameraUpdate.subscribe(sample);
    window.__e2eShot = finish => {
        if (finish) {
            off();
            worldScene.onCameraUpdate.unsubscribe(sample);
            game.desiredSpeed.value = speed;
            delete window.__e2eShot;
        }
        return result;
    };
}, EventType.WeaponFire);

/** Sonic-wave projectile renderables the world holds right now. */
const sonicWaves = (page) => page.evaluate(() => {
    const manager = window.__ra2debug.worldView.renderableManager;
    const waves = [];
    for (const renderable of manager.renderablesByGameObject.values()) {
        if (renderable.sonicWaveMesh) waves.push(renderable.sonicWaveMesh.constructor.name);
    }
    return waves;
});

export async function run({ page, config, expect, table, section, log }) {
    const speed = await gameSpeedState(page);
    section('the speed the harness set');
    expect(speed.speed === 4 && config.gameSpeed === 6,
        'the game runs at speed 6 (60 ticks/s -> multiplier 4)', speed);

    // ----------------------------------------------------------------- AC-28
    section('AC-28: the renderer reports instancing, voxels are built batched');
    const state = await instancingState(page);
    log(`  ${JSON.stringify(state)}`);
    expect(state.webgl2 === true, 'AC-28: the context is WebGL2', state);
    expect(state.supportsInstancing === true,
        'AC-28: Renderer.supportsInstancing() is true (core drawElementsInstanced / vertexAttribDivisor)', state);
    expect(state.useBatching === true && state.useMeshInstancing === true,
        'AC-28: the world was wired with instancing on', state);

    await installDrawTap(page);
    const empty = await drawCalls(page, 1000);
    log(`  draw calls per frame, nothing spawned yet: ${JSON.stringify(empty)}`);

    const staged = await stageScene(page);
    log(`  mcv ${JSON.stringify(staged.mcv)}  naval ${JSON.stringify(staged.naval)}`);
    log(`  cast ${JSON.stringify(staged.report)}`);

    const revealed = await revealCast(page);
    const framed = await frameCast(page);
    log(`  framed ${JSON.stringify(framed)}`);
    section('framing');
    expect(revealed.clear, 'every actor is out of the shroud', revealed);
    expect(framed.visible, 'every actor is on screen (a map-edge clamp stayed inside the slack)', framed);
    expect(framed.shrouded.length === 0, 'and nobody is left in the black at framing time', framed);

    // Damaged, so the bars are not all full; selected, so they are drawn.
    await page.evaluate(() => {
        const cast = window.__e2eCast;
        const hurt = (unit, share) => unit.healthTrait.setHitPoints(Math.floor(unit.healthTrait.maxHitPoints * share));
        hurt(cast.rhinoMine, 0.4);
        hurt(cast.rhinoEnemy, 0.7);
        hurt(cast.tankFront, 0.55);
        hurt(cast.hva[0], 0.3);
        hurt(cast.plant, 0.6);
    });
    await castSelect(page, ['rhinoMine', 'rhinoEnemy', 'plant', 'tankBehind', 'tankFront', 'hva',
        'infantry', ...(staged.naval ? ['dolphin', 'subs'] : [])]);
    await markAction(page, {
        caption: 'voxel-instancing (instancing ON)\nAC-28: WebGL2 core instancing, every voxel built by VxlBatchedBuilder',
    });

    section('AC-28: voxel units are built by VxlBatchedBuilder');
    const batched = await builderClasses(page);
    log(`  builders: ${JSON.stringify(batched.counts)}`);
    expect((batched.counts.VxlBatchedBuilder ?? 0) > 0,
        'AC-28: the scene holds voxel builders', batched.counts);
    expect(Object.keys(batched.counts).every((cls) => cls === 'VxlBatchedBuilder'),
        'AC-28: every one of them is a VxlBatchedBuilder -- none is the per-object one', batched);

    const onCalls = await drawCalls(page, DRAW_WINDOW_MS);
    log(`  draw calls per frame, instancing ON: ${JSON.stringify(onCalls)}`);
    expect(onCalls.frames > 10 && onCalls.calls > 0, 'AC-28: the draw-call tap counted frames', onCalls);

    // ----------------------------------------------------------------- AC-29
    section('AC-29: the scene is alive and in frame');
    const health = await castHealth(page);
    table('  cast health', health, ['key', 'name', 'alive', 'hp', 'max']);
    expect(health.every((row) => row.alive), 'AC-29: every cast member is alive and spawned', health.filter((row) => !row.alive));
    const hurtRows = health.filter((row) => ['rhinoMine', 'rhinoEnemy', 'tankFront', 'plant'].includes(row.key));
    expect(hurtRows.every((row) => row.hp < row.max),
        'AC-29: the damaged units show a part-empty health bar (selected: pips drawn)', hurtRows);

    await caption(page, 'voxel-instancing (instancing ON)\nAC-29: remap colour, one Rhino per house, side by side;'
        + '\nshadows under every voxel, health pips on the selected units');
    await page.waitForTimeout(4000);

    await caption(page, 'voxel-instancing (instancing ON)\nAC-29: voxels against a sprite building (a tank in front of,'
        + '\nand one behind, the power plant), infantry blob shadows');
    await page.waitForTimeout(4000);
    const infantry = await page.evaluate(() => window.__e2eCast.infantry.map((unit) => unit.isSpawned));
    expect(infantry.length === 3 && infantry.every(Boolean), 'AC-29: the three GIs stand on the map', infantry);

    section('AC-29: multi-frame HVA animation');
    await caption(page, 'voxel-instancing (instancing ON)\nAC-29: HVA animation under instancing:'
        + ' Gattling Tank, Spy Plane, Siege Chopper');
    const hvaBefore = await hvaMatrices(page);
    // The Gattling's turret file has two frames, posed by the shot counter (SPEC-VXLANIM-13). An idle
    // tank keeps its frame, so step that counter: only the renderer reads it.
    await page.evaluate(() => {
        const { hva } = window.__e2eCast;
        window.__ra2debug.worldView.renderableManager.renderablesByGameObject.get(hva[0]).gattlingTrait.barrelCounter++;
    });
    await page.waitForTimeout(3000);
    const hvaAfter = await hvaMatrices(page);
    table('  HVA-animated meshes', hvaAfter.map((row) => ({ name: row.name, animated: row.animated, frames: row.frames })),
        ['name', 'animated', 'frames']);
    expect(hvaAfter.some((row) => row.animated > 0 && row.frames > 1),
        'AC-29: at least one unit holds a multi-frame HVA animation', hvaAfter);
    const moved = hvaAfter.filter((row, i) => row.matrices.some((m, j) => m !== hvaBefore[i].matrices[j]));
    expect(moved.length > 0,
        'AC-29: an animated section matrix follows its frame counter under instancing',
        { sections: hvaAfter.map((row) => [row.name, row.sections, row.rotors]), moved: moved.map((row) => row.name), before: hvaBefore.map((r) => r.matrices.length), unchanged: hvaAfter.map((r) => r.name) });

    section('AC-29..32: translucent voxels overlapping');
    expect(!!staged.naval, 'AC-31/32/34: the map provides the naval fixture', staged.naval);
    let first;
    if (staged.naval) {
        first = await submergedPixels(page, config, 'ON', expect);
        section('AC-29/34: the sonic wave and Dolphin facing');
        await caption(page, 'AC-29/34: the Dolphin faces the Destroyer as it fires a batched sonic wave');
        await watchShot(page);
        let waves = [], shot;
        const w0 = Date.now();
        try {
            const order = await castAttack(page, 'dolphin', 'destroyer');
            log(`  dolphin weapon: ${order}`);
            while (Date.now() - w0 < SONIC_WAIT_MS && (!waves.length || !shot)) {
                await page.waitForTimeout(50);
                if (!waves.length) waves = await sonicWaves(page);
                shot = await page.evaluate(() => window.__e2eShot(false));
            }
        } finally {
            await page.evaluate(() => window.__e2eShot(true));
        }
        expect(!!shot && shot.facing === shot.expected, 'AC-34: drawn facing points at the Destroyer on WeaponFire', shot);
        log(`  sonic wave meshes seen: ${JSON.stringify(waves)} after ${Date.now() - w0} ms`);
        expect(waves.length > 0, `AC-29: the Dolphin fires a sonic wave within ${SONIC_WAIT_MS / 1000} s`, { waves });
        expect(waves.every((cls) => cls === 'BatchedMesh'),
            'AC-29: with instancing on the wave is drawn as a BatchedMesh', { waves });
        await page.waitForTimeout(3000);
    } else {
        await caption(page, 'voxel-instancing (instancing ON)\nno free 6x4 water block within reach of this start:'
            + '\nthe sonic wave and the submerged-overlap phases are SKIPPED');
        log(`  SKIPPED: no water block within ${WATER_REACH} tiles of the MCV (sonic wave, submarines)`);
        await page.waitForTimeout(2000);
    }

    // ------------------------------------------------- the per-object half
    section('AC-28: the same scene built per object (instancing OFF)');
    const removed = await clearScene(page);
    const off = await setInstancing(page, false);
    log(`  removed ${removed}; switches now ${JSON.stringify(off)}`);
    const restaged = await stageScene(page);
    expect(cells(restaged.report) === cells(staged.report),
        'every member went back to the same cell (names and tiles match the first build)',
        { first: cells(staged.report), second: cells(restaged.report) });
    const revealed2 = await revealCast(page);
    const framed2 = await frameCast(page);
    expect(revealed2.clear && framed2.visible && framed2.shrouded.length === 0,
        'the second build is framed and out of the shroud too', { revealed2, framed2 });
    await page.evaluate(() => {
        const cast = window.__e2eCast;
        const hurt = (unit, share) => unit.healthTrait.setHitPoints(Math.floor(unit.healthTrait.maxHitPoints * share));
        hurt(cast.rhinoMine, 0.4);
        hurt(cast.rhinoEnemy, 0.7);
        hurt(cast.tankFront, 0.55);
        hurt(cast.hva[0], 0.3);
        hurt(cast.plant, 0.6);
    });
    await castSelect(page, ['rhinoMine', 'rhinoEnemy', 'plant', 'tankBehind', 'tankFront', 'hva',
        'infantry', ...(restaged.naval ? ['dolphin', 'subs'] : [])]);
    await caption(page, 'voxel-instancing (instancing OFF, per-object builders)\nsame scene, same cells: owner check,'
        + '\ncompare with the instancing-ON half');

    const perObject = await builderClasses(page);
    log(`  builders: ${JSON.stringify(perObject.counts)}`);
    expect(Object.keys(perObject.counts).length > 0 && Object.keys(perObject.counts).every((cls) => cls === 'VxlNonBatchedBuilder'),
        'AC-28: with the switch off every voxel is a VxlNonBatchedBuilder', perObject.counts);
    await page.waitForTimeout(500);
    const offCalls = await drawCalls(page, DRAW_WINDOW_MS);
    log(`  draw calls per frame, instancing OFF: ${JSON.stringify(offCalls)}`);
    table('  draw calls per frame', [
        { mode: 'nothing spawned', calls: empty.calls, triangles: empty.triangles, frames: empty.frames },
        { mode: 'instancing ON', calls: onCalls.calls, triangles: onCalls.triangles, frames: onCalls.frames },
        { mode: 'instancing OFF', calls: offCalls.calls, triangles: offCalls.triangles, frames: offCalls.frames },
    ], ['mode', 'calls', 'triangles', 'frames']);
    expect(onCalls.calls < offCalls.calls,
        'AC-28: the batched scene costs fewer draw calls per frame than the per-object one',
        { on: onCalls.calls, off: offCalls.calls, empty: empty.calls });

    if (first && restaged.naval) {
        const second = await submergedPixels(page, config, 'OFF', expect);
        compareHulls(first, second, expect);
    }
    await page.waitForTimeout(6000);
    await caption(page, `voxel-instancing (instancing OFF)\nAC-28: draw calls/frame: ON ${onCalls.calls}, OFF ${offCalls.calls}`);
    await page.waitForTimeout(5000);

    // Leave the world as the next scenario expects it: instancing back on.
    await setInstancing(page, true);
    await clearScene(page);
}
