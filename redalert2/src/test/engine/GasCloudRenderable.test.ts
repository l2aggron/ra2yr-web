import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { GasCloudRenderable, gasParticleFrame, gasParticleOpacity } from '@/engine/renderable/entity/GasCloudRenderable';
import { MissingImageError } from '@/engine/ImageFinder';
import { PaletteType } from '@/engine/type/PaletteType';
import { IsoCoords } from '@/engine/IsoCoords';
import { Coords } from '@/game/Coords';

// MapSpriteTranslation projects through IsoCoords, which throws until an origin is set.
IsoCoords.init({ x: 0, y: 0 });

// Task yr-gas-cloud-spawn-unwired: the scene-level renderable that draws gas particles.
// Real SHP geometry needs a GL texture atlas, so the sprite factory is a fake that
// records what the renderable asked of it.

class FakeShp {
    frame = -1;
    opacity: number | undefined;
    forceTransparent = false;
    disposed = false;
    mesh = new THREE.Mesh();
    constructor(public frameCount: number) { }
    setFlat() { }
    setBatched() { }
    setExtraLight() { }
    setForceTransparent(v: boolean) { this.forceTransparent = v; }
    setOpacity(v: number) { this.opacity = v; }
    setFrame(f: number) { this.frame = f; }
    getFrame() { return this.frame; }
    create3DObject() { }
    get3DObject() { return this.mesh; }
    getShapeMesh() { return this.mesh; }
    dispose() { this.disposed = true; }
}

const ANIM_PALETTE = { name: 'anim-palette' };

function makeParticle(id: number, overrides: any = {}, typeOverrides: any = {}) {
    return {
        id,
        state: 0,
        location: { x: 256 * 3 + 100, y: 256 * 2 + 50 },
        type: { image: 'TXGASG', translucency: 0, ...typeOverrides },
        ...overrides,
    };
}

function setup(particles: any[], options: { frameCount?: number; missing?: boolean; tileZ?: number } = {}) {
    const system: any = { particles };
    const made: { shp: FakeShp; palette: any }[] = [];
    const finds: string[] = [];
    const imageFinder = {
        find: (name: string) => {
            finds.push(name);
            if (options.missing) {
                throw new MissingImageError(`No image file found for artName="${name}"`);
            }
            return { numImages: options.frameCount ?? 20 };
        },
    };
    const theater = { getPalette: (type: PaletteType) => (type === PaletteType.Anim ? ANIM_PALETTE : { name: 'other' }) };
    const tiles = { getByMapCoords: (x: number, y: number) => (x >= 0 && y >= 0 ? { z: options.tileZ ?? 0 } : undefined) };
    const factory = (shpFile: any, palette: any) => {
        const shp = new FakeShp(shpFile.numImages);
        made.push({ shp, palette });
        return shp as any;
    };
    const renderable = new GasCloudRenderable(system, tiles, imageFinder, theater, new THREE.Camera(), factory as any);
    return { renderable, system, made, finds };
}

function withWarnings<T>(body: () => T): { result: T; warnings: string[] } {
    const warnings: string[] = [];
    const original = console.warn;
    console.warn = (...args: any[]) => { warnings.push(args.map(String).join(' ')); };
    try {
        return { result: body(), warnings };
    }
    finally {
        console.warn = original;
    }
}

describe('GasCloudRenderable sprites', () => {
    test('AC-4: a new particle gets exactly one sprite after the next update', () => {
        const a = makeParticle(1);
        const { renderable, system, made } = setup([a]);
        expect(renderable.debugSnapshot().sprites).toBe(0);

        renderable.update();
        expect(renderable.debugSnapshot().sprites).toBe(1);
        expect(made).toHaveLength(1);

        system.particles.push(makeParticle(2));
        renderable.update();
        expect(renderable.debugSnapshot().sprites).toBe(2);
        expect(made).toHaveLength(2);
        expect(renderable.get3DObject()!.children).toHaveLength(2);
    });

    test('AC-5: the sprite frame equals the particle state while it is alive', () => {
        const p = makeParticle(1, { state: 3 });
        const { renderable, made } = setup([p]);
        renderable.update();
        expect(made[0].shp.frame).toBe(3);

        p.state = 11;
        renderable.update();
        expect(made[0].shp.frame).toBe(11);
        expect(gasParticleFrame(p)).toBe(11);
        expect(renderable.debugSnapshot().frames).toEqual([{ id: 1, state: 11, renderedState: 11, frame: 11, draws: 0 }]);
    });

    test('AC-6: a particle that leaves the system has its sprite disposed in the next update', () => {
        const a = makeParticle(1);
        const b = makeParticle(2);
        const { renderable, system, made } = setup([a, b]);
        renderable.update();
        system.particles = [b];

        renderable.update();

        expect(made[0].shp.disposed).toBe(true);
        expect(made[1].shp.disposed).toBe(false);
        expect(renderable.debugSnapshot().sprites).toBe(1);
        expect(renderable.get3DObject()!.children).toHaveLength(1);
    });

    test('AC-7: Translucency 25, 50 and >= 75 give opacity 0.75, 0.5 and 0.25', () => {
        expect(gasParticleOpacity(25)).toBe(0.75);
        expect(gasParticleOpacity(50)).toBe(0.5);
        expect(gasParticleOpacity(75)).toBe(0.25);
        expect(gasParticleOpacity(100)).toBe(0.25);
        const { renderable, made } = setup([makeParticle(1, {}, { translucency: 50 }), makeParticle(2, {}, { translucency: 25 }), makeParticle(3, {}, { translucency: 75 })]);
        renderable.update();
        expect(made.map(m => m.shp.opacity)).toEqual([0.5, 0.75, 0.25]);
        expect(made.every(m => m.shp.forceTransparent)).toBe(true);
    });

    test('AC-8: any other Translucency draws at opacity 1', () => {
        for (const value of [0, 10, 26, 49, 51, 74]) {
            expect(gasParticleOpacity(value)).toBe(1);
        }
        const { renderable, made } = setup([makeParticle(1, {}, { translucency: 0 }), makeParticle(2, {}, { translucency: 10 })]);
        renderable.update();
        expect(made.map(m => m.shp.opacity)).toEqual([undefined, undefined]);
        expect(made.some(m => m.shp.forceTransparent)).toBe(false);
    });

    test('AC-9: the sprite uses the theater PaletteType.Anim palette', () => {
        const { renderable, made } = setup([makeParticle(1)]);
        renderable.update();
        expect(made[0].palette).toBe(ANIM_PALETTE);
    });

    test('AC-10: the sprite follows the particle location at the ground height of its cell', () => {
        const p = makeParticle(1, { location: { x: 700, y: 560 } });
        const { renderable } = setup([p], { tileZ: 2 });
        renderable.update();
        const root = renderable.get3DObject()!.children[0];
        expect(root.position.x).toBe(700);
        expect(root.position.z).toBe(560);
        expect(root.position.y).toBeCloseTo(Coords.tileHeightToWorld(2), 6);
        // The matrix carries the same translation, so the draw follows without a scene-wide rebuild.
        expect(root.matrix.elements[12]).toBe(700);
        expect(root.matrix.elements[13]).toBeCloseTo(Coords.tileHeightToWorld(2), 6);

        p.location = { x: 900, y: 300 };
        renderable.update();
        expect(root.position.x).toBe(900);
        expect(root.position.z).toBe(300);
    });

    test('AC-11: a missing SHP creates no sprite and warns once per image name', () => {
        const { renderable, made } = setup([makeParticle(1), makeParticle(2), makeParticle(3, {}, { image: 'OTHER' })], { missing: true });
        const { warnings } = withWarnings(() => {
            renderable.update();
            renderable.update();
        });
        expect(made).toHaveLength(0);
        expect(renderable.debugSnapshot().sprites).toBe(0);
        expect(warnings).toHaveLength(2);
        expect(warnings[0]).toContain('TXGASG');
        expect(warnings[1]).toContain('OTHER');
    });

    test('AC-11: a missing SHP is looked up once per image name, not every update', () => {
        const { renderable, finds } = setup([makeParticle(1), makeParticle(2)], { missing: true });
        withWarnings(() => {
            renderable.update();
            renderable.update();
            renderable.update();
        });
        expect(finds).toEqual(['TXGASG']);
    });

    test('a frame past the SHP frame count hides the sprite without disposing it, and shows it again in range', () => {
        const p = makeParticle(1, { state: 5 });
        const { renderable, made } = setup([p], { frameCount: 20 });
        const { warnings } = withWarnings(() => {
            renderable.update();
            expect(renderable.debugSnapshot().visible).toBe(1);
            p.state = 25;
            renderable.update();
            renderable.update();
        });
        expect(made).toHaveLength(1);
        expect(made[0].shp.disposed).toBe(false);
        expect(renderable.debugSnapshot().sprites).toBe(1);
        expect(renderable.debugSnapshot().visible).toBe(0);
        expect(renderable.get3DObject()!.children[0].visible).toBe(false);
        expect(warnings).toHaveLength(1);

        p.state = 7;
        renderable.update();
        expect(made).toHaveLength(1);
        expect(made[0].shp.frame).toBe(7);
        expect(renderable.get3DObject()!.children[0].visible).toBe(true);
        expect(renderable.debugSnapshot().visible).toBe(1);
    });

    test('a particle born past the SHP frame count gets a hidden sprite and one warning', () => {
        const { renderable, made } = setup([makeParticle(1, { state: 25 })], { frameCount: 20 });
        const { warnings } = withWarnings(() => {
            renderable.update();
            renderable.update();
        });
        expect(made).toHaveLength(1);
        expect(renderable.debugSnapshot().visible).toBe(0);
        expect(warnings).toHaveLength(1);
    });

    test('an out-of-range frame on one particle does not block a new particle of the same image', () => {
        const { renderable, system, made } = setup([makeParticle(1, { state: 25 })], { frameCount: 20 });
        withWarnings(() => {
            renderable.update();
            system.particles.push(makeParticle(2, { state: 3 }));
            renderable.update();
        });
        expect(made).toHaveLength(2);
        expect(renderable.debugSnapshot().visible).toBe(1);
    });

    test('draws are counted per sprite, and renderedState is the state the last update used', () => {
        const a = makeParticle(1, { state: 2 });
        const b = makeParticle(2, { state: 4 });
        const { renderable, made } = setup([a, b]);
        renderable.update();
        expect(renderable.debugSnapshot().draws).toBe(0);
        (made[0].shp.mesh.onAfterRender as any)();
        (made[0].shp.mesh.onAfterRender as any)();
        (made[1].shp.mesh.onAfterRender as any)();
        a.state = 3;
        const snapshot = renderable.debugSnapshot();
        expect(snapshot.draws).toBe(3);
        expect(snapshot.frames).toEqual([
            { id: 1, state: 3, renderedState: 2, frame: 2, draws: 2 },
            { id: 2, state: 4, renderedState: 4, frame: 4, draws: 1 },
        ]);
    });

    test('update never mutates the particle (lockstep safety)', () => {
        const p = makeParticle(1, { state: 4 });
        const before = JSON.stringify(p);
        const { renderable } = setup([p]);
        renderable.update();
        renderable.update();
        expect(JSON.stringify(p)).toBe(before);
    });
});
