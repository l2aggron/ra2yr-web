import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { IniFile } from '@/data/IniFile';
import { Anim } from '@/engine/renderable/entity/Anim';
import { PipOverlay } from '@/engine/renderable/entity/PipOverlay';
import { FlyerHelperMode } from '@/engine/renderable/entity/unit/FlyerHelperMode';
import { ShpRenderable } from '@/engine/renderable/ShpRenderable';
import { IsoCoords } from '@/engine/IsoCoords';
import { GameSpeed } from '@/game/GameSpeed';
import { SelectionLevel } from '@/game/gameobject/selection/SelectionLevel';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { GeneralOptions } from '@/gui/screen/options/GeneralOptions';
import { BoxedVar } from '@/util/BoxedVar';

// MapSpriteTranslation projects through IsoCoords, which throws until an origin
// is set (GameLoader.ts does it in the game; see AnimShadow.test.ts).
IsoCoords.init({ x: 0, y: 0 });

// Task yr-behind-marker-not-animating (yr-port 5.5y). Spec: kflow/specs/behind-marker.md.
//
// The report: under a flying Siege Chopper there is "the hidden-object marker
// instead of a shadow, and it does not spin". Two different anims draw the
// BEHIND shape under a unit, both from PipOverlay:
//
//  - the hidden-object marker, `[AudioVisual] Behind=BEHIND` (rulesmd.ini:562),
//    art `[BEHIND]` (artmd.ini:14972): Rate=200, a loop over frames 1..17. It
//    is drawn for a unit on a tile a building hides, and never for an airborne
//    unit. Retail builds it as a real AnimClass (gamemd 0x70F1D0).
//  - the flyer helper, `[AudioVisual] FlyerHelper=FLYERHELPER`, a key that
//    exists only in this client's own `ra2cd.mix` (rulescd.ini / artcd.ini):
//    `Image=BEHIND` with Start, LoopStart and LoopEnd all 9, so ONE frame of
//    the same shape, drawn on the ground under an airborne unit. Retail reads
//    no such key (the string is not in gamemd.exe) and draws nothing there.
//
// The static marker the report describes is the second one. The first block
// pins that the real marker cycles (AC-1..AC-5); the second pins what the
// helper is and that it is off unless the player turns it on.
//
// A real `ShpBuilder.build()` needs a palette texture and dies headless (the
// wall AnimShadow.test.ts documents), so `ShpRenderable.factory` is swapped for
// a fake that keeps the frame it is handed. Anim, AnimProps, Animation and
// PipOverlay.update are the real ones.

const BEHIND_ART = `
[BEHIND]
Rate=200
Start=1
LoopStart=1
LoopEnd=18
LoopCount=-1
Layer=top
UseNormalLight=yes
`;

// ra2cd.mix, artcd.ini, verbatim.
const FLYERHELPER_ART = `
[FLYERHELPER]
Image=BEHIND
Rate=200
Start=9
LoopStart=9
LoopEnd=9
LoopCount=-1
Translucency=25
`;

/** BEHIND.SHP as far as the frame arithmetic reads it. */
const behindShp = { numImages: 19, width: 30, height: 30 };

// Game speed 6, the speed network games run at: 60 ticks per second.
const speed = new BoxedVar(GameSpeed.computeGameSpeed(6));
const TICK_MS = 1000 / 60;
// The clock PipOverlay.update receives is the absolute rAF timestamp, and the
// first frame a player sees is never at 0.
const T0 = 5000;
const atTick = (tick: number) => T0 + tick * TICK_MS;

const palette = { clone() { return this; }, remap() { } };
const theater = { getPalette: () => palette };

interface FakeMainObject {
    getFrame(): number;
    opacity?: number;
}
let mainObjects: FakeMainObject[] = [];
let restoreFactory: () => void = () => { };

beforeEach(() => {
    mainObjects = [];
    const original = ShpRenderable.factory;
    (ShpRenderable as any).factory = () => {
        let frame = 0;
        let mesh: THREE.Mesh | undefined;
        const fake = {
            opacity: undefined as number | undefined,
            setFlat() { },
            setExtraLight() { },
            setBatched() { },
            setBatchPalettes() { },
            setForceTransparent() { },
            setOpacity(value: number) { fake.opacity = value; },
            setFrame(value: number) { frame = value; },
            getFrame: () => frame,
            create3DObject() { mesh = new THREE.Mesh(); },
            get3DObject: () => mesh,
            getShapeMesh: () => mesh,
            dispose() { },
        };
        mainObjects.push(fake);
        return fake;
    };
    restoreFactory = () => { (ShpRenderable as any).factory = original; };
});
afterEach(() => restoreFactory());

function makeAnim(name: string, artText: string, translucency = 0): Anim {
    const objectArt = {
        paletteType: 'anim',
        customPaletteName: undefined,
        translucent: false,
        translucency,
        flat: false,
        art: new IniFile(artText).getSection(name),
        getDrawOffset: () => ({ x: 0, y: 0 }),
    };
    return new Anim(
        name, objectArt as any, { x: 0, y: 0 },
        { findByObjectArt: () => behindShp } as any, theater, new THREE.Camera(),
        { value: false }, speed as any, false,
    );
}

function makeUnit() {
    const owner = { color: { asHex: () => 0xff0000 } };
    return {
        isBuilding: () => false,
        isUnit: () => true,
        isVehicle: () => true,
        isAircraft: () => false,
        isInfantry: () => false,
        isDestroyed: false,
        isCrashing: false,
        isSpawned: true,
        name: 'HTNK',
        tileElevation: 0,
        zone: ZoneType.Ground,
        owner,
        tile: { occluded: true },
        art: { height: 2, isVoxel: true, canBeHidden: true },
        rules: { consideredAircraft: false, missileSpawn: false },
        healthTrait: { health: 100 },
    };
}

/**
 * A PipOverlay wired the way `create3DObject` wires a unit's
 * (PipOverlay.ts, the `else` branch for non-buildings), minus the health bar,
 * which needs a GL texture atlas: the root object, the hidden-object anim with
 * its render order, and the flyer helper already attached.
 */
function makeOverlay(options: { flyerHelperMode?: FlyerHelperMode; hiddenObjects?: boolean; helper?: boolean } = {}) {
    const unit = makeUnit();
    let selectionLevel = SelectionLevel.None;
    const selectionModel = {
        getSelectionLevel: () => selectionLevel,
        getControlGroupNumber: () => undefined,
    };
    const flyerHelperOpt = { value: options.flyerHelperMode ?? new GeneralOptions().flyerHelper.value };
    const hiddenObjectsOpt = { value: options.hiddenObjects ?? true };
    const audioVisual = { behind: 'BEHIND', flyerHelper: 'FLYERHELPER' };
    const animFactory = (name: string) => name === 'FLYERHELPER'
        ? makeAnim(name, FLYERHELPER_ART, 0.25)
        : makeAnim(name, BEHIND_ART);
    const overlay: any = new PipOverlay(
        {}, audioVisual, unit as any, { value: undefined }, {}, selectionModel as any,
        {}, palette, new THREE.Camera(), new Map(), flyerHelperOpt, hiddenObjectsOpt,
        { value: false }, animFactory as any, false, false,
    );
    const root = new THREE.Object3D();
    overlay.rootObj = root;
    overlay.behindAnim = animFactory(audioVisual.behind);
    overlay.behindAnim.setRenderOrder(999995);
    const behindMain = () => mainObjects[options.helper ? 1 : 0];
    let helperMain: FakeMainObject | undefined;
    if (options.helper) {
        overlay.flyHelper = animFactory(audioVisual.flyerHelper);
        overlay.flyHelper.create3DObject();
        root.add(overlay.flyHelper.get3DObject());
        helperMain = mainObjects[0];
    }
    return {
        overlay: overlay as PipOverlay,
        unit,
        root,
        flyerHelperOpt,
        hiddenObjectsOpt,
        select: (level: SelectionLevel) => { selectionLevel = level; },
        /** Whether the hidden-object marker hangs under the overlay root. */
        behindShown: () => root.children.some((child) => child.name === 'anim_BEHIND'),
        /** The frame the hidden-object marker's mesh shows. */
        behindFrame: () => behindMain().getFrame(),
        helperObject: () => root.children.find((child) => child.name === 'anim_FLYERHELPER'),
        helperFrame: () => helperMain!.getFrame(),
    };
}

/**
 * Show the marker and return the tick its animation started on: the first
 * tick the mesh shows Start=1. AC-5 says that is the tick it attaches; the
 * pace and order checks below measure from wherever it is, so they stay a
 * statement about the cycle alone.
 */
function startMarker(scene: ReturnType<typeof makeOverlay>): number {
    for (let tick = 0; tick < 3; tick++) {
        scene.overlay.update(atTick(tick));
        if (scene.behindFrame() === 1) return tick;
    }
    throw new Error('the marker never reached its Start frame');
}
/** The frame the cycle shows `ticks` game ticks after it started. */
const frameAfter = (ticks: number) => 1 + (Math.floor(ticks / 4) % 17);

describe('the hidden-object marker cycles while it is shown (SPEC-BEHIND-1..-5, -9, -10)', () => {
    test('AC-1, AC-3: the frame steps 1 -> 17 in order, one frame per 4 game ticks at speed 6', () => {
        const scene = makeOverlay();
        const start = startMarker(scene);
        const seen: number[] = [];
        for (let ticks = 0; ticks <= 67; ticks++) {
            scene.overlay.update(atTick(start + ticks));
            seen.push(scene.behindFrame());
        }
        expect(scene.behindShown()).toBe(true);
        // 4k ticks in, the frame is 1 + k: 68 ticks are one whole lap of 17 frames.
        expect(seen).toEqual(Array.from({ length: 68 }, (_, ticks) => 1 + Math.floor(ticks / 4)));
        expect(seen[67]).toBe(17);
    });

    test('AC-2: after frame 17 comes frame 1, never 0 and never 18, for three laps', () => {
        const scene = makeOverlay();
        const start = startMarker(scene);
        const LAP_TICKS = 17 * 4;
        const seen: number[] = [];
        for (let ticks = 0; ticks < 3 * LAP_TICKS; ticks++) {
            scene.overlay.update(atTick(start + ticks));
            seen.push(scene.behindFrame());
        }
        expect(seen).toEqual(Array.from({ length: 3 * LAP_TICKS }, (_, ticks) => frameAfter(ticks)));
        expect(Math.min(...seen)).toBe(1);
        expect(Math.max(...seen)).toBe(17);
        // The wrap itself, at the end of each lap.
        for (const lap of [1, 2]) {
            expect(seen[lap * LAP_TICKS - 1]).toBe(17);
            expect(seen[lap * LAP_TICKS]).toBe(1);
        }
    });

    test('AC-3: a renderer slower than the simulation skips frames, it does not slow the cycle', () => {
        const scene = makeOverlay();
        const start = startMarker(scene);
        // One rendered frame every 10 ticks (6 fps): the marker keeps the
        // 4-ticks-per-frame pace of the simulation clock.
        for (let ticks = 10; ticks <= 200; ticks += 10) {
            scene.overlay.update(atTick(start + ticks));
            expect(scene.behindFrame()).toBe(frameAfter(ticks));
        }
    });

    test('AC-4: hidden and shown again, the marker is attached again and keeps advancing', () => {
        const scene = makeOverlay();
        const start = startMarker(scene);
        for (let ticks = 1; ticks <= 20; ticks++) scene.overlay.update(atTick(start + ticks));
        expect(scene.behindShown()).toBe(true);
        expect(scene.behindFrame()).toBe(6);

        // The unit drives out from behind the building for 100 ticks.
        scene.unit.tile = { occluded: false };
        for (let ticks = 21; ticks <= 120; ticks++) scene.overlay.update(atTick(start + ticks));
        expect(scene.behindShown()).toBe(false);

        scene.unit.tile = { occluded: true };
        const after: number[] = [];
        for (let ticks = 121; ticks <= 160; ticks++) {
            scene.overlay.update(atTick(start + ticks));
            after.push(scene.behindFrame());
        }
        expect(scene.behindShown()).toBe(true);
        expect(after).toEqual(Array.from({ length: 40 }, (_, i) => frameAfter(121 + i)));
        expect(new Set(after).size).toBe(11);
    });

    test('AC-5: the first frame the marker shows is Start=1, not frame 0', () => {
        const scene = makeOverlay();
        scene.overlay.update(atTick(0));
        expect(scene.behindShown()).toBe(true);
        expect(scene.behindFrame()).toBe(1);
    });

    test('the marker is not drawn for an airborne unit, with the option off, or for CanBeHidden=no art', () => {
        const airborne = makeOverlay();
        airborne.unit.zone = ZoneType.Air;
        airborne.overlay.update(atTick(0));
        expect(airborne.behindShown()).toBe(false);

        const optionOff = makeOverlay({ hiddenObjects: false });
        optionOff.overlay.update(atTick(0));
        expect(optionOff.behindShown()).toBe(false);

        const neverHidden = makeOverlay();
        neverHidden.unit.art.canBeHidden = false;
        neverHidden.overlay.update(atTick(0));
        expect(neverHidden.behindShown()).toBe(false);
    });
});

describe('the flyer helper is the static BEHIND frame under an airborne unit (SPEC-BEHIND-6..-8)', () => {
    test('what the report saw: shown under an airborne unit, the helper holds frame 9 of BEHIND for 3 seconds', () => {
        const scene = makeOverlay({ flyerHelperMode: FlyerHelperMode.Always, helper: true });
        scene.unit.zone = ZoneType.Air;
        scene.unit.tileElevation = 5;
        const seen = new Set<number>();
        for (let tick = 0; tick <= 180; tick++) {
            scene.overlay.update(atTick(tick));
            seen.add(scene.helperFrame());
        }
        expect(scene.helperObject()!.visible).toBe(true);
        expect([...seen]).toEqual([9]);
        // The hidden-object marker itself is not drawn for the airborne unit,
        // even over a tile a building hides.
        expect(scene.behindShown()).toBe(false);
    });

    test('AC-8: a player who never opened the options gets no flyer helper (retail draws none)', () => {
        expect(new GeneralOptions().flyerHelper.value).toBe(FlyerHelperMode.Never);
    });

    test('AC-8: a save written before the Never default does not bring the old Selected default back', () => {
        const fresh = new GeneralOptions();
        fresh.flyerHelper.value = FlyerHelperMode.Selected;
        const oldSave = fresh.serialize().split(',').slice(0, 9).join(',');
        expect(new GeneralOptions().unserialize(oldSave).flyerHelper.value).toBe(FlyerHelperMode.Never);
    });

    test('AC-8: an old save holding Always keeps it (only a player could have chosen it)', () => {
        const fresh = new GeneralOptions();
        fresh.flyerHelper.value = FlyerHelperMode.Always;
        const oldSave = fresh.serialize().split(',').slice(0, 9).join(',');
        expect(new GeneralOptions().unserialize(oldSave).flyerHelper.value).toBe(FlyerHelperMode.Always);
    });

    test('AC-8: a player who turns the flyer helper on keeps it across a save', () => {
        const chosen = new GeneralOptions();
        chosen.flyerHelper.value = FlyerHelperMode.Selected;
        expect(new GeneralOptions().unserialize(chosen.serialize()).flyerHelper.value).toBe(FlyerHelperMode.Selected);
    });

    test('AC-8: with the default options a selected airborne unit has no marker under it', () => {
        const scene = makeOverlay({ helper: true });
        scene.unit.zone = ZoneType.Air;
        scene.unit.tileElevation = 5;
        // `update` at SelectionLevel.Selected would rebuild the health bar from
        // a GL atlas, so the selected case drives the helper's own step.
        (scene.overlay as any).updateFlyerHelper(SelectionLevel.Selected, atTick(0));
        expect(scene.helperObject()!.visible).toBe(false);
        expect(scene.behindShown()).toBe(false);
    });

    test('the helper stays an option: Selected shows it for a selected airborne unit only', () => {
        const scene = makeOverlay({ flyerHelperMode: FlyerHelperMode.Selected, helper: true });
        scene.unit.zone = ZoneType.Air;
        const step = (level: SelectionLevel) => (scene.overlay as any).updateFlyerHelper(level, atTick(0));

        step(SelectionLevel.None);
        expect(scene.helperObject()!.visible).toBe(false);
        step(SelectionLevel.Selected);
        expect(scene.helperObject()!.visible).toBe(true);
        scene.unit.zone = ZoneType.Ground;
        step(SelectionLevel.Selected);
        expect(scene.helperObject()!.visible).toBe(false);
    });

    test('a saved choice survives the new default: options stored with Selected or Always load as stored', () => {
        for (const mode of [FlyerHelperMode.Selected, FlyerHelperMode.Always, FlyerHelperMode.Never]) {
            const saved = new GeneralOptions();
            saved.flyerHelper.value = mode;
            expect(new GeneralOptions().unserialize(saved.serialize()).flyerHelper.value).toBe(mode);
        }
    });
});
