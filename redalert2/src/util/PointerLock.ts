import { EventDispatcher } from "./event";
import { CompositeDisposable } from "./disposable/CompositeDisposable";
export class PointerLock {
    private element: HTMLElement;
    private document: Document;
    private _onChange: EventDispatcher<PointerLock, boolean>;
    private disposables: CompositeDisposable;
    private listening: boolean;
    /** Whether the last lock this object took was granted with unadjustedMovement. */
    private unadjusted: boolean;
    get onChange() {
        return this._onChange.asEvent();
    }
    constructor(element: HTMLElement, document: Document) {
        this.element = element;
        this.document = document;
        this._onChange = new EventDispatcher();
        this.disposables = new CompositeDisposable();
        this.listening = false;
        this.unadjusted = false;
    }
    /**
     * True only while a lock is held that this object took with
     * unadjustedMovement granted: raw OS deltas, for which Chromium on Windows
     * never warps the hidden cursor (`ShouldMoveToCenter`). False for a lock
     * taken plain, after the NotSupportedError fallback, and for any lock held
     * after the last one this object took has ended (the flag is cleared on
     * every lock end).
     */
    isUnadjusted(): boolean {
        return this.unadjusted && this.isActive();
    }
    async request(options?: {
        unadjustedMovement?: boolean;
    }): Promise<void> {
        if (this.isActive()) {
            // The held lock stays as it is, and so does what it was granted with.
            return;
        }
        this.unadjusted = false;
        if (options?.unadjustedMovement) {
            try {
                await this.requestInternal({ unadjustedMovement: true });
                // ceiling: this records what was requested and not refused, not
                // what the browser granted; a browser that silently ignores the
                // option gives an OS-adjusted lock flagged as raw, and the spike
                // filter stays off for it. The page has no way to read the
                // granted mode back.
                this.unadjusted = true;
            }
            catch (e) {
                if ((e as Error).name !== "NotSupportedError")
                    throw e;
                // Locked with OS-adjusted deltas instead: Chromium then recentres
                // the hidden cursor at the window border (see Pointer.ts,
                // LOCKED_SPIKE_FRACTION), which is worth knowing when the cursor
                // misbehaves.
                console.warn("Pointer lock: unadjustedMovement is not supported here; locking with OS-adjusted movement.", e);
                await this.requestInternal();
            }
        }
        else {
            await this.requestInternal();
        }
    }
    private async requestInternal(options?: PointerLockOptions): Promise<void> {
        if (!this.isActive()) {
            if (!this.listening) {
                this.listening = true;
                const changeHandler = () => {
                    if (!this.isActive()) {
                        // Whatever lock is taken next, outside request() too,
                        // was not granted raw by us.
                        this.unadjusted = false;
                    }
                    this._onChange.dispatch(this, this.isActive());
                };
                this.document.addEventListener("pointerlockchange", changeHandler, false);
                this.disposables.add(() => this.document.removeEventListener("pointerlockchange", changeHandler, false));
                const touchHandler = () => {
                    this.exit().catch((e) => console.error(e));
                };
                this.document.addEventListener("touchstart", touchHandler, false);
                this.disposables.add(() => this.document.removeEventListener("touchstart", touchHandler, false));
            }
            return new Promise<void>((resolve, reject) => {
                const changeHandler = () => {
                    this.document.removeEventListener("pointerlockchange", changeHandler, false);
                    this.document.removeEventListener("pointerlockerror", errorHandler, false);
                    resolve();
                };
                const errorHandler = (e: Event) => {
                    this.document.removeEventListener("pointerlockchange", changeHandler, false);
                    this.document.removeEventListener("pointerlockerror", errorHandler, false);
                    console.error(e);
                    reject(new Error("Pointer lock error"));
                };
                this.document.addEventListener("pointerlockerror", errorHandler, false);
                this.document.addEventListener("pointerlockchange", changeHandler, false);
                // A rejected promise settles this attempt, so its listeners must
                // go too: a refusal (no user gesture, the Esc cooldown) fires no
                // pointerlockchange to sweep them, so they piled up per click.
                this.element.requestPointerLock(options)?.catch?.((error: unknown) => {
                    this.document.removeEventListener("pointerlockchange", changeHandler, false);
                    this.document.removeEventListener("pointerlockerror", errorHandler, false);
                    reject(error);
                });
            });
        }
    }
    async exit(): Promise<void> {
        if (this.isActive()) {
            return new Promise<void>((resolve, reject) => {
                const changeHandler = () => {
                    this.document.removeEventListener("pointerlockchange", changeHandler, false);
                    this.document.removeEventListener("pointerlockerror", errorHandler, false);
                    resolve();
                };
                const errorHandler = (e: Event) => {
                    this.document.removeEventListener("pointerlockchange", changeHandler, false);
                    this.document.removeEventListener("pointerlockerror", errorHandler, false);
                    console.error(e);
                    reject(new Error("Pointer lock error"));
                };
                this.document.addEventListener("pointerlockerror", errorHandler, false);
                this.document.addEventListener("pointerlockchange", changeHandler, false);
                this.document.exitPointerLock();
            });
        }
    }
    isActive(): boolean {
        return this.element === this.document.pointerLockElement;
    }
    dispose(): void {
        this.disposables.dispose();
    }
}
