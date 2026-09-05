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

// Task yr-yuri-superweapon-radius-preview: while a superweapon is armed retail
// draws pulsing range rings under the pointer (TacticalClass::DrawPlacementCircles
// 0x6DBE20, gated on the Action Lines option and [SW] Range > 0).
import { BoxedVar } from '@/util/BoxedVar';
import { Coords } from '@/game/Coords';
import { lerpToBlackHex, ringRadiiTiles, stepPulse, SuperWeaponRangeIndicator } from '@/gui/screen/game/worldInteraction/specialActionMode/SuperWeaponRangeIndicator';

/**
 * Records what a world scene (a RenderableContainer) would hold. Like
 * RenderableContainer.add it only queues; create3DObject runs on flush(), the
 * way processRenderQueue runs it on the next scene update.
 */
function fakeScene() {
    const objects = new Set<any>();
    const queue: any[] = [];
    return {
        objects,
        add(obj: any) { objects.add(obj); queue.push(obj); },
        remove(obj: any) { objects.delete(obj); const i = queue.indexOf(obj); if (i !== -1) { queue.splice(i, 1); } },
        flush() { for (const obj of queue.splice(0)) { obj.create3DObject(); } },
        indicators() { this.flush(); return [...objects].filter((obj) => obj.get3DObject()?.name === 'sw_range_indicator'); },
    };
}

function armedMode(superWeaponRules: any, targetLines = true) {
    const scene = fakeScene();
    const requested: PointerType[] = [];
    const mode = SpecialActionMode.factory(new Map(), superWeaponRules, {}, { setPointerType: (type: PointerType) => requested.push(type) }, { play: () => { } }, { worldScene: scene, playerColor: 0xff0000, targetLines: new BoxedVar(targetLines) });
    return { scene, mode, requested };
}

describe('SpecialActionMode range indicator', () => {
    const mutator = { type: SuperWeaponType.GeneticConverter, range: 5, lineMultiplier: 3 };
    const dominator = { type: SuperWeaponType.PsychicDominator, range: 1.4, lineMultiplier: 3 };

    test('range indicator: floor(LM*Range)+1 rings of radii i/LM centred on the hovered tile', () => {
        const { scene, mode } = armedMode(mutator);
        mode.hover({ tile: { rx: 10, ry: 20, z: 0 } });
        const [indicator] = scene.indicators();
        expect(scene.indicators()).toHaveLength(1);
        expect(indicator.radiiTiles).toHaveLength(16);
        expect(indicator.radiiTiles.map((r: number) => Math.round(r * 3))).toEqual([...Array(16).keys()]);
        expect(indicator.get3DObject().children).toHaveLength(16);
        expect(indicator.get3DObject().position).toEqual(Coords.tile3dToWorld(10.5, 20.5, 0));
        const { scene: scene2, mode: mode2 } = armedMode(dominator);
        mode2.hover({ tile: { rx: 1, ry: 1, z: 0 } });
        expect(scene2.indicators()[0].radiiTiles).toHaveLength(5);
        expect(ringRadiiTiles(5, 3)).toHaveLength(16);
        expect(ringRadiiTiles(1.4, 3)).toEqual([0, 1 / 3, 2 / 3, 1, 4 / 3]);
    });

    test('range indicator: a second hover moves the same indicator instead of adding one', () => {
        const { scene, mode } = armedMode(mutator);
        mode.hover({ tile: { rx: 1, ry: 1, z: 0 } });
        mode.hover({ tile: { rx: 4, ry: 6, z: 2 } });
        expect(scene.indicators()).toHaveLength(1);
        expect(scene.indicators()[0].get3DObject().position).toEqual(Coords.tile3dToWorld(4.5, 6.5, 2));
    });

    test('single circle of radius Range when LineMultiplier <= 0', () => {
        const { scene, mode } = armedMode({ type: SuperWeaponType.MultiMissile, range: 7, lineMultiplier: 0 });
        mode.hover({ tile: { rx: 0, ry: 0, z: 0 } });
        expect(scene.indicators()[0].radiiTiles).toEqual([7]);
        expect(ringRadiiTiles(3.4, -1)).toEqual([3.4]);
    });

    test('no indicator without Range, with Action Lines off, or off the map; the cursor is unchanged', () => {
        const noRange = armedMode({ type: SuperWeaponType.PsychicReveal, range: 0, lineMultiplier: 0 });
        noRange.mode.hover({ tile: { rx: 0, ry: 0, z: 0 } });
        expect(noRange.scene.indicators()).toHaveLength(0);
        expect(noRange.requested).toEqual([PointerType.PsychicReveal]);
        const linesOff = armedMode(mutator, false);
        linesOff.mode.hover({ tile: { rx: 0, ry: 0, z: 0 } });
        expect(linesOff.scene.indicators()).toHaveLength(0);
        expect(linesOff.requested).toEqual([PointerType.GeneticMutator]);
        const offMap = armedMode(mutator);
        offMap.mode.hover({ tile: { rx: 0, ry: 0, z: 0 } });
        offMap.mode.hover({ tile: undefined });
        expect(offMap.scene.indicators()).toHaveLength(0);
        expect(offMap.requested).toEqual([PointerType.GeneticMutator, PointerType.Default]);
    });

    test('indicator is removed on cancel, on execute and on dispose', () => {
        const cancelled = armedMode(mutator);
        cancelled.mode.hover({ tile: { rx: 0, ry: 0, z: 0 } });
        cancelled.mode.cancel();
        expect(cancelled.scene.indicators()).toHaveLength(0);
        const executed = armedMode(mutator);
        executed.mode.hover({ tile: { rx: 0, ry: 0, z: 0 } });
        executed.mode.execute({ tile: { rx: 0, ry: 0, z: 0 } });
        expect(executed.scene.indicators()).toHaveLength(0);
        const disposed = armedMode(mutator);
        disposed.mode.hover({ tile: { rx: 0, ry: 0, z: 0 } });
        disposed.mode.dispose();
        expect(disposed.scene.indicators()).toHaveLength(0);
    });

    test('pulse: the lerp counter climbs by 10 a frame, reverses at 100 and 0, rings one step ahead of each other', () => {
        let pulse = { counter: 0, direction: 1 as 1 | -1 };
        const seen: number[] = [];
        for (let frame = 0; frame < 21; frame++) {
            pulse = stepPulse(pulse);
            seen.push(pulse.counter);
        }
        expect(seen).toEqual([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 90, 80, 70, 60, 50, 40, 30, 20, 10, 0, 10]);
        const indicator = new SuperWeaponRangeIndicator(ringRadiiTiles(5, 3), 0xff0000);
        indicator.create3DObject();
        indicator.update(1);
        // frame 1: the shared counter is at 10; ring 0 is one step ahead (20),
        // ring i+1 one step ahead of ring i, folding at 100.
        expect(indicator.ringCounters.slice(0, 10)).toEqual([20, 30, 40, 50, 60, 70, 80, 90, 100, 90]);
        const colours = indicator.get3DObject()!.children.map((line: any) => line.material.color.getHex());
        // Color_Lerp 0x6612C0: c += w*(0-c)/256 with C integer division, so
        // red never reaches black: 255 - trunc(20*255/256) = 236, 255 - trunc(25500/256) = 156.
        expect(colours[0]).toBe(0xec0000);
        expect(colours[8]).toBe(0x9c0000);
        expect(lerpToBlackHex(0xff0000, 100)).toBe(0x9c0000);
        expect(lerpToBlackHex(0xff0000, 20)).toBe(0xec0000);
        expect(new Set(colours).size).toBeGreaterThan(1);
    });
});
