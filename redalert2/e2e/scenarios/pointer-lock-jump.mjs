// The locked cursor does not leap: on an OS-adjusted lock a movement spike is
// discarded, counted and logged; on a raw lock it is applied and counted as a
// fast move; a lost lock is followed, counted and taken back on a click
// (SPEC-PTR-1..8; task yr-pointer-lock-cursor-jump AC-1..AC-5, AC-9, AC-11, AC-13).
//
// The owner saw the cursor "jump to the screen edge or speed up very sharply".
// Chromium on Windows takes a lock without `unadjustedMovement` (the default:
// mouse acceleration on) by warping the hidden OS cursor to the window centre
// whenever it enters a 15% border band, and Blink computes movementX/Y as the
// SCREEN-position difference between two dispatched events, so an OS move that
// races the warp arrives as one movement of 35% or more of the window.
//
// What this run can prove, and what it cannot. Playwright's mouse is CDP
// `Input.dispatchMouseEvent`: it bypasses the OS cursor, so Chromium never warps
// anything here and the race itself cannot be produced. What the page does see
// is the same thing the race delivers -- a mousemove with a huge movementX under
// a real pointer lock -- because Blink derives movementX from the dispatched
// screen positions on this path too. The scenario prints the movementX the page
// received next to the cursor's response, so it shows the event really carried
// the jump through the game's own listener. The lock is ended by the page
// (`document.exitPointerLock`), not by Esc: Chromium's gesture rule and its
// 1250 ms Esc cooldown (pointer_lock_controller.cc) apply only to a user exit
// and are decided by the source, not by this run.
//
// Cast: the only participant is the drawn cursor, kept on the canvas by its
// clamp; nothing is spawned in the world, so there is no shroud or framing to
// check (revealCast/frameCast do not apply). Speed 6 is the harness default.
import { lockPointer } from '../lib/layout.mjs';
import { gameSpeedState } from '../lib/browser.mjs';
import { caption, markAction } from '../lib/game.mjs';
import { expectClose } from '../lib/report.mjs';

export const description =
    'Under a real pointer lock a huge movementX is discarded, counted and logged; '
    + 'a lost lock holds the cursor, then follows the OS pointer, and a click takes it back';

const HAND_STEP = 15;      // CSS px per delivered event: brisk hand movement
const HAND_STEPS = 12;
const LEAK_FRACTION = 0.4; // of the canvas width: a recentre from the 15% band covers 35%+
const LOG_GAP_MS = 1200;   // over the game's 1000 ms log interval, so each jump gets its own line

/** Count every mousemove the page receives, with its raw movement, before the game's handler. */
const installTap = (page) => page.evaluate(() => {
    if (window.__ptrTap) return;
    const tap = { events: [] };
    document.addEventListener('mousemove', (event) => {
        tap.events.push({ mx: event.movementX, my: event.movementY, locked: !!document.pointerLockElement });
    }, true);
    window.__ptrTap = tap;
});

/** The state a step is judged on, in one read. */
const read = (page) => page.evaluate(() => {
    const pointer = window.__ra2debug.gameScreen.pointer;
    const canvas = document.querySelector('#ra2web-root canvas');
    const rect = canvas.getBoundingClientRect();
    const events = window.__ptrTap.events;
    return {
        position: { ...pointer.getPosition() },
        locked: !!document.pointerLockElement,
        stats: pointer.getJumpStats ? { ...pointer.getJumpStats() } : null,
        events: events.length,
        lastEvent: events[events.length - 1] ?? null,
        rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
        logical: { width: canvas.clientWidth, height: canvas.clientHeight },
        logicalPerCss: canvas.clientWidth / rect.width,
    };
});

/** Put the drawn cursor at a fraction of the canvas without an event. */
const place = (page, fx, fy) => page.evaluate(([x, y]) => {
    const pointer = window.__ra2debug.gameScreen.pointer;
    const canvas = document.querySelector('#ra2web-root canvas');
    const position = pointer.getPosition();
    position.x = canvas.clientWidth * x;
    position.y = canvas.clientHeight * y;
}, [fx, fy]);

/** One delivered mousemove: the Playwright mouse jumps straight to (x, y). */
async function step(page, mouse, x, y) {
    mouse.x = x;
    mouse.y = y;
    const before = await read(page);
    await page.mouse.move(x, y, { steps: 1 });
    await page.waitForTimeout(60);
    const after = await read(page);
    return { before, after, events: after.events - before.events };
}

/** Walk the Playwright mouse to (x, y) in hand-sized events, none of them a spike. */
async function walk(page, mouse, x, y) {
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(x - mouse.x), Math.abs(y - mouse.y)) / HAND_STEP));
    await page.mouse.move(x, y, { steps: n });
    mouse.x = x;
    mouse.y = y;
    await page.waitForTimeout(60);
}

const tickOf = (page) => page.evaluate(() => window.__ra2debug.game?.currentTick ?? null);

export async function run({ page, expect, table, section, log }) {
    const lines = [];
    page.on('console', (message) => {
        const text = message.text();
        if (text.startsWith('[pointer]')) lines.push({ type: message.type(), text });
    });
    await installTap(page);
    await caption(page, 'pointer-lock-jump | taking the pointer lock');
    // Put the Playwright mouse where every later step assumes it is, in
    // hand-sized events: lockPointer clicks there only when no lock is held yet.
    await page.mouse.move(500, 300, { steps: 40 });
    const locked = await lockPointer(page);
    section('the mode the game runs in');
    expect(locked === true, 'the pointer lock is held', { locked });
    const start = await read(page);
    expect(start.stats !== null, 'the pointer exposes its jump counters', { stats: start.stats });
    const mouse = { x: 500, y: 300 };
    const speed = await gameSpeedState(page);
    const { rect } = start;
    const at = (fx, fy) => ({ x: Math.round(rect.left + rect.width * fx), y: Math.round(rect.top + rect.height * fy) });
    const t0 = await tickOf(page);
    const wall0 = Date.now();
    await markAction(page, { caption: 'AC-3 | locked: hand-sized steps move the cursor 1:1' });

    // --- AC-3: the hand ---------------------------------------------------
    await walk(page, mouse, at(0.3, 0.5).x, at(0.3, 0.5).y);
    await place(page, 0.3, 0.5);
    const handRows = [];
    for (let i = 0; i < HAND_STEPS; i++) {
        const s = await step(page, mouse, mouse.x + HAND_STEP, mouse.y + (i % 2 ? 4 : -4));
        handRows.push({
            i, received: s.after.lastEvent ? `${s.after.lastEvent.mx},${s.after.lastEvent.my}` : 'none',
            dxLogical: +(s.after.position.x - s.before.position.x).toFixed(2),
            dyLogical: +(s.after.position.y - s.before.position.y).toFixed(2),
            locked: s.after.locked,
        });
        section(`AC-3 hand step ${i}`);
        expect(s.after.locked, `step ${i}: still locked`);
        expect(s.events >= 1, `step ${i}: the page received the mousemove`, { events: s.events });
        expect(s.after.lastEvent?.mx === HAND_STEP, `step ${i}: movementX is the step (${HAND_STEP})`,
            { received: s.after.lastEvent });
        expectClose(s.after.position.x - s.before.position.x, HAND_STEP * s.after.logicalPerCss, 0.5,
            `step ${i}: the cursor moved the converted step`);
    }
    table('  hand steps (CSS px in, logical px out)', handRows, ['i', 'received', 'dxLogical', 'dyLogical', 'locked']);
    expect((await read(page)).stats.discarded === start.stats.discarded, 'AC-5: no hand step was discarded');

    // --- AC-5, AC-4, AC-11: one spike ---------------------------------------
    await caption(page, 'AC-5 AC-4 AC-11 | one huge movementX (a leaked recentre)\nthe cursor stays put; it is counted and logged');
    await walk(page, mouse, at(0.7, 0.5).x, at(0.7, 0.5).y);
    await place(page, 0.5, 0.5);
    await page.waitForTimeout(LOG_GAP_MS);
    const leak = Math.round(LEAK_FRACTION * rect.width);
    const linesBefore = lines.length;
    const single = await step(page, mouse, mouse.x - leak, mouse.y);
    section('AC-5 a single spike');
    expect(single.after.lastEvent?.mx === -leak, `the page received movementX ${-leak} under the lock`,
        { received: single.after.lastEvent, locked: single.after.locked });
    expectClose(single.after.position.x, single.before.position.x, 0.01,
        'the cursor did not move on the spike');
    expect(single.after.stats.discarded === single.before.stats.discarded + 1, 'AC-4: the counter counted it',
        { before: single.before.stats.discarded, after: single.after.stats.discarded });
    expect(lines.length === linesBefore + 1 && lines[lines.length - 1].text.includes('discarded'),
        'AC-11: one [pointer] warning names the discarded move', { lines: lines.slice(linesBefore) });
    await page.waitForTimeout(800);

    // --- AC-5, AC-4: an out-and-back pair near the right edge ---------------
    await caption(page, 'AC-5 AC-4 | an out-and-back spike pair near the right edge\nthe cursor must not park at the edge');
    await walk(page, mouse, at(0.3, 0.5).x, at(0.3, 0.5).y);
    await place(page, 0.85, 0.5);
    await page.waitForTimeout(LOG_GAP_MS);
    const pairStart = await read(page);
    const out = await step(page, mouse, mouse.x + leak, mouse.y);
    const back = await step(page, mouse, mouse.x - leak, mouse.y);
    section('AC-5 the out-and-back pair');
    expect(out.after.lastEvent?.mx === leak && back.after.lastEvent?.mx === -leak,
        'the page received the pair', { out: out.after.lastEvent, back: back.after.lastEvent });
    expectClose(back.after.position.x, pairStart.position.x, 0.01,
        'after the pair the cursor is where the hand left it');
    expect(back.after.stats.discarded === pairStart.stats.discarded + 2, 'AC-4: both counted',
        { before: pairStart.stats.discarded, after: back.after.stats.discarded });
    const resume = await step(page, mouse, mouse.x - HAND_STEP, mouse.y);
    expectClose(resume.after.position.x - resume.before.position.x, -HAND_STEP * resume.after.logicalPerCss, 0.5,
        'the hand moves the cursor normally right after');
    await page.waitForTimeout(800);

    // --- AC-1, AC-9, AC-4, AC-11: the lock ends -----------------------------
    await caption(page, 'AC-1 AC-9 AC-4 AC-11 | the lock ends: the cursor holds,\nthen follows the OS pointer; the loss and the snap are counted');
    await page.waitForTimeout(LOG_GAP_MS);
    await place(page, 0.85, 0.5);
    const held = await read(page);
    const linesAtLoss = lines.length;
    await page.evaluate(() => document.exitPointerLock());
    await page.waitForTimeout(500);
    const lost = await read(page);
    section('AC-1 the lock ended');
    expect(lost.locked === false, 'the lock is off');
    expect(lost.position.x === held.position.x && lost.position.y === held.position.y,
        'AC-1: the cursor holds its last locked position until the next mousemove', { held: held.position, lost: lost.position });
    expect(lost.stats.lockLosses === held.stats.lockLosses + 1, 'AC-4: the loss is counted (the game still wanted the lock)',
        { before: held.stats.lockLosses, after: lost.stats.lockLosses });
    expect(lines.length === linesAtLoss + 1 && lines[lines.length - 1].text.includes('lost'),
        'AC-11: one [pointer] warning names the loss', { lines: lines.slice(linesAtLoss) });
    await page.waitForTimeout(LOG_GAP_MS);
    const target = at(0.2, 0.45);
    await page.mouse.move(target.x, target.y, { steps: 1 });
    mouse.x = target.x;
    mouse.y = target.y;
    await page.waitForTimeout(100);
    const unlocked = await read(page);
    section('AC-9 unlocked, the cursor is the OS pointer');
    expectClose(unlocked.position.x, (target.x - unlocked.rect.left) * unlocked.logicalPerCss, 0.5,
        'the first unlocked move puts the cursor under the OS pointer (x)');
    expectClose(unlocked.position.y, (target.y - unlocked.rect.top) * unlocked.logicalPerCss, 0.5,
        'the first unlocked move puts the cursor under the OS pointer (y)');
    expect(unlocked.stats.unlockSnaps === held.stats.unlockSnaps + 1, 'AC-4: the snap to the OS pointer is counted',
        { before: held.stats.unlockSnaps, after: unlocked.stats.unlockSnaps, lastSnap: unlocked.stats.lastSnap });
    expect(lines.length === linesAtLoss + 2 && lines[lines.length - 1].text.includes('OS pointer'),
        'AC-11: one [pointer] warning names the snap', { lines: lines.slice(linesAtLoss) });

    // --- AC-2: a click takes the lock back -----------------------------------
    await caption(page, 'AC-2 | a click on the canvas takes the lock back\nthe cursor does not move');
    // The click is made at the window centre. Taking a lock, Chromium samples
    // the REAL OS cursor (`LockPointer`: `pointer_lock_restore_position_`), and
    // in an automated run that cursor is wherever the desk mouse lies, outside
    // the window, so Chromium recentres it and Blink records the centre as the
    // last mouse position (the suppressed kRelativeMotionEvent still updates it,
    // pointer_event_manager.cc). The next CDP move is then measured from the
    // centre: observed on the first run, a +15 px step after a click at 20%
    // across arrived as movementX -365, movementY -30 (the step's position minus
    // the centre). Clicking at the centre makes Playwright's mouse stand where
    // Chromium put the OS cursor, as the player's hand would be.
    const centre = at(0.5, 0.5);
    await walk(page, mouse, centre.x, centre.y);
    await page.waitForTimeout(800);
    const unlockedAtCentre = await read(page);
    const eventsBeforeClick = unlockedAtCentre.events;
    await page.mouse.click(centre.x, centre.y);
    let relocked = await read(page);
    for (let i = 0; i < 20 && !relocked.locked; i++) {
        await page.waitForTimeout(150);
        relocked = await read(page);
    }
    section('AC-2 the next canvas click re-locks');
    expect(relocked.locked === true, 'the game re-took the lock on the click, with no menu and no script call');
    expectClose(relocked.position.x, unlockedAtCentre.position.x, 0.5, 're-locking did not move the cursor');
    const after = await step(page, mouse, mouse.x + HAND_STEP, mouse.y);
    const sinceClick = await page.evaluate((from) => window.__ptrTap.events.slice(from), eventsBeforeClick);
    log(`  mousemoves since the re-lock click: ${JSON.stringify(sinceClick)}`);
    expect(after.after.lastEvent?.mx === HAND_STEP, `the page received movementX ${HAND_STEP} after the re-lock`,
        { received: after.after.lastEvent, sinceClick });
    expectClose(after.after.position.x - after.before.position.x, HAND_STEP * after.after.logicalPerCss, 0.5,
        'the first locked move after the re-lock is the hand, not a stale delta');

    // --- AC-13: a raw lock applies the same jump ------------------------------
    // Mouse acceleration off: the game asks for unadjustedMovement. Chromium then
    // never recentres, so a big delta is the hand and must be applied. Whether
    // this browser grants a raw lock is read back, not assumed.
    await caption(page, 'AC-13 | mouse acceleration off: a raw lock\nthe same huge movementX is applied and counted as fast, not discarded');
    await page.evaluate(() => {
        const pointer = window.__ra2debug.gameScreen.pointer;
        pointer.unlock();
    });
    await page.waitForTimeout(500);
    await page.evaluate(() => {
        const pointer = window.__ra2debug.gameScreen.pointer;
        pointer.mouseAcceleration.value = false;
        pointer.lock(); // the page ended the last lock, so no gesture is needed
    });
    let raw = await read(page);
    for (let i = 0; i < 20 && !raw.locked; i++) {
        await page.waitForTimeout(150);
        raw = await read(page);
    }
    const unadjusted = await page.evaluate(() => window.__ra2debug.gameScreen.pointer.getPointerLock().isUnadjusted());
    section('AC-13 a raw lock');
    expect(raw.locked === true, 'the game re-took the lock with acceleration off');
    log(`  raw lock granted by this browser: ${unadjusted}`);
    let rawMoved = null;
    if (unadjusted) {
        await walk(page, mouse, at(0.7, 0.5).x, at(0.7, 0.5).y);
        await place(page, 0.6, 0.5);
        const big = await step(page, mouse, mouse.x - leak, mouse.y);
        rawMoved = +(big.after.position.x - big.before.position.x).toFixed(2);
        expect(big.after.lastEvent?.mx === -leak, `the page received movementX ${-leak} under the raw lock`,
            { received: big.after.lastEvent });
        expectClose(big.after.position.x - big.before.position.x, -leak * big.after.logicalPerCss, 0.5,
            'AC-13: the cursor moved the whole converted delta');
        expect(big.after.stats.discarded === big.before.stats.discarded, 'AC-13: nothing was discarded',
            { before: big.before.stats.discarded, after: big.after.stats.discarded });
        expect(big.after.stats.fastMoves === big.before.stats.fastMoves + 1, 'AC-4: it is counted as a fast move',
            { before: big.before.stats.fastMoves, after: big.after.stats.fastMoves });
    } else {
        log('  AC-13 not decided live: this browser refused unadjustedMovement (the unit tests decide it)');
    }
    await page.evaluate(() => {
        const pointer = window.__ra2debug.gameScreen.pointer;
        pointer.mouseAcceleration.value = true;
    });

    const t1 = await tickOf(page);
    const seconds = (Date.now() - wall0) / 1000;
    const s = (await read(page)).stats;
    log(`  ran ${t1 !== null && t0 !== null ? t1 - t0 : '?'} ticks in ${seconds.toFixed(1)} s`
        + ` at game speed ${speed.lobbySpeed} (x${speed.speed} = ${speed.ticksPerSecond} ticks/s);`
        + ` discarded ${s.discarded}, fast moves ${s.fastMoves}, lock losses ${s.lockLosses},`
        + ` unlock snaps ${s.unlockSnaps}, raw lock ${unadjusted} (moved ${rawMoved}),`
        + ` [pointer] lines ${lines.length} (game count ${s.logLines})`);
    await caption(page, 'pointer-lock-jump | done');
}
