// Ctrl+wheel is the HUD-size knob, and it does not cost the pixel-exact render
// (SPEC-PX-13/16/17/19).
//
// The player sizes the control panel with Ctrl+wheel and the battlefield with the
// plain wheel; the two together are how the view gets tuned. In Native the
// browser's own page zoom cannot move the layout (see browser-zoom-invariance),
// so the app owns the gesture and steps its own UI scale `r`: the logical
// viewport becomes the window in device pixels divided by `r`, the root is scaled
// by `r / devicePixelRatio`, and the pixel ratio follows `r` up to the 800x600 cap.
import { setUiScale, ctrlWheel, layoutState } from '../lib/layout.mjs';
import { expectClose, expectEqual } from '../lib/report.mjs';

// This scenario measures the camera zoom itself, so the harness leaves the
// game at its own zoom 1 instead of framing it for watching.
export const frame = false;
export const description =
    'Ctrl+wheel steps the in-app UI scale: the pixel ratio follows it exactly, the root never overflows, '
    + 'and the camera re-snaps onto the device lattice';

// The fullscreen/windowed branch is not what this asks about, but `?shell=1`
// also freezes the layout path, so it boots on the plain URL like its siblings.
export const shell = false;
export const consoleFilter = /updateViewportSize/;

// Must match UI_SCALE_STEPS in src/gui/Viewport.ts.
const STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const LATTICE = 15; // Coords.ISO_TILE_SIZE / 2, the finest ground-lattice step.

function assertLayout(expect, tag, state) {
    const fit = Math.min(state.inner[0] * state.dpr / 800, state.inner[1] * state.dpr / 600);
    // innerHeight is rounded up on a fractional display; the game sizes itself by the whole pixels below.
    expectClose(state.ratio, Math.min(state.ui, fit), state.ui < fit ? 1e-5 : state.dpr / 600, `${tag}: the HUD fits the window`);
    expect(state.rootTop >= -1, `${tag}: the root does not overflow the top of the window`,
        { rootTop: +state.rootTop.toFixed(2) });
    expect(state.rootBottom - state.inner[1] <= 1,
        `${tag}: the root does not overflow the bottom of the window`,
        { rootBottom: +state.rootBottom.toFixed(2), innerHeight: state.inner[1] });
    expectClose(state.backingOverDevice[0], 1, 1e-4,
        `${tag}: backing store == the device size the canvas occupies (SPEC-PX-1)`);
    expectClose(state.backingOverDevice[1], 1, 1e-4,
        `${tag}: backing store height == the device height (SPEC-PX-1)`);
    const lattice = state.zoom * state.ratio * LATTICE;
    expectClose(lattice, Math.round(lattice), 1e-6,
        `${tag}: zoom x ratio x ${LATTICE} is a whole number of device pixels (SPEC-PX-8)`);
}

export async function run({ page, expect, table, section, log }) {
    const base = await layoutState(page);
    const rows = [{ step: 'default', ui: base.ui, ratio: base.ratio, logical: base.logical, zoom: base.zoom }];

    section('the default is retail 1:1');
    expectEqual(base.ui, 1, 'the default UI scale is 1');
    expectEqual(base.ratio, 1, 'at the default scale the pixel ratio is exactly 1 (retail 1:1)');
    assertLayout(expect, 'default', base);

    // --- Ctrl+wheel up: the HUD grows, the battlefield shrinks --------------
    await page.mouse.move(400, 300);
    let index = STEPS.indexOf(1);
    let previousLogicalWidth = base.logical[0];
    const walked = [];
    for (let i = 0; i < 3; i++) {
        await ctrlWheel(page, -120);
        index++;
        const state = await layoutState(page);
        walked.push({ step: `up x${i + 1}`, want: STEPS[index], state, previousLogicalWidth });
        rows.push({ step: `up x${i + 1}`, ui: state.ui, ratio: state.ratio, logical: state.logical, zoom: state.zoom });
        previousLogicalWidth = state.logical[0];
    }
    // --- and back down, past the default, to the small-HUD side ------------
    for (let i = 0; i < 5; i++) {
        await ctrlWheel(page, 120);
        index--;
        const state = await layoutState(page);
        walked.push({ step: `down x${i + 1}`, want: STEPS[index], state, previousLogicalWidth, down: true });
        rows.push({ step: `down x${i + 1}`, ui: state.ui, ratio: state.ratio, logical: state.logical, zoom: state.zoom });
        previousLogicalWidth = state.logical[0];
    }
    table('  Ctrl+wheel walk', rows, ['step', 'ui', 'ratio', 'logical', 'zoom']);

    section('every step is a preset, and the layout holds at each');
    for (const entry of walked) {
        expectEqual(entry.state.ui, entry.want, `${entry.step}: the UI scale walked one preset step`);
        expect(entry.down
            ? entry.state.logical[0] >= entry.previousLogicalWidth
            : entry.state.logical[0] <= entry.previousLogicalWidth,
        entry.down
            ? `${entry.step}: a smaller scale means more logical pixels across`
            : `${entry.step}: a larger scale means fewer logical pixels across (a bigger HUD)`,
        { logicalWidth: entry.state.logical[0], previous: entry.previousLogicalWidth });
        expectClose(entry.state.zoom * entry.state.ratio, base.zoom * base.ratio, 1e-5,
            `${entry.step}: Ctrl+wheel preserves map texels`);
        assertLayout(expect, entry.step, entry.state);
    }

    // --- Ctrl+0 resets to retail's mapping ---------------------------------
    section('Ctrl+0 goes back to retail 1:1');
    await page.keyboard.down('Control');
    await page.keyboard.press('0');
    await page.keyboard.up('Control');
    await page.waitForTimeout(1000);
    const reset = await layoutState(page);
    log(`  Ctrl+0: ui=${reset.ui} ratio=${reset.ratio} logical=${reset.logical}`);
    expectEqual(reset.ui, 1, 'Ctrl+0 returns the UI scale to 1');
    expectEqual(reset.ratio, 1, 'Ctrl+0 returns the pixel ratio to 1');
    expectEqual(reset.logical, base.logical, 'Ctrl+0 restores the default logical viewport');

    // --- a plain wheel is still only the camera ----------------------------
    section('a plain wheel is still only the camera');
    await page.mouse.wheel(0, -120);
    await page.waitForTimeout(800);
    const plain = await layoutState(page);
    expectEqual(plain.ui, reset.ui, 'a plain wheel leaves the UI scale alone');
    expect(plain.zoom !== reset.zoom, 'a plain wheel still zooms the camera',
        { from: reset.zoom, to: plain.zoom });
    assertLayout(expect, 'after a plain wheel', plain);
    await page.mouse.wheel(0, 120);
    await page.waitForTimeout(800);

    // --- Scaled leaves the gesture to the browser --------------------------
    section('who owns Ctrl+wheel, per pixel-scale mode');
    const dispatchCtrlWheel = () => page.evaluate(() => new Promise((resolve) => {
        const canvas = document.querySelector('#ra2web-root canvas');
        const before = window.__ra2debug.generalOptions.graphics.uiScale.value;
        const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -120 });
        canvas.dispatchEvent(event);
        setTimeout(() => resolve({
            defaultPrevented: event.defaultPrevented,
            before,
            after: window.__ra2debug.generalOptions.graphics.uiScale.value,
        }), 300);
    }));

    const native = await dispatchCtrlWheel();
    expect(native.defaultPrevented === true,
        'Native cancels Ctrl+wheel so the browser zoom never fires', native);
    expect(native.after !== native.before, 'Native steps the UI scale on that same event',
        { from: native.before, to: native.after });

    await page.evaluate(() => { window.__ra2debug.generalOptions.graphics.pixelScale.value = 1; });
    await page.waitForTimeout(1200);
    const scaled = await dispatchCtrlWheel();
    expect(scaled.defaultPrevented === false,
        'Scaled does NOT cancel Ctrl+wheel: the browser page zoom still applies', scaled);
    expectEqual(scaled.after, scaled.before, 'Scaled leaves the UI scale untouched');

    // Leave the profile on the defaults so a re-run starts where this one did.
    await page.evaluate(() => { window.__ra2debug.generalOptions.graphics.pixelScale.value = 0; });
    await setUiScale(page, 1);
}
