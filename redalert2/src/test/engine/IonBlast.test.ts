import { expect, test } from 'bun:test';
import * as THREE from 'three';
import { EventType } from '@/game/event/EventType';
import { SuperWeaponFxHandler } from '@/engine/renderable/fx/handler/SuperWeaponFxHandler';
import { Coords } from '@/game/Coords';
import { RenderableContainer } from '@/engine/gfx/RenderableContainer';
import { IonBlastFx } from '@/engine/renderable/fx/IonBlastFx';
import { ShpRenderable } from '@/engine/renderable/ShpRenderable';

test('AC-2 SPEC-SW-68..69 retail masks', async () => {
    const { displacement, innerRadius, outerRadius, LIFETIME } = await import('@/engine/renderable/fx/ionBlastWave');
    expect(LIFETIME).toBe(79);
    for (let n = 1; n <= LIFETIME; n++) {
        expect(outerRadius(n)).toBeCloseTo(Math.min(7.1125 * n, 248.9375), 8);
        expect(innerRadius(n)).toBeCloseTo(Math.min(8.535 * n - 57, 248.9375), 8);
        let max = 0;
        for (let y = 0; y <= 127; y++) for (let x = 0; x <= 255; x++) {
            const r = Math.sqrt(x*x + 4*y*y);
            max = Math.max(max, displacement(r, n));
        }
        expect(max).toBe(n === 1 ? 2 : n <= 6 ? 5 : n <= 9 ? 4 : n <= 14 ? 3 : n <= 25 ? 2 : n <= 33 ? 1 : 0);
    }
    expect(displacement(0, 3)).toBe(0); // signed mask byte 139
});

test('AC-1 AC-3 ground centre, pause and tick 80 disposal', () => {
    const handlers = new Map();
    const game = { currentTick: 10, events: { subscribe(type: EventType, fn: Function) {
        handlers.set(type, fn);
        return { dispose() {} };
    } }, map: { tileOccupation: { getBridgeOnTile: () => ({ tileElevation: 4 }) } } };
    const effects: any[] = [];
    new SuperWeaponFxHandler(game as any, { addEffect: (fx: any) => effects.push(fx) } as any, {} as any).init();
    expect(handlers.has(EventType.IonBlast)).toBe(true);
    handlers.get(EventType.IonBlast)({ tile: { rx: 2, ry: 3, z: 1, rampType: 1 } });
    const [fx] = effects;
    fx.setContainer({ remove: () => effects.pop() });
    fx.create3DObject();
    const mesh = fx.get3DObject();
    expect(mesh.position).toEqual(Coords.tile3dToWorld(2.5, 3.5, 1.5));
    expect(mesh.renderOrder).toBe(-0.25);
    expect(mesh.material).toMatchObject({ transparent: false, depthTest: true, depthWrite: false, blending: THREE.NoBlending });
    game.currentTick++;
    fx.update(1);
    fx.update(9000);
    expect(fx.n).toBe(1);
    const viewport = new THREE.Vector4(20, 30, 400, 240);
    const copies: any[] = [];
    const renderer = {
        getRenderTarget: () => null,
        getCurrentViewport: () => viewport,
        getPixelRatio: () => 2,
        copyFramebufferToTexture: (texture: THREE.FramebufferTexture, origin: THREE.Vector2) =>
            copies.push([texture.image.width, texture.image.height, origin.x, origin.y]),
    };
    const render = () => { if (mesh.visible) mesh.onBeforeRender(renderer, null, { zoom: 1.5 }); };
    render();
    viewport.z = 540;
    render();
    expect(copies).toEqual([[400, 240, 20, 30], [540, 240, 20, 30]]);
    expect(mesh.material.uniforms.pixel.value).toBe(3);
    expect(mesh.material.uniforms.frame.value.colorSpace).toBe(THREE.NoColorSpace);
    const disposed: any[] = [];
    for (const o of [mesh.material, mesh.geometry, mesh.material.uniforms.frame.value])
        o.addEventListener('dispose', () => disposed.push(o));
    fx.visible = false;
    fx.update();
    render();
    fx.visible = true;
    game.currentTick += 35;
    fx.update();
    render();
    expect(copies).toHaveLength(2);
    game.currentTick += 43;
    fx.update(9001);
    expect(fx.n).toBe(79);
    expect(effects).toHaveLength(1);
    game.currentTick++;
    fx.update(9002);
    expect(effects).toHaveLength(0);
    expect(disposed).toHaveLength(3);
});

test('AC-3 a wave that expired before its first frame leaves nothing in the scene', () => {
    const scene = new THREE.Object3D();
    const container = new RenderableContainer(scene as any);
    const game = { currentTick: 10 };
    let disposed = 0;
    const fx = new IonBlastFx(game, new THREE.Vector3(), () => disposed++);
    fx.setContainer(container as any);
    container.add(fx as any);
    game.currentTick += 80;
    container.update(0);
    expect(scene.children).toHaveLength(0);
    expect(disposed).toBe(1);
});

test('SPEC-SW-73 the plane is pulled three rows of flat ground toward the viewer', () => {
    const { material } = new IonBlastFx({ currentTick: 0 }, new THREE.Vector3()).get3DObject();
    const pull = Number(/p\.z \+= ([\d.]+);/.exec((material as THREE.ShaderMaterial).vertexShader)![1]);
    expect(pull).toBeCloseTo(3 * (256 * Math.SQRT2 / 60) * Math.sqrt(3), 6);
});

test('SPEC-SW-74 a half-transparent static body leaves the slot before the wave', () => {
    const body = new THREE.Object3D(), depthCopy = new THREE.Object3D();
    const builder = (mesh: THREE.Object3D): any => ({ build: () => mesh, setOpacity() { } });
    const shp = new ShpRenderable(builder(body), undefined, builder(depthCopy));
    shp.create3DObject();
    shp.setBodyRenderOrder(-0.5);
    const orders = () => [body.renderOrder, depthCopy.renderOrder];
    expect(orders()).toEqual([-0.5, -0.5]);
    shp.setOpacity(0.5);
    expect(orders()).toEqual([0, 0]);
    shp.setOpacity(1);
    expect(orders()).toEqual([-0.5, -0.5]);
});
