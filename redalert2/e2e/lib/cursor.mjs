// Driving the REAL cursor: aim it at a map cell or at an object, and read back
// what the game thinks is under it.
//
// Extracted from `dominator-strike`, which needed to fire a superweapon at a
// named cell; `slave-miner-order-lockout-cursor` needs the same aiming to ask
// what pointer the game offers over ground and over an enemy. Screen-to-tile
// is calibrated live rather than computed from `IsoCoords` because the page's
// CSS pixels and the engine's device pixels differ by the device scale factor.

/** The canvas point at a fraction of its box, for a real mouse move or click. */
export const canvasPoint = (page, fx, fy) => page.evaluate(([x, y]) => {
    const rect = document.querySelector('#ra2web-root canvas').getBoundingClientRect();
    return { x: rect.left + rect.width * x, y: rect.top + rect.height * y };
}, [fx, fy]);

/**
 * What the game has under the cursor right now: the cell, and the object the
 * entity raycast picked (`MapHoverHandler.getCurrentHover`, the same value
 * `WorldInteraction` feeds to `DefaultActionHandler`). `null` when the cursor
 * is over no cell at all.
 */
export const readHover = () => {
    const debug = window.__ra2debug;
    const hover = debug.worldInteraction?.getCurrentHover?.();
    const tile = hover?.tile;
    if (!tile) return null;
    const object = hover.gameObject;
    return {
        tile: { rx: tile.rx, ry: tile.ry, z: tile.z },
        object: object
            ? {
                id: object.id,
                name: object.name,
                mine: object.owner === debug.localPlayer,
            }
            : null,
    };
};

/**
 * The pointer type the game is showing (`Pointer.pointerType`, set by
 * `WorldInteraction.updateDefaultAction` from `DefaultActionHandler`). It is
 * refreshed on a frame at 15 Hz at the slowest, so a read that follows a move
 * by a few hundred ms sees the answer to that move.
 */
export const pointerType = (page) =>
    page.evaluate(() => window.__ra2debug.gameScreen?.pointer?.pointerType ?? null);

/** Move the real mouse to an absolute page point and read what it hovers. */
export async function hoverAt(page, point, { settleMs = 150 } = {}) {
    await page.mouse.move(point.x, point.y, { steps: 3 });
    await page.waitForTimeout(settleMs);
    const hover = await page.evaluate(readHover);
    if (!hover) throw new Error(`the cursor at ${JSON.stringify(point)} is over no tile`);
    return { point, ...hover };
}

/**
 * Aim the real cursor at a NAMED tile, and report the point and the cell it
 * actually landed on.
 *
 * Not the canvas centre: which cell that is depends on where `frameCast` left
 * the camera, and a map-edge clamp moves it several tiles off the cast -- the
 * first run of dominator-strike's phase 2 hovered 67,25 with the cast at
 * 71..75,17..20. Screen-to-tile is affine (an iso projection plus a pan), so
 * probe moves of a known pixel step give the 2x2 that maps pixels to cells, and
 * inverting it turns the wanted cell into a cursor offset.
 *
 * The 2x2 is estimated from INTEGER cell readings, so it carries a rounding
 * error; the probes straddle the centre to double the baseline and the
 * correction is applied repeatedly. A cursor that still has not landed exactly
 * is not an error -- `onTarget` says so and the caller can fire at the cell the
 * cursor really holds, which is on screen by construction. Asserting the exact
 * cell instead would make a scenario fail over a pixel, not over the game.
 */
export async function hoverOnTile(page, target) {
    const base = await canvasPoint(page, 0.5, 0.5);
    const STEP = 160;
    const atBase = await hoverAt(page, base);
    const right = await hoverAt(page, { x: base.x + STEP, y: base.y });
    const left = await hoverAt(page, { x: base.x - STEP, y: base.y });
    const down = await hoverAt(page, { x: base.x, y: base.y + STEP });
    const up = await hoverAt(page, { x: base.x, y: base.y - STEP });
    const span = 2 * STEP;
    const m = [
        [(right.tile.rx - left.tile.rx) / span, (down.tile.rx - up.tile.rx) / span],
        [(right.tile.ry - left.tile.ry) / span, (down.tile.ry - up.tile.ry) / span],
    ];
    const det = m[0][0] * m[1][1] - m[0][1] * m[1][0];
    if (!det) {
        throw new Error('the cursor-to-tile map is degenerate: '
            + JSON.stringify({ atBase, right, left, down, up }));
    }
    let point = { ...base };
    let hover = atBase;
    for (let attempt = 0; attempt < 6
        && (hover.tile.rx !== target.rx || hover.tile.ry !== target.ry); attempt++) {
        const wantRx = target.rx - hover.tile.rx;
        const wantRy = target.ry - hover.tile.ry;
        point = {
            x: point.x + (m[1][1] * wantRx - m[0][1] * wantRy) / det,
            y: point.y + (-m[1][0] * wantRx + m[0][0] * wantRy) / det,
        };
        hover = await hoverAt(page, point);
    }
    return {
        point,
        tile: hover.tile,
        object: hover.object,
        onTarget: hover.tile.rx === target.rx && hover.tile.ry === target.ry,
    };
}

/**
 * The page point an object is DRAWN at.
 *
 * `helpers.getOwnedUnitClickPointById` answers this for the local player's
 * units only (`GameScreen.resolveOwnedUnitById` throws for anything else), and
 * half the interesting hover targets are the enemy's, so the projection is
 * done here the way `GameScreen.projectWorldPointToCanvasPoint` does it:
 * renderable position -> camera projection -> viewport pixels -> client
 * pixels, the last step through the ratio between the canvas box and its
 * logical size, which the root's transform can shrink.
 */
export const objectClickPoint = (page, id) => page.evaluate((objectId) => {
    const debug = window.__ra2debug;
    const object = debug.game.getObjectById(objectId);
    if (!object) return { error: `no object ${objectId} on the field` };
    const renderable = debug.renderableManager?.getRenderableByGameObject(object);
    if (!renderable) return { error: `no renderable for object ${objectId}` };
    const scene = debug.worldScene;
    const world = (renderable.getPosition?.()?.clone?.()
        ?? object.position.worldPosition.clone()).project(scene.camera);
    const viewportX = scene.viewport.x + ((world.x + 1) / 2) * scene.viewport.width;
    const viewportY = scene.viewport.y + ((1 - world.y) / 2) * scene.viewport.height;
    const canvas = document.querySelector('#ra2web-root canvas');
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.clientWidth ? rect.width / canvas.clientWidth : 1;
    const scaleY = canvas.clientHeight ? rect.height / canvas.clientHeight : 1;
    return {
        x: rect.left + viewportX * scaleX,
        y: rect.top + viewportY * scaleY,
        viewportX, viewportY,
    };
}, id);

/**
 * Put the cursor on a specific OBJECT rather than on a cell. Its drawn point is
 * where the pick should land, but infantry stand on sub-cell slots and a sprite
 * is picked by its own geometry, so a few pixels around it are tried before
 * giving up -- and `found` says whether the hover really holds it.
 */
export async function hoverOnObject(page, objectId, { pixels = 6, rings = 3 } = {}) {
    const at = await objectClickPoint(page, objectId);
    if (at.error) throw new Error(`hoverOnObject: ${at.error}`);
    const offsets = [[0, 0]];
    for (let ring = 1; ring <= rings; ring++) {
        for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0], [-1, -1], [1, -1]]) {
            offsets.push([dx * ring * pixels, dy * ring * pixels]);
        }
    }
    const tried = [];
    for (const [dx, dy] of offsets) {
        const hover = await hoverAt(page, { x: at.x + dx, y: at.y + dy }, { settleMs: 120 });
        tried.push({ dx, dy, tile: hover.tile, object: hover.object });
        if (hover.object?.id === objectId) return { ...hover, found: true, tries: tried.length };
    }
    const last = tried[tried.length - 1];
    return {
        point: { x: at.x, y: at.y }, tile: last.tile, object: last.object,
        found: false, tried,
    };
}

/**
 * The samples whose frame is not the one a loop of `count` frames at `interval` ms shows at that time.
 *
 * The check goes by time and not by the step between two samples: a stalled page skips samples, and the loop
 * catches up on the next frame (2026-12-27: 1 frame lost in one reading, a whole turn of 10 in another).
 * One frame of slack covers the unknown phase of the first sample. A sample may precede the update of its own
 * animation frame, so the time of the sample before it is accepted too.
 */
export function offPhase(rows, first, count, interval) {
    const distance = (row, at) => {
        const due = (rows[0].frame - first) + (at.t - rows[0].t) * 1000 / interval;
        const gap = (((row.frame - first - due) % count) + count) % count;
        return Math.min(gap, count - gap);
    };
    return rows.filter((row, i) => distance(row, row) > 1.05 && (i === 0 || distance(row, rows[i - 1]) > 1.05))
        .map(({ t, frame }) => ({ t, frame }));
}
