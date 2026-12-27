import { ObjectType, spawnCast, spawnOverlays, frameCast, revealCast, markAction, caption } from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';
import { SuperWeaponType } from '../../src/game/type/SuperWeaponType.ts';
import { displacement, innerRadius, outerRadius } from '../../src/engine/renderable/fx/ionBlastWave.ts';

export const description = 'Dominator AC-4 AC-5 | Ground pixels shift down the source image while both Rhinos stay intact';

// The game is parked at the requested tick. Build the oracle outside the browser
// from the same device-pixel centres that gl_FragCoord addresses, bottom up.
async function measure(page, n, depthTest = true) {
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
    return page.evaluate(({ view, left, bottom, side, mask, depthTest }) => {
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
            mesh.material.depthTest = depthTest;
            wave.visible = false;
            const hidden = grab();
            let input, output;
            const neighbours = [-width - 1, -width, -width + 1, -1, 1, width - 1, width, width + 1];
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
            // Compare the frames as they stand just before the pass: a later smoke puff would hide the body.
            const body = input, moved = output;
            const raised = standing.map(root => {
                try {
                    root.visible = false;
                    wave.visible = true;
                    meshBatchManager.updateMeshes(camera);
                    grab();
                    return input;
                } finally {
                    root.visible = true;
                    wave.visible = false;
                    meshBatchManager.updateMeshes(camera);
                }
            });
            // Units and anims draw after the pass: taking them out must not change what it read.
            const early = [...window.__e2eCast.tanks.map(tank => renderableManager.getRenderableByGameObject(tank)),
                ...window.__e2eCast.anims].map(renderable => {
                const root = renderable.get3DObject();
                if (!root?.parent) return 0;
                const was = root.visible;
                try {
                    root.visible = false;
                    wave.visible = true;
                    meshBatchManager.updateMeshes(camera);
                    grab();
                    return input.reduce((sum, value, i) => sum + (value !== body[i]), 0);
                } finally {
                    root.visible = was;
                    wave.visible = false;
                    meshBatchManager.updateMeshes(camera);
                }
            });
            input = body;
            output = moved;
            // The inside of the upper half of each body stands far above the blast plane.
            const upper = raised.map(absent => {
                const inside = [];
                for (let i = width; i < input.length - width; i++) {
                    if (absent[i] !== input[i] && neighbours.every(o => absent[i + o] !== input[i + o])) inside.push(i);
                }
                if (!inside.length) return new Set();
                const middle = (inside[0] + inside.at(-1)) / 2;
                return new Set(inside.filter(i => i > middle));
            });
            const rippled = upper.map(set => [...set].filter(i => output[i] !== input[i]).length);
            const held = [0, 0];
            let missed = 0;
            for (const tank of window.__e2eCast.tanks) {
                const root = renderableManager.getRenderableByGameObject(tank).get3DObject();
                let area = 0, changed = 0;
                try {
                    root.visible = false;
                    meshBatchManager.updateMeshes(camera);
                    const absent = grab();
                    // Multisampling blends the outline with the ground behind it: count the inside.
                    for (let i = 0; i < hidden.length; i++) if (absent[i] !== hidden[i]
                        && neighbours.every(o => absent[i + o] !== hidden[i + o])) {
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
            let moves = 0, deepest = 0, changed = 0, matched = 0, covered = 0, outside = 0, wrong = 0, edge = 0;
            const maskAt = (u, v) => u >= 0 && v >= 0 && u < side && v < side ? mask[v * side + u] : -1;
            // A pixel on a contour of d may take the step of a neighbour (float rounding), and a
            // multisampled outline of something above the plane mixes both frames.
            const onEdge = (i, u, v) => {
                for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
                    const d = Math.max(0, maskAt(u + a, v + b));
                    if (output[i] === input[i % width + width * Math.max(0, Math.floor(Math.floor(i / width) + 0.5 - 2 * d * scale))]) return true;
                }
                return raised.some(absent => neighbours.some(o => absent[i + o] !== input[i + o]));
            };
            for (let i = 0; i < hidden.length; i++) {
                const col = i % width, row = Math.floor(i / width);
                const u = col - left, v = row - bottom;
                const d = maskAt(u, v);
                if (d > 0 && output[i] === input[i]) {
                    const from = col + width * Math.max(0, Math.floor(row + 0.5 - 2 * d * scale));
                    if (input[from] !== input[i]) {
                        const deep = [-1, 0, 1].every(a => [-1, 0, 1].every(b => maskAt(u + a, v + b) > 0));
                        const body = raised.some(absent => absent[i] !== input[i] || neighbours.some(o => absent[i + o] !== input[i + o]));
                        if (deep) upper.forEach((set, k) => { if (set.has(i)) held[k]++; });
                        if (deep && !body) missed++;
                    }
                }
                if (shown[i] === hidden[i] && input[i] === output[i]) continue;
                if (shown[i] !== hidden[i]) changed++;
                if (input[i] !== output[i]) moves++;
                if (d < 0) {
                    if (onEdge(i, u, v)) edge++;
                    else outside++;
                    continue;
                }
                const source = col + width * Math.max(0, Math.floor(row + 0.5 - 2 * d * scale));
                // Require the actual pass to match exactly, even under a later sprite.
                if (!d || output[i] !== input[source]) {
                    if (onEdge(i, u, v)) edge++;
                    else wrong++;
                    continue;
                }
                if (input[i] !== output[i]) deepest = Math.max(deepest, d);
                if (shown[i] === hidden[i]) continue;
                if (shown[i] === hidden[source]) matched++;
                else if (hidden[source] !== input[source] || shown[i] !== output[i] || hidden[i] !== input[i]) covered++;
                else wrong++;
            }
            return { tick: game.currentTick, n: wave.n, scale, moves, deepest, changed, matched, covered,
                share: matched / Math.max(1, changed), outside, wrong, edge, missed, held, rippled, early, silhouettes, hits };
        } finally {
            mesh.material.depthTest = true;
            mesh.onBeforeRender = before;
            mesh.onAfterRender = after;
            wave.visible = true;
            three.shadowMap.autoUpdate = shadows;
            renderer.render();
        }
    }, { view, left, bottom, side, mask, depthTest });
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
    // DominatorWH has zero Verses against both tanks and 6% against the wall. The one-cell pillbox
    // would die, so it gets the Iron Curtain.
    await spawnCast(page, {
        building: ['GAPILL', ObjectType.Building, -1, 0],
        tanks: [['HTNK', ObjectType.Vehicle, 1, 0], ['HTNK', ObjectType.Vehicle, 0, 1]],
    }, { anchor, freeze: ['tanks'] });
    const wall = { rx: anchor.rx, ry: anchor.ry - 1 };
    const [placed] = await spawnOverlays(page, 'GAWALL', [wall]);
    expect(placed === 1, 'AC-5 Wall beside the blast');
    await page.evaluate(() => {
        const { game, building } = window.__e2eCast;
        building.invulnerableTrait.setActiveFor(5000, game.currentTick);
    });
    const extraTiles = [anchor, wall];
    expect((await revealCast(page, null, { extraTiles })).clear, 'AC-4 Clear ground');
    expect((await frameCast(page, null, { extraTiles })).visible, 'AC-5 Both tanks in view');
    await markAction(page, { caption: 'AC-4 AC-5 | Watch the ground between the wall and the two stationary Rhinos' });
    await page.evaluate(([type, tile]) => {
        const d = window.__ra2debug, game = d.game, cast = window.__e2eCast;
        d.localPlayer.superWeaponsTrait.add(game.createSuperWeapon('PsychicDominatorSpecial', d.localPlayer, true));
        const update = game.update;
        cast.stopAt = 5;
        cast.anims = [];
        const createAnim = d.renderableManager.createTransientAnim;
        d.renderableManager.createTransientAnim = function (...args) {
            const anim = createAnim.apply(this, args);
            cast.anims.push(anim);
            return anim;
        };
        game.update = function (...args) {
            if (d.ionBlasts()[0]?.n === cast.stopAt) return;
            return update.apply(this, args);
        };
        cast.restore = () => {
            game.update = update;
            delete d.renderableManager.createTransientAnim;
        };
        d.actionsApi.activateSuperWeapon(type, tile);
    }, [SuperWeaponType.PsychicDominator, anchor]);
    const rows = [];
    try {
        // n = 5 has the deep offsets, but DominatorFirstAnim, the head, covers the ring and both
        // tanks until n = 11: there only the pass itself is judged. After n = 17 the ring leaves
        // the level patch.
        for (const n of [5, 11, 13, 16]) {
            await page.evaluate(k => { window.__e2eCast.stopAt = k; }, n);
            await page.waitForFunction(k => {
                const wave = window.__ra2debug.ionBlasts()[0];
                return wave?.n === k && wave.visible && wave.mesh.parent;
            }, n, { timeout: 10000 });
            const row = await measure(page, n);
            log(JSON.stringify(row));
            expect(row.n === n && row.moves > 20 && !row.outside && !row.wrong && row.edge <= 0.03 * row.moves,
                'AC-4 The pass shifts pixels by 2d rows. Under 3% lie on a contour', row);
            if (n === 5) expect(row.deepest >= 4, 'AC-4 The young ring shifts by 4 or 5 steps', row);
            else {
                expect(row.changed > 20 && row.matched > 0, 'AC-4 The shift stays on the screen', row);
                expect(row.silhouettes.every(area => area > 0) && row.hits.every(count => count === 0),
                    'AC-5 Neither tank silhouette changes', row);
            }
            expect(row.early.length > 2 && row.early.every(count => count === 0),
                'AC-5 The tanks and the Dominator anims draw after the pass', row.early);
            expect(row.rippled.every(count => count === 0),
                'AC-5 The upper half of the building and of the wall stays still', row.rippled);
            expect(row.missed === 0, 'AC-4 Every ground pixel of the ring moves', row);
            rows.push(row);
            if (n === 13) {
                // The control: without the depth test the same bodies must be seen to ripple.
                const flat = await measure(page, n, false);
                expect(flat.rippled.every(count => count > 0), 'AC-5 Control: with the depth test off both bodies ripple', flat.rippled);
            }
            await caption(page, `AC-4 AC-5 | Tick ${row.tick} | n = ${n} | ${row.changed} pixels shifted`);
        }
    } finally {
        await page.evaluate(() => window.__e2eCast.restore());
    }
    for (const [k, name] of ['building', 'wall'].entries()) {
        expect(rows.some(row => row.held[k] > 20), `AC-5 The part of the ${name} above the blast plane stays still`, rows.map(row => row.held));
    }
}
