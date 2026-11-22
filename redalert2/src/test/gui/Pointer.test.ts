import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';

// Task yr-pointer-lock-cursor-jump (SPEC-PTR-*).
//
// The owner saw the cursor "jump to the screen edge or speed up very sharply"
// during play. Two browser behaviours move the drawn cursor in one step:
//
// - Chromium, with a lock taken without `unadjustedMovement` (our default:
//   mouse acceleration on), keeps the hidden OS cursor inside the window by
//   warping it to the centre whenever it enters a 15% border band
//   (`render_widget_host_view_event_handler.cc`, `ShouldMoveToCenter`,
//   `MoveCursorToCenter`). Blink computes `movementX/Y` from the screen
//   positions of consecutive events, so an OS move queued before the warp
//   reaches the page as one movement of 35% or more of the window, and the next
//   real move as the same movement back.
// - When the lock ends, Chromium puts the OS cursor back where the lock was
//   taken (`UnlockPointer`), so the unlocked cursor starts wherever that was.
//
// These tests drive the real `Pointer` through its document `mousemove`
// listener and its `PointerLock.onChange` subscription.

const { Pointer, JUMP_LOG_INTERVAL_MS } = await import('@/gui/Pointer');
const { PointerLock } = await import('@/util/PointerLock');
const { CanvasMetrics } = await import('@/gui/CanvasMetrics');
const { BoxedVar } = await import('@/util/BoxedVar');

type Listener = (event: any) => void;

/** A minimal EventTarget that honours `{ once: true }`. */
function target() {
    const listeners = new Map<string, { fn: Listener; once: boolean; }[]>();
    return {
        addEventListener(type: string, fn: Listener, options?: any) {
            const list = listeners.get(type) ?? [];
            list.push({ fn, once: typeof options === 'object' && !!options?.once });
            listeners.set(type, list);
        },
        removeEventListener(type: string, fn: Listener) {
            listeners.set(type, (listeners.get(type) ?? []).filter((l) => l.fn !== fn));
        },
        fire(type: string, event: any = {}) {
            for (const l of [...(listeners.get(type) ?? [])]) {
                if (l.once) this.removeEventListener(type, l.fn);
                l.fn(event);
            }
        },
        count(type: string) {
            return (listeners.get(type) ?? []).length;
        },
    };
}

/**
 * A Pointer wired to fakes. The canvas is `width` x `height` logical pixels
 * shown across `width / scale` CSS pixels (Native pixel scale at a display
 * of `scale`), so a CSS movement converts to `movement * scale` logical px.
 */
function harness({ width = 1200, height = 900, scale = 1.5, acceleration = true, reject = false, unadjusted = false } = {}) {
    let active = false;
    const changeHandlers: ((isActive: boolean) => void)[] = [];
    const requests: any[] = [];
    const lock = {
        isActive: () => active,
        // What PointerLock reports for the held lock: raw deltas or OS-adjusted.
        isUnadjusted: () => active && unadjusted,
        onChange: { subscribe: (fn: (isActive: boolean) => void) => changeHandlers.push(fn) },
        request: (options?: any) => {
            requests.push(options);
            return reject ? Promise.reject(new Error('denied')) : Promise.resolve();
        },
        exit: () => Promise.resolve(),
    };
    const metrics = new CanvasMetrics(undefined as any, undefined as any);
    metrics.x = 0;
    metrics.y = 0;
    metrics.width = width;
    metrics.height = height;
    metrics.displayWidth = width / scale;
    metrics.displayHeight = height / scale;
    const sprite = {
        setVisible() { },
        getSize: () => ({ width: 32, height: 32 }),
        setPosition() { },
        setFrame() { },
        setAnimationRunner() { },
        getFrameCount: () => 1,
    };
    const doc = target();
    const canvas = target();
    const pointer = new Pointer(lock as any, sprite as any, doc as any, canvas as any, metrics,
        new BoxedVar(acceleration));
    pointer.init();
    return {
        pointer,
        canvas,
        requests,
        /** The browser granted or ended the lock (`pointerlockchange`). */
        setLocked(value: boolean) {
            active = value;
            for (const fn of changeHandlers) fn(value);
        },
        /** One mousemove as the browser dispatches it. */
        move(movementX: number, movementY: number, pageX = 0, pageY = 0) {
            doc.fire('mousemove', { movementX, movementY, pageX, pageY });
        },
        place(x: number, y: number) {
            const position = pointer.getPosition();
            position.x = x;
            position.y = y;
        },
        position: () => ({ ...pointer.getPosition() }),
    };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const pointerLines = () =>
    warn.mock.calls.filter((args: any[]) => String(args[0]).startsWith('[pointer]'));

let warn: ReturnType<typeof spyOn>;
/** The log rate limit reads performance.now(); tests drive it through this. */
let clock = 0;
beforeEach(() => {
    warn = spyOn(console, 'warn').mockImplementation(() => { });
    clock = 1000;
    spyOn(performance, 'now').mockImplementation(() => clock);
});
afterEach(() => {
    mock.restore();
});

describe('locked movement (AC-3, SPEC-PX-19)', () => {
    test('every hand-sized event advances the cursor by exactly its converted delta', () => {
        const h = harness();
        h.setLocked(true);
        h.place(600, 450);
        let expected = { x: 600, y: 450 };
        // A fast but human sweep: up to 120 CSS px in one delivered event.
        for (const [mx, my] of [[3, 1], [12, -4], [40, 10], [120, 30], [-80, -60], [0, 2]]) {
            h.move(mx, my);
            expected = { x: expected.x + mx * 1.5, y: expected.y + my * 1.5 };
            expect(h.position().x).toBeCloseTo(expected.x, 6);
            expect(h.position().y).toBeCloseTo(expected.y, 6);
        }
    });

    test('a delta just under the spike limit is still hand movement', () => {
        const h = harness();
        h.setLocked(true);
        h.place(100, 100);
        // 29% of the 800 CSS px wide canvas.
        h.move(0.29 * 800, 0);
        expect(h.position().x).toBeCloseTo(100 + 0.29 * 1200, 6);
    });
});

describe('a leaked recentre is not hand movement on an adjusted lock (AC-5)', () => {
    test('a single event over the limit on the x axis leaves the cursor where it was', () => {
        const h = harness();
        h.setLocked(true);
        h.place(600, 450);
        // Hidden cursor warped from the right band (x = 85%) to the centre:
        // 35% of an 800 CSS px wide window, towards the left.
        h.move(-0.35 * 800, 3);
        expect(h.position()).toEqual({ x: 600, y: 450 });
    });

    test('a single event over the limit on the y axis leaves the cursor where it was', () => {
        const h = harness();
        h.setLocked(true);
        h.place(600, 450);
        h.move(2, 0.4 * 600);
        expect(h.position()).toEqual({ x: 600, y: 450 });
    });

    test('an out-and-back pair near the edge no longer parks the cursor at the edge', () => {
        // A move queued before the warp arrives after the synthetic centre
        // event: +big, then the next real move: -big. Applied, the first is
        // clamped at the canvas edge and the second carries the cursor far
        // left of where the hand put it.
        const h = harness();
        h.setLocked(true);
        h.place(1000, 450);
        h.move(0.4 * 800, 0);
        h.move(-0.4 * 800, 0);
        expect(h.position()).toEqual({ x: 1000, y: 450 });
        // The hand keeps moving the cursor normally afterwards.
        h.move(10, 0);
        expect(h.position().x).toBeCloseTo(1015, 6);
    });

    test('a 31% move is discarded, a 29% move is applied: the limit sits at 30% of the canvas', () => {
        const h = harness();
        h.setLocked(true);
        h.place(100, 100);
        h.move(0.31 * 800, 0);
        expect(h.position().x).toBe(100);
        h.move(0.29 * 800, 0);
        expect(h.position().x).toBeCloseTo(100 + 0.29 * 1200, 6);
    });
});

describe('an unadjusted (raw) lock applies every move (AC-13)', () => {
    test('a move over the spike limit is the hand there: applied and counted as fast, not discarded', () => {
        const h = harness({ unadjusted: true });
        h.setLocked(true);
        h.place(100, 100);
        h.move(0.4 * 800, 0);
        expect(h.position().x).toBeCloseTo(100 + 0.4 * 1200, 6);
        h.move(0, 0.35 * 600);
        expect(h.position().y).toBeCloseTo(100 + 0.35 * 900, 6);
        const stats = h.pointer.getJumpStats();
        expect(stats.discarded).toBe(0);
        expect(stats.fastMoves).toBe(2);
    });
});

describe('every jump is counted (AC-4)', () => {
    test('the counter holds every discarded spike and the raw movement of the last one', () => {
        const h = harness();
        h.setLocked(true);
        h.place(600, 450);
        expect(h.pointer.getJumpStats().discarded).toBe(0);
        h.move(5, 5);
        h.move(0.4 * 800, 0);
        h.move(-0.4 * 800, 7);
        const stats = h.pointer.getJumpStats();
        expect(stats.discarded).toBe(2);
        expect(stats.last).toEqual({ movementX: -0.4 * 800, movementY: 7 });
    });

    test('a move over 10% of the canvas is applied and counted as fast; a smaller one is not counted', () => {
        const h = harness();
        h.setLocked(true);
        h.place(600, 450);
        h.move(0.05 * 800, 0); // 40 CSS px: a brisk hand
        expect(h.pointer.getJumpStats().fastMoves).toBe(0);
        h.move(0.15 * 800, 0.02 * 600);
        expect(h.position().x).toBeCloseTo(600 + 0.05 * 1200 + 0.15 * 1200, 6);
        const stats = h.pointer.getJumpStats();
        expect(stats.fastMoves).toBe(1);
        expect(stats.lastFast).toEqual({ movementX: 0.15 * 800, movementY: 0.02 * 600 });
        expect(stats.discarded).toBe(0);
    });

    test('a lock the browser takes away is counted; the game\'s own unlock is not', () => {
        const h = harness();
        h.pointer.lock();
        h.setLocked(true);
        h.setLocked(false); // Esc or a focus change
        expect(h.pointer.getJumpStats().lockLosses).toBe(1);
        h.setLocked(true);
        h.pointer.unlock(); // the game menu opens
        h.setLocked(false);
        expect(h.pointer.getJumpStats().lockLosses).toBe(1);
    });

    test('the first unlocked move after a lock ends is counted when it moves the cursor over the limit', () => {
        const h = harness();
        h.pointer.lock();
        h.setLocked(true);
        h.place(1100, 800);
        h.setLocked(false);
        // Chromium put the OS cursor back where the lock was taken: (100, 100)
        // CSS px, which is (150, 150) logical.
        h.move(0, 0, 100, 100);
        const stats = h.pointer.getJumpStats();
        expect(stats.unlockSnaps).toBe(1);
        expect(stats.lastSnap).toEqual({ dx: 150 - 1100, dy: 150 - 800 });
        // Only the first unlocked move is the snap: later ones are the hand.
        h.move(0, 0, 700, 500);
        expect(h.pointer.getJumpStats().unlockSnaps).toBe(1);
    });

    test('a lock that ends with the OS cursor near the drawn one counts no snap', () => {
        const h = harness();
        h.setLocked(true);
        h.place(600, 450);
        h.setLocked(false);
        h.move(0, 0, 410, 310); // (615, 465) logical
        expect(h.pointer.getJumpStats().unlockSnaps).toBe(0);
    });
});

describe('every jump is logged, rate-limited (AC-11)', () => {
    test('a jump writes one [pointer] warning with its movement and the totals', () => {
        const h = harness();
        h.setLocked(true);
        h.place(600, 450);
        h.move(0.4 * 800, 0);
        const lines = pointerLines();
        expect(lines.length).toBe(1);
        expect(lines[0][1]).toMatchObject({ movementX: 320, movementY: 0, totals: { discarded: 1 } });
        expect(h.pointer.getJumpStats().logLines).toBe(1);
    });

    test('a fast move writes a [pointer] warning that says it was applied', () => {
        const h = harness();
        h.setLocked(true);
        h.place(600, 450);
        h.move(0.2 * 800, 0);
        const lines = pointerLines();
        expect(lines.length).toBe(1);
        expect(String(lines[0][0])).toContain('fast-move');
        expect(lines[0][1]).toMatchObject({ movementX: 160, unadjusted: false, totals: { fastMoves: 1, discarded: 0 } });
    });

    test('a burst writes one line a second, and the next line names how many it skipped', () => {
        const t0 = clock;
        const h = harness();
        h.setLocked(true);
        h.place(600, 450);
        for (let i = 0; i < 5; i++) h.move(i % 2 ? -320 : 320, 0);
        expect(pointerLines().length).toBe(1);
        clock = t0 + JUMP_LOG_INTERVAL_MS;
        h.move(320, 0);
        const lines = pointerLines();
        expect(lines.length).toBe(2);
        expect(lines[1][1]).toMatchObject({ unloggedSincePreviousLine: 4, totals: { discarded: 6 } });
        expect(h.pointer.getJumpStats().discarded).toBe(6);
    });

    test('a lock lost while the game held it is logged with the cursor position', () => {
        const h = harness();
        h.pointer.lock();
        h.setLocked(true);
        h.place(300, 200);
        h.setLocked(false);
        const lines = pointerLines();
        expect(lines.length).toBe(1);
        expect(String(lines[0][0])).toContain('lost');
        expect(lines[0][1]).toMatchObject({ position: { x: 300, y: 200 }, totals: { lockLosses: 1 } });
    });
});

describe('losing the lock (AC-1, AC-9)', () => {
    test('a lost lock keeps the cursor where it was until the next mousemove', () => {
        const h = harness();
        h.setLocked(true);
        h.place(600, 450);
        h.move(20, 0);
        const lockedAt = h.position();
        h.setLocked(false);
        expect(h.position()).toEqual(lockedAt);
    });

    test('unlocked, the cursor takes the OS pointer\'s page position from every mousemove', () => {
        // The sprite is hidden while unlocked, the OS arrow is the visible
        // cursor, and a click hit-tests at the event's page position
        // (PointerEvents), so the drawn position must be under the arrow.
        const h = harness();
        h.setLocked(true);
        h.place(600, 450);
        h.setLocked(false);
        h.move(0, 0, 100, 200);
        expect(h.position()).toEqual({ x: 150, y: 300 });
        h.move(0, 0, 110, 190);
        expect(h.position()).toEqual({ x: 165, y: 285 });
    });
});

describe('regaining the lock (AC-2, AC-7, AC-10)', () => {
    test('a lost lock is requested again on the next canvas click and not before', async () => {
        const h = harness();
        h.canvas.fire('click'); // the permission probe of the very first click
        await flush();
        h.pointer.lock();
        h.setLocked(true);
        const before = h.requests.length;
        h.setLocked(false);
        await flush();
        expect(h.requests.length).toBe(before);
        h.canvas.fire('click');
        expect(h.requests.length).toBe(before + 1);
        await flush();
    });

    test('every lock request carries the acceleration preference, the first-click probe included', async () => {
        const h = harness({ acceleration: false });
        h.pointer.lock(); // GameScreen.onEnter, before any user gesture
        h.canvas.fire('click');
        await flush();
        expect(h.requests[0]).toEqual({ unadjustedMovement: true });
        h.setLocked(true);
        h.setLocked(false);
        h.canvas.fire('click');
        await flush();
        expect(h.requests.length).toBeGreaterThan(1);
        expect(h.requests.every((options) => options?.unadjustedMovement === true)).toBe(true);
    });

    test('a refused re-lock is logged and re-armed for the next click', async () => {
        const h = harness({ reject: true });
        h.pointer.lock();
        h.setLocked(true);
        h.setLocked(false);
        h.canvas.fire('click');
        await flush();
        const afterFirst = h.requests.length;
        expect(warn.mock.calls.some((args: any[]) => String(args[0]).includes("Couldn't"))).toBe(true);
        h.canvas.fire('click');
        await flush();
        expect(h.requests.length).toBeGreaterThan(afterFirst);
    });
});

describe('PointerLock reports whether the held lock is unadjusted (AC-13)', () => {
    function fakeLock({ raw = true } = {}) {
        const doc: any = target();
        doc.pointerLockElement = null;
        const calls: any[] = [];
        const element: any = {
            requestPointerLock(options?: any) {
                calls.push(options);
                if (options?.unadjustedMovement && !raw) {
                    return Promise.reject(new DOMException('raw input unavailable', 'NotSupportedError'));
                }
                doc.pointerLockElement = element;
                doc.fire('pointerlockchange');
                return Promise.resolve();
            },
        };
        const lock = new PointerLock(element, doc);
        const end = () => {
            doc.pointerLockElement = null;
            doc.fire('pointerlockchange');
        };
        return { lock, calls, end, element };
    }

    test('granted raw: true while held, false once the lock ends', async () => {
        const { lock, end } = fakeLock();
        expect(lock.isUnadjusted()).toBe(false);
        await lock.request({ unadjustedMovement: true });
        expect(lock.isUnadjusted()).toBe(true);
        end();
        expect(lock.isUnadjusted()).toBe(false);
    });

    test('taken plain, or after the NotSupportedError fallback: false', async () => {
        const plain = fakeLock();
        await plain.lock.request();
        expect(plain.lock.isUnadjusted()).toBe(false);
        const fallback = fakeLock({ raw: false });
        await fallback.lock.request({ unadjustedMovement: true });
        expect(fallback.lock.isActive()).toBe(true);
        expect(fallback.lock.isUnadjusted()).toBe(false);
    });

    test('a raw lock ended, then a plain lock taken: false', async () => {
        const { lock, end } = fakeLock();
        await lock.request({ unadjustedMovement: true });
        expect(lock.isUnadjusted()).toBe(true);
        end();
        await lock.request();
        expect(lock.isActive()).toBe(true);
        expect(lock.isUnadjusted()).toBe(false);
    });

    test('a raw lock ended, then a lock taken outside request(): false', async () => {
        // e2e/lib/layout.mjs lockPointer calls canvas.requestPointerLock() itself.
        const { lock, end, element } = fakeLock();
        await lock.request({ unadjustedMovement: true });
        end();
        element.requestPointerLock();
        expect(lock.isActive()).toBe(true);
        expect(lock.isUnadjusted()).toBe(false);
    });

    test('a request while a plain lock is held changes neither the lock nor the flag', async () => {
        const { lock, calls } = fakeLock();
        await lock.request();
        await lock.request({ unadjustedMovement: true });
        expect(calls).toEqual([undefined]);
        expect(lock.isUnadjusted()).toBe(false);
    });
});

describe('PointerLock falls back from unadjustedMovement (AC-8, AC-12)', () => {
    function lockWithoutUnadjusted() {
        const doc: any = target();
        doc.pointerLockElement = null;
        const calls: any[] = [];
        const element: any = {
            requestPointerLock(options?: any) {
                calls.push(options);
                if (options?.unadjustedMovement) {
                    return Promise.reject(new DOMException('raw input unavailable', 'NotSupportedError'));
                }
                doc.pointerLockElement = element;
                doc.fire('pointerlockchange');
                return Promise.resolve();
            },
        };
        return { doc, calls, lock: new PointerLock(element, doc) };
    }

    test('a NotSupportedError is retried without the option and logged once', async () => {
        const { calls, lock } = lockWithoutUnadjusted();
        await lock.request({ unadjustedMovement: true });
        expect(lock.isActive()).toBe(true);
        expect(calls).toEqual([{ unadjustedMovement: true }, undefined]);
        const fallbackWarnings = warn.mock.calls.filter((args: any[]) => String(args[0]).includes('unadjustedMovement'));
        expect(fallbackWarnings.length).toBe(1);
    });

    test('a refused request leaves no listener behind, however many clicks are refused', async () => {
        // Chromium refuses a lock without a user gesture or inside the 1250 ms
        // after an Esc (pointer_lock_controller.cc); the promise rejects and no
        // pointerlockchange follows to sweep the attempt's listeners away.
        const doc: any = target();
        doc.pointerLockElement = null;
        const element: any = {
            requestPointerLock: () => Promise.reject(new DOMException('needs a gesture', 'NotAllowedError')),
        };
        const lock = new PointerLock(element, doc);
        for (let i = 0; i < 3; i++) {
            await expect(lock.request()).rejects.toThrow('needs a gesture');
        }
        expect(doc.count('pointerlockerror')).toBe(0);
        // Only the long-lived onChange listener stays on pointerlockchange.
        expect(doc.count('pointerlockchange')).toBe(1);
    });
});
