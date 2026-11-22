// The selected Nuclear Reactor's bracket is retail's: five full-length edges
// of the 4x4 foundation box, all meeting at its back corner, at every zoom
// (yr-nuclear-reactor-selection-frame AC-5, AC-6, AC-7; SPEC-SELBOX-1..4).
//
// Retail BuildingClass::DrawSelectionBox (gamemd 0x6F60D0) draws five
// DrawTacticalLine3D calls from the centre-relative box (+-X/2, +-Y/2, Height):
// the corner post at (-hx,-hy), the two ground edges that leave it and the two
// top edges that leave its top. The box is the whole foundation, not the
// sprite -- NANRCT's art is 166 px wide inside a 240 px plot, so the bracket
// floats away from the west of the sprite and that is retail data (owner
// decision 2026-11-22, B-20: keep retail).
//
// AC-7: the bracket is drawn over the sprite (depthTest off, like the other
// pip elements): three of its edges project inside the building's own pixels.
//
// The scenario reads the drawn LineSegments of the selected plant's PipOverlay,
// projects its vertices through the world camera, and compares them with the
// projection of the plot's own corners at three zoom levels: positions agree to
// a fraction of a pixel and every edge length scales by the zoom ratio.
import {
    ObjectType, spawnOnTile, orFail, castSelect, markAction, caption,
    frameCast, revealCast, panTo,
} from '../lib/game.mjs';
import { addToCast } from '../lib/magnetron.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const description =
    'A selected Nuclear Reactor draws retail\'s five-edge bracket on its 4x4 foundation, aligned at three zoom levels';

const PLANT = 'NANRCT';
const TOL_PX = 0.75;
const ZOOMS = [1, 1.5, 2];
const SPOTS = [[6, 6], [8, 4], [4, 8], [10, 10], [-8, 6], [6, -8]];

// In-page: project the bracket and the plot corners. `ground(a, b)` is the plot
// corner a, b tiles from the foundation's top-left; `rise` is Height levels of
// 128 leptons times Coords.zScale (cos beta / cos alpha).
const probe = ([plantId]) => {
    const debug = window.__ra2debug;
    const plant = debug.game.getObjectById(plantId);
    const renderable = debug.renderableManager.getRenderableByGameObject(plant);
    const root = renderable.pipOverlay.get3DObject();
    let box = null;
    root.traverse((object) => { if (object.name === 'building_selection_box') box = object; });
    if (!box) return { error: 'no building_selection_box in the PipOverlay' };
    const camera = debug.worldScene.camera;
    const viewport = debug.worldScene.viewport;
    const Vector3 = camera.position.constructor;
    camera.updateMatrixWorld(true);
    box.updateWorldMatrix(true, false);
    const px = (v) => {
        const p = v.clone().project(camera);
        return [(p.x + 1) / 2 * viewport.width, (1 - p.y) / 2 * viewport.height];
    };
    const foundation = plant.getFoundation();
    const attr = box.geometry.getAttribute('position');
    const vertices = [];
    for (let i = 0; i < attr.count; i++) {
        vertices.push(px(new Vector3(attr.getX(i), attr.getY(i), attr.getZ(i)).applyMatrix4(box.matrixWorld)));
    }
    const origin = new Vector3().setFromMatrixPosition(box.matrixWorld);
    const ground = (a, b) => px(new Vector3((plant.tile.rx + a) * 256, origin.y, (plant.tile.ry + b) * 256));
    const height = plant.art.height;
    const rise = height * 128 * (Math.cos(Math.PI / 4) / Math.cos(Math.PI / 6));
    const top = (a, b) => px(new Vector3((plant.tile.rx + a) * 256, origin.y + rise, (plant.tile.ry + b) * 256));
    return {
        zoom: debug.worldScene.cameraZoom.getZoom(),
        viewport: { width: viewport.width, height: viewport.height },
        selected: debug.unitSelection.getSelectedUnits().some((unit) => unit.id === plantId),
        visible: box.visible,
        foundation: { width: foundation.width, height: foundation.height },
        height,
        originXZ: [origin.x / 256, origin.z / 256],
        tile: [plant.tile.rx, plant.tile.ry],
        vertices,
        expected: {
            back: ground(0, 0), east: ground(foundation.width, 0), south: ground(0, foundation.height),
            backTop: top(0, 0), eastTop: top(foundation.width, 0), southTop: top(0, foundation.height),
        },
    };
};

// In-page: draw the world scene twice, with the bracket and without it, and
// read the pixels back (`page.screenshot` captures the WebGL canvas black here,
// the way building-shadow-layers.mjs found). Along each of the five edges, at
// 17 points between 10% and 90% of its length, the bracket render must hold a
// white pixel within one pixel of the point that the bare render does not.
const pixelProbe = ([plantId, vertices]) => {
    const debug = window.__ra2debug;
    const plant = debug.game.getObjectById(plantId);
    const root = debug.renderableManager.getRenderableByGameObject(plant).pipOverlay.get3DObject();
    let box = null;
    root.traverse((object) => { if (object.name === 'building_selection_box') box = object; });
    const three = debug.renderer.renderer;
    const gl = three.getContext();
    const worldScene = debug.worldScene;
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
    const was = box.visible;
    const render = (shown) => {
        box.visible = shown;
        worldScene.meshBatchManager?.updateMeshes();
        three.setViewport(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
        three.setScissor(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
        three.setScissorTest(true);
        three.clear();
        three.render(worldScene.scene, worldScene.camera);
        three.setScissorTest(false);
        const pixels = new Uint8Array(rect.width * rect.height * 4);
        gl.readPixels(rect.x, rect.y, rect.width, rect.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return pixels;
    };
    let withBox;
    let bare;
    try {
        withBox = render(true);
        bare = render(false);
    } finally {
        box.visible = was;
        worldScene.meshBatchManager?.updateMeshes();
        three.setScissorTest(false);
        debug.renderer.render();
    }
    const scale = rect.width / vp.width;
    const edges = [];
    for (let e = 0; e < 5; e++) {
        const a = vertices[2 * e];
        const b = vertices[2 * e + 1];
        let hits = 0;
        let points = 0;
        for (let k = 0; k < 17; k++) {
            const t = 0.1 + 0.8 * k / 16;
            const cx = Math.round((a[0] + (b[0] - a[0]) * t) * scale);
            const cy = rect.height - 1 - Math.round((a[1] + (b[1] - a[1]) * t) * scale);
            points++;
            let hit = false;
            for (let dy = -1; dy <= 1 && !hit; dy++) {
                for (let dx = -1; dx <= 1 && !hit; dx++) {
                    const x = cx + dx;
                    const y = cy + dy;
                    if (x < 0 || y < 0 || x >= rect.width || y >= rect.height) continue;
                    const i = (y * rect.width + x) * 4;
                    const white = Math.min(withBox[i], withBox[i + 1], withBox[i + 2]) >= 195;
                    const changed = Math.max(withBox[i] - bare[i], withBox[i + 1] - bare[i + 1],
                        withBox[i + 2] - bare[i + 2]) >= 40;
                    if (white && changed) hit = true;
                }
            }
            if (hit) hits++;
        }
        edges.push({ hits, points });
    }
    return edges;
};

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const near = (a, b) => dist(a, b) <= TOL_PX;

async function measure(page, id, zoom) {
    await page.evaluate((z) => window.__ra2debug.worldScene.cameraZoom.setZoom(z), zoom);
    const centre = await page.evaluate((i) => {
        const p = window.__ra2debug.game.getObjectById(i);
        return { rx: p.tile.rx + 1.5, ry: p.tile.ry + 1.5 };
    }, id);
    await panTo(page, centre);
    await page.waitForTimeout(600);
    const m = await page.evaluate(probe, [id]);
    if (!m.error) m.pixels = await page.evaluate(pixelProbe, [id, m.vertices]);
    return m;
}

export async function run({ page, config, expect, table, section, log }) {
    const speed = await gameSpeedState(page);
    section('the speed the harness set');
    expect(speed.speed === 4 && config.gameSpeed === 6, 'the game runs at speed 6', speed);

    section('the stage');
    const anchor = await page.evaluate(() => {
        const unit = window.__ra2debug.localPlayer.getOwnedObjects().find((o) => o.isUnit?.() && o.isSpawned);
        window.__e2eCast = { game: window.__ra2debug.game };
        return { rx: unit.tile.rx, ry: unit.tile.ry };
    });
    let spawned = null;
    for (const [dx, dy] of SPOTS) {
        const result = await spawnOnTile(page, PLANT, ObjectType.Building,
            { rx: anchor.rx + dx, ry: anchor.ry + dy });
        if (!result.error) { spawned = result; break; }
        log(`  ${dx},${dy}: ${result.error}`);
    }
    orFail(spawned, `spawn ${PLANT} near the start`);
    const plant = await addToCast(page, 'plant', spawned.id);
    log(`  plant ${JSON.stringify(plant)}`);
    const revealed = await revealCast(page);
    const framed = await frameCast(page);
    expect(revealed.clear, 'the plant is out of the shroud', revealed);
    expect(framed.visible, 'the plant is on screen', framed);
    await castSelect(page, ['plant']);
    await markAction(page, { caption: 'building-selection-box\nretail bracket on the 4x4 plot (AC-5, AC-6)' });

    const rows = [];
    for (const zoom of ZOOMS) {
        section(`zoom ${zoom}`);
        await caption(page, `building-selection-box\nzoom ${zoom}: five edges on the foundation (AC-5, AC-6)`);
        const m = await measure(page, spawned.id, zoom);
        if (m.error) throw new Error(m.error);
        rows.push(m);
        const v = m.vertices;
        const e = m.expected;
        expect(m.selected && m.visible, 'the plant is selected and its bracket is shown',
            { selected: m.selected, visible: m.visible });
        expect(m.foundation.width === 4 && m.foundation.height === 4 && m.height === 4,
            'NANRCT is a 4x4 plot, Height 4', { foundation: m.foundation, height: m.height });
        expect(m.originXZ[0] === m.tile[0] && m.originXZ[1] === m.tile[1],
            'the bracket is anchored on the foundation\'s top-left tile', { origin: m.originXZ, tile: m.tile });
        expect(v.length === 10, 'five segments (ten vertices)', { vertices: v.length });
        // Segment order: post, ground-east, ground-south, top-east, top-south.
        expect(near(v[0], e.back) && near(v[1], e.backTop),
            'the corner post stands on the back corner and rises Height',
            { got: [v[0], v[1]], want: [e.back, e.backTop] });
        expect(near(v[2], e.back) && near(v[3], e.east), 'the ground edge spans the whole east side',
            { got: [v[2], v[3]], want: [e.back, e.east] });
        expect(near(v[4], e.back) && near(v[5], e.south), 'the ground edge spans the whole south side',
            { got: [v[4], v[5]], want: [e.back, e.south] });
        expect(near(v[6], e.backTop) && near(v[7], e.eastTop), 'the top edge spans the whole east side',
            { got: [v[6], v[7]], want: [e.backTop, e.eastTop] });
        expect(near(v[8], e.backTop) && near(v[9], e.southTop), 'the top edge spans the whole south side',
            { got: [v[8], v[9]], want: [e.backTop, e.southTop] });
        table('  bracket pixels along each edge (post, ground x2, top x2)',
            m.pixels.map((p, i) => ({ edge: i, hits: p.hits, points: p.points })), ['edge', 'hits', 'points']);
        expect(m.pixels.every((p) => p.hits >= 0.9 * p.points),
            'the drawn bracket is drawn bright along all five edges, over the sprite (>= 90% of 17 points each)',
            { pixels: m.pixels });
        const onScreen = v.every(([x, y]) => x >= 0 && y >= 0 && x <= m.viewport.width && y <= m.viewport.height);
        expect(onScreen, 'the whole bracket is inside the viewport', { viewport: m.viewport, v });
    }

    section('across the zoom change');
    const lengths = (m) => [[0, 1], [2, 3], [4, 5], [6, 7], [8, 9]].map(([i, j]) => dist(m.vertices[i], m.vertices[j]));
    for (let k = 1; k < rows.length; k++) {
        const a = rows[0];
        const b = rows[k];
        const ratio = b.zoom / a.zoom;
        const la = lengths(a);
        const lb = lengths(b);
        table(`  edge lengths in px, zoom ${a.zoom} -> ${b.zoom}`,
            la.map((len, i) => ({ edge: i, first: len.toFixed(1), second: lb[i].toFixed(1), ratio: (lb[i] / len).toFixed(3) })),
            ['edge', 'first', 'second', 'ratio']);
        expect(la.every((len, i) => Math.abs(lb[i] / len - ratio) < 0.01),
            `every edge scales by the zoom ratio ${ratio.toFixed(3)} (zoom ${a.zoom} -> ${b.zoom})`,
            { ratio, got: la.map((len, i) => lb[i] / len) });
    }
}
