// E2E_SKIP_PROBE=1 captures the same scene on a pre-VPL build.
import fs from 'node:fs';
import path from 'node:path';
import { ObjectType, LandType, revealCast, frameCast, markAction, caption } from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const description = 'Voxel shading at speed 6, plain and instanced lookup, eight Grizzly facings (AC-2/3/5/8)';
export const map = 'bayopigs.map';
export const startPos = 2;

async function probe() {
    const { THREE: T, __ra2debug: debug } = window;
    const { Engine } = await import('/src/engine/Engine.ts');
    const { normals4 } = await import('/src/data/vxl/normals.ts');
    const { PalettePhongMaterial } = await import('/src/engine/gfx/material/PalettePhongMaterial.ts');
    const { voxelShade, voxelShadeValue, voxelLight } = await import('/src/engine/gfx/material/voxelShade.ts');
    const { InstancedMesh } = await import('/src/engine/gfx/batch/InstancedMesh.ts');
    const { BatchedMesh } = await import('/src/engine/gfx/batch/BatchedMesh.ts');
    const renderer = debug.renderer.renderer;
    const bytes = Engine.vfs.openFile('voxels.vpl').getBytes().subarray(784);
    const indices = [...Array.from({ length: 16 }, (_, i) => i + 16), 32, 65, 107, 169, 239, 255];
    const normals = [...normals4, new T.Vector3()];
    const width = normals.length, height = indices.length;
    const palette = new T.DataTexture(Uint8Array.from({ length: 1024 }, (_, i) =>
        i % 4 === 0 ? i >> 2 : i % 4 === 3 ? 255 : 0), 256, 1);
    palette.needsUpdate = true;
    const extraLight = new T.Vector3(1, 1, 1);
    const material = new PalettePhongMaterial({ palette, extraLight, vertexColors: true, shadeTable: Engine.getShadeTable() });
    // Tilt the section (including its up axis) but keep the quads aligned to pixels.
    const rotation = new T.Matrix4().makeRotationX(0.63);
    const inverse = rotation.clone().invert();
    const up = new T.Vector3(0, 0, 1).applyMatrix4(rotation);
    // The camera and the meshes turn together: view space differs from world space.
    const turn = new T.Matrix4().makeRotationFromEuler(new T.Euler(-0.5, 0.7, 0.3));
    const geometry = new T.BufferGeometry();
    const positions = [], colors = [], directions = [], triangles = [];
    indices.forEach((index, y) => normals.forEach((normal, x) => {
        const first = positions.length / 3;
        for (const [dx, dy] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
            positions.push(...new T.Vector3(x + dx, y + dy, 0).applyMatrix4(inverse).toArray());
            directions.push(...normal.toArray());
            colors.push(index / 255, 0, 0);
        }
        triangles.push(first, first + 1, first + 2, first, first + 2, first + 3);
    }));
    for (const [key, values] of Object.entries({ position: positions, normal: directions, color: colors })) {
        geometry.setAttribute(key, new T.Float32BufferAttribute(values, 3));
    }
    geometry.setIndex(triangles);
    const plain = new T.Mesh(geometry, material);
    plain.applyMatrix4(rotation);
    plain.applyMatrix4(turn);
    const source = new BatchedMesh(geometry, material);
    source.setExtraLight(extraLight);
    source.applyMatrix4(rotation);
    source.applyMatrix4(turn);
    source.updateMatrixWorld();
    const batch = new InstancedMesh(geometry, material, 1, true);
    batch.geometry.setAttribute('instancePaletteOffset', new T.InstancedBufferAttribute(new Float32Array(1), 1));
    batch.geometry.setAttribute('instanceExtraLight', new T.InstancedBufferAttribute(new Float32Array(3), 3));
    batch.updateFromMeshes([source]);
    const camera = new T.OrthographicCamera(0, width, height, 0, 0.1, 10);
    camera.position.z = 2;
    camera.applyMatrix4(turn);
    const previous = renderer.getRenderTarget();
    const target = new T.WebGLRenderTarget(width, height);
    const results = [];
    try {
        renderer.setRenderTarget(target);
        for (const [mode, mesh] of Object.entries({ plain, batch })) {
            const scene = new T.Scene();
            scene.add(mesh);
            renderer.clear();
            renderer.render(scene, camera);
            const pixels = new Uint8Array(width * height * 4);
            renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
            const mismatches = [];
            normals.forEach((normal, x) => {
                const n = normal.clone().applyMatrix4(rotation);
                const shade = voxelShade(n, voxelLight, up);
                const raw = voxelShadeValue(n, voxelLight, up);
                indices.forEach((index, y) => {
                    const expected = bytes[shade * 256 + index];
                    const actual = pixels[4 * (x + y * width)];
                    if (actual !== expected) mismatches.push({
                        x, index, shade, expected, actual, distance: Math.abs(raw - Math.round(raw)),
                    });
                });
            });
            results.push({ mode, samples: width * height, count: mismatches.length,
                first: mismatches.slice(0, 5), boundaries: mismatches.filter(m => m.distance < 0.0001) });
        }
    } finally {
        renderer.setRenderTarget(previous);
        for (const resource of [batch, material, palette, geometry, target]) resource.dispose();
    }
    return results;
}

function stage([vehicle, water]) {
    const { game, localPlayer } = window.__ra2debug;
    const origin = localPlayer.getOwnedObjects().find(o => o.isUnit?.() && o.isSpawned).tile;
    const rules = game.rules.getObject('MTNK', vehicle);
    const map = game.map;
    const distance = t => Math.max(Math.abs(t.rx - origin.rx), Math.abs(t.ry - origin.ry));
    const flat = t => t && map.mapBounds.isWithinBounds(t) && t.z === origin.z && t.landType !== water
        && !map.tileOccupation.getObjectsOnTile(t).length
        && map.terrain.getPassableSpeed(t, rules.speedType, false, false) > 0;
    for (const tile of map.tiles.getAll().filter(t => distance(t) <= 12).sort((a, b) => distance(a) - distance(b))) {
        const cells = Array.from({ length: 8 }, (_, i) =>
            map.tiles.getByMapCoords(tile.rx + 2 * (i % 4), tile.ry + 2 * Math.floor(i / 4)));
        if (!cells.every(flat)) continue;
        const tanks = cells.map((cell, i) => {
            const tank = game.createUnitForPlayer(rules, localPlayer);
            game.spawnObject(tank, cell);
            tank.direction = tank.turretTrait.facing = tank.turretTrait.desiredFacing = i * 45;
            return tank;
        });
        window.__e2eCast = { game, tanks };
        return;
    }
    throw new Error('No flat Grizzly formation near the MCV');
}

// Match the visible tank fragments to their view-space normals in a second pass.
async function capture() {
    const { THREE: T, __ra2debug: debug } = window;
    const { computeSceneViewport } = await import('/src/engine/gfx/Renderer.ts');
    const { worldScene: world, worldView, renderer } = debug;
    const { tanks, game } = window.__e2eCast;
    const objects = tanks.map(unit => worldView.renderableManager.renderablesByGameObject.get(unit));
    const gpu = renderer.renderer;
    const gl = gpu.getContext();
    const vp = computeSceneViewport(world.viewport, renderer.pixelRatio, gpu.domElement.height);
    const centres = objects.map(o => o.getPosition().clone().project(world.camera));
    const xs = centres.map(p => (1 + p.x) * vp.width / 2);
    const ys = centres.map(p => (1 + p.y) * vp.height / 2);
    const pad = Math.ceil(50 * renderer.pixelRatio * Math.max(world.camera.zoom, 1));
    const x = Math.max(0, Math.floor(Math.min(...xs)) - pad);
    const y = Math.max(0, Math.floor(Math.min(...ys)) - pad);
    const w = Math.min(vp.width, Math.ceil(Math.max(...xs)) + pad) - x;
    const h = Math.min(vp.height, Math.ceil(Math.max(...ys)) + pad) - y;
    const pixels = new Uint8Array(4 * w * h);
    renderer.render();
    gl.readPixels(vp.x + x, vp.y + y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);

    const mask = new T.Scene();
    mask.background = new T.Color(0);
    const material = new T.ShaderMaterial({
        vertexShader: `
            varying vec3 direction;
            void main() {
                direction = normalMatrix * normal;
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }`,
        fragmentShader: `
            varying vec3 direction;
            void main() {
                if (dot(direction, direction) == 0.0) discard;
                vec2 n = normalize(direction).xy;
                gl_FragColor = vec4(0.5 + 0.5 * n, 1.0, 1.0);
            }`,
    });
    for (const object of objects) {
        for (const builder of object.vxlBuilders) {
            for (const section of builder.sections.values()) {
                if (!section.visible) continue;
                const mesh = new T.Mesh(section.geometry, material);
                mesh.matrixAutoUpdate = false;
                mesh.matrix.copy(section.matrixWorld);
                mask.add(mesh);
            }
        }
    }
    const target = new T.WebGLRenderTarget(vp.width, vp.height);
    const previous = gpu.getRenderTarget();
    const normal = new Uint8Array(pixels.length);
    try {
        gpu.setRenderTarget(target);
        gpu.clear();
        gpu.render(mask, world.camera);
        gpu.readRenderTargetPixels(target, x, y, w, h, normal);
    } finally {
        gpu.setRenderTarget(previous);
        target.dispose();
        material.dispose();
    }
    const sides = {};
    for (let i = 0; i < pixels.length; i += 4) {
        if (!normal[i + 2]) continue;
        const side = (normal[i + 1] < 128 ? 'lower' : 'upper') + (normal[i] < 128 ? 'Left' : 'Right');
        const bin = sides[side] ??= { count: 0, sum: 0 };
        bin.count++;
        bin.sum += (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3;
    }
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    const image = ctx.createImageData(w, h);
    for (let row = 0; row < h; row++) {
        image.data.set(pixels.subarray(row * w * 4, (row + 1) * w * 4), (h - row - 1) * w * 4);
    }
    ctx.putImageData(image, 0, 0);
    return { png: canvas.toDataURL().split(',')[1], tick: game.currentTick,
        facings: tanks.map(t => t.direction),
        means: Object.entries(sides).map(([side, b]) => ({ side, pixels: b.count, mean: b.sum / b.count })) };
}

export async function run({ page, config, expect, log, table }) {
    const before = process.env.E2E_SKIP_PROBE === '1';
    const speed = await gameSpeedState(page);
    expect(speed.speed === 4 && config.gameSpeed === 6, 'Speed 6 (60 ticks/s)', speed);
    await page.evaluate(stage, [ObjectType.Vehicle, LandType.Water]);
    const revealed = await revealCast(page);
    const framed = await frameCast(page);
    expect(revealed.clear && framed.shrouded.length === 0, 'All tanks are unshrouded', revealed);
    expect(framed.visible, 'All eight tanks fit on screen', framed);
    const label = 'Voxel shading AC-8: Grizzly brightness at eight facings';
    await markAction(page, { caption: before ? label : 'Voxel shading AC-2/3/5: plain and batched palette lookup' });
    const results = before ? [] : await page.evaluate(probe);
    for (const row of results) log('Probe mismatches ' + JSON.stringify(row));
    await caption(page, label);
    await page.waitForTimeout(1500);
    const { png, tick, facings, means } = await page.evaluate(capture);
    const file = path.join(config.outDir, before ? 'voxel-shade-before.png' : 'voxel-shade.png');
    fs.writeFileSync(file, Buffer.from(png, 'base64'));
    log(`AC-8 tick ${tick} (${(tick / 60).toFixed(2)} s), facings ${facings}, crop ${file}`);
    table('AC-8 brightness by normal', means, ['side', 'pixels', 'mean']);
    for (const row of results) expect(row.count === 0, 'AC-2/3/5 zero mismatches for ' + row.mode, row);
    expect(facings.length === 8 && facings.every((angle, i) => angle === i * 45), 'AC-8 eight facings', facings);
    if (!before) {
        const left = means.find(m => m.side === 'lowerLeft');
        expect(means.length === 4 && means.every(m => m === left || m.mean < left?.mean),
            'AC-8 lower-left normals have the brightest pixels', means);
    }
}
