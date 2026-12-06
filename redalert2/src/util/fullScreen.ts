export type FullScreenChangeHandler = (isFullScreen: boolean) => void;
/**
 * How far, in CSS pixels, the window may fall short of `screen.*` and still
 * count as covering it (SPEC-PX-24). Observed on the dev laptop: the screen
 * reports 1280x801 while the F11 window is 1280x800, so a strict comparison
 * never held. The cause is a hypothesis, not checked: the browser rounds the
 * two sizes from device pixels separately at a non-integer devicePixelRatio,
 * possibly with a scale mismatch between monitors (wiki
 * hypothesis-chromium-window-fit: dpr 1.5 on a 200 % panel, where Chromium
 * kept the primary monitor's scale). Not checked on a monitor at integer scale.
 * 2 px = the 1 px gap measured plus 1 px margin; real window chrome (frame,
 * tab strip) and a taskbar are 30+ px, so a maximized window still fails.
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
