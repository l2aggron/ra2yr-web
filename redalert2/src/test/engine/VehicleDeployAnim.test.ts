import { afterEach, expect, spyOn, test } from 'bun:test';
import * as THREE from 'three';
import { IsoCoords } from '@/engine/IsoCoords';
import { BatchedMesh } from '@/engine/gfx/batch/BatchedMesh';
import { ShpBuilder } from '@/engine/renderable/builder/ShpBuilder';
import { Anim } from '@/engine/renderable/entity/Anim';
import { Vehicle } from '@/engine/renderable/entity/Vehicle';
import { AirborneShadow } from '@/engine/renderable/entity/unit/AirborneShadow';
import { DeployerTrait } from '@/game/gameobject/trait/DeployerTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';

IsoCoords.init({ x: 0, y: 0 });
const art = {
    getBool: (key: string) => key === 'Shadow',
    getNumber: (key: string, fallback: number) => key === 'Rate' ? 100 : key === 'End' ? 11 : fallback,
    getNumberArray: () => [],
};
const makeMesh = () => new BatchedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

function stage() {
    // Replace only the WebGL build. Both real builders still receive the frame numbers.
    const builders: ShpBuilder[] = [];
    const build = spyOn(ShpBuilder.prototype, 'build').mockImplementation(function (this: ShpBuilder) {
        builders.push(this);
        return makeMesh();
    });
    cleanup.push(() => build.mockRestore());
    const unit: any = {
        rules: { isSimpleDeployer: true, deployingAnim: 'SCHPDEPL', consideredAircraft: true },
        art: { deployingAnim: art, isVoxel: true, shadowIndex: 0 }, owner: { color: 'blue' },
        tile: { z: 0, rampType: 0 }, tileElevation: 0, zone: ZoneType.Ground, isSpawned: true,
        direction: 0, spinVelocity: 0, isVehicle: () => true, isInfantry: () => false,
        isAircraft: () => false, isBuilding: () => false, flashTicks: 0,
        invulnerableTrait: { isActive: () => false }, warpedOutTrait: { isActive: () => false },
    };
    const trait = unit.deployerTrait = new DeployerTrait(unit);
    const step = (ticks: number) => {
        for (let i = 0; i < ticks; i++) trait[NotifyTick.onTick](unit, { events: { dispatch() {} } } as any);
    };
    const posObj = new THREE.Group(), mainObj = new THREE.Group(), mainVxl = new THREE.Group();
    const normal = makeMesh(), deployed = makeMesh();
    mainVxl.add(new THREE.Group().add(normal));
    mainObj.add(mainVxl, deployed);
    posObj.add(mainObj);
    posObj.position.set(100, 0, 450);
    const airborneShadow = new AirborneShadow(unit, false, { getSection: () => normal }, [{ name: 'body' }], []);
    const sounds: unknown[][] = [];
    const palette = { name: 'anim', clone: () => palette, remap() {} };
    // Vehicle.palette is unit*.pal, already remapped to the owner.
    const unitPalette = { name: 'unit copy' };
    const createAnim = (name: string) => new Anim(name, {
        art, startSound: 'SeigeChopperDeploy', paletteType: 'unit', flat: false,
        translucent: false, translucency: 0, getDrawOffset: () => ({ x: 0, y: 0 }),
    }, { x: 0, y: 0 }, { findByObjectArt: () => ({
        numImages: 22, getImage: () => ({ imageData: [1] }),
    }) } as any, { getPalette: () => palette }, new THREE.Camera(), { value: false }, 6, true,
    undefined, { playEffect(...args) { sounds.push(args); return { isLoop: false, stop() {} }; } });
    const vehicle = Object.assign(Object.create(Vehicle.prototype), {
        gameObject: unit, objectRules: unit.rules, objectArt: unit.art, plugins: [], vxlBuilders: [],
        palette: { name: 'unit', clone: () => unitPalette }, posObj, mainObj, mainVxl, harvesterAltVxl: deployed, airborneShadow, lastOwnerColor: unit.owner.color,
        lastElevation: 0, lastLightTile: unit.tile, highlightAnimRunner: { shouldUpdate: () => false },
        updateVxlRotation() {}, updateRocking() {}, updateSquidGrab() {}, updateBridgeRenderOrder() {},
        getPosition: () => posObj.position, renderableManager: { createAnim }, lastRobotOffline: false,
    });
    cleanup.push(() => vehicle.dispose());
    const visible = () => {
        const list: THREE.Object3D[] = [];
        posObj.traverseVisible(o => { if (o instanceof BatchedMesh) list.push(o); });
        return list;
    };
    const frames = () => builders.map(b => b.getFrame());
    return { trait, step, vehicle, unit, posObj, normal, deployed, sounds, unitPalette, visible, frames };
}

for (const reverse of [false, true]) {
    test(reverse ? 'AC-2/3/5/7 fold' : 'AC-1/3/4/5/7 deploy', () => {
        const { trait, vehicle, step, posObj, normal, deployed, sounds, unitPalette, visible, frames } = stage();
        trait.setDeployed(reverse);
        vehicle.update(0);
        const shadow = posObj.getObjectByName('airborne_shadow')!;
        expect(visible()).toEqual([reverse ? deployed : normal, shadow]);
        trait.toggleDeployed();
        step(1);
        vehicle.update(1);
        const anim = posObj.getObjectByName('anim_SCHPDEPL');
        expect(anim).toBeDefined();
        expect(anim!.getWorldPosition(new THREE.Vector3())).toEqual(posObj.position);
        // Retail draws it in the owner's unit palette (anim+0xD4), not in anim.pal.
        expect((vehicle as any).deployAnim.palette).toBe(unitPalette);
        expect(visible()).toHaveLength(2);
        expect(visible().every(o => o.parent!.parent!.parent === anim)).toBe(true);
        expect(frames()).toEqual(reverse ? [10, 21] : [0, 11]);
        step(7);
        vehicle.update(50000);
        expect(frames()).toEqual(reverse ? [10, 21] : [0, 11]);
        step(1);
        vehicle.update(50000);
        expect(frames()).toEqual(reverse ? [9, 20] : [1, 12]);
        step((reverse ? 81 : 90) - 10);
        vehicle.update(50001);
        expect(frames()).toEqual(reverse ? [2, 13] : [9, 20]);
        expect(sounds.map(([name, position]) => [name, position])).toEqual([['SeigeChopperDeploy', posObj.position]]);
        step(1);
        vehicle.update(50002);
        expect(anim!.parent).toBeNull();
        expect(visible()).toEqual([reverse ? normal : deployed, shadow]);
    });
}

test('AC-9 first update after restore seeks to tick 27 without replaying sound', () => {
    const { trait, vehicle, step, frames, sounds } = stage();
    trait.toggleDeployed();
    step(27);
    vehicle.update(300);
    expect(frames()).toEqual([3, 14]);
    expect(sounds).toHaveLength(0);
});

for (const [reverse, expected] of [[false, [0, 11]], [true, [10, 21]]] as const) {
    test('a save with the old 522-tick transition holds the first frame, reverse=' + reverse, () => {
        const { trait, vehicle, step, frames } = stage();
        if (reverse) trait.setDeployed(true);
        trait.toggleDeployed();
        (trait as any).transitionTicksRemaining = 522;
        step(1);
        vehicle.update(300);
        expect(frames()).toEqual([...expected]);
    });
}

for (const destroyed of [true, false]) {
    test('AC-8 remove transition on ' + (destroyed ? 'death' : 'despawn'), () => {
        const { trait, vehicle, posObj, unit } = stage();
        trait.toggleDeployed();
        vehicle.update(0);
        const anim = posObj.getObjectByName('anim_SCHPDEPL');
        expect(anim).toBeDefined();
        unit.isDestroyed = destroyed;
        unit.isSpawned = false;
        vehicle.onRemove({});
        expect(anim!.parent).toBeNull();
    });
}

for (const kind of ['no art', 'infantry', 'CAOS']) {
    test(kind + ' has no animated transition', () => {
        const { trait, unit, vehicle, frames, visible, normal } = stage();
        if (kind === 'no art') {
            unit.art.deployingAnim = unit.rules.deployingAnim = undefined;
            trait.toggleDeployed();
        } else if (kind === 'infantry') {
            unit.isVehicle = () => false;
            unit.isInfantry = () => true;
            trait.toggleDeployed();
        } else {
            unit.rules.isSimpleDeployer = false;
            unit.rules.deployFire = true;
        }
        expect(trait.getDeployTransition()).toBeUndefined();
        if (kind === 'infantry') return;
        vehicle.update(0);
        expect(frames()).toEqual([]);
        expect(visible().includes(normal)).toBe(true);
    });
}

test('AC-5 a new order between renders starts a separate reverse animation', () => {
    const { vehicle, trait, step, sounds, frames } = stage();
    trait.toggleDeployed();
    vehicle.update(0);
    step(90);
    trait.toggleDeployed();
    step(9);
    vehicle.update(1);
    expect(sounds).toHaveLength(2);
    expect(frames()).toEqual([0, 11, 9, 20]);
});

test('5.5ai a vehicle being erased stays half transparent until the erasing ends', () => {
    const s = stage();
    let erasing = false;
    const seen: number[] = [];
    s.unit.warpedOutTrait = { isActive: () => erasing };
    s.vehicle.vxlBuilders = [{ setOpacity: (value: number) => seen.push(value), setShadow() {}, dispose() {} }];
    for (erasing of [false, true, false]) s.vehicle.update(0);
    expect(seen).toEqual([1, 0.5, 1]);
});
