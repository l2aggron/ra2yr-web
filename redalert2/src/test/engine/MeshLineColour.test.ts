import { expect, test } from 'bun:test';
import * as THREE from 'three';
import { WaypointLine } from '@/engine/renderable/entity/WaypointLine';
import { DetectionLineFx } from '@/engine/renderable/fx/DetectionLineFx';
import { RallyPointFx } from '@/engine/renderable/fx/RallyPointFx';
import { LaserFx } from '@/engine/renderable/fx/LaserFx';

const camera = new THREE.OrthographicCamera();
const start = new THREE.Vector3();
const end = new THREE.Vector3(100, 0, 0);
const owner = 0xfcfca0;
const beam = 0xd800b8;

function raw(mesh: THREE.Object3D) {
    const material = (mesh as THREE.Mesh).material as THREE.ShaderMaterial;
    const { r, g, b } = material.uniforms.color.value as THREE.Color;
    return [r, g, b].map(v => Math.round(v * 255));
}

function waypoint() {
    const path = {
        color: owner, bgColor: beam, verticesNeedUpdate: false,
        vertices: [start, end].map(position => ({ enabled: true, position })),
    };
    const line = new WaypointLine(path, camera);
    line.create3DObject();
    const [fg, bg] = line.get3DObject()!.children;
    return { path, line, fg, bg };
}

test('AC-1 waypoint foreground and background start with path bytes', () => {
    const { fg, bg } = waypoint();
    expect([raw(fg), raw(bg)]).toEqual([[252, 252, 160], [216, 0, 184]]);
});

test('AC-2 waypoint updates both colours', () => {
    const { path, line, fg, bg } = waypoint();
    path.color = beam;
    path.bgColor = owner;
    line.update(100);
    expect([raw(fg), raw(bg)]).toEqual([[216, 0, 184], [252, 252, 160]]);
});

function detection() {
    const fx = new DetectionLineFx(camera, start, end, new THREE.Color(owner), 1);
    fx.create3DObject();
    const [src, dest, line] = fx.get3DObject()!.children;
    return { fx, line, heads: [src, dest] };
}

test('AC-3 detection starts and returns to owner bytes at pulse zero', () => {
    const { fx, line } = detection();
    const initial = raw(line);
    fx.update(500);
    fx.update(1000);
    expect([initial, raw(line)]).toEqual([[252, 252, 160], [252, 252, 160]]);
    expect(fx.color).toEqual(new THREE.Color(owner));
});

test('AC-4 detection matches both heads throughout the linear pulse', () => {
    const { fx, line, heads } = detection();
    for (const ms of [125, 250, 500, 875, 1000]) {
        fx.update(ms);
        const expected = new THREE.Color(owner).lerp(new THREE.Color(0xffffff), Math.sin((ms % 1000) / 1000 * Math.PI));
        for (const head of heads) {
            const material = (head as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>).material;
            expect(material.color.toArray()).toEqual(expected.toArray());
            expect(raw(line)).toEqual(material.color.clone().convertLinearToSRGB().toArray().map(v => Math.round(v * 255)));
        }
    }
});

test('AC-5 rally follows owner bytes and keeps a black shadow', () => {
    const fx = new RallyPointFx(camera, start, end, new THREE.Color(owner));
    fx.create3DObject();
    const [line, shadow] = fx.get3DObject()!.children;
    const initial = raw(line);
    fx.color.setHex(beam);
    fx.needsUpdate = true;
    fx.update(100);
    expect([initial, raw(line), raw(shadow)]).toEqual([[252, 252, 160], [216, 0, 184], [0, 0, 0]]);
    expect(fx.color).toEqual(new THREE.Color(beam));
});

function laser(rows?: number[]) {
    const fx = new LaserFx(camera, start, end, new THREE.Color(beam), 1, 2, 0, rows);
    fx.create3DObject();
    return raw(fx.get3DObject()!);
}

test('AC-6 plain laser uses beam bytes', () => {
    expect(laser()).toEqual([216, 0, 184]);
});

test('a sheathed laser replaces the pixels and darkens as it fades', () => {
    const zoomed = new THREE.OrthographicCamera();
    zoomed.zoom = 2;
    const fx = new LaserFx(zoomed, start, end, new THREE.Color(beam), 1, 2, 0.5, [0x500058, beam, 0x500058], true);
    fx.create3DObject();
    const mesh = fx.get3DObject()!;
    const material = mesh.material as THREE.ShaderMaterial;
    expect(material.blending).toBe(THREE.NormalBlending);
    // Three retail pixels at zoom 2.
    expect(material.uniforms.lineWidth.value).toBe(12);
    fx.update(1);
    expect(raw(mesh)).toEqual([255, 255, 255]);
    fx.update(501);
    expect(raw(mesh)).toEqual([191, 191, 191]);
    expect(material.uniforms.opacity.value).toBe(1);
});

test('AC-7 textured laser keeps white tint', () => {
    expect(laser([owner, beam])).toEqual([255, 255, 255]);
});
