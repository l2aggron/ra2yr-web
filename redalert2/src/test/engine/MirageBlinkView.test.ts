import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import * as THREE from 'three';
// DisguiseTrait pulls in the MoveTask <-> harvester task cycle; loading
// HarvesterTrait first settles it.
import '@/game/gameobject/trait/HarvesterTrait';
import { ObjectType } from '@/engine/type/ObjectType';
import { VehicleDisguisePlugin } from '@/engine/renderable/entity/plugin/VehicleDisguisePlugin';
import { ShpRenderable } from '@/engine/renderable/ShpRenderable';
import { IsoCoords } from '@/engine/IsoCoords';
import { DisguiseTrait } from '@/game/gameobject/trait/DisguiseTrait';

// Task yr-disguise-infiltration-retail, yr-port row 5.5n: what the local view
// draws of a Mirage Tank. Retail TechnoClass::IsClearlyVisibleTo 0x70EE30
// (gamemd.exe.asm:1348890-1348980) decides it, read at the draw site
// asm:1426183-1426194 (1 = draw the unit's own type, 0 = draw the disguise):
//   (a) the fake-blink timer runs and the owner is not the local player -> tank;
//   (b) the owner is the local player and the unit is disguised -> the disguise
//       only in phases p = (frame - DisguiseCreationFrame + 64) & 255 in [72,119];
//   (c) else the disguise, unless the viewer's sensors cover the unit.
// GetDisguiseFlags 0x70ED80 (asm:1348795-1348882), called only for the own
// disguised unit, adds TransLucent25 / TransLucent50 by the same phase.

// The tree sprite's MapSpriteTranslation reads the world origin.
IsoCoords.init({ x: 0, y: 0 });

const CREATED = 1000;
const SHOT = 2000;
const BLINK = 15;

function player(opts: { observer?: boolean; detects?: boolean } = {}): any {
    return { isObserver: !!opts.observer, sharedDetectDisguiseTrait: { has: () => !!opts.detects } };
}

afterEach(() => {
    shpFactory?.mockRestore();
    shpFactory = undefined;
});
let shpFactory: ReturnType<typeof spyOn> | undefined;

// The plugin takes no alliance input: retail's IsClearlyVisibleTo has no alliance test, so an
// allied owner is the same scene as an enemy one.
function scene(opts: { viewer: any; owner: any; blinkAt?: number; treeSprite?: boolean }) {
    const world: any = { events: { dispatch() { } }, currentTick: CREATED };
    const real = new DisguiseTrait();
    const gameObject: any = {
        isDestroyed: false,
        warpedOutTrait: { isActive: () => false },
        owner: opts.owner,
    };
    real.disguiseAs({ rules: { name: 'TREE01', type: ObjectType.Terrain }, owner: undefined }, gameObject, world);
    if (opts.blinkAt !== undefined) {
        real.startFakeBlink(BLINK, opts.blinkAt);
    }
    // The real trait's state. Without `treeSprite` no disguise rules are handed out, so the
    // plugin builds no tree sprite; with it, the sprite comes from a stubbed ShpRenderable
    // factory that records the opacity the plugin sets on it (5.5n R1-4).
    const treeOpacity: number[] = [];
    if (opts.treeSprite) {
        shpFactory = spyOn(ShpRenderable, 'factory').mockImplementation((() => ({
            setBatched() { }, setBatchPalettes() { }, setFrame() { }, create3DObject() { },
            get3DObject: () => new THREE.Object3D(),
            setOpacity: (o: number) => treeOpacity.push(o),
            setExtraLight() { }, dispose() { },
        })) as any);
    }
    const trait: any = {
        isDisguised: () => real.isDisguised(),
        isFakeBlinking: (tick: number) => real.isFakeBlinking(tick),
        getDisguisedAtTick: () => real.getDisguisedAtTick(),
        getDisguise: () => (opts.treeSprite ? real.getDisguise() : undefined),
        hasTerrainDisguise: () => real.hasTerrainDisguise(),
    };
    gameObject.disguiseTrait = trait;
    const vxlOpacity: number[] = [];
    const renderable: any = {
        posObj: { visible: true },
        mainObj: { visible: true },
        vxlBuilders: [{ setOpacity: (o: number) => vxlOpacity.push(o) }],
        get3DObject: () => ({ add() { }, remove() { } }),
    };
    let tick = CREATED;
    const plugin: any = new VehicleDisguisePlugin(gameObject, trait, opts.viewer, renderable,
        { getObject: (name: string) => ({ name, lightingType: 0 }) },
        { findByObjectArt: () => ({}) },
        { getPalette: () => ({}) },
        {},
        { compute: () => ({ addScalar: () => 0 }) },
        false, () => tick);
    const at = (t: number) => {
        tick = t;
        plugin.update(t * 16);
        const state = plugin.debugGetState();
        // The drawn form and the main object agree.
        expect(renderable.mainObj.visible).toBe(state.drawn === 'tank');
        return state;
    };
    return { plugin, at, vxlOpacity, treeOpacity, renderable };
}

describe('5.5n AC-10: a Mirage the local player does not own is drawn as the tank while it fake-blinks', () => {
    test('5.5n AC-10 enemy owner: tank on shot..shot+14, terrain on shot+15', () => {
        const viewer = player();
        const s = scene({ viewer, owner: player(), blinkAt: SHOT });
        for (let t = SHOT; t < SHOT + BLINK; t++) {
            expect({ t, drawn: s.at(t).drawn }).toEqual({ t, drawn: 'tank' });
        }
        expect(s.at(SHOT + BLINK).drawn).toBe('terrain');
    });
    test('5.5n AC-10 allied owner: tank while it blinks', () => {
        const s = scene({ viewer: player(), owner: player(), blinkAt: SHOT });
        expect(s.at(SHOT + 3).drawn).toBe('tank');
    });
});

describe('5.5n AC-11: a still, undetected Mirage the local player does not own is drawn as the terrain object', () => {
    test('5.5n AC-11 enemy owner: terrain over a full 256-tick cycle, no hover name', () => {
        const s = scene({ viewer: player(), owner: player() });
        for (let t = CREATED; t < CREATED + 256; t++) {
            expect({ t, drawn: s.at(t).drawn }).toEqual({ t, drawn: 'terrain' });
        }
        expect(s.plugin.getUiNameOverride()).toBe('');
    });
    test('5.5n AC-11 allied owner: terrain over a full 256-tick cycle too', () => {
        const s = scene({ viewer: player(), owner: player() });
        for (let t = CREATED; t < CREATED + 256; t++) {
            expect({ t, drawn: s.at(t).drawn }).toEqual({ t, drawn: 'terrain' });
        }
    });
    test('5.5n AC-11 control: a viewer whose detector covers it sees the tank', () => {
        const s = scene({ viewer: player({ detects: true }), owner: player() });
        expect(s.at(CREATED + 10).drawn).toBe('tank');
    });
    test('5.5n AC-11 control: an observer and a replay (no local player) see the tank', () => {
        expect(scene({ viewer: player({ observer: true }), owner: player() }).at(CREATED + 10).drawn).toBe('tank');
        expect(scene({ viewer: undefined, owner: player() }).at(CREATED + 10).drawn).toBe('tank');
    });
});

const inTreePhase = (p: number) => p >= 72 && p <= 119;

describe('5.5n AC-12: the own disguised Mirage is drawn as terrain only in phases [72,119]', () => {
    test('5.5n AC-12 all 256 phases, bare and boxed viewer', () => {
        for (const wrap of [(x: any) => x, (x: any) => ({ value: x })]) {
            const own = player();
            const s = scene({ viewer: wrap(own), owner: own });
            const wrong: number[] = [];
            for (let k = 0; k < 256; k++) {
                const phase = (k + 64) % 256;
                const want = inTreePhase(phase) ? 'terrain' : 'tank';
                if (s.at(CREATED + k).drawn !== want) {
                    wrong.push(phase);
                }
            }
            expect(wrong).toEqual([]);
        }
    });
    test('5.5n AC-12 the own Mirage ignores its fake-blink: the phase still decides', () => {
        const own = player();
        // k = 20 -> phase 84, in the terrain window.
        const s = scene({ viewer: own, owner: own, blinkAt: CREATED + 18 });
        expect(s.at(CREATED + 20).drawn).toBe('terrain');
    });
    test('5.5n AC-12 the owner keeps the hover name in every phase', () => {
        const own = player();
        const s = scene({ viewer: own, owner: own });
        s.at(CREATED + 20);
        expect(s.plugin.getUiNameOverride()).toBeUndefined();
    });
});

function expectedOpacity(p: number): number {
    if ((p >= 64 && p < 68) || (p >= 76 && p < 80) || (p >= 112 && p < 116) || (p >= 124 && p < 128)) {
        return 0.75;
    }
    if ((p >= 68 && p < 76) || (p >= 116 && p < 124)) {
        return 0.5;
    }
    return 1;
}

describe('5.5n AC-13: the own disguised Mirage takes the retail translucency by phase', () => {
    test('5.5n R1-4 AC-13 opacity of the drawn form, tank and tree sprite, over all 256 phases', () => {
        const own = player();
        const s = scene({ viewer: own, owner: own, treeSprite: true });
        let treeChecked = 0;
        const wrong: Array<{ phase: number; got: number; want: number }> = [];
        for (let k = 0; k < 256; k++) {
            const phase = (k + 64) % 256;
            const state = s.at(CREATED + k);
            if (state.opacity !== expectedOpacity(phase)) {
                wrong.push({ phase, got: state.opacity, want: expectedOpacity(phase) });
            }
            if (state.drawn === 'tank' && s.vxlOpacity[s.vxlOpacity.length - 1] !== expectedOpacity(phase)) {
                wrong.push({ phase, got: s.vxlOpacity[s.vxlOpacity.length - 1], want: expectedOpacity(phase) });
            }
            if (state.drawn === 'terrain') {
                const got = s.treeOpacity[s.treeOpacity.length - 1];
                treeChecked++;
                if (got !== expectedOpacity(phase)) {
                    wrong.push({ phase, got, want: expectedOpacity(phase) });
                }
            }
        }
        expect(wrong).toEqual([]);
        // Phases [72,119]: 48 tree frames, the 0.5 / 0.75 edges among them.
        expect(treeChecked).toBe(48);
    });
    test('5.5n AC-13 control: a Mirage the viewer does not own is drawn opaque', () => {
        const s = scene({ viewer: player(), owner: player(), blinkAt: SHOT });
        expect(s.at(SHOT + 1).opacity).toBe(1);
        expect(s.at(CREATED + 8).opacity).toBe(1); // phase 72 for an owner, ignored here
    });
});
