import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { Anim } from '@/engine/renderable/entity/Anim';
import { AnimationState } from '@/engine/Animation';

// Task anim-startsound-at-origin.
//
// Retail plays an anim's StartSound (the AnimTypeClass field at +0x2F8; the
// `Report` key is only read when StartSound is absent) at the anim's own
// coordinates: the first AnimClass update calls vtable +0x48 (GetCoords) and
// hands that to StartAudioController (gamemd 0x423AC0, section "Audio").
//
// Our anims that hang under another object (the infantry GENDEATH / VIRUSD
// death anim under posWrap, a building's damage fire, ...) never receive a
// world position of their own: it is local to the parent. The sound has to
// come out at the anim's WORLD position, so these tests build the real scene
// graph shape and read the position `playEffect` is given.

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

/** Records each `playEffect` call as sound key plus a copy of the position. */
function makeWorldSound() {
    const calls: { sound: string; position: THREE.Vector3 }[] = [];
    return {
        calls,
        playEffect(sound: string, position: THREE.Vector3): { isLoop: boolean; stop(): void } {
            calls.push({ sound, position: position.clone() });
            return { isLoop: false, stop() { } };
        },
    };
}

/**
 * A started-looking Anim whose 3D object is wired like create3DObject() wires
 * it (matrixAutoUpdate off, WithPosition applied) minus the SHP, which needs a
 * GL atlas. `parent` is the object the anim's 3D object is added to.
 */
function makeAnim(art: { report?: string; startSound?: string }, worldSound: any, parent?: THREE.Object3D) {
    const anim: any = new Anim(
        'NAME', objectArt(art), { x: 0, y: 0 },
        {} as any, theater, new THREE.Camera(),
        { value: false }, { value: 1 }, true,
        undefined, worldSound,
    );
    const target = new THREE.Object3D();
    target.matrixAutoUpdate = false;
    anim.target = target;
    anim.withPosition.matrixUpdate = true;
    anim.withPosition.applyTo(anim);
    parent?.add(target);
    let state = AnimationState.NOT_STARTED;
    anim.animation = { getState: () => state, props: { start: 0, end: 1 } };
    anim.animationRunner = {
        tick: () => { state = AnimationState.RUNNING; },
        getCurrentFrame: () => 0,
    };
    anim.mainObj = { get3DObject: () => undefined, setFrame: () => { }, setOpacity: () => { } };
    return anim;
}

/**
 * The chain an infantry gives its death anim (Infantry.ts:642-653): the
 * infantry object, its matrix written by WithPosition with matrixAutoUpdate
 * off, and under it an identity posWrap that the anim hangs from. Returns the
 * posWrap, whose own position stays (0,0,0).
 */
function parentAt(x: number, y: number, z: number): THREE.Object3D {
    const unit = new THREE.Object3D();
    unit.matrixAutoUpdate = false;
    unit.position.set(x, y, z);
    unit.matrix.setPosition(unit.position);
    const posWrap = new THREE.Object3D();
    posWrap.matrixAutoUpdate = false;
    unit.add(posWrap);
    return posWrap;
}

describe('Anim start sound position', () => {
    test('AC-1: a StartSound anim parented under its victim plays at the victim, not at (0,0)', () => {
        const worldSound = makeWorldSound();
        const victim = parentAt(12, 0, 34); // the infantry's posWrap
        const anim = makeAnim({ startSound: 'GeneticMutatorActivate' }, worldSound, victim);

        anim.update(16);

        expect(worldSound.calls.length).toBe(1);
        expect(worldSound.calls[0].sound).toBe('GeneticMutatorActivate');
        expect(worldSound.calls[0].position.toArray()).toEqual([12, 0, 34]);
    });

    test('AC-1: a StartSound anim placed with setPosition plays at that position', () => {
        const worldSound = makeWorldSound();
        const anim = makeAnim({ startSound: 'GeneticMutatorActivate' }, worldSound);
        anim.setPosition({ x: 5, y: 1, z: 7 });

        anim.update(16);

        expect(worldSound.calls[0].position.toArray()).toEqual([5, 1, 7]);
    });

    test('AC-2: a Report-only anim plays Report at its world position', () => {
        const worldSound = makeWorldSound();
        const victim = parentAt(3, 0, 9);
        const anim = makeAnim({ report: 'PillboxReport' }, worldSound, victim);

        anim.update(16);

        expect(worldSound.calls.length).toBe(1);
        expect(worldSound.calls[0].sound).toBe('PillboxReport');
        expect(worldSound.calls[0].position.toArray()).toEqual([3, 0, 9]);
    });

    test('AC-3: an anim hung under a unit with its own offset plays at the unit position plus the offset', () => {
        const worldSound = makeWorldSound();
        const unit = parentAt(100, 0, 200); // e.g. a vehicle's sink wake or squid grab
        const anim = makeAnim({ startSound: 'SinkSound' }, worldSound, unit);
        anim.setPosition({ x: 1, y: 2, z: 3 });

        anim.update(16);

        expect(worldSound.calls[0].position.toArray()).toEqual([101, 2, 203]);
    });
});
