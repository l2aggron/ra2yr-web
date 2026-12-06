import { describe, expect, test } from 'bun:test';
import { SCREEN_COVER_TOLERANCE_PX, windowCoversScreen } from '@/util/fullScreen';

// SPEC-PX-24. Browser fullscreen (F11) sets no document.fullscreenElement, so
// Application.isNativeFullScreen() recognises it by the window covering the
// screen. Under a fractional devicePixelRatio the two sizes are rounded
// separately: the dev laptop panel reports screen 1280x801 while an F11 window
// is 1280x800, and the strict comparison never held.

describe('windowCoversScreen recognises an F11 window', () => {
    test('AC-1: an F11 window of 1280x800 on a screen reported as 1280x801 covers it', () => {
        expect(windowCoversScreen({ width: 1280, height: 800 }, { width: 1280, height: 801 })).toBe(true);
    });
    test('AC-2: a window of exactly the screen size covers it (integer scale)', () => {
        expect(windowCoversScreen({ width: 1920, height: 1080 }, { width: 1920, height: 1080 })).toBe(true);
    });
    test('AC-3: a maximized window under a taskbar and browser chrome does not cover it', () => {
        // 1280x719 working area minus ~94 px of chrome (wiki hypothesis-chromium-window-fit).
        expect(windowCoversScreen({ width: 1280, height: 625 }, { width: 1280, height: 801 })).toBe(false);
    });
    test('AC-4: a shortfall just past the tolerance on either axis does not cover it', () => {
        const short = SCREEN_COVER_TOLERANCE_PX + 1;
        expect(windowCoversScreen({ width: 1280 - short, height: 800 }, { width: 1280, height: 800 })).toBe(false);
        expect(windowCoversScreen({ width: 1280, height: 800 - short }, { width: 1280, height: 800 })).toBe(false);
    });
});
