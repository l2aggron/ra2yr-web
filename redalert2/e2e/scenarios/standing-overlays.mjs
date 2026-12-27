import path from 'node:path';
import { ObjectType, spawnCast, spawnOverlays, frameCast, revealCast, markAction, caption } from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';
import { TheaterType } from '../../src/engine/TheaterType.ts';

export const description = 'Standing overlays hide the GI behind them and leave the GI in front visible';

const rockPrefix = async page => {
    const theater = await page.evaluate(() => window.__ra2debug.game.map.getTheaterType());
    return theater === TheaterType.Snow ? 'SROCK' : 'TROCK';
};

export async function run({ page, config, expect, table, log }) {
    const speed = await gameSpeedState(page);
    expect(config.gameSpeed === 6 && speed.speed === 4, 'Game speed 6 runs at 60 ticks per second', speed);
    // The tallest art of each kind reaches the GI on the cell behind. FENCE01 and others are a filled
    // "replace fence" placeholder in the stock files, so a solid rectangle is no candidate.
    const [fence, rock] = await page.evaluate(({ groups, overlay }) => {
        const { standingOverlayLayer: { art, imageFinder } } = window.__ra2debug.mapRenderable;
        return groups.map(({ prefix, count }) => {
            const found = [];
            for (let n = 1; n <= count; n++) {
                const name = prefix + String(n).padStart(2, '0');
                try {
                    const shp = imageFinder.findByObjectArt(art.getObject(name, overlay));
                    const { y, width, height, imageData } = shp.getImage(0);
                    const filled = imageData.reduce((sum, index) => sum + (index ? 1 : 0), 0) / (width * height);
                    if (width * height && filled < 0.95) found.push({ name, height, filled, top: shp.height / 2 - y });
                } catch (error) {
                    // This theatre has no file for the overlay: not a candidate.
                    console.log('no art for ' + name + ': ' + error.message);
                }
            }
            found.sort((a, b) => b.top - a.top || a.name.localeCompare(b.name));
            if (!found.length) throw new Error('No real art for ' + prefix);
            return found[0];
        });
    }, { groups: [{ prefix: 'FENCE', count: 22 }, { prefix: await rockPrefix(page), count: 5 }], overlay: ObjectType.Overlay });
    log('AC-6 fence and rock by height: ' + JSON.stringify([fence, rock]));
    const names = ['GAWALL', fence.name, rock.name, 'CRATE'];
    const join = [1, 0];
    const layout = ([dx, dy]) => {
        const offsets = names.map((_, i) => [dx * i, dy * i]);
        const [ox, oy] = [dx * names.length, dy * names.length];
        return {
            offsets,
            ore: [[0, 0], [-1, 0], [0, 1], [1, 0], [0, -1]].map(([x, y]) => [ox + x, oy + y]),
            behind: offsets.map(([x, y]) => [x - 1, y]),
            front: offsets.map(([x, y]) => [x + 1, y + 1]),
            // On the next cell, close to the edge he shares with the overlay: the tight case of "in front".
            near: offsets.map(([x, y]) => [x, y + 1]),
        };
    };
    // Across the screen first, then along either map axis.
    const layouts = [[3, -3], [3, 0], [0, 3]].map(layout);
    const found = await page.evaluate(options => {
        const { game, localPlayer } = window.__ra2debug;
        const { map } = game;
        const base = localPlayer.getOwnedObjects().find(o => o.isUnit?.() && o.isSpawned).tile;
        const distance = t => (t.rx - base.rx) ** 2 + (t.ry - base.ry) ** 2;
        const tiles = [...map.tiles.getAll()].sort((a, b) => distance(a) - distance(b) || a.rx - b.rx || a.ry - b.ry);
        const dry = [0, 1, 4]; // LandType Clear, Road, Rough
        for (const [index, cells] of options.entries()) {
            const start = tiles.find(t => cells.every(([x, y]) => {
                const tile = map.tiles.getByMapCoords(t.rx + x, t.ry + y);
                return tile && map.mapBounds.isWithinBounds(tile) && !tile.rampType && dry.includes(tile.landType) &&
                    tile.z === t.z && !map.tileOccupation.getObjectsOnTile(tile).length;
            }));
            if (start) return { index, anchor: { rx: start.rx, ry: start.ry } };
        }
        throw new Error('No clear level row for the overlays');
    }, layouts.map(l => [...l.offsets, ...l.ore, ...l.behind, ...l.front, ...l.near, join]));
    const { anchor } = found;
    const { offsets, ore, behind, front, near } = layouts[found.index];
    const cell = ([x, y]) => ({ rx: anchor.rx + x, ry: anchor.ry + y });
    const extraTiles = [...offsets, ...ore, join].map(cell);
    for (const [i, name] of names.entries()) {
        const [count] = await spawnOverlays(page, name, [cell(offsets[i])]);
        expect(count === 1, 'AC-4 AC-6 Place ' + name, count);
    }
    const patch = await spawnOverlays(page, 'TIB01', ore.map(cell));
    expect(patch.every(n => n === 1), 'AC-9 Place the ore patch', patch);
    const gi = coords => ['E1', ObjectType.Infantry, ...coords];
    await spawnCast(page, { behind: behind.map(gi), front: front.map(gi), near: near.map(gi), miner: gi(ore[0]) },
        { anchor, freeze: ['behind', 'front', 'near', 'miner'] });
    await page.evaluate(patchCells => {
        const cast = window.__e2eCast;
        // Place the rear GI near the shared corner inside his own 256-lepton cell.
        // The short crate must overlap his boots. No GI enters the crate cell.
        for (const unit of cast.behind) unit.position.setTileOffset({ x: 252, y: 64 });
        for (const unit of cast.front) unit.position.setTileOffset({ x: 32, y: 32 });
        for (const unit of cast.near) unit.position.setTileOffset({ x: 192, y: 4 });
        for (const { rx, ry } of patchCells) {
            const tile = cast.game.map.tiles.getByMapCoords(rx, ry);
            cast.game.map.getGroundObjectsOnTile(tile).find(o => o.name === 'TIB01').value = 10;
        }
        window.__ra2debug.unitSelection.deselectAll();
    }, ore.map(cell));
    const revealed = await revealCast(page, null, { extraTiles });
    const framed = await frameCast(page, null, { extraTiles, maxZoom: 2 });
    expect(revealed.clear && framed.visible && !framed.shrouded.length,
        'AC-4 AC-5 AC-6 AC-9 All thirteen GIs and all overlays are visible', { revealed, framed });
    await markAction(page, { caption: 'AC-4 AC-5 AC-6: Wall, fence, rock and crate cover the rear GI only.\nAC-9: Ore stays under the GI on the right.' });
    await page.screenshot({ path: path.join(config.outDir, 'standing-overlays.png') });

    const rows = await page.evaluate(labels => new Promise((resolve, reject) => {
        const debug = window.__ra2debug;
        const world = debug.worldScene;
        const { scene, camera } = world;
        const cast = window.__e2eCast;
        const before = scene.onBeforeRender;
        scene.onBeforeRender = function (renderer, ...args) {
            scene.onBeforeRender = before;
            const saved = new Map();
            const show = (obj, visible) => {
                if (!saved.has(obj)) saved.set(obj, obj.visible);
                obj.visible = visible;
            };
            try {
                const gl = renderer.getContext();
                const glSamples = gl.getParameter(gl.SAMPLES) > 1;
                const [vx, vy, width, height] = gl.getParameter(gl.VIEWPORT);
                const layer = scene.getObjectByName('map_standing_overlay_layer');
                const flat = scene.getObjectByName('map_overlay_layer');
                // A shadow darkening the ground is not a colour sprite covering a GI.
                for (const batch of [layer, flat]) {
                    for (const child of batch.children) if (child.name.endsWith('_shadow')) show(child, false);
                }
                const groups = [cast.behind, cast.front, cast.near, [cast.miner]];
                const body = unit => debug.renderableManager.getRenderableByGameObject(unit).shpRenderable.getShapeMesh();
                const rows = [];
                for (const [g, units] of groups.entries()) {
                    // Isolate each row so the front GI cannot mask the rear GI.
                    const active = g === 3 ? flat : layer;
                    show(layer, true);
                    show(flat, true);
                    for (const group of groups) for (const unit of group) show(body(unit), false);
                    const points = units.map(u => {
                        const p = u.position.worldPosition.clone().project(camera);
                        return [(1 + p.x) * width / 2, (1 + p.y) * height / 2];
                    });
                    const read = (withUnits, withOverlays) => {
                        show(active, withOverlays);
                        for (const unit of units) show(body(unit), withUnits);
                        world.meshBatchManager?.updateMeshes(camera);
                        renderer.clearDepth();
                        renderer.render(scene, camera);
                        const bytes = new Uint8Array(width * height * 4);
                        gl.readPixels(vx, vy, width, height, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
                        return bytes;
                    };
                    const ground = read(false, false);
                    const solo = read(true, false);
                    const overlay = read(false, true);
                    const both = read(true, true);
                    const differs = (a, b, i) => a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2];
                    const mask = i => differs(solo, ground, i);
                    for (const [k, [cx, cy]] of points.entries()) {
                        const radius = width * 256 * Math.SQRT2 * camera.zoom / (camera.right - camera.left) * 1.5;
                        let pixels = 0, overlap = 0, lost = 0, edge = 0, replaced = 0, kept = 0;
                        for (let y = Math.max(1, Math.floor(cy - radius)); y < Math.min(height - 1, cy + radius); y++) {
                            for (let x = Math.max(1, Math.floor(cx - radius)); x < Math.min(width - 1, cx + radius); x++) {
                                const i = 4 * (x + y * width);
                                if (!mask(i)) continue;
                                pixels++;
                                if (!differs(overlay, ground, i)) continue;
                                overlap++;
                                if (!differs(both, solo, i)) {
                                    // The GI shows through where the overlay has a pixel of its own.
                                    if (differs(overlay, solo, i)) kept++;
                                    continue;
                                }
                                if (!differs(both, overlay, i)) replaced++;
                                // A fully replaced pixel counts even on the contour. Only a
                                // partially covered boundary sample can be antialiasing.
                                if (glSamples && differs(both, overlay, i) &&
                                    [4, -4, 4 * width, -4 * width].some(d => !mask(i + d))) edge++;
                                else lost++;
                            }
                        }
                        rows.push({ name: g === 3 ? 'TIB01' : labels[k], side: ['behind', 'front', 'near', 'on'][g],
                            pixels, overlap, lost, edge, replaced, kept });
                    }
                }
                resolve(rows);
            } catch (error) {
                reject(error);
            } finally {
                for (const [obj, visible] of saved) obj.visible = visible;
                world.meshBatchManager?.updateMeshes(camera);
                renderer.clearDepth();
                before.call(this, renderer, ...args);
            }
        };
    }), names);
    table('GI pixels covered by the overlay', rows, ['name', 'side', 'pixels', 'overlap', 'lost', 'edge', 'replaced', 'kept']);
    for (const row of rows) {
        const rear = row.side === 'behind';
        const ac = row.name === 'TIB01' ? 'AC-9' : row.name !== 'GAWALL' ? 'AC-6' : rear ? 'AC-4' : 'AC-5';
        expect(row.pixels > 0 && row.overlap > 0 && (rear ? row.replaced > 0 && row.kept === 0 : row.lost === 0),
            ac + ' ' + row.name + ' ' + row.side + ' GI pixel loss', row);
    }

    await caption(page, 'AC-7: Watch the wall take damage, join its neighbour and disappear.');
    const frames = await page.evaluate(async ({ rx, ry }) => {
        const { game, renderableManager } = window.__ra2debug;
        const tile = game.map.tiles.getByMapCoords(rx, ry);
        const wall = game.map.getGroundObjectsOnTile(tile).find(o => o.name === 'GAWALL');
        const layer = renderableManager.getRenderableByGameObject(wall).mapOverlayLayer;
        const frame = () => layer.batchShpSpecsByObject.get(wall).main.frameNo;
        const hold = async () => {
            const end = game.currentTick + 45;
            while (game.currentTick < end) await new Promise(requestAnimationFrame);
        };
        const initial = frame();
        wall.healthTrait.health = 30;
        await hold();
        const damaged = frame();
        const neighbour = game.createObject(4, 'GAWALL');
        neighbour.overlayId = wall.overlayId;
        neighbour.value = 0;
        game.spawnObject(neighbour, game.map.tiles.getByMapCoords(rx + 1, ry));
        // Map overlays normally arrive with the connection bits already set.
        neighbour.wallTrait.connectWall(neighbour, game.map);
        await hold();
        const joined = frame();
        game.unspawnObject(wall);
        await hold();
        return { initial, damaged, joined, removed: !layer.hasObject(wall) };
    }, anchor);
    expect(frames.damaged === frames.initial + 16 && frames.joined === frames.damaged + 2 && frames.removed,
        'AC-7 The standing batch updates both wall frames and drops the removed wall', frames);
}
