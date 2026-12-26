import { expect, test } from 'bun:test';
import '@/game/gameobject/trait/HarvesterTrait';
import * as THREE from 'three';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { Coords } from '@/game/Coords';
import { TechnoRules } from '@/game/rules/TechnoRules';

const { Building } = await import('@/engine/renderable/entity/Building');

// rulesmd.ini:12391-12396 and 14858-14863.
const stock = `TurretRecoil=yes
TurretTravel=0
BarrelTravel=8
BarrelCompressFrames=3
BarrelHoldFrames=3
BarrelRecoverFrames=40`;

function rules(keys: string) {
    const ini = new IniFile(`[GTGCAN]
Turret=yes
TurretAnim=GTGCANTUR
TurretAnimIsVoxel=yes
${keys}`);
    return new TechnoRules(ObjectType.Building, ini.getSection('GTGCAN'), 0, {});
}

test('AC-1 recoil keys and constructor defaults', () => {
    expect(rules(stock)).toMatchObject({
        turretRecoil: true, turretTravel: 0, turretCompressFrames: 1, turretHoldFrames: 1,
        turretRecoverFrames: 1, barrelTravel: 8, barrelCompressFrames: 3, barrelHoldFrames: 3, barrelRecoverFrames: 40,
    });
    expect(rules('')).toMatchObject({
        turretRecoil: false, turretTravel: 2, barrelTravel: 2, barrelCompressFrames: 1,
        barrelHoldFrames: 1, barrelRecoverFrames: 1,
    });
});

test('AC-2 compression, hold and recovery at every tick', async () => {
    const { recoilOffset } = await import('@/engine/renderable/entity/building/recoilOffset');
    for (let tick = 0; tick <= 47; tick++) {
        const expected = tick <= 3 ? tick * 8 / 3 : tick <= 6 ? 8 : Math.max(0, 8 - (tick - 6) / 5);
        expect(recoilOffset(tick, 8, 3, 3, 40)).toBeCloseTo(expected, 10);
    }
    expect(recoilOffset(1, 8, 0, 3, 40)).toBe(8); // retail clamps the compression to one tick
    expect(recoilOffset(4, 8, 0, 3, 40)).toBe(8);
    for (const hold of [0, 1]) {
        expect(recoilOffset(2, 2, 1, hold, 2)).toBe(1);
    }
});

// The scale that VxlBuilder.build puts on the root: one model unit in leptons.
const UNIT = Math.cos(0) * Coords.ISO_WORLD_SCALE;

function mount(keys = stock) {
    let tick = 100;
    const building = Object.assign(Object.create(Building.prototype), {
        camera: new THREE.OrthographicCamera(), objectRules: rules(keys), objectArt: { noHva: true },
        currentTick: () => tick, gameObject: { lastFireTick: 100 },
        voxels: new Map([['gtgcantur.vxl', 'body'], ['gtgcanbarl.vxl', 'barrel']]),
        vxlBuilderFactory: { create: (name: string) => ({
            build: () => {
                const root = Object.assign(new THREE.Object3D(), { name, matrixAutoUpdate: false });
                root.scale.setScalar(UNIT);
                return root;
            },
        }) },
    });
    const { turretRot } = building.createTurretObject({}, { x: 0, y: 0 });
    const advance = (age: number) => {
        tick = 101 + age; // currentTick already counts the tick that has just run
        building.updateTurretRecoil();
        turretRot.updateMatrixWorld();
    };
    return { advance, turretRot, barrel: turretRot.getObjectByName('barrel'), body: turretRot.getObjectByName('body') };
}

test('AC-3 barrel retreats opposite the muzzle at four facings', () => {
    const { advance, turretRot, barrel } = mount();
    for (const [angle, x, z] of [[0, 0, 8 * UNIT], [90, 8 * UNIT, 0], [180, 0, -8 * UNIT], [270, -8 * UNIT, 0]]) {
        turretRot.rotation.y = THREE.MathUtils.degToRad(angle);
        turretRot.updateMatrix();
        advance(3);
        const p = barrel.getWorldPosition(new THREE.Vector3());
        expect(p.distanceTo(new THREE.Vector3(x, 0, z))).toBeLessThan(1e-8);
    }
});

test('AC-4 body has independent travel and timing', () => {
    const gun = mount();
    gun.advance(3);
    expect(gun.body.position.z).toBe(0);
    const other = mount('TurretRecoil=yes\nTurretTravel=4\nTurretCompressFrames=2\nTurretHoldFrames=2\nTurretRecoverFrames=4');
    other.advance(5);
    expect(other.body.position.z).toBeCloseTo(3 * UNIT, 10);
    expect(other.barrel.position.z).toBe(0);
});

test('AC-5 repeated renders at a paused tick keep the same matrix', () => {
    const { advance, barrel } = mount();
    advance(26);
    expect(barrel.position.z).toBeCloseTo(4 * UNIT, 10);
    barrel.updateMatrix = () => { throw new Error('unchanged offset'); };
    advance(26);
    expect(barrel.position.z).toBeCloseTo(4 * UNIT, 10);
});

test('AC-2 the frame of the shot itself shows no travel', () => {
    const { advance, barrel } = mount();
    advance(0);
    expect(barrel.position.z).toBe(0);
});
