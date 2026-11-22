import { PointerLock } from "../util/PointerLock";
import { clamp } from "../util/math";
import { CompositeDisposable } from "../util/disposable/CompositeDisposable";
import { PointerSprite } from "./PointerSprite";
import { PointerEvents } from "./PointerEvents";
import { PointerType } from "../engine/type/PointerType";
import { SimpleRunner } from "../engine/animation/SimpleRunner";
import { Animation } from "../engine/Animation";
import { AnimProps } from "../engine/AnimProps";
import { IniSection } from "../data/IniSection";
import { BoxedVar } from "../util/BoxedVar";
import { CanvasMetrics } from "./CanvasMetrics";
interface Position {
    x: number;
    y: number;
}
/**
 * The largest share of the canvas, per axis, that one locked mousemove may move
 * the cursor while the lock delivers OS-adjusted movement. A bigger delta is a
 * recentre that leaked, not hand movement. It is not applied to an unadjusted
 * (raw) lock: Chromium does not recentre then, so every delta is the hand.
 *
 * Chromium takes a lock without `unadjustedMovement` (our default: mouse
 * acceleration on) by hiding the OS cursor and warping it to the window centre
 * whenever it enters a 15% border band (`kMouseLockBorderPercentage`,
 * `ShouldMoveToCenter`, `MoveCursorToCenter` in
 * content/browser/renderer_host/render_widget_host_view_event_handler.cc; the
 * band is skipped only for an unadjusted lock on Windows). On Windows the warp
 * is announced to Blink by one synthetic `kRelativeMotionEvent` at the centre
 * (the crbug.com/40547981 workaround in `MoveCursorToCenter`), and Blink derives
 * `movementX/Y` from the screen positions of consecutive events. An OS move that
 * was queued before the warp and arrives after it therefore reads as a jump of
 * at least 35% of the window (band edge to centre), and the next real move as
 * the same jump back: the cursor leaps, the first half is clamped at the canvas
 * edge, and the pair leaves it far from the hand. 30% catches 35% with margin
 * for the browser's DIP rounding, and the canvas is never wider than the window,
 * so 30% of the canvas is below 35% of the window.
 *
 * ceiling: a genuine move over 30% of the canvas inside one delivered event is
 * dropped as well, so the cursor lags the hand by that event. Chromium coalesces
 * mousemoves per frame, so a long frame (a hitch of a few hundred ms during a
 * fast sweep) can produce one. The upgrade is to listen to `pointermove` and
 * judge each `getCoalescedEvents()` entry on its own, so a coalesced frame is
 * summed and only the single leaked entry is dropped.
 */
export const LOCKED_SPIKE_FRACTION = 0.3;
/**
 * A locked mousemove over this share of the canvas on an axis is applied but
 * counted and logged as a fast move: the "moves much faster than the hand"
 * half of the report, measured without discarding anything. A brisk hand move
 * delivers a few percent of the canvas per frame.
 */
export const FAST_MOVE_FRACTION = 0.1;
/** At most one `[pointer]` console line per this interval; the rest are counted into the next line. */
export const JUMP_LOG_INTERVAL_MS = 1000;
export interface PointerJumpStats {
    /** Locked mousemoves discarded as recentre spikes since the pointer was made. */
    discarded: number;
    /** The raw CSS-pixel movement of the last discarded event. */
    last?: { movementX: number; movementY: number; };
    /** Locked mousemoves applied although over FAST_MOVE_FRACTION of the canvas (diagnostic only). */
    fastMoves: number;
    /** The raw CSS-pixel movement of the last fast move. */
    lastFast?: { movementX: number; movementY: number; };
    /** Pointer locks the browser took away while the game held one (not our own unlock()). */
    lockLosses: number;
    /**
     * First unlocked mousemoves after a lock ended that moved the cursor more than
     * LOCKED_SPIKE_FRACTION of the canvas: Chromium puts the OS cursor back where
     * the lock was taken (`UnlockPointer`), wherever the drawn cursor was.
     */
    unlockSnaps: number;
    /** The logical-pixel move of the last such snap. */
    lastSnap?: { dx: number; dy: number; };
    /** `[pointer]` console lines written (rate-limited by JUMP_LOG_INTERVAL_MS). */
    logLines: number;
}
export class Pointer {
    private pointerLock: PointerLock;
    private sprite: PointerSprite;
    private document: Document;
    private canvas: HTMLCanvasElement;
    private canvasMetrics: CanvasMetrics;
    private mouseAcceleration: BoxedVar<boolean>;
    private userLockMode: boolean = false;
    private userPointerVisible: boolean = true;
    private userPermissionGranted: boolean = false;
    private position: Position = { x: 0, y: 0 };
    private disposables: CompositeDisposable = new CompositeDisposable();
    private pointerType: PointerType = PointerType.Default;
    private pointerSubFrame: number = 0;
    private jumpStats: PointerJumpStats = { discarded: 0, fastMoves: 0, lockLosses: 0, unlockSnaps: 0, logLines: 0 };
    private lastJumpLogAt: number = -Infinity;
    private unloggedJumps: number = 0;
    /** Set when a lock ends; the next unlocked mousemove is measured as the snap to the OS cursor. */
    private unlockSnapPending: boolean = false;
    public pointerEvents?: PointerEvents;
    static factory(shpFile: any, palette: any, canvasContainer: any, document: Document, canvasMetrics: CanvasMetrics, mouseAcceleration: BoxedVar<boolean>): Pointer {
        const sprite = PointerSprite.fromShpFile(shpFile, palette);
        sprite.setVisible(false);
        const canvas = canvasContainer.getCanvas();
        const pointerLock = new PointerLock(canvas, document);
        const pointer = new Pointer(pointerLock, sprite, document, canvas, canvasMetrics, mouseAcceleration);
        pointer.pointerEvents = new PointerEvents(canvasContainer, pointer.getPosition(), document, canvasMetrics);
        pointer.disposables.add(pointer.pointerEvents);
        return pointer;
    }
    constructor(pointerLock: PointerLock, sprite: PointerSprite, document: Document, canvas: HTMLCanvasElement, canvasMetrics: CanvasMetrics, mouseAcceleration: BoxedVar<boolean>) {
        this.pointerLock = pointerLock;
        this.sprite = sprite;
        this.document = document;
        this.canvas = canvas;
        this.canvasMetrics = canvasMetrics;
        this.mouseAcceleration = mouseAcceleration;
        this.onMouseMove = this.onMouseMove.bind(this);
    }
    private onMouseMove = (event: MouseEvent): void => {
        const position = this.position;
        if (this.pointerLock.isActive()) {
            // movementX/Y are CSS pixels; the position is in logical pixels.
            const delta = this.canvasMetrics.toCanvasDelta(event.movementX, event.movementY);
            const over = (fraction: number): boolean =>
                Math.abs(delta.x) > fraction * this.canvasMetrics.width ||
                Math.abs(delta.y) > fraction * this.canvasMetrics.height;
            const movement = { movementX: event.movementX, movementY: event.movementY };
            const canvas = { width: this.canvasMetrics.width, height: this.canvasMetrics.height };
            const unadjusted = this.pointerLock.isUnadjusted();
            if (!unadjusted && over(LOCKED_SPIKE_FRACTION)) {
                this.jumpStats.discarded++;
                this.jumpStats.last = movement;
                this.logJump('discarded a locked mousemove over the spike limit (a leaked recentre)', { ...movement, canvas });
                return;
            }
            if (over(FAST_MOVE_FRACTION)) {
                this.jumpStats.fastMoves++;
                this.jumpStats.lastFast = movement;
                this.logJump('a locked mousemove over the fast-move threshold was applied', { ...movement, canvas, unadjusted });
            }
            position.x = position.x + delta.x;
            position.y = position.y + delta.y;
        }
        else {
            // Unlocked, the OS arrow is the visible cursor (the sprite is hidden)
            // and clicks hit-test at the event's page position, so the drawn
            // position follows it, including the one jump to wherever the
            // browser put the OS cursor back when the lock ended.
            const pointerPosition = this.canvasMetrics.toCanvasPosition(event.pageX, event.pageY);
            if (this.unlockSnapPending) {
                this.unlockSnapPending = false;
                const dx = clamp(pointerPosition.x, 0, this.canvasMetrics.width - 1) - position.x;
                const dy = clamp(pointerPosition.y, 0, this.canvasMetrics.height - 1) - position.y;
                if (Math.abs(dx) > LOCKED_SPIKE_FRACTION * this.canvasMetrics.width ||
                    Math.abs(dy) > LOCKED_SPIKE_FRACTION * this.canvasMetrics.height) {
                    this.jumpStats.unlockSnaps++;
                    this.jumpStats.lastSnap = { dx, dy };
                    this.logJump('the lock ended and the cursor moved to the OS pointer', {
                        dx,
                        dy,
                        from: { x: position.x, y: position.y },
                    });
                }
            }
            position.x = pointerPosition.x;
            position.y = pointerPosition.y;
        }
        position.x = clamp(position.x, 0, this.canvasMetrics.width - 1);
        position.y = clamp(position.y, 0, this.canvasMetrics.height - 1);
        this.updateSpritePosition();
    };
    /**
     * One `[pointer]` warning per JUMP_LOG_INTERVAL_MS at most. Every jump is
     * still accounted for: the counters hold all of them, and each line names
     * how many jumps went unlogged since the previous one.
     */
    private logJump(message: string, detail: object): void {
        const now = performance.now();
        if (now - this.lastJumpLogAt < JUMP_LOG_INTERVAL_MS) {
            this.unloggedJumps++;
            return;
        }
        const { discarded, fastMoves, lockLosses, unlockSnaps } = this.jumpStats;
        console.warn(`[pointer] ${message}`, {
            ...detail,
            unloggedSincePreviousLine: this.unloggedJumps,
            totals: { discarded, fastMoves, lockLosses, unlockSnaps },
        });
        this.lastJumpLogAt = now;
        this.unloggedJumps = 0;
        this.jumpStats.logLines++;
    }
    getPosition(): Position {
        return this.position;
    }
    /** Read by the e2e scenario `pointer-lock-jump.mjs` through `__ra2debug.gameScreen.pointer`. */
    getJumpStats(): PointerJumpStats {
        return this.jumpStats;
    }
    /** The lock the player configured: raw deltas unless OS acceleration is wanted. */
    private lockOptions(): { unadjustedMovement: boolean; } {
        return { unadjustedMovement: !this.mouseAcceleration.value };
    }
    getPointerLock(): PointerLock {
        return this.pointerLock;
    }
    init(): void {
        this.listenForFirstCanvasClick();
        // One listener for the pointer's lifetime: the DOM ignores a second
        // add of the same function, so a lock lost again before the click does
        // not stack another, and one disposable removes it.
        const requestLock = (): void => {
            if (this.userLockMode) {
                this.pointerLock
                    .request(this.lockOptions())
                    .catch((error) => {
                    console.warn("Couldn't acquire pointer lock.", error);
                    this.canvas.addEventListener("click", requestLock, { once: true });
                });
            }
        };
        this.disposables.add(() => this.canvas.removeEventListener("click", requestLock));
        this.pointerLock.onChange.subscribe((isActive: boolean) => {
            this.sprite.setVisible(this.userPointerVisible && isActive);
            if (!isActive) {
                this.unlockSnapPending = true;
                if (this.userLockMode) {
                    // Not our unlock(): Esc, a focus change, or the browser.
                    this.jumpStats.lockLosses++;
                    this.logJump('the pointer lock was lost while the game held it; the next click on the canvas takes it again', {
                        position: { x: this.position.x, y: this.position.y },
                    });
                }
                this.canvas.addEventListener("click", requestLock, { once: true });
            }
        });
        this.document.addEventListener("mousemove", this.onMouseMove, true);
        this.disposables.add(() => this.document.removeEventListener("mousemove", this.onMouseMove, true));
    }
    private listenForFirstCanvasClick(): void {
        const handleClick = async (): Promise<void> => {
            if (!this.userPermissionGranted) {
                try {
                    // The lock is kept when the game already wants it, so it
                    // must be the configured one: a plain lock leaves Chromium on
                    // its recentring path even with acceleration turned off.
                    await this.pointerLock.request(this.lockOptions());
                    if (!this.userLockMode) {
                        await this.pointerLock.exit();
                    }
                    this.userPermissionGranted = true;
                }
                catch (error) {
                    console.warn("Couldn't acquire initial pointer lock", error);
                    this.canvas.addEventListener("click", handleClick, { once: true });
                }
            }
        };
        this.canvas.addEventListener("click", handleClick, { once: true });
        this.disposables.add(() => this.canvas.removeEventListener("click", handleClick));
    }
    lock(): void {
        this.userLockMode = true;
        if (this.userPermissionGranted) {
            this.pointerLock
                .request(this.lockOptions())
                .catch((error) => {
                console.warn("Couldn't reacquire pointer lock. Will attempt to require lock on next click", error);
                this.userPermissionGranted = false;
                this.listenForFirstCanvasClick();
            });
        }
    }
    unlock(): void {
        this.userLockMode = false;
        this.pointerLock
            .exit()
            .catch((error) => console.error("Couldn't release pointer lock. This should never happen", error));
    }
    setVisible(visible: boolean): void {
        this.userPointerVisible = visible;
        this.sprite.setVisible(visible && this.pointerLock.isActive());
    }
    getUserLockMode(): boolean {
        return this.userLockMode;
    }
    getSprite(): PointerSprite {
        return this.sprite;
    }
    setPointerType(type: PointerType, subFrame: number = 0): void {
        if (this.pointerType !== type || this.pointerSubFrame !== subFrame) {
            this.pointerType = type;
            this.pointerSubFrame = subFrame;
            this.sprite.setAnimationRunner(undefined);
            if ([
                PointerType.Scroll,
                PointerType.NoScroll,
                PointerType.Pan,
            ].includes(type)) {
                this.sprite.setFrame(type + subFrame);
            }
            else {
                const startFrame = type;
                const endFrame = (Object.keys(PointerType)
                    .map(Number)
                    .find((value) => !Number.isNaN(value) && type < value) ??
                    this.sprite.getFrameCount()) - 1;
                this.sprite.setFrame(startFrame);
                if (startFrame < endFrame) {
                    const runner = new SimpleRunner();
                    const animProps = new AnimProps(new IniSection("dummy"), this.sprite.getFrameCount());
                    animProps.loopCount = -1;
                    animProps.start = startFrame;
                    animProps.loopStart = startFrame;
                    animProps.loopEnd = endFrame;
                    const animation = new Animation(animProps, new BoxedVar(1.5));
                    runner.animation = animation;
                    this.sprite.setAnimationRunner(runner);
                }
            }
            this.updateSpritePosition();
        }
    }
    private updateSpritePosition(): void {
        const position = { ...this.position };
        const size = this.sprite.getSize();
        const halfWidth = Math.floor(size.width / 2);
        const halfHeight = Math.floor(size.height / 2);
        if (this.pointerType > PointerType.Mini) {
            position.x -= halfWidth;
            position.y -= halfHeight;
        }
        if ([
            PointerType.Scroll,
            PointerType.NoScroll,
            PointerType.Pan,
        ].includes(this.pointerType)) {
            position.x = clamp(position.x, 0, this.canvasMetrics.width - 1 - size.width);
            position.y = clamp(position.y, 0, this.canvasMetrics.height - 1 - size.height);
        }
        this.sprite.setPosition(position.x, position.y);
    }
    dispose(): void {
        this.disposables.dispose();
    }
}
