import { afterAll, describe, expect, test } from 'bun:test';

// Task yr-superweapon-cursors, SPEC-CUR-1: RA2 and YR ship different cursor
// sheets under different names -- `mouse.shp` (450 frames) and `mouse.sha`
// (517). The name changes the EXTENSION, not the stem, so the usual
// Engine.getFileNameVariant (which appends `md` to the stem) cannot produce it,
// and the YR superweapon cursors at frames 450..516 exist only in the second
// sheet.
//
// The import is deferred the way the other engine tests defer theirs: Engine
// pulls in the whole VFS/data layer at module scope.
const { Engine, EngineType } = await import('@/engine/Engine');

const engineBefore = Engine.getActiveEngine();
afterAll(() => Engine.setActiveEngine(engineBefore));

describe('Engine.getCursorShpFileName (SPEC-CUR-1)', () => {
    test('Yuri\'s Revenge loads mouse.sha', () => {
        Engine.setActiveEngine(EngineType.YurisRevenge);
        expect(Engine.getCursorShpFileName()).toBe('mouse.sha');
    });

    test('Red Alert 2 loads mouse.shp', () => {
        Engine.setActiveEngine(EngineType.RedAlert2);
        expect(Engine.getCursorShpFileName()).toBe('mouse.shp');
    });

    test('the stem-based variant helper cannot produce either name', () => {
        Engine.setActiveEngine(EngineType.YurisRevenge);
        expect(Engine.getFileNameVariant('mouse.shp')).not.toBe(Engine.getCursorShpFileName());
        expect(Engine.getFileNameVariant('mouse.shp')).toBe('mousemd.shp');
    });
});
