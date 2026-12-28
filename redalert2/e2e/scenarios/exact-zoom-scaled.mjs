// Run once per E2E_DSF (1.25 and 1.5), E2E_GAME_SPEED=6.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Coords } from '../../src/game/Coords.ts';
import { ObjectType, spawnCast, revealCast, revealMap, frameCast, markAction, caption, panTo } from '../lib/game.mjs';
import { setUiScale } from '../lib/layout.mjs';
import { probe, castInRect, coverMap, setZoom, canvasCentre, configureGrid } from '../lib/scroll-grid.mjs';

export const description = 'Scaled wheel, shroud, pan, pointer, wave and context restore (AC-11..19)';
export const frame = false;
export const shell = false;

export async function run({ page, config, expect, log }) {
    const dsf = await page.evaluate(() => devicePixelRatio);
    if (![1.25, 1.5].includes(dsf) || dsf !== Number(config.dsf) || config.gameSpeed !== 6) {
        throw new Error(`Expected E2E_DSF=1.25 or 1.5 and speed 6, got ${dsf} and ${config.gameSpeed}`);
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
            if (zoom === 1) {
                await caption(page, 'AC-11 Frame time over 200 synchronized draws per path, taking turns');
                const cost = await page.evaluate(measure, 'cost');
                log(JSON.stringify(cost));
                await writeFile(join(dir, `${dsf}-cost.json`), JSON.stringify(cost, null, 2));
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
        await setZoom(page, 1);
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


    return worldProbe({}, async ({ worldScene: w, scene, camera, gl, rect, ratio, zoom, renderRect }) => {
        if (op === 'cost') {
            const Renderer = d.renderer.constructor;
            const exact = Renderer.exactZoom;
            const pan = w.cameraPan.getPan();
            // A long series slows down by itself: the same direct draw took 6.9 ms first and 17.4 ms
            // after one more series (2026-12-28). So the two ways take turns, after a warm-up.
            function time(filtered) {
                Renderer.exactZoom = filtered;
                w.updateCamera(pan, filtered ? zoom : Math.round(zoom * ratio * 15) / (ratio * 15));
                renderRect(false);
                gl.finish();
                const start = performance.now();
                for (let i = 0; i < 10; i++) {
                    renderRect(false);
                    gl.finish();
                }
                return (performance.now() - start) / 10;
            }
            function turns() {
                for (let i = 0; i < 12; i++) time(i % 2 === 0);
                const sum = { grid: 0, exact: 0 };
                for (let i = 0; i < 20; i++) {
                    const first = i % 2 === 0;
                    for (const filtered of [first, !first]) sum[filtered ? 'exact' : 'grid'] += time(filtered) / 20;
                }
                return sum;
            }
            try {
                const info = gl.getExtension('WEBGL_debug_renderer_info');
                return { gpu: info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL), frames: 200, meanMs: turns() };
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
