// Run once per E2E_DSF (1.25 and 1.5), E2E_GAME_SPEED=6.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Coords } from '../../src/game/Coords.ts';
import { ObjectType, spawnCast, revealCast, revealMap, frameCast, markAction, caption, panTo } from '../lib/game.mjs';
import { setUiScale } from '../lib/layout.mjs';
import { probe, castInRect, coverMap, setZoom, canvasCentre, configureGrid } from '../lib/scroll-grid.mjs';

export const description = 'Scaled wheel, shroud, pan, pointer, wave, context restore, GPU cost, area filter and samples (AC-11..22)';
export const frame = false;
export const shell = false;

export async function run({ page, config, expect, log }) {
    const dsf = await page.evaluate(() => devicePixelRatio);
    if (![1.25, 1.5].includes(dsf) || dsf !== Number(config.dsf) || config.gameSpeed !== 6) {
        throw new Error(`Expected E2E_DSF=1.25 or 1.5 and speed 6, got ${dsf} and ${config.gameSpeed}`);
    }
    // None of the zooms here is on the device grid, so a direct draw is a failure, not a skip.
    async function checkFilter(page, zoom) {
        await page.waitForTimeout(250);
        await caption(page, `AC-21/22 Area average and sample count at zoom ${zoom.toFixed(3)}`);
        const filter = await page.evaluate(measure, 'filter');
        log(`  filter at zoom ${zoom.toFixed(3)}: ${JSON.stringify(filter)}`);
        expect(!filter.direct && filter.max <= 2, 'AC-21 RGB within two levels of the area average', filter);
        expect(filter.samples === Math.min(2, filter.canvasSamples), 'AC-22 off-screen samples', filter);
    }
    const dir = join(config.outDir, 'exact-zoom-scaled');
    await mkdir(dir, { recursive: true });
    await spawnCast(page, {
        plant: ['GAPOWR', ObjectType.Building, -4, 0],
        anchorTank: ['MTNK', ObjectType.Vehicle, 0, 4],
        leftTank: ['MTNK', ObjectType.Vehicle, -2, 5],
        rightTank: ['MTNK', ObjectType.Vehicle, 2, 5],
    }, { freeze: ['anchorTank', 'leftTank', 'rightTank'] });
    const revealed = await revealCast(page);
    const framed = await frameCast(page, null, { padding: 0.6 });
    expect(revealed.clear && framed.visible, 'Plant and tanks visible', { revealed, framed });
    const { minRx, maxRx, minRy, maxRy } = framed.box;
    const centre = { rx: (minRx + maxRx) / 2, ry: (minRy + maxRy) / 2 };
    const pointer = await canvasCentre(page);
    await page.mouse.move(pointer.x, pointer.y);
    await markAction(page, { caption: 'AC-11 Scaled default zoom\nPower plant and tanks at the shroud edge' });
    const ground = marginTiles => probe(page, { op: 'ground', marginTiles,
        leptonsPerTile: Coords.LEPTONS_PER_TILE, worldYPerLevel: Coords.tileHeightToWorld(1) });


    const original = await probe(page, { op: 'state' });
    const start = Date.now();
    await page.evaluate(() => {
        const d = window.__ra2debug;
        const w = d.worldScene;
        const mgr = d.gameScreen.gameTurnMgr;
        const shroud = d.game.mapShroudTrait.getPlayerShroud(d.localPlayer);
        const saved = {
            turn: mgr.doGameTurn, update: w.update, pan: w.cameraPan.getPan(), requested: w.cameraZoom.requested,
            tiles: shroud.tiles.slice(), revealed: shroud.fullyRevealed,
        };
        window.__exactZoomTest = saved;
        mgr.doGameTurn = () => false;
    });
    try {
        await configureGrid(page, 0, 1.25, centre);
        await caption(page, 'AC-18 Native 125% to Scaled and back');
        for (const mode of [0, 1, 0, 1]) {
            await page.evaluate(m => { window.__ra2debug.generalOptions.graphics.pixelScale.value = m; }, mode);
            await page.waitForTimeout(500);
            const state = await probe(page, { op: 'state' });
            expect(state.pixelScaleMode === mode && state.ratio === (mode ? dsf : 1.25)
                && state.zoom === (mode ? 1 : 19 / 18.75), 'AC-11/17/18 mode refresh', state);
        }
        await page.mouse.move(pointer.x, pointer.y);
        try {
            await coverMap(page);
            for (let i = 0; i <= 12; i++) {
                const wanted = (16 - Math.abs(6 - i)) / 10;
                await caption(page, `AC-12/13 Covered map, wheel step ${i}/12, zoom ${wanted}`);
                if (i) {
                    await page.mouse.wheel(0, i <= 6 ? -120 : 120);
                    await page.waitForFunction(z => window.__ra2debug.worldScene.cameraZoom.getZoom() === z, wanted);
                    await page.waitForTimeout(250);
                }
                const tiles = await ground(1);
                const pixels = await probe(page, { op: 'pixels', threshold: 0 });
                expect(pixels.zoom === wanted && tiles.inside > 0 && !tiles.explored && !pixels.nonBlack,
                    'AC-12/13 exact wheel zoom and black shroud', { wanted, tiles, pixels });
            }
            // Below 1 the shrink is strongest: the clean zoom is a larger share of the wanted one.
            const minZoom = await page.evaluate(() => window.__ra2debug.worldScene.cameraZoom.minZoom);
            const outer = [0.9, 0.8, 0.7, minZoom].filter(z => z >= minZoom && z < 1);
            log(`  covered map below 1: ${outer.join(', ') || 'none, the map fits at 1'}`);
            for (const wanted of outer) {
                await caption(page, `AC-13 Covered map, zoom ${wanted.toFixed(3)}`);
                await setZoom(page, wanted);
                await page.waitForTimeout(250);
                const pixels = await probe(page, { op: 'pixels', threshold: 0 });
                expect(Math.abs(pixels.zoom - wanted) < 1e-6 && !pixels.nonBlack, 'AC-13 black shroud below 1', { wanted, pixels });
            }
        } finally {
            await page.evaluate(() => {
                const d = window.__ra2debug;
                const shroud = d.game.mapShroudTrait.getPlayerShroud(d.localPlayer);
                shroud.tiles.set(window.__exactZoomTest.tiles);
                shroud.fullyRevealed = window.__exactZoomTest.revealed;
                // `full` redraws from the tiles; reset() sends `cover`, which paints them all black.
                shroud.invalidateFull();
                shroud.update();
            });
            await setZoom(page, 1);
            await panTo(page, centre);
            await page.waitForTimeout(600);
            const lit = await ground(0);
            expect(lit.explored > 0, 'Explored ground restored', lit);
        }
        for (const zoom of [1, 1.3]) {
            await setZoom(page, zoom);
            // The map edge clamps the pan by the zoom, so go back to the cast at each one.
            await panTo(page, centre);
            await page.waitForTimeout(400);
            const cast = await castInRect(page);
            expect(cast.length === 4 && cast.every(c => c.inside), 'Cast in view', cast);
            await caption(page, `AC-14 One device pixel of pan on each axis at ${zoom}`);
            for (const axis of ['x', 'y']) {
                const shift = await probe(page, { op: 'shift', axis, quantTolerance: 1,
                    hide: ['map_surface_shadow', 'bridge_deck_shadow'] });
                expect(!shift.error && Math.abs(shift.direction) === 1 && shift.best.mismatched < shift.otherDirection
                    && shift.best.mismatched <= Math.round(shift.rect.width * shift.rect.height / 1000)
                    && (shift.best.rows[0]?.count ?? 0) <= 8, 'AC-14 rigid shift', shift);
            }
            await caption(page, `AC-15 Tile marker and pointer at ${zoom}`);
            const result = await page.evaluate(measure, 'mark');
            expect(result.hit && result.error <= 1, 'AC-15 centroid and pointer agree', { error: result.error, hit: result.hit });
            await writeFile(join(dir, `${dsf}-${zoom}.png`), Buffer.from(result.png, 'base64'));
            // The same place as Scaled drew it before SPEC-PX-27: the zoom on the device grid, no filter.
            await writeFile(join(dir, `${dsf}-${zoom}-grid.png`), Buffer.from(result.grid, 'base64'));
            await checkFilter(page, zoom);
            if (zoom === 1) {
                await caption(page, 'AC-20 GPU time for 24 pairs of direct and filtered draws');
                const cost = await page.evaluate(measure, 'cost');
                log(JSON.stringify(cost));
                await writeFile(join(dir, `${dsf}-cost.json`), JSON.stringify(cost, null, 2));
                if (cost.unavailable) log('AC-20 was not measured: GPU timer unavailable');
                else expect(cost.over <= 0.15 * cost.direct, 'AC-20 median GPU overhead at most 15%', cost);
                await caption(page, 'AC-16 Ion blast wave over the tanks');
                const wave = await page.evaluate(measure, 'wave');
                expect(wave.changed > 0 && wave.error === 0, 'AC-16 visible wave without GL errors', wave);
            }
        }
        await caption(page, 'AC-19 Lose and restore the WebGL context');
        const restored = await page.evaluate(measure, 'restore');
        expect(restored.lit && restored.over <= restored.bytes / 2000 && restored.worst <= 32,
            'AC-19 first restored frame matches within MSAA noise', restored);
        await revealMap(page);
        // The third texel of a footprint weighs most at the smallest zoom, so the lit map goes there too.
        await checkFilter(page, await setZoom(page, 0));
        await setZoom(page, 1);
        await panTo(page, centre);
        await caption(page, 'AC-12/14 Scaled: scroll and wheel over open ground');
        const travel = await page.evaluate(async () => {
            const { cameraPan } = window.__ra2debug.worldScene;
            const from = cameraPan.getPan();
            // The cast can stand at a map edge, so scroll to the side that has room.
            const room = (dx, dy) => {
                cameraPan.setPan({ x: from.x + dx, y: from.y + dy });
                const at = cameraPan.getPan();
                return Math.abs(at.x - from.x) + Math.abs(at.y - from.y);
            };
            const sx = room(900, 0) >= room(-900, 0) ? 1 : -1;
            const sy = room(0, 450) >= room(0, -450) ? 1 : -1;
            const far = room(900 * sx, 450 * sy);
            const start = performance.now();
            for (let t = 0; t < 6000; t = performance.now() - start) {
                const way = 900 * Math.sin(Math.PI * t / 6000);
                cameraPan.setPan({ x: from.x + sx * way, y: from.y + sy * way / 2 });
                await new Promise(requestAnimationFrame);
            }
            cameraPan.setPan(from);
            return far;
        });
        expect(travel > 500, 'The closing scroll moves the map', { travel });
        await page.mouse.move(pointer.x, pointer.y);
        for (let i = 1; i <= 12; i++) {
            const wanted = (i <= 6 ? 10 + i : 22 - i) / 10;
            await page.mouse.wheel(0, i <= 6 ? -120 : 120);
            await page.waitForFunction(z => window.__ra2debug.worldScene.cameraZoom.getZoom() === z, wanted);
            await page.waitForTimeout(350);
        }
        const end = await probe(page, { op: 'state' });
        log(`Speed 6, ${end.tick - original.tick} ticks (simulation paused), ${(Date.now() - start) / 1000}s`);
    } finally {
        await page.evaluate(mode => { window.__ra2debug.generalOptions.graphics.pixelScale.value = mode; }, original.pixelScaleMode);
        await setUiScale(page, original.uiScale);
        await page.evaluate(() => {
            const d = window.__ra2debug;
            const w = d.worldScene;
            const saved = window.__exactZoomTest;
            w.update = saved.update;
            d.gameScreen.gameTurnMgr.doGameTurn = saved.turn;
            w.cameraZoom.setZoom(saved.requested);
            w.cameraPan.setPan(saved.pan);
            delete window.__exactZoomTest;
        });
    }
}

async function measure(op) {
    const { worldProbe } = await import('/e2e/lib/world-probe.mjs');
    const THREE = window.THREE;
    const { Coords } = await import('/src/game/Coords.ts');
    const { IonBlastFx } = await import('/src/engine/renderable/fx/IonBlastFx.ts');
    const d = window.__ra2debug;
    function png(bytes, rect, { x, y, width, height }) {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d', { alpha: false });
        const image = ctx.createImageData(width, height);
        for (let row = 0; row < height; row++) {
            const start = ((y + height - 1 - row) * rect.width + x) * 4;
            image.data.set(bytes.subarray(start, start + width * 4), row * width * 4);
        }
        ctx.putImageData(image, 0, 0);
        return canvas.toDataURL().split(',')[1];
    }


    return worldProbe({}, async ({ worldScene: w, scene, camera, three, gl, rect, ratio, zoom, renderRect }) => {
        if (op === 'filter') {
            const { cleanZoom, phase } = await import('/src/engine/gfx/ExactZoomPass.ts');
            const { areaWeights } = await import('/e2e/lib/areaWeights.ts');
            const clean = cleanZoom(zoom, ratio);
            const scale = clean / zoom;
            if (scale <= 1 + 1e-6) return { direct: true };
            const canvas = renderRect();
            const target = d.renderer.exactPass.target;
            const { width, height } = target;
            const source = new Uint8Array(width * height * 4);
            three.readRenderTargetPixels(target, 0, 0, width, height, source);
            const xs = areaWeights(width, rect.width, scale, phase(w.drawnPan.x, clean, ratio, rect.width));
            const ys = areaWeights(height, rect.height, scale, -phase(w.drawnPan.y, clean, ratio, rect.height));
            let max = 0, count = 0;
            for (let y = 0; y < ys.length; y += 4) for (let x = 0; x < xs.length; x += 4) {
                for (let c = 0; c < 3; c++) {
                    let sum = 0;
                    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
                        const weight = xs[x + i + 1] * ys[y + j + 1];
                        if (weight) sum += weight * source[4 * ((ys[y] + j) * width + xs[x] + i) + c];
                    }
                    const diff = Math.abs(canvas[y * rect.width + x + c] - Math.round(sum));
                    if (diff) count++;
                    max = Math.max(max, diff);
                }
            }
            // The driver may round the requested count up, so read the allocated one.
            const buffer = three.properties.get(target).__webglColorRenderbuffer?.[0];
            gl.bindRenderbuffer(gl.RENDERBUFFER, buffer ?? null);
            const samples = buffer ? gl.getRenderbufferParameter(gl.RENDERBUFFER, gl.RENDERBUFFER_SAMPLES) : 0;
            gl.bindRenderbuffer(gl.RENDERBUFFER, null);
            return { scale, max, count, samples, canvasSamples: gl.getParameter(gl.SAMPLES) };
        }
        if (op === 'cost') {
            const info = gl.getExtension('WEBGL_debug_renderer_info');
            const gpu = gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
            const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
            if (!ext) return { gpu, unavailable: true };
            const Renderer = d.renderer.constructor;
            const exact = Renderer.exactZoom;
            const pan = w.cameraPan.getPan();
            async function time(filtered) {
                Renderer.exactZoom = filtered;
                w.updateCamera(pan, filtered ? zoom : Math.round(zoom * ratio * 15) / (ratio * 15));
                renderRect(false);
                const query = gl.createQuery();
                try {
                    gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
                    try {
                        for (let i = 0; i < 4; i++) renderRect(false);
                    } finally {
                        gl.endQuery(ext.TIME_ELAPSED_EXT);
                    }
                    gl.flush();
                    for (let i = 0; i < 500; i++) {
                        await new Promise(resolve => setTimeout(resolve, 2));
                        if (gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) {
                            return gl.getQueryParameter(query, gl.QUERY_RESULT) / 4e6;
                        }
                    }
                    throw Error('AC-20 GPU timer timed out');
                } finally {
                    gl.deleteQuery(query);
                }
            }
            function median(values) {
                values.sort((a, b) => a - b);
                const mid = values.length / 2;
                return (values[mid - 1] + values[mid]) / 2;
            }
            try {
                const direct = [], filtered = [], diff = [];
                for (let round = -2; diff.length < 24; round++) {
                    if (round >= 48) throw Error('AC-20 too many disjoint GPU rounds');
                    const first = round % 2 === 0;
                    const a = await time(first);
                    const b = await time(!first);
                    if (gl.getParameter(ext.GPU_DISJOINT_EXT) || round < 0) continue;
                    direct.push(first ? b : a);
                    filtered.push(first ? a : b);
                    diff.push(first ? a - b : b - a);
                }
                const over = median(diff);
                return { gpu, direct: median(direct), filtered: median(filtered), over,
                    q1: median(diff.slice(0, 12)), q3: median(diff.slice(12)) };
            } finally {
                Renderer.exactZoom = exact;
                w.updateCamera(pan, zoom);
            }
        }
        const before = renderRect();
        if (op === 'restore') {
            const ext = gl.getExtension('WEBGL_lose_context');
            if (!ext) throw Error('WEBGL_lose_context unavailable');
            const canvas = gl.canvas;
            const update = w.update;
            w.update = () => {};
            try {
                const after = await new Promise((resolve, reject) => {
                    const lost = () => setTimeout(() => ext.restoreContext(), 100);
                    const restored = () => {
                        try { resolve(worldProbe({}, ctx => ctx.renderRect())); }
                        catch (error) { reject(error); }
                    };
                    canvas.addEventListener('webglcontextlost', lost, { once: true });
                    canvas.addEventListener('webglcontextrestored', restored, { once: true });
                    ext.loseContext();
                });
                let over = 0, worst = 0;
                before.forEach((v, i) => {
                    const delta = Math.abs(v - after[i]);
                    if (delta > 1) over++;
                    worst = Math.max(worst, delta);
                });
                return { over, worst, bytes: after.length, lit: after.some((v, i) => i % 4 !== 3 && v) };
            } finally {
                w.update = update;
            }
        }
        const tile = window.__e2eCast.anchorTank.tile;
        const centre = Coords.tile3dToWorld(tile.rx + .5, tile.ry + .5, tile.z);
        if (op === 'wave') {
            const clock = { currentTick: d.game.currentTick };
            const wave = new IonBlastFx(clock, centre);
            const mesh = wave.get3DObject();
            scene.add(mesh);
            try {
                clock.currentTick += 12;
                wave.update();
                mesh.visible = false;
                const off = renderRect();
                mesh.visible = true;
                const on = renderRect();
                let changed = 0;
                on.forEach((v, i) => { if (Math.abs(v - off[i]) > 1) changed++; });
                return { changed, error: gl.getError() };
            } finally {
                scene.remove(mesh);
                wave.dispose();
            }
        }
        const mark = new THREE.Mesh(new THREE.PlaneGeometry(96, 96),
            new THREE.MeshBasicMaterial({ color: 0xff00ff, transparent: true, depthTest: false, depthWrite: false }));
        mark.position.copy(centre);
        mark.quaternion.copy(camera.quaternion);
        mark.renderOrder = 1e9;
        scene.add(mark);
        try {
            const bytes = renderRect();
            let x = 0, y = 0, weight = 0;
            for (let i = 0; i < bytes.length; i += 4) {
                if (bytes[i] === before[i] && bytes[i+1] === before[i+1] && bytes[i+2] === before[i+2]) continue;
                const intensity = Math.max(0, Math.min(bytes[i], bytes[i+2]) - bytes[i+1]);
                x += (i / 4 % rect.width + .5) * intensity;
                y += (rect.height - Math.floor(i / 4 / rect.width) - .5) * intensity;
                weight += intensity;
            }
            if (!weight) throw Error('Missing tile marker');
            const point = { x: w.viewport.x + x / weight / ratio, y: w.viewport.y + y / weight / ratio };
            const helper = d.worldInteraction.entityIntersectHelper.mapTileIntersectHelper;
            const wanted = helper.getTileCenterScreenPoint(tile, 0);
            const hit = helper.getTileAtScreenPoint(point, 0);
            scene.remove(mark);
            const Renderer = d.renderer.constructor;
            const exact = Renderer.exactZoom;
            const pan = w.cameraPan.getPan();
            let grid;
            try {
                Renderer.exactZoom = false;
                w.updateCamera(pan, Math.round(zoom * ratio * 15) / (ratio * 15));
                grid = png(renderRect(), rect, { ...rect, x: 0, y: 0 });
            } finally {
                Renderer.exactZoom = exact;
                w.updateCamera(pan, zoom);
            }
            return { grid, error: ratio * Math.hypot(point.x - wanted.x, point.y - wanted.y),
                hit: hit?.rx === tile.rx && hit?.ry === tile.ry,
                png: png(before, rect, { ...rect, x: 0, y: 0 }) };
        } finally {
            scene.remove(mark);
            mark.geometry.dispose();
            mark.material.dispose();
        }
    });
}
