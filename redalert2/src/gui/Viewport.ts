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
    isMobileLayout?: boolean;
    isPortrait?: boolean;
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

export interface DesktopLayout {
    width: number;
    height: number;
    scale: number;
    pixelRatio: number;
}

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
}): DesktopLayout {
    const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
    const native = mode === PixelScaleMode.Native;
    const source = native
        ? { width: available.width * dpr, height: available.height * dpr }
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
    // Desktop never upscales; Native additionally shrinks to 1 device pixel per
    // logical pixel.
    const cap = native ? 1 / dpr : 1;
    const capped = rawScale >= cap;
    const scale = capped ? cap : rawScale;
    return {
        width,
        height,
        scale,
        // Stated, not multiplied out -- see ViewportRect.pixelRatio.
        pixelRatio: capped ? (native ? 1 : dpr) : scale * dpr,
    };
}
