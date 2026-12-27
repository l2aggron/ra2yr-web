import { expect, test } from 'bun:test';
import { canvasCrop } from './browser.mjs';

test('a page at display scale 1 is recorded 1:1, so the crop does not grow past it', () => {
    expect(canvasCrop([1350, 669, 1], '1366,768')).toBe('crop=1350:668:0:0');
    expect(canvasCrop([1028, 669, 1], '1366,768')).toBe('crop=1028:668:0:0');
});

test('a page with more physical pixels fills the requested width', () => {
    expect(canvasCrop([1352, 674, 1.25], '1366,768')).toBe('crop=1366:680:0:0');
});
