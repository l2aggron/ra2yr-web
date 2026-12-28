import { expect, test } from 'bun:test';
import '@/game/gameobject/trait/HarvesterTrait';
import * as THREE from 'three';
import { Coords } from '@/game/Coords';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';

(globalThis as any).window ??= globalThis;
(globalThis as any).THREE ??= THREE;
const { Vehicle } = await import('@/engine/renderable/entity/Vehicle');

// robot-tank-shutdown AC-13. The wreck used to move only in frames that changed its light.
for (const naval of [false, true]) {
    test(`AC-13 a ${naval ? 'ship' : 'tank'} under constant light sinks for 3 s and is then removed`, () => {
        const tile = { z: 0, rampType: 0 };
        const mainObj = new THREE.Group();
        const state = { waves: 0, removed: 0 };
        const vehicle = Object.assign(Object.create(Vehicle.prototype), {
            gameObject: {
                tile, tileElevation: 0, zone: ZoneType.Water, isSinker: true, isDestroyed: true, isSpawned: false, direction: 0, isBuilding: () => false, isAircraft: () => false, isVehicle: () => true, isInfantry: () => false, owner: { color: 'blue' }, spinVelocity: 0, rules: {},
                invulnerableTrait: { isActive: () => false }, warpedOutTrait: { isActive: () => false },
            },
            objectRules: { naval }, objectArt: { isVoxel: true }, plugins: [], vxlBuilders: [], mainObj, posObj: new THREE.Group().add(mainObj),
            lastElevation: 0, lastLightTile: tile, lastRobotOffline: false, lastTinted: false,
            highlightAnimRunner: { shouldUpdate: () => false }, updateBridgeRenderOrder() {},
            lastOwnerColor: 'blue', lastDirection: 0, updateVxlRotation() {}, updateRocking() {}, updateSquidGrab() {}, updateAirborneShadow() {},
            get3DObject: () => mainObj.parent, getPosition: () => new THREE.Vector3(),
            sinkWakeAnims: [{ update() { state.waves++; }, isAnimFinished: () => state.waves >= 3, get3DObject: () => new THREE.Group(), dispose() {} }],
            resolveObjectRemove: () => { state.removed++; },
        });
        vehicle.update(1000);
        vehicle.update(2500);
        expect(mainObj.position.y).toBeCloseTo(-8 * Coords.ISO_WORLD_SCALE);
        expect(mainObj.rotation.x).toBeCloseTo(naval ? Math.PI / 8 : 0);
        expect(state).toEqual({ waves: 2, removed: 0 });
        vehicle.update(4000);
        expect(mainObj.visible).toBe(false);
        expect(state.removed).toBe(1);
    });
}
