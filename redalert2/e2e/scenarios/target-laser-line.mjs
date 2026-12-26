import fs from 'node:fs';
import path from 'node:path';
import {
    EventType, ObjectType, spawnCast, castAttack, markAction, revealCast, frameCast, caption,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const description = 'An unselected Apocalypse draws a dashed target laser for 15 ticks after firing';

export async function run({ page, config, expect, table }) {
    const speed = await gameSpeedState(page);
    expect(speed.speed === 4 && config.gameSpeed === 6, 'Game speed 6 runs at 60 ticks per second', speed);
    await spawnCast(page, {
        attacker: ['APOC', ObjectType.Vehicle, 0, 6],
        victim: ['NACNST', ObjectType.Building, 5, 6, 'enemy'],
    }, { freeze: ['attacker'] });
    const revealed = await revealCast(page);
    const framed = await frameCast(page, null, { maxZoom: 1 });
    expect(revealed.clear && framed.visible && !framed.shrouded.length,
        'Both actors are in frame and clear of the shroud', { revealed, framed });
    await markAction(page, {
        caption: 'AC-1 AC-5: Watch the unselected Apocalypse fire with Target Lines off.\nAC-8 AC-9: The palette 8 dots change places every tick.',
    });
    await page.evaluate(fire => {
        const debug = window.__ra2debug;
        const { attacker, game } = window.__e2eCast;
        const option = debug.gameScreen.playerUi.worldInteractionFactory.generalOptions.targetLines;
        const previous = option.value;
        option.value = false;
        debug.unitSelection.deselectAll();
        let shot;
        const off = game.events.subscribe(event => {
            if (event.type === fire && event.gameObject === attacker) shot = game.currentTick;
        });
        const rows = [];
        // WorldScene dispatches after all renderables have updated for this tick.
        const sample = () => {
            const tick = game.currentTick;
            if (shot === undefined || rows.at(-1)?.tick === tick) return;
            const lines = debug.targetLaserLines;
            const laser = lines.lasers.get(attacker);
            const u = laser?.material.uniforms;
            rows.push({
                tick, shot, age: tick - shot,
                visible: !!laser?.root.visible && lines.get3DObject().visible,
                selected: debug.unitSelection.getSelectedUnits().includes(attacker),
                enabled: option.value,
                colour: u?.color.value.toArray().reduce((hex, v) => (hex << 8) | Math.round(v * 255), 0),
                caps: laser?.root.children.slice(1).map(cap => cap.material.color.getHex()),
                dashOffset: u?.dashOffset.value, period: u?.dashArray.value, dashed: u?.useDash.value,
            });
        };
        debug.worldScene.onCameraUpdate.subscribe(sample);
        // The pixels of one frame of each dash phase, read before WebGL discards the buffer. A clip can
        // miss 15 ticks on a busy machine (2026-12-26). The baseline is the same draw without the line.
        const { scene, camera } = debug.worldScene;
        const shots = new Map();
        const beforeRender = scene.onBeforeRender;
        scene.onBeforeRender = function (renderer, ...args) {
            const laser = debug.targetLaserLines.lasers.get(attacker);
            const phase = game.currentTick % 2;
            if (!laser?.root.visible || !debug.targetLaserLines.get3DObject().visible || shots.has(phase)) {
                return beforeRender.call(this, renderer, ...args);
            }
            const gl = renderer.getContext();
            const [x, y, width, height] = gl.getParameter(gl.VIEWPORT);
            const read = () => {
                const bytes = new Uint8Array(width * height * 4);
                gl.readPixels(x, y, width, height, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
                return bytes;
            };
            const own = scene.onBeforeRender;
            let bare;
            try {
                scene.onBeforeRender = beforeRender;
                laser.root.visible = false;
                renderer.render(scene, camera);
                bare = read();
            } finally {
                laser.root.visible = true;
                scene.onBeforeRender = own;
                renderer.clearDepth();
            }
            beforeRender.call(this, renderer, ...args);
            const after = scene.onAfterRender;
            scene.onAfterRender = function (...params) {
                scene.onAfterRender = after;
                after.apply(this, params);
                shots.set(phase, { tick: game.currentTick, width, height, bare, lit: read() });
            };
        };
        const picture = ({ tick, width, height, bare, lit }) => {
            // The canvas is antialiased: a pixel that a dot covers in part is a mix of the ground and the colour.
            const dots = [], solid = [];
            const hex = debug.theater.ovlPalette.getColorAsHex(8);
            const ink = [hex >> 16, (hex >> 8) & 255, hex & 255];
            const foreign = [];
            for (let i = 0; i < lit.length; i += 4) {
                if (lit[i] === bare[i] && lit[i + 1] === bare[i + 1] && lit[i + 2] === bare[i + 2]) continue;
                if (ink.some((c, k) => lit[i + k] < Math.min(c, bare[i + k]) - 3 || lit[i + k] > Math.max(c, bare[i + k]) + 3)) {
                    foreign.push([bare, lit].map(from => Array.from(from.subarray(i, i + 3)).join(',')).join(' > '));
                }
                const change = ink.reduce((sum, c, k) => sum + Math.abs(lit[i + k] - bare[i + k]), 0);
                if (change > ink.reduce((sum, c, k) => sum + Math.abs(c - bare[i + k]), 0) / 2) solid.push(i / 4);
                dots.push(i / 4);
            }
            const xs = dots.map(d => d % width), ys = dots.map(d => height - 1 - Math.floor(d / width));
            const low = values => Math.max(0, values.reduce((a, b) => Math.min(a, b), Infinity) - 30);
            const x0 = low(xs), y0 = low(ys);
            const w = Math.min(width, xs.reduce((a, b) => Math.max(a, b), 0) + 30) - x0;
            const h = Math.min(height, ys.reduce((a, b) => Math.max(a, b), 0) + 30) - y0;
            const image = new ImageData(w, h);
            for (let row = 0; row < h; row++) {
                const from = ((height - 1 - y0 - row) * width + x0) * 4;
                image.data.set(lit.subarray(from, from + w * 4), row * w * 4);
            }
            const canvas = document.createElement('canvas');
            canvas.width = w; canvas.height = h;
            canvas.getContext('2d').putImageData(image, 0, 0);
            return { tick, dots, solid, foreign, png: canvas.toDataURL('image/png').split(',')[1] };
        };
        window.__e2eCast.laserSeen = () => rows.some(row => row.age >= 15) && shots.size === 2;
        window.__e2eCast.finishLaser = () => {
            debug.worldScene.onCameraUpdate.unsubscribe(sample);
            off();
            scene.onBeforeRender = beforeRender;
            option.value = previous;
            return { rows, colour: debug.theater.ovlPalette.getColorAsHex(8), frames: [...shots.values()].map(picture) };
        };
        // `freeze` stops both, and the yard is out of range until the tank has driven a little.
        attacker.moveTrait.setDisabled(false);
        attacker.attackTrait.setDisabled(false);
    }, EventType.WeaponFire);
    let result;
    try {
        await castAttack(page, 'attacker', 'victim');
        // Counted in ticks: on a busy machine two seconds passed before the turret had turned (2026-12-26).
        await page.waitForFunction(() => window.__e2eCast.laserSeen(), null, { timeout: 90000 });
    } finally {
        result = await page.evaluate(() => window.__e2eCast.finishLaser());
    }
    const { rows, colour, frames } = result;
    const up = rows.filter(row => row.visible);
    table('TargetLaser after each shot', rows.slice(0, 35), ['tick', 'shot', 'age', 'visible', 'colour', 'dashOffset']);
    expect(up.length > 0 && rows.some(row => row.age >= 15) &&
        rows.every(row => row.visible === (row.age < 15)),
        'AC-1 Each rendered tick follows the 15-tick window from the latest shot', rows);
    expect(up.length > 0 && up.every(row => !row.selected && !row.enabled),
        'AC-5 No selection or Target Lines option is needed', up);
    expect(new Set(up.map(row => row.tick % 2)).size === 2 &&
        up.every(row => row.dashed === 1 && row.period > 0 &&
            Math.floor(row.dashOffset / (row.period / 2)) === (row.tick + 1) % 2),
        'AC-8 Only even ticks shift the dash by one pixel', up);
    expect(up.length > 0 && up.every(row => row.colour === colour &&
        row.caps.length === 2 && row.caps.every(cap => cap === colour)),
        'AC-9 Line and both caps match theater palette index 8', { colour, up });
    fs.mkdirSync(config.outDir, { recursive: true });
    for (const { tick, png } of frames) {
        fs.writeFileSync(path.join(config.outDir, `target-laser-tick-${tick}.png`), Buffer.from(png, 'base64'));
    }
    const [one, two] = frames;
    const shared = one.solid.filter(dot => two.solid.includes(dot)).length;
    // On an edge of the ground a pixel has light and dark samples. A dot that covers only the light ones
    // takes the mix away from its colour, so a few such pixels are right (1 of 162 on 2026-12-27).
    expect(frames.every(frame => frame.foreign.length <= frame.dots.length * 0.02 && frame.solid.length > 20),
        'AC-9 Every pixel that the line changes moves toward the palette 8 colour',
        frames.map(frame => ({ tick: frame.tick, pixels: frame.dots.length, solid: frame.solid.length, foreign: frame.foreign })));
    // The two 3x3 caps stay; the dots between them take the other pixels.
    expect(shared <= 18, 'AC-8 The dots of the two phases share no pixel outside the caps',
        { shared, solid: frames.map(frame => frame.solid.length) });
    await caption(page, 'AC-1 AC-5 AC-8 AC-9: The dotted line disappears 15 ticks after the last shot.');
}
