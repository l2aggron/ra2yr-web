import { fnv32a, pushHashDouble } from '@/util/math';
import { FacingUtil } from '@/game/gameobject/unit/FacingUtil';
import { NotifyTick } from './interface/NotifyTick';
import { NotifySpawn } from './interface/NotifySpawn';

// Retail facings are 1/256 of a turn. UnitClass::UpdateRotation (0x736A8E)
// handles TurretSpins by snapping the turret's current facing to that grid and
// asking for 8 steps more, every frame: `(facing >> 8) + 8`. Eight steps of 256
// is 11.25 degrees per game frame — a full turn in 32 frames.
const FACING_STEPS = 256;
const SPIN_STEPS_PER_TICK = 8;

/**
 * Retail UnitClass::UpdateRotation 0x736990, idle branch (loc_736B21, asm
 * 1416680-1416781): a vehicle's turret takes a new idle facing only while all
 * of these hold —
 *   - the turret is not turning (TimerClass::Active on +0x3A0, asm 1416684-88);
 *   - the unit has no Target (+0x2B4);
 *   - `CurrentFrame - LastFireBulletFrame (+0x120) >= GuardAreaTargetingDelay
 *     + 5`, a non-strict jge (asm 1416703-11): 41 frames with the stock 36;
 *   - BunkerLinkedItem (+0x2E4) is null (SpawnManager is +0x2D0);
 *   - it is not a deployed IsSimpleDeployer (+0xE13, +0x6E0).
 * Only UnitClass runs this path; buildings, aircraft and infantry never do.
 * TurretSpins is handled before this branch in retail and wins over it.
 * Shared by TurretTrait (no destination: face the hull) and DriveLocomotor
 * (destination: face its bearing).
 */
export function turretMayIdle(unit: any, game: any): boolean {
    return (
        unit.isVehicle() &&
        !unit.rules.turretSpins &&
        !!unit.turretTrait &&
        !unit.turretTrait.isRotating() &&
        !unit.attackTrait?.currentTarget &&
        !unit.limboData?.inTankBunker &&
        !(unit.rules.isSimpleDeployer && unit.deployerTrait?.isDeployed()) &&
        game.currentTick - unit.lastFireTick >= game.rules.general.guardAreaTargetingDelay + 5
    );
}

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
    [NotifyTick.onTick](gameObject: any, game: any): void {
        if (gameObject.rules.turretSpins) {
            // Retail runs this after every aiming decision, so the spin wins:
            // a TurretSpins turret never points at anything. The weapons that
            // ride one declare OmniFire=yes and so never wait for a facing.
            const step = Math.round((this.facing * FACING_STEPS) / 360) + SPIN_STEPS_PER_TICK;
            this.desiredFacing = ((step % FACING_STEPS) * 360) / FACING_STEPS;
        }
        // No destination: the turret follows the hull, every frame. A unit
        // with a destination is aimed by its locomotor (DriveLocomotor).
        // turretMayIdle refuses a TurretSpins turret, so the spin above stands.
        // ceiling: TurretLocked weapons (retail: face the hull even with a
        // destination) are not read; stock rules carry none.
        if (gameObject.moveTrait?.isIdle() && turretMayIdle(gameObject, game)) {
            this.desiredFacing = gameObject.direction;
        }
        if (this.desiredFacing !== this.facing) {
            const rotationSpeed = gameObject.rules.rot;
            this.facing = FacingUtil.tick(this.facing, this.desiredFacing, rotationSpeed || Number.POSITIVE_INFINITY).facing;
        }
    }

    /** SPEC-NET-HASHCOV-2: both facings, as doubles (a turn step leaves fractions). */
    getHash(): number {
        const out: number[] = [];
        pushHashDouble(out, this.facing);
        pushHashDouble(out, this.desiredFacing);
        return fnv32a(out);
    }
    debugGetState(): { facing: number; desiredFacing: number } {
        return { facing: this.facing, desiredFacing: this.desiredFacing };
    }
}
