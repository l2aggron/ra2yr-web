import { describe, expect, it } from 'bun:test';
import { IniSection } from '@/data/IniSection';
import { ObjectArt } from '@/game/art/ObjectArt';
import { ObjectType } from '@/engine/type/ObjectType';

// The building selection frame and health bar are built straight from
// ObjectArt.foundation (PipOverlay.createBuildingSelectionBox /
// createBuildingHealthBar), so a foundation that fails to parse produces NaN
// geometry rather than a visible error.
function buildingArt(entries: Record<string, string>): ObjectArt {
    const section = new IniSection('TEST');
    for (const [key, value] of Object.entries(entries)) {
        section.set(key, value);
    }
    return new ObjectArt(ObjectType.Building, { imageName: 'TEST' } as any, section as any);
}

describe('ObjectArt.foundation', () => {
    it('parses the usual lowercase WxH form', () => {
        expect(buildingArt({ Foundation: '4x4', Height: '4' }).foundation).toEqual({ width: 4, height: 4 });
        expect(buildingArt({ Foundation: '5x3' }).foundation).toEqual({ width: 5, height: 3 });
    });

    it('parses the uppercase separator retail art uses for CALA14/CALA15', () => {
        // artmd.ini ships "Foundation=3X3" for [CALA14] and [CALA15]; a
        // case-sensitive split leaves the height NaN and every derived value
        // (selection frame, health bar, foundation centre) with it.
        const foundation = buildingArt({ Foundation: '3X3', Height: '6' }).foundation;
        expect(foundation).toEqual({ width: 3, height: 3 });
        expect(Number.isNaN(foundation.height)).toBe(false);
    });

    it('falls back to 1x1 when the key is absent', () => {
        expect(buildingArt({}).foundation).toEqual({ width: 1, height: 1 });
    });
});
