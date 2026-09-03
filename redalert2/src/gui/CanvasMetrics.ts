import { CompositeDisposable } from '../util/disposable/CompositeDisposable';
export class CanvasMetrics {
    public x: number;
    public y: number;
    public width: number;
    public height: number;
    public displayWidth: number;
    public displayHeight: number;
    private canvas: HTMLCanvasElement;
    private window: Window;
    private disposables: CompositeDisposable;
    private updateCanvasBoxMetrics: () => void;
    constructor(canvas: HTMLCanvasElement, window: Window) {
        this.canvas = canvas;
        this.window = window;
        this.x = 0;
        this.y = 0;
        this.width = 0;
        this.height = 0;
        this.displayWidth = 0;
        this.displayHeight = 0;
        this.disposables = new CompositeDisposable();
        this.updateCanvasBoxMetrics = () => {
            const rect = this.canvas.getBoundingClientRect();
            this.x = rect.left + this.window.scrollX;
            this.y = rect.top + this.window.scrollY;
            // Logical (CSS) size, NOT canvas.width: with a renderer pixel ratio
            // the backing store is logical x ratio, while scenes, cameras and
            // pointer consumers all work in logical units. clientWidth is 0
            // only before the canvas is attached — then the backing store still
            // equals the logical size (ratio is applied after init).
            this.width = this.canvas.clientWidth || this.canvas.width;
            this.height = this.canvas.clientHeight || this.canvas.height;
            this.displayWidth = rect.width || this.canvas.clientWidth || this.width;
            this.displayHeight = rect.height || this.canvas.clientHeight || this.height;
        };
    }
    init(): void {
        this.updateCanvasBoxMetrics();
        this.window.addEventListener('resize', this.updateCanvasBoxMetrics);
        this.window.visualViewport?.addEventListener('resize', this.updateCanvasBoxMetrics);
        this.disposables.add(() => this.window.removeEventListener('resize', this.updateCanvasBoxMetrics));
        this.disposables.add(() => this.window.visualViewport?.removeEventListener('resize', this.updateCanvasBoxMetrics));
    }
    notifyViewportChange(): void {
        this.updateCanvasBoxMetrics();
    }
    /**
     * Logical pixels per CSS pixel of the painted box -- the inverse of the
     * root's layout transform, and the one conversion every pointer path needs.
     */
    private displayScale(): { x: number; y: number; } {
        return {
            x: this.displayWidth > 0 ? this.width / this.displayWidth : 1,
            y: this.displayHeight > 0 ? this.height / this.displayHeight : 1,
        };
    }
    /**
     * Page coordinates are measured in the box the root's transform actually
     * paints, so they need the display scale to become logical pixels.
     *
     * Every mouse position goes through here rather than through `offsetX`.
     * `offsetX` is in the target's own untransformed space in Chromium -- the
     * browser inverts the CSS transform for it -- but that is not portable
     * (Firefox does not), and the launcher opens whatever browser is default.
     * A rect-relative client coordinate is defined the same way everywhere.
     */
    toCanvasPosition(pageX: number, pageY: number): { x: number; y: number; } {
        const scale = this.displayScale();
        return {
            x: (pageX - this.x) * scale.x,
            y: (pageY - this.y) * scale.y,
        };
    }
    /**
     * A pointer-lock movement delta in logical pixels.
     *
     * `movementX/Y` are CSS pixels, while the locked cursor's position is
     * accumulated in logical pixels. Under Native pixel scale a logical pixel is
     * a DEVICE pixel, so the two differ by the display scale and the software
     * cursor crawled at 1/dpr of the physical mouse: measured at a 150% display
     * (canvas 1778 logical px shown across 1185 CSS px), a 300 px mouse movement
     * moved the cursor 300 logical px = 200 px on screen.
     */
    toCanvasDelta(movementX: number, movementY: number): { x: number; y: number; } {
        const scale = this.displayScale();
        return { x: movementX * scale.x, y: movementY * scale.y };
    }
    dispose(): void {
        this.disposables.dispose();
    }
}
