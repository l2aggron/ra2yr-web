import '@/game/gameobject/trait/HarvesterTrait';
import { test, expect } from 'bun:test';
import * as THREE from 'three';
import { Palette } from '@/data/Palette';
import { IniSection } from '@/data/IniSection';
import { Color } from '@/util/Color';
import { ObjectType } from '@/engine/type/ObjectType';
import { TargetLaserLines } from '@/engine/renderable/entity/TargetLaserLines';
import { TargetLines } from '@/engine/renderable/entity/TargetLines';
import { WorldScene } from '@/engine/renderable/WorldScene';
import { GameEventBus } from '@/game/GameEventBus';
import { WeaponFireEvent } from '@/game/event/WeaponFireEvent';
import { TechnoRules } from '@/game/rules/TechnoRules';

const palette = new Palette({ colors: Array.from({ length: 256 }, (_, i) => new Color(i, 255 - i, i * 7 % 256)) });

function setup(observer = false) {
    const camera = WorldScene.createCamera({ width: 800, height: 600 });
    camera.position.set(0, 0, 0);
    camera.translateZ(1000);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(false);
    const game = { currentTick: 100, events: new GameEventBus(), isCampaign: false };
    const player = { isInPlayerControl: false };
    const to = new THREE.Vector3(680, 0, 120);
    const unit = {
        owner: player, rules: { targetLaser: true }, isVehicle: () => true,
        isDestroyed: false, isSpawned: true, direction: 0, art: { turretOffset: 24 },
        position: { worldPosition: new THREE.Vector3(10, 5, 50) },
        attackTrait: { currentTarget: { getWorldCoords: () => to } as { getWorldCoords(): THREE.Vector3 } | undefined },
    };
    const lines = new TargetLaserLines(observer ? undefined : player as any, camera, game, palette);
    lines.create3DObject();
    const root: THREE.Object3D = lines.get3DObject();
    const fire = () => game.events.dispatch(new WeaponFireEvent({}, unit));
    const visible = (tick = game.currentTick) => {
        game.currentTick = tick;
        lines.update(0);
        return root.visible && root.children.some(child => child.visible);
    };
    return { unit, game, lines, camera, to, fire, visible, root };
}

test('AC-1 visible through tick 14 and gone at 15', () => {
    const { fire, visible, lines } = setup();
    expect(visible()).toBe(false);
    fire();
    for (let t = 100; t < 115; t++) expect(visible(t)).toBe(true);
    expect(visible(115)).toBe(false);
    lines.dispose();
    fire();
    expect(visible()).toBe(false);
});

test('AC-2 a second shot restarts the timer', () => {
    const { fire, visible } = setup();
    fire();
    visible(112);
    fire();
    expect(visible(126)).toBe(true);
    expect(visible(127)).toBe(false);
});

test('AC-3 TargetLaser is opt-in', () => {
    for (const value of ['yes', 'no', undefined]) {
        const ini = new IniSection('APOC');
        if (value) ini.set('TargetLaser', value);
        expect(new TechnoRules(ObjectType.Vehicle, ini, 0, {}).targetLaser).toBe(value === 'yes');
    }
});

test('AC-3 only controlled vehicles with TargetLaser qualify, including campaign control', () => {
    const { fire, visible, unit, game } = setup();
    unit.rules.targetLaser = false;
    fire();
    expect(visible()).toBe(false);
    unit.rules.targetLaser = true;
    unit.isVehicle = () => false;
    fire();
    expect(visible()).toBe(false);
    unit.isVehicle = () => true;
    unit.owner = { isInPlayerControl: true };
    fire();
    expect(visible()).toBe(false);
    game.isCampaign = true;
    fire();
    expect(visible()).toBe(true);
    const observer = setup(true);
    observer.fire();
    expect(observer.visible()).toBe(false);
});

test('AC-4 target loss, destruction or removal hides the line', () => {
    for (const reason of ['target', 'destroyed', 'removed']) {
        const { fire, visible, unit } = setup();
        fire();
        expect(visible()).toBe(true);
        if (reason === 'target') unit.attackTrait.currentTarget = undefined;
        if (reason === 'destroyed') unit.isDestroyed = true;
        if (reason === 'removed') unit.isSpawned = false;
        expect(visible(101)).toBe(false);
    }
});

test('AC-5 unselected vehicle shows without order lines', () => {
    const { fire, visible, camera, game } = setup();
    const orders = new TargetLines(undefined, { getSelectedUnits: () => [] }, camera,
        { value: false }, { value: false }, game, palette);
    orders.create3DObject();
    orders.update(0);
    expect(orders.get3DObject()!.visible).toBe(false);
    fire();
    expect(visible()).toBe(true);
});

test('AC-6 follows the hull axis and current target', () => {
    const { fire, visible, unit, root } = setup();
    fire();
    visible();
    const line = root.children[0].children[0] as THREE.Mesh;
    const points = () => Array.from(line.geometry.getAttribute('position').array);
    expect(points().slice(0, 3)).toEqual([10, 5, 26]);
    unit.direction = 90;
    unit.position.worldPosition.set(34, 6, 60);
    unit.attackTrait.currentTarget = { getWorldCoords: () => new THREE.Vector3(300, 40, 120) };
    visible(101);
    expect(points().slice(0, 3)).toEqual([10, 6, 60]);
    expect(points().slice(-3)).toEqual([300, 40, 120]);
});

test('AC-7 AC-8 shader alternates at retail pixel centres along either major axis at both zooms', () => {
    const { fire, visible, unit, camera, root, to } = setup();
    fire();
    for (const zoom of [1, 1.27]) {
        camera.zoom = zoom;
        camera.updateProjectionMatrix();
        for (const z of [120, -620]) {
            to.z = z;
            for (const tick of [100, 101]) {
                visible(tick);
                const line = root.children[0].children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
                const u = line.material.uniforms;
                expect(u.useDash.value).toBe(1);
                expect(u.lineWidth.value).toBeCloseTo(2 * zoom);
                const start = unit.position.worldPosition.clone().add(new THREE.Vector3(0, 0, -24));
                const delta = to.clone().project(camera).sub(start.project(camera));
                const n = Math.max(Math.abs(delta.x * 400), Math.abs(delta.y * 300)) / zoom;
                const counters = line.geometry.getAttribute('counters');
                for (let i = 0; i + 0.5 < n; i++) {
                    const v = THREE.MathUtils.lerp(counters.getX(0), counters.getX(2), (i + 0.5) / n);
                    const period = u.dashArray.value;
                    const alpha = Math.ceil((v + u.dashOffset.value) % period - period * u.dashRatio.value);
                    expect(alpha > 0).toBe((i + tick) % 2 === 0);
                }
            }
        }
    }
});

test('AC-9 raw line bytes and both 3x3 sRGB caps match overlay palette index 8', () => {
    const { fire, visible, root, camera } = setup();
    fire();
    visible();
    const [line, ...caps] = root.children[0].children as THREE.Mesh[];
    const colour = (line.material as THREE.ShaderMaterial).uniforms.color.value;
    expect(colour.getHex(THREE.LinearSRGBColorSpace)).toBe(palette.getColorAsHex(8));
    expect(caps).toHaveLength(2);
    for (const cap of caps) {
        expect((cap.material as THREE.MeshBasicMaterial).color.getHex()).toBe(palette.getColorAsHex(8));
        const size = (cap.geometry as THREE.PlaneGeometry).parameters;
        const px = (camera.top - camera.bottom) / 600;
        expect(size.width / px).toBeCloseTo(3);
        expect(size.height / px).toBeCloseTo(3);
    }
});
