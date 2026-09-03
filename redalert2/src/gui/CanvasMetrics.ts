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
     * Page coordinates are measured in the box the root's transform actually
     * paints, so they need the display scale to become logical pixels.
     */
    toCanvasPosition(pageX: number, pageY: number): { x: number; y: number; } {
        const scaleX = this.displayWidth > 0 ? this.width / this.displayWidth : 1;
        const scaleY = this.displayHeight > 0 ? this.height / this.displayHeight : 1;
        return {
            x: (pageX - this.x) * scaleX,
            y: (pageY - this.y) * scaleY,
        };
    }
    /**
     * offsetX/offsetY are already in the target's own untransformed coordinate
     * space -- the browser inverts the CSS transform for them -- so they are
     * logical pixels as they stand. Scaling them again multiplied every mouse
     * position by the layout scale: measured live in Native pixel scale at a
     * 150% display (root scaled by 2/3, canvas 2028 logical px wide), a pointer
     * three quarters across the canvas reported offsetX 1521, and the extra
     * x1.5 put it at 2281 -- past the right edge of a 2028-wide viewport, so
     * clicks selected nothing. Only the page-coordinate path needs the scale.
     */
    toCanvasOffset(offsetX: number, offsetY: number): { x: number; y: number; } {
        return { x: offsetX, y: offsetY };
    }
    dispose(): void {
        this.disposables.dispose();
    }
}
