import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { Anim } from '@/engine/renderable/entity/Anim';
import { TransientAnim } from '@/engine/renderable/entity/TransientAnim';
import { AnimationState } from '@/engine/Animation';

// Task yr-anim-report-plays-twice.
//
// `TransientAnim.update()` fires `objectArt.report` itself on the
// not-started frame, then calls `super.update()` -- which (Anim.ts) fires
// `objectArt.startSound ?? objectArt.report` on that very same frame, before
// `animationRunner.tick()` has had a chance to move the animation state past
// NOT_STARTED. With only `report` set, both checks see it and both fire, so
// the sound plays twice. With both `startSound` and `report` set, the
// TransientAnim-only check still fires `report` (it doesn't know about
// `startSound`) while the super check fires `startSound`, so the wrong sound
// also gets an extra play. These tests pin "exactly one call, the right
// sound" for both shapes, plus that a plain `Anim` (with no duplicate check
// of its own) already behaves that way and stays that way.

const palette = { clone() { return this; }, remap() { } };
const theater = { getPalette: () => palette };

const objectArt = (overrides: { report?: string; startSound?: string }) => ({
    paletteType: 'anim',
    customPaletteName: undefined,
    startSound: overrides.startSound,
    report: overrides.report,
    translucent: false,
    translucency: 0,
    flat: false,
    art: {},
    getDrawOffset: () => ({ x: 0, y: 0 }),
});

/** Records every sound key handed to `playEffect`. */
function makeWorldSound() {
    const calls: string[] = [];
    return {
        calls,
        playEffect(sound: string, _position: THREE.Vector3): { isLoop: boolean; stop(): void } {
            calls.push(sound);
            return { isLoop: false, stop() { } };
        },
    };
}

/**
 * Installs a fake `Animation` + `SimpleRunner` + `ShpRenderable` triple so
 * `Anim.update()` takes its full branch without needing a real SHP lookup
 * (which needs a GL texture atlas -- see TransientAnim.test.ts). The state
 * starts NOT_STARTED, same as a freshly created anim, and the fake runner's
 * `tick()` moves it to RUNNING, same as the real one does once the anim's
 * first frame has played.
 */
function installFakeRunningParts(anim: any): void {
    anim.target = new THREE.Object3D(); // create3DObject() sets it; the sound position reads it
    let state = AnimationState.NOT_STARTED;
    anim.animation = { getState: () => state, props: { start: 0, end: 1 } };
    anim.animationRunner = {
        tick: (_dt: number) => { state = AnimationState.RUNNING; },
        getCurrentFrame: () => 0,
    };
    anim.mainObj = {
        get3DObject: () => undefined,
        setFrame: () => { },
        setOpacity: () => { },
    };
}

function makeTransientAnim(art: { report?: string; startSound?: string }, worldSound: any) {
    const container = { remove: () => { } };
    const anim: any = new TransientAnim(
        'NAME', objectArt(art), { x: 0, y: 0 },
        {} as any, theater, new THREE.Camera(),
        { value: false }, { value: 1 }, /* useSpriteBatching */ true,
        container, worldSound,
    );
    installFakeRunningParts(anim);
    return anim;
}

function makePlainAnim(art: { report?: string; startSound?: string }, worldSound: any) {
    const anim: any = new Anim(
        'NAME', objectArt(art), { x: 0, y: 0 },
        {} as any, theater, new THREE.Camera(),
        { value: false }, { value: 1 }, /* useSpriteBatching */ true,
        undefined, worldSound,
    );
    installFakeRunningParts(anim);
    return anim;
}

describe('TransientAnim.update() with only a report sound (AC-1, AC-2)', () => {
    test('the start frame plays report exactly once', () => {
        const worldSound = makeWorldSound();
        const anim = makeTransientAnim({ report: 'DominatorReport' }, worldSound);

        anim.update(16);

        expect(worldSound.calls.length).toBe(1);
        expect(worldSound.calls[0]).toBe('DominatorReport');
    });
});

// Art with both StartSound and Report plays only StartSound, as retail does:
// AnimTypeClass::LoadFromINI reads Report into the same field (+0x2F8) only
// while StartSound left it at -1 (gamemd.exe.asm ~72017-72055).
describe('TransientAnim.update() with both startSound and report (AC-3, AC-4)', () => {
    test('the start frame plays startSound exactly once, never report', () => {
        const worldSound = makeWorldSound();
        const anim = makeTransientAnim({ startSound: 'DominatorOpen', report: 'DominatorReport' }, worldSound);

        anim.update(16);

        expect(worldSound.calls.length).toBe(1);
        expect(worldSound.calls[0]).toBe('DominatorOpen');
        expect(worldSound.calls).not.toContain('DominatorReport');
    });
});

describe('TransientAnim.update() called repeatedly after the anim has started (AC-5)', () => {
    test('later updates add no further playEffect calls', () => {
        const worldSound = makeWorldSound();
        const anim = makeTransientAnim({ report: 'DominatorReport' }, worldSound);

        anim.update(16);
        anim.update(16);
        anim.update(16);

        expect(worldSound.calls.length).toBe(1);
    });
});

describe('a plain Anim (not TransientAnim) with only a report sound (AC-6)', () => {
    test('the start frame plays report exactly once', () => {
        const worldSound = makeWorldSound();
        const anim = makePlainAnim({ report: 'PillboxReport' }, worldSound);

        anim.update(16);

        expect(worldSound.calls.length).toBe(1);
        expect(worldSound.calls[0]).toBe('PillboxReport');
    });
});
