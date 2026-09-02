import { FacingUtil } from '@/game/gameobject/unit/FacingUtil';
import { NotifyTick } from './interface/NotifyTick';
import { NotifySpawn } from './interface/NotifySpawn';

// Retail facings are 1/256 of a turn. UnitClass::UpdateRotation (0x736A8E)
// handles TurretSpins by snapping the turret's current facing to that grid and
// asking for 8 steps more, every frame: `(facing >> 8) + 8`. Eight steps of 256
// is 11.25 degrees per game frame — a full turn in 32 frames.
const FACING_STEPS = 256;
const SPIN_STEPS_PER_TICK = 8;

export class TurretTrait {
    private facing: number = 0;
    private desiredFacing: number = 0;
    isRotating(): boolean {
        return this.facing !== this.desiredFacing;
    }
    [NotifySpawn.onSpawn](target: any): void {
        if (target.isUnit()) {
            this.facing = this.desiredFacing = target.direction;
        }
    }
    [NotifyTick.onTick](gameObject: any): void {
        if (gameObject.rules.turretSpins) {
            // Retail runs this after every aiming decision, so the spin wins:
            // a TurretSpins turret never points at anything. The weapons that
            // ride one declare OmniFire=yes and so never wait for a facing.
            const step = Math.round((this.facing * FACING_STEPS) / 360) + SPIN_STEPS_PER_TICK;
            this.desiredFacing = ((step % FACING_STEPS) * 360) / FACING_STEPS;
        }
        if (this.desiredFacing !== this.facing) {
            const rotationSpeed = gameObject.rules.rot;
            this.facing = FacingUtil.tick(this.facing, this.desiredFacing, rotationSpeed || Number.POSITIVE_INFINITY).facing;
        }
    }
}
