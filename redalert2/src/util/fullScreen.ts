export type FullScreenChangeHandler = (isFullScreen: boolean) => void;
/**
 * How far, in CSS pixels, the window may fall short of `screen.*` and still
 * count as covering it (SPEC-PX-24). Under a fractional devicePixelRatio
 * (1.5 measured on the dev laptop panel, wiki hypothesis-chromium-window-fit)
 * the browser rounds `screen.height` and `innerHeight` from device pixels
 * separately, so an F11 window reports 800 against a screen of 801. Each
 * rounding is off by under 1 px, so the two disagree by under 2 px; real
 * window chrome (frame, tab strip) and a taskbar are tens of pixels, so 2 px
 * cannot mistake a maximized window for fullscreen.
 */
export const SCREEN_COVER_TOLERANCE_PX = 2;
/**
 * Whether a window of `inner` CSS pixels covers a screen of `screen` CSS
 * pixels. Used to recognise browser fullscreen (F11), which does not set
 * `document.fullscreenElement`.
 */
export function windowCoversScreen(inner: { width: number; height: number; }, screen: { width: number; height: number; }): boolean {
    return inner.width + SCREEN_COVER_TOLERANCE_PX >= screen.width &&
        inner.height + SCREEN_COVER_TOLERANCE_PX >= screen.height;
}
export function setupFullScreenChangeListener(document: Document, handler: FullScreenChangeHandler): (() => void) | undefined {
    if (!document.fullscreenEnabled) {
        console.warn("Browser fullscreen API not available.");
        return undefined;
    }
    let canF11Request = true;
    const fullscreenChangeHandler = () => {
        const isFullScreen = !!document.fullscreenElement;
        if (isFullScreen) {
            canF11Request = false;
        }
        else {
            setTimeout(() => (canF11Request = true), 100);
        }
        handler(isFullScreen);
    };
    const keyUpHandler = async (event: KeyboardEvent) => {
        if (event.keyCode === 122 && canF11Request && !document.fullscreenElement) {
            try {
                await document.documentElement.requestFullscreen();
            }
            catch (error) {
                console.warn("Full screen permission denied by user.");
            }
        }
    };
    document.addEventListener("fullscreenchange", fullscreenChangeHandler);
    document.addEventListener("keyup", keyUpHandler);
    return () => {
        document.removeEventListener("fullscreenchange", fullscreenChangeHandler);
        document.removeEventListener("keyup", keyUpHandler);
    };
}
