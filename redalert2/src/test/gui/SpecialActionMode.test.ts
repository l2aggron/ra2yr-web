import { describe, expect, test } from 'bun:test';
import { PointerType } from '@/engine/type/PointerType';
import { SuperWeaponType } from '@/game/type/SuperWeaponType';
import { SpecialActionMode } from '@/gui/screen/game/worldInteraction/SpecialActionMode';

// Task yr-superweapon-cursors: the five Yuri's Revenge superweapons used to
// borrow Storm/Nuke/Iron. Frame numbers below are the MouseCursor table of
// retail gamemd.exe (static array of 86 entries at VA 0x82D028), cross-checked
// against a frame dump of YR's own cursor sheet conqmd.mix/mouse.sha.

/** Drives hover() over a tile and returns the cursor the mode asked for. */
function cursorFor(superWeaponType: SuperWeaponType): PointerType {
    const requested: PointerType[] = [];
    const mode = SpecialActionMode.factory(new Map(), { type: superWeaponType }, {}, { setPointerType: (type: PointerType) => requested.push(type) }, { play: () => { } });
    mode.hover({ tile: {} });
    expect(requested).toHaveLength(1);
    return requested[0];
}

describe('SpecialActionMode cursors', () => {
    const yrCursors: [SuperWeaponType, PointerType, number][] = [
        [SuperWeaponType.ForceShield, PointerType.ForceShield, 450],
        [SuperWeaponType.GeneticConverter, PointerType.GeneticMutator, 470],
        [SuperWeaponType.PsychicDominator, PointerType.PsychicDominator, 488],
        [SuperWeaponType.PsychicReveal, PointerType.PsychicReveal, 496],
        [SuperWeaponType.SpyPlane, PointerType.SpyPlane, 504],
    ];

    test.each(yrCursors)('%p uses its own cursor, not an RA2 one', (superWeaponType, expected, startFrame) => {
        const cursor = cursorFor(superWeaponType);
        expect(cursor).toBe(expected);
        expect(cursor).toBe(startFrame);
        expect([PointerType.Storm, PointerType.Nuke, PointerType.Iron]).not.toContain(cursor);
    });

    test('the five YR superweapons get five distinct cursors', () => {
        const cursors = yrCursors.map(([superWeaponType]) => cursorFor(superWeaponType));
        expect(new Set(cursors).size).toBe(cursors.length);
    });

    test('RA2 superweapons keep their retail cursors', () => {
        expect(cursorFor(SuperWeaponType.LightningStorm)).toBe(PointerType.Storm);
        expect(cursorFor(SuperWeaponType.MultiMissile)).toBe(PointerType.Nuke);
        expect(cursorFor(SuperWeaponType.IronCurtain)).toBe(PointerType.Iron);
        expect(cursorFor(SuperWeaponType.ChronoSphere)).toBe(PointerType.Chrono);
    });

    // Pointer.setPointerType derives a cursor's last frame from the next larger
    // PointerType value, so every YR block needs the following block's start to
    // exist or the animation runs past its own art.
    test('every YR cursor block is bounded by the next block', () => {
        expect(PointerType.NoForceShield).toBe(460); // ends ForceShield at 459
        expect(PointerType.GeneticMutator).toBe(470); // ends NoForceShield at 469
        expect(PointerType.AirStrike).toBe(480); // ends GeneticMutator at 479
        expect(PointerType.PsychicDominator).toBe(488); // ends AirStrike at 487
        expect(PointerType.PsychicReveal).toBe(496);
        expect(PointerType.SpyPlane).toBe(504);
        expect(PointerType.SpyPlaneMini).toBe(512); // ends SpyPlane at 511
        expect(PointerType.ForceShield).toBe(450); // ends Beacon at 449
    });
});
