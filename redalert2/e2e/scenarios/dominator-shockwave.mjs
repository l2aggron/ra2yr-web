import { ObjectType, spawnCast, spawnOverlays, frameCast, revealCast, markAction, caption } from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';
import { SuperWeaponType } from '../../src/game/type/SuperWeaponType.ts';
import { displacement, innerRadius, outerRadius } from '../../src/engine/renderable/fx/ionBlastWave.ts';

export const description = 'Dominator AC-4 AC-5 | Ground pixels shift down the source image while both Rhinos stay intact';

// The game is parked at the requested tick. Build the oracle outside the browser
// from the same device-pixel centres that gl_FragCoord addresses, bottom up.
async function measure(page, n) {
    const view = await page.evaluate(() => {
        const { renderer, worldScene, ionBlasts } = window.__ra2debug;
        const three = renderer.renderer, ratio = three.getPixelRatio();
        const v = worldScene.viewport, wave = ionBlasts()[0];
        const height = Math.round(v.height * ratio);
        return {
            x: Math.round(v.x * ratio), y: three.domElement.height - Math.round(v.y * ratio) - height,
            width: Math.round(v.width * ratio), height, ratio, scale: ratio * worldScene.camera.zoom,
            cx: (wave.x - v.x) * ratio, cy: height - (wave.y - v.y) * ratio,
        };
    });
    const { cx, cy, scale } = view;
    const half = Math.ceil(outerRadius(n) * scale) + 1;
    const left = Math.floor(cx) - half, bottom = Math.floor(cy) - half;
    const side = 2 * half + 1, mask = [];
    for (let y = bottom; y < bottom + side; y++) for (let x = left; x < left + side; x++) {
        const r = Math.hypot(x + 0.5 - cx, 2 * (y + 0.5 - cy)) / scale;
        mask.push(r < innerRadius(n) || r > outerRadius(n) ? -1 : displacement(r, n));
    }
    return page.evaluate(({ view, left, bottom, side, mask }) => {
        const debug = window.__ra2debug;
        const { game, worldScene, renderer, renderableManager } = debug;
        const { scene, camera, meshBatchManager } = worldScene;
        const three = renderer.renderer, gl = three.getContext();
        const { x, y, width, height, ratio, scale } = view;
        const wave = debug.ionBlasts()[0], mesh = wave.mesh;
        const read = () => {
            const pixels = new Uint8Array(width * height * 4);
            gl.readPixels(x, y, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
            return new Uint32Array(pixels.buffer);
        };
        const grab = () => {
            three.clear();
            three.setViewport(x / ratio, y / ratio, width / ratio, height / ratio);
            three.render(scene, camera);
            return read();
        };
        const before = mesh.onBeforeRender, after = mesh.onAfterRender;
        const shadows = three.shadowMap.autoUpdate;
        try {
            wave.visible = false;
            const hidden = grab();
            let input, output;
            mesh.onBeforeRender = (...args) => { input = read(); before.apply(mesh, args); };
            mesh.onAfterRender = () => { output = read(); };
            wave.visible = true;
            const shown = grab();
            if (!input || !output) throw new Error('No IonBlast draw in the world viewport');
            wave.visible = false;
            // Keep the ground shadow fixed so only the vehicle contributes to the silhouette.
            three.shadowMap.autoUpdate = false;
            const silhouettes = [], hits = [];
            // What stands above the blast plane: the building, and the wall in its batch layer.
            const standing = [renderableManager.getRenderableByGameObject(window.__e2eCast.building).get3DObject(),
                scene.getObjectByName('map_standing_overlay_layer')];
            const raised = standing.map(root => {
                try {
                    root.visible = false;
                    meshBatchManager.updateMeshes(camera);
                    return grab();
                } finally {
                    root.visible = true;
                    meshBatchManager.updateMeshes(camera);
                }
            });
            const held = [0, 0];
            let missed = 0;
            for (const tank of window.__e2eCast.tanks) {
                const root = renderableManager.getRenderableByGameObject(tank).get3DObject();
                let area = 0, changed = 0;
                try {
                    root.visible = false;
                    meshBatchManager.updateMeshes(camera);
                    const absent = grab();
                    for (let i = 0; i < hidden.length; i++) if (absent[i] !== hidden[i]) {
                        area++;
                        if (hidden[i] !== shown[i]) changed++;
                    }
                } finally {
                    root.visible = true;
                    meshBatchManager.updateMeshes(camera);
                }
                silhouettes.push(area);
                hits.push(changed);
            }
            let changed = 0, matched = 0, covered = 0, outside = 0, wrong = 0;
            for (let i = 0; i < hidden.length; i++) {
                const col = i % width, row = Math.floor(i / width);
                const u = col - left, v = row - bottom;
                const d = u >= 0 && v >= 0 && u < side && v < side ? mask[v * side + u] : -1;
                if (d > 0 && output[i] === input[i]) {
                    const from = col + width * Math.max(0, Math.floor(row + 0.5 - 2 * d * scale));
                    if (input[from] !== input[i]) {
                        const k = raised.findIndex(absent => absent[i] !== hidden[i]);
                        if (k < 0) missed++;
                        else held[k]++;
                    }
                }
                if (shown[i] === hidden[i] && input[i] === output[i]) continue;
                if (shown[i] !== hidden[i]) changed++;
                if (d < 0) { outside++; continue; }
                const source = col + width * Math.max(0, Math.floor(row + 0.5 - 2 * d * scale));
                // Require the actual pass to match exactly, even under a later sprite.
                if (!d || output[i] !== input[source]) { wrong++; continue; }
                if (shown[i] === hidden[i]) continue;
                if (shown[i] === hidden[source]) matched++;
                else if (hidden[source] !== input[source] || shown[i] !== output[i] || hidden[i] !== input[i]) covered++;
                else wrong++;
            }
            return { tick: game.currentTick, n: wave.n, scale, changed, matched, covered,
                share: matched / Math.max(1, changed), outside, wrong, missed, held, silhouettes, hits };
        } finally {
            mesh.onBeforeRender = before;
            mesh.onAfterRender = after;
            wave.visible = true;
            three.shadowMap.autoUpdate = shadows;
            renderer.render();
        }
    }, { view, left, bottom, side, mask });
}

export async function run({ page, config, expect, log }) {
    const speed = await gameSpeedState(page);
    expect(config.gameSpeed === 6 && speed.speed === 4, 'Speed 6 runs at 60 ticks per second', speed);
    const anchor = await page.evaluate(() => {
        const { game: { map }, localPlayer } = window.__ra2debug;
        const base = localPlayer.getOwnedObjects().find(o => o.isUnit?.() && o.isSpawned).tile;
        const dist = t => (t.rx - base.rx) ** 2 + (t.ry - base.ry) ** 2;
        const tiles = [...map.tiles.getAll()].sort((a, b) => dist(a) - dist(b) || a.rx - b.rx || a.ry - b.ry);
        outer: for (const t of tiles) {
            for (let x = -3; x <= 3; x++) for (let y = -3; y <= 3; y++) {
                const p = map.tiles.getByMapCoords(t.rx + x, t.ry + y);
                if (!p || !map.mapBounds.isWithinBounds(p) || p.rampType || ![0, 1, 4].includes(p.landType)
                    || p.z !== t.z || map.tileOccupation.getObjectsOnTile(p).length) continue outer;
            }
            return { rx: t.rx, ry: t.ry };
        }
        throw new Error('No clear level patch for the shockwave');
    });
    // DominatorWH has zero Verses against both tanks. Keep them off the building footprint.
    await spawnCast(page, {
        building: ['NAPSYA', ObjectType.Building, -2, -2],
        tanks: [['HTNK', ObjectType.Vehicle, 1, 0], ['HTNK', ObjectType.Vehicle, 0, 1]],
    }, { anchor, freeze: ['tanks'] });
    const wall = { rx: anchor.rx, ry: anchor.ry - 1 };
    const [placed] = await spawnOverlays(page, 'GAWALL', [wall]);
    expect(placed === 1, 'AC-5 Wall beside the blast');
    const extraTiles = [anchor, wall];
    expect((await revealCast(page, null, { extraTiles })).clear, 'AC-4 Clear ground');
    expect((await frameCast(page, null, { extraTiles })).visible, 'AC-5 Both tanks in view');
    await markAction(page, { caption: 'AC-4 AC-5 | Watch the ground between the wall and the two stationary Rhinos' });
    await page.evaluate(([type, tile]) => {
        const d = window.__ra2debug, game = d.game, cast = window.__e2eCast;
        d.localPlayer.superWeaponsTrait.add(game.createSuperWeapon('PsychicDominatorSpecial', d.localPlayer, true));
        const update = game.update;
        cast.stopAt = 4;
        game.update = function (...args) {
            if (d.ionBlasts()[0]?.n === cast.stopAt) return;
            return update.apply(this, args);
        };
        cast.restore = () => { game.update = update; };
        d.actionsApi.activateSuperWeapon(type, tile);
    }, [SuperWeaponType.PsychicDominator, anchor]);
    const rows = [];
    try {
        for (const n of [4, 8, 12]) {
            await page.evaluate(k => { window.__e2eCast.stopAt = k; }, n);
            await page.waitForFunction(k => {
                const wave = window.__ra2debug.ionBlasts()[0];
                return wave?.n === k && wave.visible && wave.mesh.parent;
            }, n, { timeout: 10000 });
            const row = await measure(page, n);
            log(JSON.stringify(row));
            expect(row.n === n && row.changed > 20 && row.matched > 0 && !row.outside && !row.wrong
                && row.matched + row.covered === row.changed,
                'AC-4 Over 20 pixels shift by 2d rows. Only later draws at source or destination count as covered', row);
            expect(row.silhouettes.every(area => area > 0) && row.hits.every(count => count === 0),
                'AC-5 Neither tank silhouette changes', row);
            expect(row.missed === 0, 'AC-4 Every ground pixel of the ring moves', row);
            rows.push(row);
            await caption(page, `AC-4 AC-5 | Tick ${row.tick} | n = ${n} | ${row.changed} pixels shifted`);
        }
    } finally {
        await page.evaluate(() => window.__e2eCast.restore());
    }
    for (const [k, name] of ['building', 'wall'].entries()) {
        expect(rows.some(row => row.held[k] > 0), `AC-5 The part of the ${name} above the blast plane stays still`, rows.map(row => row.held));
    }
}
