import { BoxedVar } from '../../util/BoxedVar';
import { EventDispatcher } from '../../util/event';
import { Coords } from '../../game/Coords';
import { Renderer } from '../gfx/Renderer';
/**
 * The zoom nearest `zoom` that puts the isometric tile lattice back on the
 * device-pixel grid, kept inside [min, max].
 *
 * Every terrain tile, shroud diamond and shroud edge piece is one quad placed at
 * `Coords.tile3dToWorld`, so the whole ground layer sits on one lattice: a step
 * of one tile in rx or ry moves the quad 30 logical pixels across and
 * ISO_TILE_SIZE / 2 = 15 down, and a step of one elevation level moves it 15 up.
 * 15 logical pixels is therefore the finest placement quantum on screen, and
 * `zoom x pixelRatio x 15` is what has to be a whole number of device pixels --
 * not the tile's 60 pixels of width, which is four times too coarse and
 * certifies configurations that are not on the grid at all.
 *
 * When the lattice step is fractional, neighbouring quads sit at different
 * sub-pixel phases and their shared edge falls between fragment centres, so
 * coverage there is decided by float noise in the vertex transform: the shroud
 * diamonds stop meeting and the terrain shows through the unexplored area as a
 * line of coloured dots, and panning by a whole device pixel re-rasterises whole
 * rows of ground instead of translating them, which reads as a stripe on the
 * explored map. Measured at a 125 % display scale, where the tile step is
 * 18.75 device pixels: 294 leaking pixels in three rows on a fully covered map,
 * and 307 pixels on 6 rows changing under a one-device-pixel pan over explored
 * ground; on the 19-pixel step this function picks instead, both are 0. At 150 %,
 * step 22.5, the leak is 0 but the ground still re-rasterises (610 pixels on 11
 * rows) -- also 0 on the 23-pixel step.
 *
 * At zoom 1 this is the identity for every pixel ratio that is a multiple of
 * 1/15 -- 100 %, 120 %, 140 %, 200 % -- and moves the default view by about a
 * percent on the ones that are not (125 % renders at 1.2667 device pixels per
 * logical pixel instead of 1.25, 150 % at 1.5333 instead of 1.5). That is the
 * price of a pixel-exact ground layer at a display scale the lattice cannot
 * otherwise fit; a wheel notch likewise lands on the nearest zoom that renders
 * cleanly instead of on an arbitrary 0.1 step.
 */
export function zoomOnDeviceGrid(zoom: number, pixelRatio: number, min: number, max: number): number {
    const clamped = Math.min(max, Math.max(min, zoom));
    const grid = (Coords.ISO_TILE_SIZE / 2) * pixelRatio;
    if (!Number.isFinite(grid) || grid <= 0) {
        return clamped;
    }
    const steps = Math.round(clamped * grid);
    if (steps <= 0) {
        return clamped;
    }
    // The pixel ratio is only approximate -- Chromium reports 1.2000000476837158
    // for a 120% display scale -- so a zoom that is already on the grid comes
    // back a few parts per billion off it. Hand back the requested value in that
    // case, or zoom 1 would drift and, worse, read as "below the minimum".
    const slack = 1e-6;
    let snapped = steps / grid;
    if (Math.abs(snapped - clamped) <= clamped * slack) {
        return clamped;
    }
    // The bounds are not decorative: below minZoom the camera shows past the
    // map edge, so a value rounded out of range steps back into it.
    if (snapped < min) {
        snapped = (steps + 1) / grid;
    } else if (snapped > max) {
        snapped = (steps - 1) / grid;
    }
    return snapped >= min * (1 - slack) && snapped <= max * (1 + slack) ? snapped : clamped;
}
export class CameraZoom {
    static readonly MAX_ZOOM = 2;
    private freeCamera: BoxedVar<boolean>;
    private zoom: number;
    private requested = 1;
    private factor = 1;
    // Lower bound so zooming out never reveals space beyond the map edges.
    // Owners of the map/viewport (WorldView) keep this up to date.
    private minZoom: number;
    private readonly _onChange = new EventDispatcher<CameraZoom, number>();
    get onChange() {
        return this._onChange.asEvent();
    }
    constructor(freeCamera: BoxedVar<boolean>) {
        this.freeCamera = freeCamera;
        this.zoom = 1;
        this.minZoom = 1;
    }
    getZoom(): number {
        return this.zoom;
    }
    /** The zoom before the Native grid moved it; saves keep this one, so a load in the other mode starts right. */
    getRequestedZoom(): number {
        return this.requested;
    }
    setMinZoom(minZoom: number, factor = this.factor): void {
        this.factor = factor;
        // Never above the normal view: a map that fits exactly would leave the pixel grid.
        this.minZoom = Math.min(this.factor, Math.max(0.1, minZoom));
        this.refresh();
    }
    setZoom(zoom: number): void {
        const free = this.freeCamera.value;
        const min = free ? 0.1 : this.minZoom;
        const limit = free ? Infinity : CameraZoom.MAX_ZOOM;
        this.requested = Math.min(limit, Math.max(0.1, zoom));
        const max = Math.max(min, limit * this.factor);
        const drawn = this.requested * this.factor;
        const next = Renderer.exactZoom
            ? Math.min(max, Math.max(min, Math.round(drawn * 1e9) / 1e9))
            : zoomOnDeviceGrid(drawn, Renderer.activePixelRatio, min, max);
        if (next !== this.zoom) {
            this.zoom = next;
            this._onChange.dispatch(this, next);
        }
    }
    applyStep(step: number): void {
        // A resize can put the request below the visible map edge. Step from
        // that edge without accumulating invisible wheel travel.
        const floor = (this.freeCamera.value ? 0.1 : this.minZoom) / this.factor;
        const current = Math.max(floor, this.requested);
        this.setZoom(Math.max(floor, current + step));
    }
    // Reapply the original request after a ratio or mode change.
    refresh(): void {
        this.setZoom(this.requested);
    }
    reset(): void {
        this.minZoom = this.factor;
        this.setZoom(1);
    }
}
