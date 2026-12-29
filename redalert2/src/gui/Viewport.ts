export interface ViewportRect {
    x: number;
    y: number;
    width: number;
    height: number;
    displayWidth?: number;
    displayHeight?: number;
    scale?: number;
    /**
     * The ratio the renderer must apply so one rendered pixel lands on one
     * device pixel. Carried explicitly rather than recomputed as
     * `scale x devicePixelRatio`: in Native mode the scale IS `1 / dpr`, and
     * `(1 / 1.5) * 1.5` is 0.9999999999999999 in doubles, which would floor the
     * canvas backing store one row short of the device size (SPEC-PX-1).
     */
    pixelRatio?: number;
    hudScale?: number;
    mapScale?: number;
    fillMenu?: boolean;
    exactZoom?: boolean;
    isMobileLayout?: boolean;
    isPortrait?: boolean;
}
/** Convert the player's zoom to the logical units used by the world camera. */
export function mapZoomFactor(viewport: Pick<ViewportRect, 'mapScale' | 'hudScale'>): number {
    return (viewport.mapScale ?? 1) / (viewport.hudScale ?? 1);
}

interface Size {
    width: number;
    height: number;
}

/** The world's share of the window. A map smaller than that keeps its size in device pixels. */
export function worldViewportSize(viewport: Size & Pick<ViewportRect, 'mapScale' | 'hudScale'>, hud: Size, map: Size): Size {
    const factor = mapZoomFactor(viewport);
    return {
        width: Math.max(1, Math.min(map.width * factor, viewport.width - hud.width)),
        height: Math.max(1, Math.min(map.height * factor, viewport.height - hud.height)),
    };
}

export interface Viewport {
    value: ViewportRect;
    rootElement?: HTMLElement;
}

/**
 * The pixel ratio a layout asks for.
 *
 * Prefer the value the layout computed; fall back to `scale x dpr` only for the
 * bootstrap viewport Application publishes before the first layout pass, which
 * carries neither field.
 */
export function pixelRatioOf(viewport: ViewportRect): number {
    if (Number.isFinite(viewport.pixelRatio) && (viewport.pixelRatio as number) > 0) {
        return viewport.pixelRatio as number;
    }
    const dpr = (typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1;
    return (viewport.scale || 1) * dpr;
}

/**
 * How the logical viewport relates to the window.
 *
 * Retail RA2 draws every SHP and voxel at exactly one device pixel per texel.
 * `Scaled` keeps the historic behaviour of this port -- the logical viewport is
 * measured in CSS pixels, so the pixel ratio ends up at `devicePixelRatio` and
 * every sprite is magnified by 1.25 or 1.5 with nearest sampling, which is an
 * uneven stretch: some texels one device pixel wide, their neighbours two.
 * `Native` measures the logical viewport in DEVICE pixels and shrinks the root
 * by `1 / devicePixelRatio`, so the ratio is exactly 1 at any Windows display
 * scale: retail's pixels, more map visible, and a physically smaller HUD --
 * which is also what retail looks like at a monitor's native resolution.
 */
export enum PixelScaleMode {
    Native = 0,
    Scaled = 1,
}

/** Even, and never below `minimum`: an odd logical axis cannot halve cleanly. */
export function normalizeViewportDimension(value: number, minimum: number): number {
    const normalized = Math.max(minimum, Math.floor(value));
    return normalized - (normalized % 2);
}

/**
 * The UI scale Ctrl+wheel walks, as Chromium's own page-zoom presets.
 *
 * In `Native` the logical viewport is the window in DEVICE pixels, and the
 * browser's page zoom changes `devicePixelRatio` and the CSS size of the window
 * by exactly reciprocal factors -- measured: at a 150% display, page zoom 1.25
 * moved `devicePixelRatio` 1.5 -> 1.875 and `innerWidth` 1186 -> 949 while
 * `screen.*`, `screen.avail*` and `outerWidth/Height` were bit-identical. So
 * `innerWidth x devicePixelRatio` is invariant and the browser's zoom cannot
 * move a Native layout at all; nor can the OS display scale be recovered from
 * the DOM, since every metric is either device-independent (invariant) or CSS
 * (proportional to 1/zoom) and only `devicePixelRatio` carries the product.
 * The game therefore owns the gesture and scales the logical viewport itself,
 * which is the knob the browser's zoom used to be: a larger scale means fewer
 * logical pixels across the window. The camera compensates for the HUD scale.
 */
export const UI_SCALE_STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
export const DEFAULT_UI_SCALE = 1;
export const AUTO_UI_SCALE = -1;

/** The nearest step to `value`; anything unusable falls back to 1. */
export function normalizeUiScale(value: number): number {
    if (!Number.isFinite(value) || value <= 0) {
        return DEFAULT_UI_SCALE;
    }
    return UI_SCALE_STEPS.reduce((best, step) => Math.abs(step - value) < Math.abs(best - value) ? step : best, UI_SCALE_STEPS[0]);
}

/**
 * One step along `UI_SCALE_STEPS`: `direction` > 0 magnifies. Saturates at the
 * ends rather than wrapping -- a wheel held down must not jump from 3 back to
 * 0.5.
 */
export function stepUiScale(current: number, direction: number): number {
    const index = UI_SCALE_STEPS.indexOf(normalizeUiScale(current));
    const next = index + (direction > 0 ? 1 : -1);
    return UI_SCALE_STEPS[Math.max(0, Math.min(UI_SCALE_STEPS.length - 1, next))];
}

export interface DesktopLayout {
    hudScale: number;
    fillMenu: boolean;
    width: number;
    height: number;
    scale: number;
    pixelRatio: number;
}

/** The smallest logical viewport the desktop layout renders; the window shows less when it is smaller. */
export const MIN_DESKTOP_VIEWPORT = { width: 800, height: 600 };

/**
 * The desktop logical viewport, its CSS transform scale, and the pixel ratio
 * that pairs with them.
 *
 * `available` is the content box in CSS pixels. In `Native` mode the logical
 * viewport is that box in device pixels and the root is shrunk by `1 / dpr`, so
 * the product -- the pixel ratio -- is 1. In `Scaled` mode the logical viewport
 * is the box (or the resolution the player picked) in CSS pixels and the root is
 * not shrunk at all, so the ratio is `dpr`.
 *
 * The 800x600 floor stays a LOGICAL floor in both modes, because it exists for
 * the HUD: menus and the sidebar are laid out in logical pixels and simply do
 * not fit below it. In Native mode logical pixels are device pixels, so a window
 * whose DEVICE size is under 800x600 (a small window at any scale) falls back to
 * the same downscaling path a small window already takes today: the root shrinks
 * past `1 / dpr` and the ratio drops below 1 (SPEC-PX-3), which is honest --
 * the canvas then renders at the device size the element really occupies.
 *
 * `uiScale` (Native only) divides the device-pixel box, so a scale of 1.5 lays
 * the HUD out across two thirds as many logical pixels and the pixel ratio
 * becomes 1.5: the HUD and the sidebar are half again as large on screen, less
 * battlefield fits, and the backing store still equals the device size the
 * canvas occupies. At the default 1 this is the identity and the ratio is
 * exactly 1, which is retail's mapping.
 *
 * `requested` (the fixed resolution from Options) applies to `Scaled` only:
 * Native's whole definition is "the window, in device pixels", and honouring a
 * 1024x768 request there would render a 1024x768 device-pixel island in the
 * middle of the screen instead of the retail-at-native-resolution view asked
 * for.
 */
export function computeDesktopLayout(available: {
    width: number;
    height: number;
}, devicePixelRatio: number, mode: PixelScaleMode, requested: {
    width: number;
    height: number;
} | undefined, floor: {
    width: number;
    height: number;
}, uiScale: number = DEFAULT_UI_SCALE, fillMenu = false): DesktopLayout {
    const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
    const native = mode === PixelScaleMode.Native;
    // Native only: Scaled leaves the browser's own page zoom as the knob, and
    // applying both would compound them.
    const fit = Math.min(available.width * dpr / MIN_DESKTOP_VIEWPORT.width,
        available.height * dpr / MIN_DESKTOP_VIEWPORT.height);
    if (fillMenu) {
        return {
            width: normalizeViewportDimension(available.width * dpr / fit, MIN_DESKTOP_VIEWPORT.width),
            height: normalizeViewportDimension(available.height * dpr / fit, MIN_DESKTOP_VIEWPORT.height),
            scale: fit / dpr,
            // The slack keeps a fit of 2.00000008 (a 120% display) at a crisp 2.
            pixelRatio: Math.ceil(fit - 1e-6),
            hudScale: 1,
            fillMenu,
        };
    }
    const preferred = uiScale === AUTO_UI_SCALE
        ? Math.max(1, Math.min(3, Math.floor(available.height * dpr / 360) / 2))
        : normalizeUiScale(uiScale);
    const ui = native ? Math.min(preferred, Math.max(1, fit)) : DEFAULT_UI_SCALE;
    const source = native
        ? { width: (available.width * dpr) / ui, height: (available.height * dpr) / ui }
        : available;
    const target = native
        ? source
        : {
            width: Math.min(source.width, requested?.width ?? source.width),
            height: Math.min(source.height, requested?.height ?? source.height),
        };
    const width = normalizeViewportDimension(target.width, floor.width);
    const height = normalizeViewportDimension(target.height, floor.height);
    // The largest scale that still fits the logical viewport in the window.
    const rawScale = Math.min(available.width / width, available.height / height);
    // Desktop never upscales; Native additionally shrinks to `ui` device pixels
    // per logical pixel (one, at the default scale of 1).
    const cap = native ? ui / dpr : 1;
    // Decided on the SIZES, not as `rawScale >= cap`. The two are the same
    // quantity computed two ways and agree only to within float error: measured
    // at dpr 1.2000000476837158 with a UI scale of 0.8, the comparison went the
    // wrong way and handed back a pixel ratio of 0.7999999999999999 -- exactly
    // the kind of value SPEC-PX-10 exists to keep out of the backing store. The
    // 800x600 floor is the only thing that can push the logical viewport past
    // what the window shows at the mode's own scale, so comparing against it
    // answers the question outright.
    const capped = width <= target.width && height <= target.height;
    const scale = capped ? cap : Math.min(cap, rawScale);
    return {
        width,
        height,
        scale,
        // Stated, not multiplied out -- see ViewportRect.pixelRatio.
        hudScale: ui,
        fillMenu,
        pixelRatio: scale === cap ? (native ? ui : dpr) : scale * dpr,
    };
}

/** A translate, in the root's parent CSS pixels, that puts its painted edges on the device grid. */
export interface DeviceGridShift {
    dx: number;
    dy: number;
}

/**
 * Below this many DEVICE pixels an edge counts as already on the grid (and a
 * slack counts as an exact half): `k / dpr` is not exact in doubles (0.8 x 1.25
 * is 1.0000000000000002), and a root that is already aligned must get no
 * translate at all.
 */
const DEVICE_GRID_EPSILON = 1e-4;

function axisShift(edge: number, dpr: number): number {
    if (!Number.isFinite(edge)) {
        return 0;
    }
    const device = edge * dpr;
    // Nearest whole pixel, with an exact half going DOWN (toward the top-left),
    // not up as Math.round would send it -- see deviceGridShift. The epsilon
    // makes "exact" survive the float noise of a measured rect: Chrome reported
    // 0.4000000059604645 for a 0.4 CSS px edge, 0.5000000074505806 device px.
    const offset = Math.ceil(device - 0.5 - DEVICE_GRID_EPSILON) - device;
    return Math.abs(offset) < DEVICE_GRID_EPSILON ? 0 : offset / dpr;
}

/**
 * The shift that moves the root's painted top-left corner onto the nearest whole
 * device pixel.
 *
 * `<body>` flex-centres the root, and at a fractional display scale the layout
 * viewport Chrome reports is itself fractional: measured at a 1200x800 window at
 * 125%, the root sat at x = 0.2 CSS px, a quarter of a device pixel, so the whole
 * root layer was composited off the device grid. The canvas inside already maps
 * one backing pixel onto one device pixel in SIZE (SPEC-PX-1); this fixes the
 * POSITION.
 *
 * Rounding to the NEAREST pixel never pushes a centred root out of the window.
 * In device pixels, let the left slack be `L` (>= 0, the root is centred, so the
 * right slack is also `L`) and `n` the nearest whole pixel to `L`. Rounding down
 * leaves the left edge at `n >= 0` and grows the right slack. Rounding up moves
 * the root right by `n - L < 0.5`, which leaves a right slack of
 * `L - (n - L) > n - 1 >= 0`, since `n >= 1` whenever `L` rounds up at all --
 * and under one device pixel of slack the edge is at most 0.5 and goes to 0,
 * never past it. The same holds per axis, so the top edge stays >= 0 and the
 * bottom inside the window too.
 *
 * ceiling: the proof assumes equal slack on both sides of an axis. `<body>`
 * pads the top by env(safe-area-inset-top) and the bottom by 0, so on a device
 * whose top inset is not a whole number of device pixels a round-up can push
 * the bottom edge past innerHeight by under half a device pixel. iOS and
 * Android are expected to report whole insets (not measured here); if one is not, measure the content
 * box and clamp the shift to it.
 *
 * A half pixel (within the epsilon, so a rounding-down move can reach
 * `0.5 + 1e-4`) goes DOWN, and it is the common case, not a corner: the
 * logical viewport is always an even number of device pixels
 * (`normalizeViewportDimension`), so whenever the real viewport is an odd number
 * of device pixels the slack on each side is exactly 0.5. Measured at dsf 1.25,
 * a 1200x719 window: viewport 1483 device px, root 1482, left edge 0.4 CSS px.
 * The layout sized the root against `innerWidth`, which Chrome reports rounded
 * (1186, against a real 1186.4); rounding that half pixel up would put the
 * root's right edge on the real viewport edge, 0.4 CSS px past `innerWidth`.
 */
export function deviceGridShift(edge: { left: number; top: number; }, devicePixelRatio: number): DeviceGridShift {
    if (!Number.isFinite(devicePixelRatio) || devicePixelRatio <= 0) {
        return { dx: 0, dy: 0 };
    }
    return { dx: axisShift(edge.left, devicePixelRatio), dy: axisShift(edge.top, devicePixelRatio) };
}

/**
 * The root's `transform`: the device-grid translate FIRST, so it is applied in
 * the parent's unscaled CSS pixels rather than multiplied by the scale, then the
 * layout scale. No translate at all where none is needed, and an empty string
 * for an unscaled, aligned root.
 */
export function rootTransform(scale: number | undefined, shift: DeviceGridShift): string {
    const parts: string[] = [];
    if (shift.dx !== 0 || shift.dy !== 0) {
        parts.push(`translate(${shift.dx}px, ${shift.dy}px)`);
    }
    if (scale && scale !== 1) {
        parts.push(`scale(${scale})`);
    }
    return parts.join(' ');
}

export function exactZoomFor(mobile: boolean, mode: PixelScaleMode): boolean {
    return !mobile && mode === PixelScaleMode.Scaled;
}
