// The order line is one retail pixel wide at any zoom and carries the theater
// palette's colour (yr-target-line-fidelity, SPEC-TLINE-1..8, SPEC-PX-22).
//
// Retail FootClass::DrawActionLines 0x4DC060 draws a solid line, THEATER_PAL index
// 8 toward a Target and 3 toward a destination, for 25 frames. Our line is a
// three.meshline strip whose width the engine sets to 2 * zoom (the meshline
// shader draws lineWidth * pixelRatio / 2 device pixels, one retail pixel is
// zoom * pixelRatio). The unit tests decide the projection maths through the real
// camera; this scenario reads the live material state (a WebGL screenshot is black
// here, and the state is what the maths acts on).
//
//   AC-10 WHEN a selected Rhino is ordered to attack, the live order-line lineWidth
//         equals 2 * zoom at zoom 1 and after one wheel notch.
//   AC-11 WHILE the order line toward a target is live, its material colour equals
//         the theater overlay palette index 8.
//   (AC-9 as a live number: the line stays up for about 25 ticks, not 1000 ms.)
//
// Speed 6: 60 ticks/s, so the 25-tick hold is ~417 ms; the sampler reports tick
// counts next to seconds.
import {
    ObjectType, spawnCast, castAttack, castSelect, markAction,
    revealCast, frameCast, caption,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const description =
    'The order line is 2 x zoom meshline wide (one retail px), palette index 8 toward a target, 25 ticks';

const SAMPLE_FOR_MS = 1600;
const WIDTH_TOLERANCE = 1e-6;

/**
 * Record the live order line on every rendered frame. A timer poll between two
 * frames pairs the new tick with the line of the old frame: on a machine at
 * 10 frames per second that reads as a line held 6 ticks too long.
 */
const sampleLine = (page) => page.evaluate(async (forMs) => {
    const debug = window.__ra2debug;
    const targetLines = debug.targetLines;
    const game = debug.game;
    const camera = debug.worldScene.camera;
    // The meshline fragment shader writes its colour unencoded (no <colorspace_fragment>),
    // so the screen bytes are the uniform's raw components x 255; the caps are
    // MeshBasicMaterial, whose sRGB-encoded output is color.getHex().
    const screenHex = (c) => [c.r, c.g, c.b].reduce((hex, v) => (hex << 8) | Math.round(v * 255), 0);
    const rows = [];
    const { scene } = debug.worldScene;
    const afterRender = scene.onAfterRender;
    scene.onAfterRender = function (...args) {
        afterRender.apply(this, args);
        const objects = [...targetLines.unitLines.values()][0];
        rows.push({
            tick: game.currentTick,
            visible: !!objects && objects.root.visible && targetLines.get3DObject().visible,
            lineWidth: objects ? objects.line.material.uniforms.lineWidth.value : null,
            colour: objects ? screenHex(objects.line.material.uniforms.color.value) : null,
            capColour: objects ? objects.srcLineHead.material.color.getHex() : null,
            useDash: objects ? objects.line.material.uniforms.useDash.value : null,
            zoom: camera.zoom,
        });
    };
    await new Promise((resolve) => setTimeout(resolve, forMs));
    scene.onAfterRender = afterRender;
    return rows;
}, SAMPLE_FOR_MS);

const paletteHex = (page, index) => page.evaluate(
    (i) => window.__ra2debug.theater.ovlPalette.getColorAsHex(i), index);

export async function run({ page, config, expect, table, section, log }) {
    const speed = await gameSpeedState(page);
    section('the speed the harness set');
    expect(speed.speed === 4 && config.gameSpeed === 6,
        'the game runs at speed 6 (60 ticks/s -> multiplier 4)', speed);

    const cast = await spawnCast(page, {
        attacker: ['HTNK', ObjectType.Vehicle, 0, 6],
        victim: ['APOC', ObjectType.Vehicle, 4, 6, 'enemy'],
    }, { freeze: ['victim'] });
    log(`  cast ${JSON.stringify(cast)}`);

    const revealed = await revealCast(page);
    // maxZoom 1: the phase-one frame is zoom 1; the cast is small enough to fit.
    const framed = await frameCast(page, null, { maxZoom: 1 });
    log(`  framed ${JSON.stringify(framed)}`);
    section('framing');
    expect(revealed.clear, 'every actor is out of the shroud', revealed);
    expect(framed.visible, 'every actor is on screen', framed);
    expect(framed.shrouded.length === 0, 'and nobody is left in the black', framed);

    const palette8 = await paletteHex(page, 8);
    log(`  theater overlay palette index 8 = #${palette8.toString(16).padStart(6, '0')}`);

    await castSelect(page, 'attacker');
    await markAction(page, {
        caption: 'target-line-fidelity\nthe order line is 2 x zoom meshline wide and palette index 8 (AC-10, AC-11)',
    });

    const phases = [];
    for (const [phase, notches] of [['zoom 1', 0], ['one wheel notch in', 1]]) {
        if (notches) {
            // A real wheel gesture over the canvas centre, then re-frame at the zoom it chose.
            const box = await page.evaluate(() => {
                const rect = window.__ra2debug.renderer.getCanvas().getBoundingClientRect();
                return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
            });
            await page.mouse.move(box.x, box.y);
            for (let i = 0; i < notches; i++) {
                await page.mouse.wheel(0, -120);
                await page.waitForTimeout(400);
            }
            const zoomNow = await page.evaluate(() => window.__ra2debug.worldScene.cameraZoom.getZoom());
            const again = await frameCast(page, null, { maxZoom: zoomNow });
            expect(again.visible, `${phase}: every actor is still on screen`, again);
        }
        await caption(page, `target-line-fidelity\nAC-10 ${phase}: lineWidth must equal 2 x zoom; AC-11: colour = palette 8`);
        const orderTick = await page.evaluate(() => window.__ra2debug.game.currentTick);
        // The recorder starts first, so its first visible frame is the tick the line was shown.
        const sampling = sampleLine(page);
        await castAttack(page, 'attacker', 'victim');
        const rows = await sampling;
        const up = rows.filter((row) => row.visible);
        const zoom = rows[0].zoom;
        phases.push({ phase, rows, up, zoom });
        table(`  ${phase}`, up.slice(0, 6).map((row) => ({
            tick: row.tick, lineWidth: row.lineWidth, zoom: row.zoom,
            colour: '#' + row.colour.toString(16).padStart(6, '0'), useDash: row.useDash,
        })), ['tick', 'lineWidth', 'zoom', 'colour', 'useDash']);

        section(`${phase}: the live order line`);
        expect(up.length > 0, 'the order line shows after the attack order', { samples: rows.length });
        expect(up.every((row) => Math.abs(row.lineWidth - 2 * row.zoom) < WIDTH_TOLERANCE),
            `AC-10 lineWidth equals 2 x zoom (${(2 * zoom).toFixed(4)})`,
            { zoom, widths: [...new Set(up.map((row) => row.lineWidth))] });
        expect(up.every((row) => row.colour === palette8),
            'AC-11 the line reaches the screen as the theater overlay palette index 8',
            { palette8: '#' + palette8.toString(16), colours: [...new Set(up.map((row) => row.colour.toString(16)))] });
        expect(up.every((row) => row.capColour === palette8),
            'AC-11 the caps reach the screen as the same palette index 8',
            { palette8: '#' + palette8.toString(16), capColours: [...new Set(up.map((row) => row.capColour.toString(16)))] });
        expect(up.every((row) => row.useDash === 0), 'the line is undashed', { useDash: up[0].useDash });
        // SPEC-TLINE-7 counts from the tick the line is shown. The order reaches the
        // game several ticks after `orderTick` was read when the page is slow.
        const shownTick = up[0].tick;
        const hiddenAt = rows.find((row) => !row.visible && row.tick > shownTick);
        const hold = hiddenAt ? hiddenAt.tick - shownTick : null;
        log(`  ${phase}: order after tick ${orderTick}, line first seen ${shownTick}, last seen ${up.at(-1).tick},`
            + ` hidden at ${hiddenAt?.tick} = ${hold} ticks after it was shown (~${((hold ?? 0) / 60).toFixed(2)} s at 60 ticks/s, speed 6)`);
        // Judged per sample, not by the first hidden sample: a page stall can leave
        // a gap of ten ticks between samples (757 -> 758 -> 761 … 772 -> 782 seen
        // 2026-11-25), so "first hidden" and "last seen" measure the sampler.
        // Every sample from the first up to shown + 24 must show the line; every
        // sample from shown + 27 on must not (+25/+26 are the margin
        // for a line shown again as the task starts). AC-8/AC-9 pin the
        // exact 24/25 boundary in TargetLines.test.ts.
        const early = rows.filter((row) => row.tick >= shownTick && row.tick - shownTick <= 24);
        const late = rows.filter((row) => row.tick - shownTick >= 27);
        expect(early.length > 0 && early.every((row) => row.visible),
            'every sample within 24 ticks of the first shows the line (SPEC-TLINE-7)',
            { shownTick, early: early.map((row) => [row.tick - shownTick, row.visible]) });
        expect(late.length > 0 && late.every((row) => !row.visible),
            'every sample from 27 ticks after the first on has it hidden (SPEC-TLINE-7)',
            { shownTick, late: late.slice(0, 12).map((row) => [row.tick - shownTick, row.visible]) });
    }

    expect(phases[1].zoom > phases[0].zoom,
        'the wheel notch really changed the zoom',
        { zoom1: phases[0].zoom, zoom2: phases[1].zoom });

    await caption(page, 'Done: the live order line was 2 x zoom wide at both zooms,\ncoloured palette index 8, undashed, ~25 ticks (AC-10, AC-11)');
}
