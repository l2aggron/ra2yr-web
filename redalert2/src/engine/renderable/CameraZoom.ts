import { BoxedVar } from '../../util/BoxedVar';
import { EventDispatcher } from '../../util/event';
import { Coords } from '../../game/Coords';
import { Renderer } from '../gfx/Renderer';
/**
 * The zoom nearest `zoom` that puts a tile edge back on the device-pixel grid,
 * kept inside [min, max].
 *
 * A tile is 60 x 30 logical pixels and the shroud covers the ground with one
 * diamond per tile, each ending exactly where its neighbours begin. That only
 * survives nearest-neighbour sampling while a tile's screen size is a whole
 * number of device pixels: at a fractional `zoom x pixelRatio` neighbouring
 * tiles sit at different sub-pixel phases, their diamonds stop meeting, and the
 * terrain shows through the unexplored area as a line of coloured dots. The
 * grid is the tile's 60 logical pixels of width (2 x ISO_TILE_SIZE): pinning
 * that to whole device pixels puts the 30-pixel height on whole or half ones,
 * and a half pixel is enough because the isometric row pitch is half a tile, so
 * two rows still land on a whole pixel -- measured clean at ratio 1.5 zoom 1,
 * where a tile is 90 x 45 device pixels.
 *
 * At zoom 1 this is the identity for every pixel ratio that is a multiple of
 * 1/60 -- which is every display scale in practice -- so the default view is
 * untouched; a wheel notch lands on the nearest zoom that renders cleanly
 * instead of on an arbitrary 0.1 step.
 */
export function zoomOnDeviceGrid(zoom: number, pixelRatio: number, min: number, max: number): number {
    const clamped = Math.min(max, Math.max(min, zoom));
    const grid = 2 * Coords.ISO_TILE_SIZE * pixelRatio;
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
    setMinZoom(minZoom: number): void {
        this.minZoom = Math.min(1, Math.max(0.1, minZoom));
        if (this.zoom < this.minZoom) {
            this.setZoom(this.minZoom);
        }
    }
    setZoom(zoom: number): void {
        const free = this.freeCamera.value;
        const next = zoomOnDeviceGrid(zoom, Renderer.activePixelRatio, free ? 0.1 : this.minZoom, free ? Number.POSITIVE_INFINITY : CameraZoom.MAX_ZOOM);
        if (next !== this.zoom) {
            this.zoom = next;
            this._onChange.dispatch(this, next);
        }
    }
    applyStep(step: number): void {
        this.setZoom(this.zoom + step);
    }
    reset(): void {
        this.minZoom = 1;
        this.setZoom(1);
    }
}
