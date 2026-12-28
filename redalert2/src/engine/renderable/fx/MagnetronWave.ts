import { Coords } from '@/game/Coords';
import type { BridgeTileOccupation } from '@/game/map/bridgeLevel';
import { rampHeightAt } from '@/game/theater/rampHeights';
import { LocomotorType } from '@/game/type/LocomotorType';
import { setBucketRenderOrder } from '../entity/unit/bridgeRenderOrder';
import type { ShpRenderable } from '../ShpRenderable';
import { airDrawSlot } from './airDrawSlot';
import { MAGNETIC_WAVE_Z_BIAS, MagneticWaveFx, MagneticWaveEndpoints, magneticWaveFits } from '@/engine/renderable/fx/MagneticWaveFx';
import { Vector2 } from '@/game/math/Vector2';
import * as geometry from '@/game/math/geometry';
import * as THREE from 'three';

interface WaveUnit {
    rules: { locomotor: LocomotorType; jumpjetHeight: number };
    position: { worldPosition: { x: number; y: number; z: number } };
    tile: { rx: number; ry: number; z: number; rampType?: number };
    magnetizedTrait?: { isActive(): boolean };
}

/**
 * One magnetic wave per firer, the way retail keeps it.
 *
 * TechnoClass::Fire @0x6FDD50 creates the wave inside
 * `if (Weapon->IsMagBeam && this->Wave == NULL)` and hangs it off the firer, so
 * a Magnetron shooting every ROF frames gets a band on its first shot and none
 * on the rest - the wave it already has is what the following shots see. The
 * gate does not exempt a wave that is already retracting, which is why a fast
 * retarget in retail holds beamless until the next shot: kept as-is here rather
 * than "improved", because the fork rule is retail wins.
 *
 * WaveClass::Update @0x760F50 then ends the wave when
 * `!Target || !Owner || Owner->Target != this->Target` - the firer's target
 * changed, was cleared, or one of the two sides is gone. That predicate is
 * `alive()` below; `endpoints()` is the per-frame recompute of the firer's live
 * muzzle (GetFLH) and the target's live coords, in UpdateWave's argument order.
 *
 * Deliberately structural about its arguments. The
 * renderer's plugins take their game objects the same way, and importing the
 * engine here drags an import cycle into the unit tests.
 */
export class MagnetronWaveRegistry {
    private waves = new WeakMap<object, MagneticWaveFx>();
    private live = new Set<MagneticWaveFx>();
    private bodyOrders = new WeakMap<object, number>();

    private smokeMeshes = new WeakMap<object, Set<THREE.Object3D>>();
    private smokeOrders = new WeakMap<object, number>();

    trackSmoke(unit: object, mesh: THREE.Object3D): () => void {
        let meshes = this.smokeMeshes.get(unit);
        if (!meshes) this.smokeMeshes.set(unit, meshes = new Set());
        meshes.add(mesh);
        mesh.renderOrder = this.smokeOrders.get(unit) ?? 0;
        return () => meshes.delete(mesh);
    }

    clear(): void {
        // Disposal unregisters each band from both the live set and its firer.
        for (const wave of this.live) wave.dispose();
        this.bodyOrders = new WeakMap();
        this.smokeOrders = new WeakMap();
        this.smokeMeshes = new WeakMap();
    }

    drawSlot(unit: WaveUnit, occupation?: BridgeTileOccupation): number | undefined {
        if (!this.live.size || (globalThis as any).__ra2debug?.disableMagneticWaveOrder) return;
        const lifted = unit.magnetizedTrait?.isActive();
        const motor = lifted ? LocomotorType.Jumpjet : unit.rules.locomotor;
        if (motor !== LocomotorType.Aircraft && motor !== LocomotorType.Jumpjet && motor !== LocomotorType.Missile) return;
        const { x, y, z } = unit.position.worldPosition;
        const key = Math.round(x + z);
        // Rocket always draws in Air (0x663460), even at launch.
        if (motor === LocomotorType.Missile) return airDrawSlot('Air', key, y, this.live, MAGNETIC_WAVE_Z_BIAS);
        const tile = unit.tile;
        const deck = occupation?.getBridgeOnTile(tile)?.tileElevation;
        const ramp = tile.rampType ? rampHeightAt(x / Coords.LEPTONS_PER_TILE - tile.rx,
            z / Coords.LEPTONS_PER_TILE - tile.ry, tile.rampType) : 0;
        const surface = deck !== undefined && y >= Coords.tileHeightToWorld(tile.z + deck) ? deck : ramp;
        const height = Math.round(y - Coords.tileHeightToWorld(tile.z + surface));
        if (height <= 0) return;
        // Fly (0x4CFCF0) leaves Ground directly for Top. Jumpjet (0x54B8D0)
        // uses its linked height, while MagnetizedTrait climbs to the raw type value.
        const cruise = lifted ? unit.rules.jumpjetHeight : Math.max(unit.rules.jumpjetHeight, Coords.tileHeightToWorld(2));
        return airDrawSlot(motor === LocomotorType.Aircraft || height >= cruise ? 'Top' : 'Air', key, y, this.live, MAGNETIC_WAVE_Z_BIAS);
    }

    updateBodyOrder(unit: WaveUnit, occupation: BridgeTileOccupation | undefined,
        voxels: { build(): THREE.Object3D; setForceTransparent(force: boolean): void }[],
        sprite?: ShpRenderable, bucket = 0, bucketChanged = false): void {
        const body = sprite ?? voxels[0];
        if (!body) return;
        const order = this.drawSlot(unit, occupation);
        if (order === this.bodyOrders.get(body) && !(bucketChanged && order !== undefined)) return;
        if (order === undefined) this.bodyOrders.delete(body);
        else this.bodyOrders.set(body, order);
        // Smoke may update first, or attach after this body has already moved.
        const smokeOrder = order === undefined ? 0 : order + 0.125;
        if (order === undefined) this.smokeOrders.delete(unit);
        else this.smokeOrders.set(unit, smokeOrder);
        this.smokeMeshes.get(unit)?.forEach(mesh => mesh.renderOrder = smokeOrder);
        // Only the body moves. Its shadows and the unit's UI keep their own slots.
        for (const builder of voxels) {
            builder.setForceTransparent(order !== undefined);
            setBucketRenderOrder(builder.build(), order ?? bucket);
        }
        sprite?.setWaveRenderOrder(order, bucket);
    }

    /**
     * The wave for this shot, or nothing when the firer already has one (or the
     * two ends are closer than WaveClass::ctor accepts). The caller adds what it
     * gets back to the renderable manager.
     */
    acquire(firer: any, target: any, spawnPos: THREE.Vector3, gameSpeed: {
        value: number;
    }): MagneticWaveFx | undefined {
        if (!firer || !target) {
            return undefined;
        }
        const existing = this.waves.get(firer);
        if (existing && !existing.isFinished()) {
            return undefined;
        }
        const shotTarget = target;
        const endpoints = (): MagneticWaveEndpoints | undefined => {
            const targetPos = shotTarget.getWorldCoords?.();
            if (!targetPos) {
                return undefined;
            }
            const muzzle = magnetronMuzzlePosition(firer, spawnPos);
            // UpdateWave @0x762AF0: a UnitClass target (`WhatAmI == 1`, 0x762C7E) is
            // the geometry's first argument, and any other target its second.
            return shotTarget.obj?.isVehicle?.()
                ? { near: targetPos, far: muzzle }
                : { near: muzzle, far: targetPos };
        };
        const link = {
            endpoints,
            alive: () => !firer.isDestroyed
                && firer.isSpawned
                && !shotTarget.obj?.isDestroyed
                && shotTarget.obj?.isSpawned !== false
                && isSameTarget(firer.attackTrait?.currentTarget, shotTarget),
        };
        const initial = endpoints();
        if (!initial || !magneticWaveFits(initial.near, initial.far)) {
            return undefined;
        }
        const fx = new MagneticWaveFx(initial.near, initial.far, gameSpeed, link, this.live);
        this.waves.set(firer, fx);
        this.live.add(fx);
        fx.setOnDispose(() => {
            this.live.delete(fx);
            if (this.waves.get(firer) === fx) {
                this.waves.delete(firer);
            }
        });
        return fx;
    }
}

/**
 * `Owner->Target != this->Target` on this engine's Target: an object target is
 * the object it names, a cell target is the tile it names.
 */
function isSameTarget(current: any, shot: any): boolean {
    if (!current) {
        return false;
    }
    return shot.obj ? current.obj === shot.obj : !current.obj && current.tile === shot.tile;
}

/**
 * The firing offset the sim uses in Weapon.fire, which is retail's GetFLH: the
 * weapon's FLH rotated by the muzzle facing, plus the turret offset rotated by
 * the hull facing. UpdateWave asks for weapon index 0 whichever weapon fired
 * (0x762C9D, 0x762CF5), so MagneShake's band also starts at the primary's FLH.
 */
export function magnetronMuzzlePosition(firer: any, fallback: THREE.Vector3): THREE.Vector3 {
    const worldPosition = firer.isSpawned ? firer.position?.worldPosition : undefined;
    if (!worldPosition) {
        return fallback.clone();
    }
    const position = worldPosition.clone();
    const weapon = firer.primaryWeapon;
    if (!weapon) {
        return position;
    }
    const flh = weapon.flh;
    const offset = geometry.rotateVec2(new Vector2(flh.lateral, flh.forward), weapon.getMuzzleFacing());
    offset.add(geometry.rotateVec2(new Vector2(0, firer.art.turretOffset), firer.direction));
    return position.add(new THREE.Vector3(offset.x, flh.vertical, -offset.y));
}

/** The registry the renderer fires through; one wave per firer, engine-wide. */
export const magnetronWaves = new MagnetronWaveRegistry();
