import { toSkirmish } from '../lib/browser.mjs';
import {
    ObjectType, OrderType, spawnCast, orderUnitsAtTile, revealCast, frameCast, markAction, caption,
} from '../lib/game.mjs';
import { Coords } from '../../src/game/Coords.ts';
import { ZoneType } from '../../src/game/gameobject/unit/ZoneType.ts';

export const description = 'AC-6 Siege Chopper casts one shadow on level ground, a cliff top and a high bridge';
export const boot = 'menu';
export const consoleFilter = /error|uncaught/i;

const route = page => page.evaluate(() => {
    const { map } = window.__ra2debug.game;
    const tiles = [...map.tiles.getAll()];
    const at = (t, x, y) => map.tiles.getByMapCoords(t.rx + x, t.ry + y);
    const distance = (a, b) => Math.max(Math.abs(a.rx - b.rx), Math.abs(a.ry - b.ry));
    const deck = t => t && map.tileOccupation.getBridgeOnTile(t)?.isHighBridge?.() && t.onBridgeLandType !== undefined;
    const clear = t => t && !t.rampType && [0, 1, 4, 6].includes(t.landType)
        && !map.tileOccupation.getObjectsOnTile(t).length;
    const neighbours = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const spans = tiles.filter(t => deck(t) && neighbours.every(([x, y]) => deck(at(t, x, y))));
    const middle = {
        rx: tiles.reduce((n, t) => n + t.rx, 0) / tiles.length,
        ry: tiles.reduce((n, t) => n + t.ry, 0) / tiles.length,
    };
    spans.sort((a, b) => distance(a, middle) - distance(b, middle));
    const land = tiles.filter(clear);
    for (const bridge of spans) {
        const near = land.filter(t => distance(t, bridge) <= 14)
            .sort((a, b) => distance(a, bridge) - distance(b, bridge));
        const cliff = near.find(t => neighbours.some(([x, y]) => {
            const lower = at(t, 3 * x, 3 * y);
            return lower && lower.z <= t.z - 2 && !lower.rampType;
        }));
        if (!cliff) continue;
        const flat = near.find(t => {
            if (distance(t, cliff) < 3) return false;
            for (let x = -2; x <= 2; x++) for (let y = -2; y <= 2; y++) {
                const cell = at(t, x, y);
                if (!clear(cell) || cell.z !== t.z) return false;
            }
            return true;
        });
        if (!flat) continue;
        const start = neighbours.map(([x, y]) => at(flat, 2 * x, 2 * y))
            .sort((a, b) => distance(a, bridge) - distance(b, bridge))[0];
        return [start, flat, cliff, bridge].map(({ rx, ry, z }) => ({ rx, ry, z }));
    }
    throw new Error('No open approach to a cliff and high bridge on Meat Grinder');
});

// Render twice in the same JS turn so no animation or simulation step enters the difference.
const measure = (page, bridge) => page.evaluate(([overBridge, level, tileSize]) => {
    const debug = window.__ra2debug;
    const { scene, camera, viewport: vp, meshBatchManager } = debug.worldScene;
    const three = debug.renderer.renderer;
    const gl = three.getContext();
    const unit = window.__e2eCast.chopper;
    const root = debug.renderableManager.getRenderableByGameObject(unit).get3DObject();
    const casters = [];
    root.traverseVisible(o => { if (o.isMesh && o.castShadow) casters.push(o); });
    const deck = debug.game.map.tileOccupation.getBridgeOnTile(unit.tile);
    if (!!deck?.isHighBridge?.() !== overBridge) throw new Error('Unexpected surface under the chopper');
    const ground = (unit.tile.z + (deck?.tileElevation ?? 0)) * level;
    const ratio = debug.renderer.pixelRatio ?? three.getPixelRatio();
    const width = Math.round(vp.width * ratio);
    const top = Math.round(vp.y * ratio);
    const height = Math.min(Math.round(vp.height * ratio), three.domElement.height - top);
    const left = Math.round(vp.x * ratio);
    const bottom = three.domElement.height - height - top;
    const project = p => {
        const v = p.project(camera);
        return { x: (v.x + 1) * width / 2, y: (v.y + 1) * height / 2 };
    };
    const p = root.getWorldPosition(camera.position.clone());
    const body = project(p.clone());
    p.y = ground;
    const centre = project(p.clone());
    p.x += tileSize;
    const next = project(p);
    const tile = Math.hypot(next.x - centre.x, next.y - centre.y);
    const radius = Math.ceil(3 * tile);
    const size = 2 * radius;
    const x0 = Math.round(centre.x) - radius;
    const y0 = Math.round(centre.y) - radius;
    if (x0 < 0 || y0 < 0 || x0 + size > width || y0 + size > height || body.y + tile > height)
        throw new Error('The chopper or the shadow measurement region is outside the frame');
    const rebuild = () => {
        scene.updateMatrixWorld(false);
        meshBatchManager?.updateMeshes(camera);
    };
    const render = enabled => {
        for (const mesh of casters) mesh.castShadow = enabled;
        rebuild();
        three.setViewport(left / ratio, bottom / ratio, width / ratio, height / ratio);
        three.setScissor(left / ratio, bottom / ratio, width / ratio, height / ratio);
        three.setScissorTest(true);
        three.clear();
        three.render(scene, camera);
        const pixels = new Uint8Array(size * size * 4);
        gl.readPixels(left + x0, bottom + y0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return pixels;
    };
    let on, off;
    try {
        on = render(true);
        off = render(false);
    } finally {
        for (const mesh of casters) mesh.castShadow = true;
        rebuild();
        three.setScissorTest(false);
        debug.renderer.render();
    }
    let dark = 0, under = 0, outside = 0, dx = 0, dy = 0;
    for (let i = 0; i < on.length; i += 4) {
        const r = off[i] - on[i], g = off[i + 1] - on[i + 1], b = off[i + 2] - on[i + 2];
        if (Math.min(r, g, b) < 0 || Math.max(r, g, b) < 8) continue;
        const x = (x0 + (i / 4) % size + 0.5 - centre.x) / tile;
        const y = (y0 + Math.floor(i / 4 / size) + 0.5 - centre.y) / tile;
        const distance = Math.hypot(x, y);
        dark++;
        dx += x;
        dy += y;
        // Allow the half-size hull and its directional projection around the vertical foot.
        if (distance <= 0.6) under++;
        if (distance > 1.5) outside++;
    }
    return { casters: casters.length, dark, under, outside, tile, centroid: Math.hypot(dx, dy) / dark };
}, [bridge, Coords.tileHeightToWorld(1), Coords.LEPTONS_PER_TILE]);

export async function run({ page, expect, config, log }) {
    const previous = await page.evaluate(() => {
        const old = localStorage.getItem('_r_lastMap');
        localStorage.setItem('_r_lastMap', 'grinder.map');
        return old;
    });
    try {
        const speed = await toSkirmish(page);
        expect(config.gameSpeed === 6 && speed.speed === 4, 'Speed 6', speed);
        const [start, ...targets] = await route(page);
        const { chopper } = await spawnCast(page, { chopper: ['SCHP', ObjectType.Vehicle, 0, 0] }, { anchor: start });
        const reveal = await revealCast(page, ['chopper'], { extraTiles: targets });
        expect(reveal.clear, 'The entire flight is out of the shroud', reveal);
        const frame = await frameCast(page, ['chopper'], { extraTiles: targets, padding: 0.48, maxZoom: 1.25 });
        expect(frame.visible && !frame.shrouded.length, 'The chopper and all three surfaces are in frame', frame);
        await markAction(page);
        for (const [i, place] of ['flat ground', 'cliff top', 'high bridge deck'].entries()) {
            const target = targets[i];
            await caption(page, 'AC-6 | Siege Chopper hovering over ' + place + '\nOne shadow directly below the hull');
            await orderUnitsAtTile(page, [chopper[0]], OrderType.Move, target);
            await page.waitForFunction(([t, air]) => {
                const u = window.__e2eCast.chopper;
                return u.zone === air && !u.isMoving && u.tile.rx === t.rx && u.tile.ry === t.ry && u.tileElevation > 3;
            }, [target, ZoneType.Air], { timeout: 20000 });
            await page.waitForTimeout(1000);
            const result = await measure(page, i === 2);
            log(place + ' ' + JSON.stringify({ target, ...result }));
            expect(result.casters === 1 && result.under >= 8 && result.centroid < 1 && result.outside === 0,
                'AC-6 one shadow directly below the chopper on ' + place, result);
            await page.waitForTimeout(800);
        }
    } finally {
        await page.evaluate(old => {
            if (old === null) localStorage.removeItem('_r_lastMap');
            else localStorage.setItem('_r_lastMap', old);
        }, previous);
    }
}
