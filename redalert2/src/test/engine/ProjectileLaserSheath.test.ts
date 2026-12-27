import { expect, test } from 'bun:test';
// The game's import cycle (MoveTask <-> harvester tasks) needs this one loaded first.
import '@/game/gameobject/trait/HarvesterTrait';
import * as THREE from 'three';
import { WeaponType } from '@/game/WeaponType';

// SPEC-LASER-9 on the `IsLaser` route (stock user: [CowShot]). The disc goes
// through DiskLaserFxHandler, so its scenarios do not cover this call site.

(globalThis as any).window ??= globalThis;
(globalThis as any).THREE ??= THREE;
const { Projectile } = await import('@/engine/renderable/entity/Projectile');

function beamOf(laserOuterColor: number[]) {
    const effects: any[] = [];
    const rules = {
        isLaser: true, isHouseColor: false, laserInnerColor: [216, 0, 184], laserOuterColor, laserDuration: 15, anim: [],
    };
    const self: any = {
        plugins: [], rules: { general: { prism: { type: 'PRISM', supportDuration: 15 } } }, objectArt: {},
        camera: new THREE.OrthographicCamera(), gameSpeed: { value: 1 },
        gameObject: {
            fromObject: undefined,
            fromWeapon: { type: WeaponType.Primary, rules, warhead: { rules: {} } },
            fromPlayer: { color: { asHex: () => 0 }, firepowerMultiplier: 1 },
            baseDamageMultiplier: 1,
            position: { worldPosition: new THREE.Vector3(10, 7, 10) },
            target: { getWorldCoords: () => new THREE.Vector3(90, 7, 10) },
        },
    };
    Projectile.prototype.onCreate.call(self, { addEffect: (fx: any) => effects.push(fx) });
    expect(effects.length).toBe(1);
    effects[0].create3DObject();
    return effects[0].get3DObject().material as THREE.ShaderMaterial;
}

test('an IsLaser shot with an outer colour draws outer, inner, outer over the picture', () => {
    const material = beamOf([80, 0, 88]);
    const { data, width, height } = material.uniforms.map.value.image;
    expect(width * height).toBe(3);
    const rows = [0, 1, 2].map(i => [...data.slice(4 * i, 4 * i + 3)]);
    expect(rows).toEqual([[80, 0, 88], [216, 0, 184], [80, 0, 88]]);
    expect(material.blending).toBe(THREE.NormalBlending);
});

test('an IsLaser shot with a black outer colour stays one additive line', () => {
    const material = beamOf([0, 0, 0]);
    expect(material.uniforms.map?.value ?? null).toBeNull();
    expect(material.blending).toBe(THREE.AdditiveBlending);
});
