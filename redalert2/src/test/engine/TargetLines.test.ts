// The order line (FootClass::DrawActionLines 0x4DC060) is a solid 1-retail-pixel
// line with 3x3 retail-pixel end caps, colour THEATER_PAL index 8 toward a
// Target and 3 toward a destination, shown for 25 frames. One retail pixel is
// zoom x pixelRatio device pixels (SPEC-PX-22). Every pixel quantity below is
// decided through the real camera from WorldScene.createCamera, never through
// the helper's own constants.
import '@/game/gameobject/trait/HarvesterTrait';
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { Palette } from '@/data/Palette';
import { Color } from '@/util/Color';
import { WorldScene } from '@/engine/renderable/WorldScene';
import { TargetLines } from '@/engine/renderable/entity/TargetLines';
import { getMeshLineResolution } from '@/engine/renderable/fx/MeshLineResolution';

const VIEWPORT = { width: 800, height: 600 };
const ZOOMS = [1, 1.27];
const RATIOS = [1, 1.25];
const TOLERANCE = 1e-6;

const palette = new Palette({
    colors: Array.from({ length: 256 }, (_, i) => new Color(i, 255 - i, (i * 7) % 256)),
});

function makeCamera(zoom: number): THREE.OrthographicCamera {
    const camera = WorldScene.createCamera(VIEWPORT);
    camera.zoom = zoom;
    camera.position.set(0, 0, 0);
    camera.translateZ(1000);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(false);
    return camera;
}

/** Device-pixel position of a world point: NDC x (W x ratio / 2). */
function toDevice(camera: THREE.OrthographicCamera, ratio: number, point: THREE.Vector3): THREE.Vector2 {
    const ndc = point.clone().project(camera);
    return new THREE.Vector2((ndc.x * VIEWPORT.width * ratio) / 2, (ndc.y * VIEWPORT.height * ratio) / 2);
}

/**
 * The device-pixel width three.meshline draws for a segment: a line-for-line port
 * of the vertex shader's offset (THREE.MeshLine.js, `normal.xy *= .5 * w` ...
 * `/= (vec4(resolution, 0., 1.) * projectionMatrix).xy`) run on the real camera.
 * The shader source is pinned by the test below, so a library change cannot
 * silently outdate this port.
 */
function meshLineDeviceWidth(camera: THREE.OrthographicCamera, ratio: number, material: any, p0: THREE.Vector3, p1: THREE.Vector3): number {
    const e = camera.projectionMatrix.elements;
    const resolution: THREE.Vector2 = material.uniforms.resolution.value;
    const aspect = resolution.x / resolution.y;
    const a = p0.clone().project(camera);
    const b = p1.clone().project(camera);
    const dir = new THREE.Vector2((b.x - a.x) * aspect, b.y - a.y).normalize();
    const w: number = material.uniforms.lineWidth.value;
    const n = new THREE.Vector2(-dir.y, dir.x).multiplyScalar(0.5 * w);
    const out = new THREE.Vector2(n.x * e[0] + n.y * e[1] + e[3], n.x * e[4] + n.y * e[5] + e[7]);
    const div = new THREE.Vector2(resolution.x * e[0] + resolution.y * e[1] + e[3], resolution.x * e[4] + resolution.y * e[5] + e[7]);
    out.divide(div);
    // Both sides of the centre line, NDC -> device pixels.
    return new THREE.Vector2(2 * out.x * VIEWPORT.width * ratio / 2, 2 * out.y * VIEWPORT.height * ratio / 2).length();
}

function makeUnit(from: THREE.Vector3, to: THREE.Vector3, isAttack: boolean) {
    return {
        isUnit: () => true,
        owner: undefined as any,
        zone: 0,
        tile: undefined,
        position: { worldPosition: from.clone() },
        unitOrderTrait: {
            targetLinesConfig: {
                isAttack,
                pathNodes: [] as any[],
                target: { position: { worldPosition: to.clone() } },
            },
        },
    };
}

function setup(zoom: number, opts: { isAttack?: boolean; from?: THREE.Vector3; to?: THREE.Vector3 } = {}) {
    const camera = makeCamera(zoom);
    const from = opts.from ?? new THREE.Vector3(0, 0, 0);
    const to = opts.to ?? new THREE.Vector3(600, 0, 120);
    const unit = makeUnit(from, to, opts.isAttack ?? true);
    const selection = { hash: 'a', units: [unit], getHash() { return this.hash; }, getSelectedUnits() { return this.units; } };
    const game = { currentTick: 100 };
    const lines = new TargetLines(undefined, selection, camera, { value: false }, { value: true }, game, palette);
    lines.create3DObject();
    lines.update(0);
    const root = lines.get3DObject()!.children[0] as THREE.Object3D;
    const [line, srcCap, destCap] = root.children as THREE.Mesh[];
    return { camera, unit, selection, game, lines, root, line, srcCap, destCap, from, to };
}

describe('library pin', () => {
    test('the meshline vertex shader still computes the offset this test ports', () => {
        const src = readFileSync('node_modules/three.meshline/src/THREE.MeshLine.js', 'utf8');
        expect(src).toContain("normal.xy *= .5 * w;");
        expect(src).toContain("normal *= projectionMatrix;");
        expect(src).toContain("normal.xy *= finalPosition.w;");
        expect(src).toContain("normal.xy /= ( vec4( resolution, 0., 1. ) * projectionMatrix ).xy;");
        expect(src).toContain("finalPosition.xy += normal.xy * side;");
    });
});

describe('order line width (AC-1, AC-2)', () => {
    for (const zoom of ZOOMS) {
        for (const ratio of RATIOS) {
            test(`AC-1 the line is zoom x ratio device px wide at zoom ${zoom}, ratio ${ratio}`, () => {
                const { camera, line, from, to } = setup(zoom);
                const material = line.material as any;
                expect(material.isMeshLineMaterial).toBe(true);
                const segments: Array<[THREE.Vector3, THREE.Vector3]> = [
                    [from, to],
                    [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 300)],
                    [new THREE.Vector3(0, 0, 0), new THREE.Vector3(300, 0, 0)],
                    [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 300, 0)],
                ];
                for (const [p0, p1] of segments) {
                    expect(Math.abs(meshLineDeviceWidth(camera, ratio, material, p0, p1) - zoom * ratio)).toBeLessThan(TOLERANCE);
                }
            });
        }
    }

    test('AC-1 the width follows a zoom change after the lines exist', () => {
        const { camera, lines, line } = setup(1);
        camera.zoom = 1.27;
        camera.updateProjectionMatrix();
        lines.update(0);
        const w = meshLineDeviceWidth(camera, 1, line.material, new THREE.Vector3(), new THREE.Vector3(300, 0, 0));
        expect(Math.abs(w - 1.27)).toBeLessThan(TOLERANCE);
    });

    test('AC-1 the resolution is the logical viewport the camera carries', () => {
        const { camera, line } = setup(1);
        const resolution = (line.material as any).uniforms.resolution.value as THREE.Vector2;
        expect(resolution.equals(getMeshLineResolution(camera))).toBe(true);
        expect([resolution.x, resolution.y]).toEqual([VIEWPORT.width, VIEWPORT.height]);
    });

    test('AC-2 the line is undashed', () => {
        const { line } = setup(1);
        expect((line.material as any).uniforms.useDash.value).toBe(0);
        expect((line.material as any).uniforms.sizeAttenuation.value).toBe(0);
    });
});

describe('end caps (AC-3, AC-4, AC-5)', () => {
    for (const zoom of ZOOMS) {
        for (const ratio of RATIOS) {
            test(`caps project to 3x3 retail px, 1 left and 1 up of the endpoint, at zoom ${zoom}, ratio ${ratio}`, () => {
                const { camera, srcCap, destCap, from, to } = setup(zoom);
                const retailPx = zoom * ratio;
                for (const [cap, end] of [[srcCap, from], [destCap, to]] as Array<[THREE.Mesh, THREE.Vector3]>) {
                    const position = cap.geometry.getAttribute('position') as THREE.BufferAttribute;
                    const corners = Array.from({ length: position.count }, (_, i) =>
                        toDevice(camera, ratio, new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(cap.matrix)));
                    const xs = corners.map((c) => c.x);
                    const ys = corners.map((c) => c.y);
                    const width = Math.max(...xs) - Math.min(...xs);
                    const height = Math.max(...ys) - Math.min(...ys);
                    // AC-3
                    expect(Math.abs(width - 3 * retailPx)).toBeLessThan(TOLERANCE);
                    expect(Math.abs(height - 3 * retailPx)).toBeLessThan(TOLERANCE);
                    const centre = new THREE.Vector2((Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...ys) + Math.min(...ys)) / 2);
                    const endpoint = toDevice(camera, ratio, end);
                    // AC-4: 1 retail px left. AC-5: 1 retail px up (device y grows upward in NDC).
                    expect(Math.abs(centre.x - endpoint.x + retailPx)).toBeLessThan(TOLERANCE);
                    expect(Math.abs(centre.y - endpoint.y - retailPx)).toBeLessThan(TOLERANCE);
                }
            });
        }
    }

    test('a moving unit drags its cap with the same offset', () => {
        const { camera, unit, lines, srcCap } = setup(1);
        unit.position.worldPosition.set(90, 0, 40);
        lines.update(0);
        const centre = new THREE.Vector3().setFromMatrixPosition(srcCap.matrix);
        const a = toDevice(camera, 1, centre);
        const b = toDevice(camera, 1, unit.position.worldPosition);
        expect(Math.abs(a.x - b.x + 1)).toBeLessThan(TOLERANCE);
        expect(Math.abs(a.y - b.y - 1)).toBeLessThan(TOLERANCE);
    });
});

/** Palette bytes of a 0xRRGGBB value. */
function hexBytes(hex: number): number[] {
    return [(hex >> 16) & 0xff, (hex >> 8) & 0xff, hex & 0xff];
}

/**
 * What the meshline fragment shader writes: `gl_FragColor = c` with no
 * <colorspace_fragment> (THREE.MeshLine.js meshline_frag), so the uniform's raw
 * components reach the sRGB canvas unencoded.
 */
function meshLineScreenBytes(material: any): number[] {
    const c: THREE.Color = material.uniforms.color.value;
    return [c.r, c.g, c.b].map((v) => Math.round(v * 255));
}

/** What a MeshBasicMaterial writes: three encodes its linear colour to sRGB output. */
function basicScreenBytes(material: THREE.MeshBasicMaterial): number[] {
    return hexBytes(material.color.getHex(THREE.SRGBColorSpace));
}

describe('colour (AC-6, AC-7)', () => {
    test('the meshline fragment shader still writes its colour unencoded', () => {
        const source = readFileSync(require.resolve('three.meshline/src/THREE.MeshLine.js'), 'utf8');
        const frag = source.slice(source.indexOf("THREE.ShaderChunk['meshline_frag']"));
        expect(frag).toContain("'    gl_FragColor = c;'");
        expect(frag.slice(0, frag.indexOf('class MeshLineMaterial'))).not.toContain('colorspace');
    });
    test('AC-6 toward a target the line and caps reach the screen as palette index 8', () => {
        const { line, srcCap, destCap } = setup(1, { isAttack: true });
        const bytes = hexBytes(palette.getColorAsHex(8));
        expect(meshLineScreenBytes(line.material)).toEqual(bytes);
        expect(basicScreenBytes(srcCap.material as THREE.MeshBasicMaterial)).toEqual(bytes);
        expect(basicScreenBytes(destCap.material as THREE.MeshBasicMaterial)).toEqual(bytes);
    });
    test('AC-7 toward a destination the line and caps reach the screen as palette index 3', () => {
        const { line, srcCap } = setup(1, { isAttack: false });
        const bytes = hexBytes(palette.getColorAsHex(3));
        expect(meshLineScreenBytes(line.material)).toEqual(bytes);
        expect(basicScreenBytes(srcCap.material as THREE.MeshBasicMaterial)).toEqual(bytes);
        expect(palette.getColorAsHex(3)).not.toBe(palette.getColorAsHex(8));
    });
});

describe('hidden lines cost nothing', () => {
    test('a moving unit whose line is hidden does not rebuild the meshline', () => {
        const { game, unit, lines, root } = setup(1);
        game.currentTick = 100 + 25;
        lines.update(0);
        expect(root.visible).toBe(false);
        const objects = [...(lines as any).unitLines.values()][0];
        let calls = 0;
        const original = objects.meshLine.setPoints.bind(objects.meshLine);
        objects.meshLine.setPoints = (...args: any[]) => { calls++; return original(...args); };
        unit.position.worldPosition.set(90, 0, 40);
        lines.update(0);
        unit.position.worldPosition.set(120, 0, 60);
        lines.update(0);
        expect(calls).toBe(0);
    });
    test('a moving unit whose line is shown still drags it', () => {
        const { unit, lines, root } = setup(1);
        expect(root.visible).toBe(true);
        const objects = [...(lines as any).unitLines.values()][0];
        let calls = 0;
        const original = objects.meshLine.setPoints.bind(objects.meshLine);
        objects.meshLine.setPoints = (...args: any[]) => { calls++; return original(...args); };
        unit.position.worldPosition.set(90, 0, 40);
        lines.update(0);
        expect(calls).toBe(1);
    });
});

describe('25-tick hold (AC-8, AC-9)', () => {
    test('AC-8 still visible 24 ticks on, AC-9 hidden 25 ticks on', () => {
        const { game, lines, root } = setup(1);
        expect(root.visible).toBe(true);
        game.currentTick = 100 + 24;
        lines.update(0);
        expect(root.visible).toBe(true);
        game.currentTick = 100 + 25;
        lines.update(0);
        expect(root.visible).toBe(false);
    });
});
