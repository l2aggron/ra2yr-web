import { expect, test } from 'bun:test';
import type * as THREE from 'three';
import { ChronoScreenPass, chronoSource } from '@/engine/gfx/ChronoScreenPass';

test('AC-3 one world draw per snapshot, size or context', () => {
    const source = { phase: 1, snapshot: 1, strength: 0, whiteness: 0, isActive() { return this.phase !== 0; } };
    const rect = { x: 2, y: 7, width: 100, height: 80 };
    let draws = 0, copies = 0, quads = 0, drops = 0;
    const gl = {
        copyFramebufferToTexture(texture: THREE.FramebufferTexture, origin: THREE.Vector2) {
            expect(origin.toArray()).toEqual([2, 7]);
            expect(texture.image.width).toBe(rect.width);
            texture.addEventListener('dispose', () => drops++);
            copies++;
        },
        render() { quads++; },
    } as unknown as THREE.WebGLRenderer;
    const pass = new ChronoScreenPass(source);
    function run() {
        for (let i = 0; i < 10; i++) pass.render(gl, rect, () => draws++);
    }
    run();
    expect([draws, copies, quads]).toEqual([1, 1, 10]);
    source.phase = 2;
    run();
    expect([draws, copies, quads]).toEqual([1, 1, 20]);
    source.phase = 3;
    source.snapshot++;
    run();
    expect([draws, copies]).toEqual([2, 2]);
    rect.width++;
    run();
    expect([draws, copies]).toEqual([3, 3]);
    pass.reset();
    run();
    expect([draws, copies]).toEqual([4, 4]);
    source.phase = 0;
    run();
    expect([draws, copies, quads, drops]).toEqual([14, 4, 50, 4]);
    pass.dispose();
});

test('AC-5 identity at zero strength, centre and corner fixed', () => {
    expect(chronoSource(7, 14, 100, 80, 0)).toEqual({ x: 7, y: 14 });
    expect(chronoSource(50, 40, 100, 80, 1)).toEqual({ x: 50, y: 40 });
    expect(chronoSource(0, 0, 100, 80, 1)).toEqual({ x: 0, y: 0 });
});

test('AC-5 right samples above for a positive quarter turn', () => {
    // R² = 500, r² = 100, t = 4, angle = 16 * pi/32.
    expect(chronoSource(30, 10, 40, 20, Math.PI / 32)).toEqual({ x: 20, y: 0 });
});
