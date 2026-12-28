import { MagneticWaveFx, MagneticWaveEndpoints, magneticWaveFits } from '@/engine/renderable/fx/MagneticWaveFx';
import { Vector2 } from '@/game/math/Vector2';
import * as geometry from '@/game/math/geometry';
import * as THREE from 'three';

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
 * Deliberately structural about its arguments (no imports from game/): the
 * renderer's plugins take their game objects the same way, and importing the
 * engine here drags an import cycle into the unit tests.
 */
export class MagnetronWaveRegistry {
    private waves = new WeakMap<object, MagneticWaveFx>();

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
        const fx = new MagneticWaveFx(initial.near, initial.far, gameSpeed, link);
        this.waves.set(firer, fx);
        fx.setOnDispose(() => {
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
