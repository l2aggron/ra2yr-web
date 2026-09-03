// The cursor keeps the physical mouse's speed, and points where it hits, at
// every pixel ratio and after wheel notches (SPEC-PX-14/18).
//
// The game runs with the pointer LOCKED (`GameScreen.onEnter` calls
// `pointer.lock()`), where the cursor position accumulates `movementX/Y`. Those
// are CSS pixels while the position is in logical pixels, and under the Native
// pixel scale a logical pixel is a DEVICE pixel -- so before the fix the software
// cursor crawled at `1/devicePixelRatio` of the mouse (measured at a 150%
// display: 300 px of mouse travel moved the cursor 200 px on screen).
import { lockPointer, setUiScale, parkCamera, layoutState } from '../lib/layout.mjs';
import { expectClose } from '../lib/report.mjs';

// This scenario measures the camera zoom itself, so the harness leaves the
// game at its own zoom 1 instead of framing it for watching.
export const frame = false;
export const description =
    'With the pointer locked, mouse travel moves the cursor 1:1 on screen at every UI scale, '
    + 'and the same screen point keeps resolving to the same tile across wheel notches';

export const shell = false;

const UI_SCALES = [1, 1.25, 1.5, 0.8];
const MOVE = { x: 300, y: 150 }; // CSS pixels of physical mouse travel.
// Kept to the central band: near an edge the map scrolls under the pointer, and
// then two reads of the same point legitimately disagree.
const POINTS = [[0.40, 0.42], [0.50, 0.50], [0.60, 0.58]];

/** Move the locked cursor by a raw CSS-pixel delta, as the mouse would. */
const moveBy = (page, dx, dy) => page.evaluate(([mx, my]) => {
    const pointer = window.__ra2debug.gameScreen.pointer;
    const canvas = document.querySelector('#ra2web-root canvas');
    const rect = canvas.getBoundingClientRect();
    const logicalPerCss = canvas.clientWidth / rect.width;
    // Park it clear of the clamp at the viewport edges first.
    const position = pointer.getPosition();
    position.x = canvas.clientWidth * 0.25;
    position.y = canvas.clientHeight * 0.25;
    const before = { x: position.x, y: position.y };
    // Read at the moment of the dispatch: an unlocked pointer takes the
    // page-coordinate branch instead and the delta below means nothing.
    const lockedAtDispatch = !!document.pointerLockElement;
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, movementX: mx, movementY: my }));
    const after = { ...pointer.getPosition() };
    return {
        lockedAtDispatch,
        logicalPerCss,
        dxLogical: after.x - before.x,
        dyLogical: after.y - before.y,
        dxOnScreenCss: (after.x - before.x) / logicalPerCss,
        dyOnScreenCss: (after.y - before.y) / logicalPerCss,
    };
}, [dx, dy]);

const readPan = (page) => page.evaluate(() => {
    const pan = window.__ra2debug.worldScene.cameraPan.getPan();
    return [Math.round(pan.x), Math.round(pan.y)];
});

/**
 * Park the camera and wait until it has actually STOPPED there.
 *
 * Parking is a single setPan, and a scroll already in flight keeps moving the
 * camera afterwards -- at 60 ticks/s far enough inside the read window below to
 * make two reads of the same screen point legitimately disagree (measured: pan
 * y 1769 -> 1448 between samples). Re-parking inside the read loop instead
 * would perturb the very mapping being measured, so the camera is brought to a
 * standstill first and then left alone.
 */
async function parkAndSettle(page, attempts = 12) {
    let previous = null;
    for (let i = 0; i < attempts; i++) {
        await parkCamera(page);
        await page.waitForTimeout(200);
        const pan = await readPan(page);
        if (previous && pan[0] === previous[0] && pan[1] === previous[1]) return pan;
        previous = pan;
    }
    return previous;
}

/** Put the cursor at a fraction of the painted canvas and read what is hovered. */
async function hoverAt(page, fx, fy) {
    await parkAndSettle(page);
    await page.evaluate(([x, y]) => {
        const pointer = window.__ra2debug.gameScreen.pointer;
        const canvas = document.querySelector('#ra2web-root canvas');
        const rect = canvas.getBoundingClientRect();
        const scale = canvas.clientWidth / rect.width;
        const clientX = rect.left + rect.width * x;
        const clientY = rect.top + rect.height * y;
        const position = pointer.getPosition();
        position.x = (clientX - rect.left) * scale;
        position.y = (clientY - rect.top) * scale;
        canvas.dispatchEvent(new MouseEvent('mousemove',
            { bubbles: true, clientX, clientY, pageX: clientX, pageY: clientY }));
    }, [fx, fy]);
    // The hover is published by the world interaction on a later frame, not
    // synchronously inside the event handler, and for a few frames after a
    // layout change it is still the pre-change value (or none at all). Sample
    // until two consecutive reads agree rather than guessing a delay.
    const read = () => page.evaluate(() => {
        const debug = window.__ra2debug;
        const hover = debug.worldInteraction?.getCurrentHover?.();
        const pan = debug.worldScene.cameraPan.getPan();
        return {
            pointer: { ...debug.gameScreen.pointer.getPosition() },
            tile: hover?.tile ? [hover.tile.rx, hover.tile.ry] : null,
            zoom: debug.worldScene.cameraZoom.getZoom(),
            pan: [Math.round(pan.x), Math.round(pan.y)],
        };
    });
    let previous = null;
    for (let i = 0; i < 12; i++) {
        await page.waitForTimeout(250);
        const current = await read();
        if (previous && current.tile !== null
            && JSON.stringify(current.tile) === JSON.stringify(previous.tile)) {
            return current;
        }
        previous = current;
    }
    return previous;
}

/** Two samples only compare if the camera stayed put between them. */
const sameCamera = (a, b) => JSON.stringify(a.pan) === JSON.stringify(b.pan) && a.zoom === b.zoom;

export async function run({ page, expect, table, section, log }) {
    const locked = await lockPointer(page);
    section('the mode the game actually runs in');
    expect(locked === true, 'the pointer lock is held', { locked });

    const speedRows = [];
    for (const ui of UI_SCALES) {
        await setUiScale(page, ui);
        // Re-acquired, not assumed: the browser drops the lock on its own (a
        // focus change is enough), and a run that quietly measures the unlocked
        // path reports the wrong number instead of failing.
        const stillLocked = await lockPointer(page);
        expect(stillLocked === true, `ui=${ui}: the pointer lock is held before measuring`);
        const state = await layoutState(page);
        const moved = await moveBy(page, MOVE.x, MOVE.y);
        speedRows.push({
            ui, ratio: state.ratio, dpr: state.dpr,
            logicalPerCss: +moved.logicalPerCss.toFixed(4),
            dxLogical: +moved.dxLogical.toFixed(1), dyLogical: +moved.dyLogical.toFixed(1),
            dxOnScreenCss: +moved.dxOnScreenCss.toFixed(1),
            dyOnScreenCss: +moved.dyOnScreenCss.toFixed(1),
            lockedAtDispatch: moved.lockedAtDispatch,
        });

        section(`cursor speed at ui=${ui}`);
        expect(moved.lockedAtDispatch === true,
            `ui=${ui}: still locked at the moment the movement was dispatched`);
        expectClose(moved.dxOnScreenCss, MOVE.x, 1,
            `ui=${ui}: ${MOVE.x} px of mouse moves the cursor ${MOVE.x} px on screen`);
        expectClose(moved.dyOnScreenCss, MOVE.y, 1,
            `ui=${ui}: ${MOVE.y} px of mouse moves the cursor ${MOVE.y} px on screen`);
        // The same statement in logical pixels: the delta carries the display scale.
        expectClose(moved.dxLogical, MOVE.x * moved.logicalPerCss, 1,
            `ui=${ui}: the delta was converted to logical pixels`);

        // --- the mapping is stable and survives a camera zoom ---------------
        let zoomBefore = null;
        for (const [label, notches] of [['', 0], [' after 2 wheel notches', 2]]) {
            for (let i = 0; i < notches; i++) {
                await page.mouse.wheel(0, -120);
                await page.waitForTimeout(700);
            }
            const rows = [];
            for (const point of POINTS) rows.push(await hoverAt(page, ...point));
            const back = await hoverAt(page, ...POINTS[0]);
            const tag = `ui=${ui}${label}`;
            log(`  ${tag} (zoom ${rows[0].zoom.toFixed(4)}, pan ${rows[0].pan}) hover: `
                + rows.map((row) => `${row.tile}`).join(' | ') + ` | back ${back.tile}`);

            section(`pointer -> world mapping, ${tag}`);
            expect(rows.every((row) => sameCamera(row, rows[0])) && sameCamera(back, rows[0]),
                `${tag}: the camera stayed parked across the samples`,
                { cameras: rows.map((row) => `${row.pan}@${row.zoom}`) });
            expect(rows[0].tile !== null, `${tag}: the pointer resolves to a map tile`,
                { tile: rows[0].tile });
            expect(JSON.stringify(back.tile) === JSON.stringify(rows[0].tile),
                `${tag}: returning to the same screen point gives the same tile`,
                { first: rows[0].tile, back: back.tile });
            expect(JSON.stringify(rows[0].tile) !== JSON.stringify(rows[2].tile),
                `${tag}: distinct screen points give distinct tiles`,
                { a: rows[0].tile, c: rows[2].tile });
            if (notches) {
                expect(rows[0].zoom !== zoomBefore, `${tag}: the wheel really changed the camera zoom`,
                    { from: zoomBefore, to: rows[0].zoom });
                for (let i = 0; i < notches; i++) {
                    await page.mouse.wheel(0, 120);
                    await page.waitForTimeout(700);
                }
            } else {
                zoomBefore = rows[0].zoom;
            }
        }
    }
    table('  cursor speed per UI scale', speedRows,
        ['ui', 'ratio', 'dpr', 'logicalPerCss', 'dxLogical', 'dyLogical', 'dxOnScreenCss', 'dyOnScreenCss', 'lockedAtDispatch']);

    await setUiScale(page, 1);
}
