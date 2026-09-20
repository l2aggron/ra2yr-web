// Arming a superweapon and putting the pointer on a tile: what every scenario
// about the armed state needs, and what two of them were about to duplicate
// (superweapon-range-indicator's rings, superweapon-cursors' cursor blocks).
//
// The mode is entered through CombatantUi.activateSpecialMode -- the very call
// the sidebar's cameo click makes once the weapon is Ready -- because
// WorldInteraction.setMode is what runs the mode's enter()/hover() and hands it
// the pointer.

/** Where a fraction of the painted canvas is, in client coordinates. */
const canvasPoint = (page, fx, fy) => page.evaluate(([x, y]) => {
    const rect = document.querySelector('#ra2web-root canvas').getBoundingClientRect();
    return { x: rect.left + rect.width * x, y: rect.top + rect.height * y };
}, [fx, fy]);

/** Read in the page: the tile the world interaction currently reports. */
const readHover = () => {
    const debug = window.__ra2debug;
    const tile = debug.worldInteraction?.getCurrentHover?.()?.tile;
    return tile ? { rx: tile.rx, ry: tile.ry, z: tile.z } : null;
};

/**
 * Arm `special` the way the sidebar does; returns the rules the armed mode reads.
 *
 * The e2e lobby runs with the Superweapons option off, so a spawned building
 * grants nothing (SuperWeaponTrait.ts:30) -- the weapon is granted the way a
 * crate or a trigger does (CrateGeneratorTrait.ts:419), Ready at once, because
 * CombatantUi drops the mode on the next frame if the player does not hold a
 * weapon of the armed type (CombatantUi.tsx:190-197).
 */
export const arm = (page, special) => page.evaluate((name) => {
    const debug = window.__ra2debug;
    const rules = debug.game.rules.getSuperWeapon(name);
    const trait = debug.localPlayer.superWeaponsTrait;
    let owned = trait.get(name);
    const granted = !owned;
    if (!owned) {
        owned = debug.game.createSuperWeapon(name, debug.localPlayer, true);
        trait.add(owned);
    } else if (owned.chargeTicks > 0) {
        // The sidebar only arms a Ready weapon (CombatantUi.tsx:409).
        owned.chargeTicks = 0;
        owned.status = 2; /* SuperWeaponStatus.Ready -- SuperWeapon.ts:3-7 */
    }
    debug.gameScreen.playerUi.activateSpecialMode(rules);
    const mode = debug.worldInteraction.getMode();
    return {
        armed: mode?.superWeaponType === rules.type,
        status: owned.status,
        range: rules.range, lineMultiplier: rules.lineMultiplier,
        expectedRings: rules.lineMultiplier > 0 ? Math.floor(rules.lineMultiplier * rules.range) + 1 : 1,
        granted,
    };
}, special);

/** Leave whatever interaction mode is current, back to the default action. */
export const dropMode = (page) => page.evaluate(() => {
    window.__ra2debug.worldInteraction.setMode(undefined);
    return window.__ra2debug.worldInteraction.getMode() === undefined;
});

/**
 * Put the cursor on a fraction of the canvas and wait for the hover to settle
 * on a tile. Returns the client point and that tile.
 *
 * Two routes, because the game runs with the pointer LOCKED (`GameScreen.onEnter`
 * calls `pointer.lock()`) and a locked Pointer ignores page coordinates -- it
 * accumulates `movementX/Y` instead (`Pointer.onMouseMove`). Locked, the
 * position is written directly and a mousemove is dispatched to make the world
 * interaction re-read it, the way wheel-zoom-cursor-hit does; unlocked, the real
 * mouse is moved, which is what a scenario without a lock wants.
 */
export async function hoverAt(page, fx, fy, { polls = 12, pollMs = 150 } = {}) {
    const point = await canvasPoint(page, fx, fy);
    const locked = await page.evaluate(() => !!document.pointerLockElement);
    if (locked) {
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
    } else {
        await page.mouse.move(point.x, point.y, { steps: 3 });
    }
    let previous = null;
    for (let i = 0; i < polls; i++) {
        await page.waitForTimeout(pollMs);
        const current = await page.evaluate(readHover);
        if (previous && current && JSON.stringify(current) === JSON.stringify(previous)) {
            return { point, tile: current, locked };
        }
        previous = current;
    }
    throw new Error(`hover never settled on a tile at ${JSON.stringify(point)} (locked=${locked})`);
}

/**
 * Move the cursor by a pixel without changing which tile it is over, so a mode
 * that only acts on a hover EVENT (SellMode and RepairMode publish their cursor
 * from the render frame after a hover, SpecialActionMode straight from hover())
 * gets one after it was entered.
 */
export const nudgePointer = (page, dx = 1, dy = 0) => page.evaluate(([mx, my]) => {
    const pointer = window.__ra2debug.gameScreen.pointer;
    const canvas = document.querySelector('#ra2web-root canvas');
    if (document.pointerLockElement) {
        const position = pointer.getPosition();
        position.x += mx;
        position.y += my;
        canvas.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, movementX: 0, movementY: 0 }));
    } else {
        const rect = canvas.getBoundingClientRect();
        const position = pointer.getPosition();
        const clientX = rect.left + position.x + mx;
        const clientY = rect.top + position.y + my;
        canvas.dispatchEvent(new MouseEvent('mousemove',
            { bubbles: true, clientX, clientY, pageX: clientX, pageY: clientY }));
    }
    return { ...pointer.getPosition() };
}, [dx, dy]);
