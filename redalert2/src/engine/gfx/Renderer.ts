import * as THREE from 'three';
import { TextureAtlas } from './TextureAtlas';
import { ExactZoomPass } from './ExactZoomPass';
import Stats from 'stats.js';
import { EventDispatcher } from '../../util/event';
import { RendererError } from './RendererError';
// Upper cap only. The old lower clamp of 1 meant a layout that CSS-downscales
// the root (a desktop window below the 800x600 floor) rendered at full logical
// size and was then shrunk by the browser -- a resample of every frame, which is
// the opposite of what the ratio exists for. A ratio below 1 is the honest
// answer there: render at the device size the element actually occupies.
const MIN_PIXEL_RATIO = 0.1;
const MAX_PIXEL_RATIO = 3;
export function clampPixelRatio(ratio: number): number {
    if (!Number.isFinite(ratio) || ratio <= 0) {
        return 1;
    }
    return Math.max(MIN_PIXEL_RATIO, Math.min(MAX_PIXEL_RATIO, ratio));
}
/**
 * Canvas geometry for a logical viewport at a given pixel ratio.
 *
 * three sizes the backing store as `floor(css x ratio)` while leaving the CSS
 * box at the full logical size. Whenever `logical x ratio` is fractional the
 * canvas is then up to a device pixel short of the box the browser stretches it
 * across, and the entire frame is resampled by ~1.0006 -- one stripe of
 * mis-sampled pixels per screen, which slides as the map scrolls. Windows
 * 125%/175% display scaling makes the product fractional for most window sizes
 * (measured: at dpr 1.25 the vertical axis was short in 9 of 9 window sizes).
 *
 * The backing store keeps three's floor(); what changes is that the CSS box is
 * given the size that maps onto that backing store exactly, rather than the
 * other way round. Rounding down and never up matters: a box even a fraction
 * wider than the logical viewport overflows the root element, and the flex
 * centring on <body> then shifts the whole root off the device-pixel grid --
 * trading one resample for another. The box gives up under one device pixel,
 * which nothing can see; the 1:1 texel mapping the pixel-ratio path exists for
 * is restored.
 */
export function computeCanvasSize(logicalWidth: number, logicalHeight: number, ratio: number): {
    deviceWidth: number;
    deviceHeight: number;
    cssWidth: number;
    cssHeight: number;
} {
    const deviceWidth = Math.max(1, Math.floor(logicalWidth * ratio));
    const deviceHeight = Math.max(1, Math.floor(logicalHeight * ratio));
    return {
        deviceWidth,
        deviceHeight,
        cssWidth: deviceWidth / ratio,
        cssHeight: deviceHeight / ratio,
    };
}
/**
 * The logical size whose device-pixel size is a whole number of pixels.
 *
 * A scene's camera frustum describes a logical viewport, but the GL viewport it
 * is drawn into can only be a whole number of device pixels -- three rounds
 * `logical x pixelRatio` in setViewport. When the product is fractional the
 * two disagree: logical->device becomes `round(size x ratio) / size` instead of
 * `ratio`, so the world is scaled by up to half a pixel across the viewport.
 * Half a pixel of scale is invisible on terrain but not on the shroud, whose
 * diamond tiles only cover the ground because each one ends exactly where its
 * neighbour begins: along the row where the accumulated error crosses a pixel
 * boundary the two stop meeting and the terrain shows through as a line of
 * coloured dots on the unexplored area. Sizing the frustum to the rounded rect
 * instead makes the mapping exactly `ratio` again.
 */
export function snapViewportToDevicePixels(width: number, height: number, ratio: number): {
    width: number;
    height: number;
} {
    if (!Number.isFinite(ratio) || ratio <= 0) {
        return { width, height };
    }
    return {
        width: Math.max(1, Math.round(width * ratio)) / ratio,
        height: Math.max(1, Math.round(height * ratio)) / ratio,
    };
}
/**
 * The GL viewport rect (device pixels, origin bottom-left) for a scene's
 * logical viewport.
 *
 * Measured against the backing store rather than against the logical height:
 * the backing store is `floor(logical x ratio)`, so a rect derived from the
 * logical height can land a row past the canvas and lose the scene's top row.
 */
export function computeSceneViewport(viewport: {
    x: number;
    y: number;
    width: number;
    height: number;
}, ratio: number, canvasHeight: number): {
    x: number;
    y: number;
    width: number;
    height: number;
} {
    const top = Math.round(viewport.y * ratio);
    const height = Math.min(Math.max(1, Math.round(viewport.height * ratio)), Math.max(1, canvasHeight - top));
    return {
        x: Math.round(viewport.x * ratio),
        y: canvasHeight - top - height,
        width: Math.max(1, Math.round(viewport.width * ratio)),
        height,
    };
}
export type SceneRect = ReturnType<typeof computeSceneViewport>;
export interface ScenePass {
    render(gl: THREE.WebGLRenderer, rect: SceneRect, draw: () => void): void;
    reset(): void;
}

export class Renderer {
    private scenePass?: { scene: object; pass: ScenePass };
    private width: number;
    private height: number;
    private renderer!: THREE.WebGLRenderer;
    private pixelRatio: number = 1;
    private fillMenu = false;
    private exactPass?: ExactZoomPass;
    // Desktop Scaled: the zoom is exact and ExactZoomPass keeps the tiles on whole pixels (SPEC-PX-27).
    static exactZoom = false;
    // The ratio currently applied to the main canvas, readable by code with no
    // renderer reference (e.g. WorldScene's device-pixel pan snapping).
    static activePixelRatio: number = 1;
    // GL_MAX_TEXTURE_SIZE of the live context, readable the same way (WorldScene
    // sizes the shadow map against it). 2048 until a context exists: that is the
    // floor WebGL2 guarantees, so a read before init under-allocates rather than
    // asking the driver for a target it may refuse.
    static maxTextureSize: number = 2048;
    private scenes: Set<any> = new Set();
    private isContextLost: boolean = false;
    private stats?: Stats;
    private _onFrame = new EventDispatcher<string, number>();
    constructor(width: number, height: number) {
        this.width = width;
        this.height = height;
    }
    get onFrame() {
        return this._onFrame.asEvent();
    }
    getCanvas(): HTMLCanvasElement {
        return this.renderer.domElement;
    }
    getStats(): Stats | undefined {
        return this.stats;
    }
    supportsInstancing(): boolean {
        if (!this.renderer) {
            throw new Error('Renderer not yet initialized');
        }
        const context = this.renderer.getContext();
        // Instancing is core in WebGL2; the WebGL1 extension may be absent.
        return 'drawElementsInstanced' in context && 'vertexAttribDivisor' in context &&
            typeof context.drawElementsInstanced === 'function' &&
            typeof context.vertexAttribDivisor === 'function';
    }
    initStats(container: HTMLElement): void {
        if (!this.stats) {
            this.stats = new Stats();
            this.stats.showPanel(0);
            this.stats.dom.style.pointerEvents = 'none';
            this.stats.dom.style.top = 'auto';
            this.stats.dom.style.bottom = '0px';
            this.stats.dom.classList.add('stats-layer');
            container.appendChild(this.stats.dom);
        }
    }
    destroyStats(): void {
        if (this.stats) {
            if (this.stats.dom.parentNode) {
                this.stats.dom.parentNode.removeChild(this.stats.dom);
            }
            this.stats = undefined;
        }
    }
    init(container: HTMLElement): void {
        const renderer = this.createGlRenderer();
        container.appendChild(renderer.domElement);
        renderer.domElement.addEventListener('contextmenu', (event) => {
            event.preventDefault();
        });
        renderer.domElement.addEventListener('mousedown', (event) => {
            event.preventDefault();
        });
        renderer.domElement.addEventListener('wheel', (event) => {
            event.stopPropagation();
        }, { passive: true });
        renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost);
        renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestored);
        this.renderer = renderer;
        this.applySize();
    }
    createGlRenderer(canvas?: HTMLCanvasElement): THREE.WebGLRenderer {
        // Atlases drop their CPU pixel copies after upload; a fresh GL context
        // re-uploads from texture.image.data, so refill them first or every
        // sprite comes back fully transparent.
        TextureAtlas.restoreAll();
        let renderer: THREE.WebGLRenderer;
        try {
            renderer = new THREE.WebGLRenderer({
                canvas: canvas,
                // MSAA for voxel silhouettes, which are geometry and otherwise
                // step along their edges. Sprites are unaffected: they discard
                // via alphaTest, so their edges stay the hard 1:1 texel edges
                // retail draws.
                antialias: true,
                // Framebuffer copies finish within the frame. Preserving it forces a
                // costly per-frame copy on tile-based (iOS) GPUs.
                preserveDrawingBuffer: false,
                stencil: true,
                powerPreference: 'high-performance',
            });
        }
        catch (error) {
            throw new RendererError('Failed to initialize WebGL renderer');
        }
        renderer.setPixelRatio(this.pixelRatio);
        renderer.autoClear = false;
        renderer.autoClearDepth = false;
        renderer.shadowMap.enabled = true;
        renderer.localClippingEnabled = true;
        renderer.toneMapping = THREE.NoToneMapping;
        renderer.outputColorSpace = (THREE as any).SRGBColorSpace ?? THREE.LinearSRGBColorSpace;
        Renderer.maxTextureSize = renderer.capabilities.maxTextureSize;
        return renderer;
    }
    setSize(width: number, height: number): void {
        this.width = width;
        this.height = height;
        this.applySize();
    }
    /**
     * Renders the logical-resolution scene into a backing store of
     * logical x ratio pixels. With ratio = displayScale x devicePixelRatio,
     * every rendered pixel maps 1:1 onto a device pixel — eliminating the blur
     * from CSS-upscaling a small canvas. See computeCanvasSize for the rounding
     * that makes the mapping exact rather than approximately right.
     */
    setPixelRatio(ratio: number, exactZoom = false, fillMenu = false): void {
        Renderer.exactZoom = exactZoom;
        const menuChanged = this.fillMenu !== fillMenu;
        this.fillMenu = fillMenu;
        const clamped = fillMenu && Number.isSafeInteger(ratio) && ratio > 0 ? ratio : clampPixelRatio(ratio);
        // Written unconditionally, not only when the value changes: this static
        // is read by code with no renderer reference (WorldScene's pan snap), so
        // a second Renderer -- a context restore, a test tool -- leaving the old
        // instance's ratio standing here would snap the camera to the wrong
        // grid without anything reporting it.
        Renderer.activePixelRatio = clamped;
        if (!menuChanged && this.pixelRatio === clamped) {
            return;
        }
        this.pixelRatio = clamped;
        this.applySize();
    }
    private applySize(): void {
        if (!this.renderer) {
            return;
        }
        const ratio = this.pixelRatio;
        const size = computeCanvasSize(this.width, this.height, ratio);
        this.renderer.setPixelRatio(ratio);
        this.renderer.setSize(size.cssWidth, size.cssHeight);
        // three recomputes the backing store as floor(css x ratio); the division
        // in computeCanvasSize can land a unit in the last place below the whole
        // number and lose a row of pixels. Restate the intended size.
        const canvas = this.renderer.domElement;
        canvas.style.imageRendering = this.fillMenu ? 'auto' : '';
        if (canvas.width !== size.deviceWidth || canvas.height !== size.deviceHeight) {
            canvas.width = size.deviceWidth;
            canvas.height = size.deviceHeight;
        }
    }
    addScene(scene: any): void {
        this.scenes.add(scene);
        scene.create3DObject();
    }
    setScenePass(scene: object, pass: ScenePass | undefined): void {
        if (pass) this.scenePass = { scene, pass };
        else if (this.scenePass?.scene === scene) this.scenePass = undefined;
    }
    removeScene(scene: any): void {
        this.setScenePass(scene, undefined);
        this.scenes.delete(scene);
    }
    getScenes(): any[] {
        return [...this.scenes];
    }
    update(deltaTime: number, ...args: any[]): void {
        this.scenes.forEach((scene) => {
            scene.update(deltaTime, ...args);
        });
        this._onFrame.dispatch('frame', deltaTime);
    }
    render(): void {
        if (this.isContextLost)
            return;
        // Direct draws and the scene pass share this framebuffer. Clear the
        // previous frame's hull refs before either path can draw the world.
        this.renderer.clear(true, true, true);
        this.scenes.forEach(scene => this.renderScene(scene));
    }
    renderScene(scene: any): void {
        const gl = this.renderer;
        const ratio = this.pixelRatio;
        // Device pixels, then back to logical: three multiplies by the ratio and
        // rounds, so an already-snapped rect comes back as these integers exactly.
        const rect = computeSceneViewport(scene.viewport, ratio, gl.domElement.height);
        gl.clearDepth();
        gl.setViewport(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
        const draw = () => {
            if (Renderer.exactZoom && scene.drawnPan) {
                this.exactPass ??= new ExactZoomPass();
                this.exactPass.render(gl, rect, scene.scene, scene.camera, scene.drawnPan, ratio);
            } else {
                gl.render(scene.scene, scene.camera);
            }
        };
        const entry = this.scenePass;
        if (entry && entry.scene === scene) entry.pass.render(gl, rect, draw);
        else draw();
    }
    flush(): void {
        this.renderer.renderLists.dispose();
    }
    dispose(): void {
        this.exactPass?.dispose();
        this.renderer.domElement.remove();
        this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
        this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestored);
        this.renderer.dispose();
        this.destroyStats();
    }
    private handleContextLost = (event: Event): void => {
        event.preventDefault();
        this.isContextLost = true;
    };
    private handleContextRestored = (): void => {
        const canvas = this.renderer.domElement;
        this.renderer.dispose();
        this.exactPass?.dispose();
        this.exactPass = undefined;
        this.scenePass?.pass.reset();
        this.renderer = this.createGlRenderer(canvas);
        this.applySize();
        this.isContextLost = false;
    };
}
