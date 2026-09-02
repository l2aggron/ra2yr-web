import { NotifyTick } from './interface/NotifyTick';
import { NotifyUnspawn } from './interface/NotifyUnspawn';
import { Coords } from '@/game/Coords';
import { ZoneType, getZoneType } from '@/game/gameobject/unit/ZoneType';
import { Vector2 } from '@/game/math/Vector2';
import { fnv32a } from '@/util/math';

// JumpjetLocomotionClass::Process, Cruising state (0x54BFF0): a victim dragged
// to within 20 leptons of its manipulator is released on the spot - arrival is
// itself the drop trigger, which is what makes a Magnetron lethal rather than
// merely annoying.
const ARRIVAL_LEPTONS = 20;
// The Crashing state (0x54CA90) adds a lepton per frame to the fall rate for as
// long as IsAttackedByLocomotor holds, so the drop accelerates from JumpjetCrash.
const CRASH_ACCELERATION = 1;

/**
 * Magnetron suspension (IsLocomotor warheads).
 *
 * Retail piggybacks the JUMPJET locomotor onto the victim - [LocomotorBeam]
 * Locomotor={92612C46-...} is JumpjetLocomotionClass - so a lifted ground
 * vehicle flies on the [JumpjetControls] defaults its own type falls back to.
 * The engine already parses those defaults per type (TechnoRules jumpjetHeight
 * 500, jumpjetClimb 5, jumpjetCrash 5, jumpjetSpeed 14), so the lift height,
 * the climb/fall rate and the pull speed are read from the victim's rules
 * rather than invented here.
 *
 * Three states: held (rising toward the cruise height, dragged toward the
 * lifter), falling (the beam stopped; descending), and inactive. The victim
 * takes its fall damage when it lands, not when the beam stops.
 */
export class MagnetizedTrait {
    private holdTicks = 0;
    private active = false;
    private falling = false;
    private game: any;
    private lifter: any;
    // Only the disables this trait applied are undone on release, so a robot
    // tank with no control centre or a squid-held vehicle stays suppressed.
    private disabledMove = false;
    private disabledAttack = false;
    private crashRate = 0;
    private beamWeapon: any;

    /**
     * A beam hit. The first one lifts the victim out of its cell; every one
     * after that only extends the hold.
     */
    refresh(gameObject: any, game: any, lifter: any, weapon?: any): void {
        this.game = game;
        this.lifter = lifter;
        this.beamWeapon = weapon;
        // The beam has to keep hitting: retail's hold lives exactly as long as
        // the Magnetron keeps firing, so one ROF plus the tick the shot lands on.
        this.holdTicks = (weapon?.rules.rof ?? lifter?.primaryWeapon?.rules.rof ?? 0) + 1;
        if (this.active) {
            this.falling = false;
            return;
        }
        this.active = true;
        this.falling = false;
        if (gameObject.moveTrait && !gameObject.moveTrait.isDisabled()) {
            gameObject.moveTrait.setDisabled(true);
            this.disabledMove = true;
        }
        if (gameObject.attackTrait && !gameObject.attackTrait.isDisabled()) {
            gameObject.attackTrait.setDisabled(true);
            this.disabledAttack = true;
        }
        gameObject.zone = ZoneType.Air;
        gameObject.onBridge = false;
        // Off the ground means out of the cell: pathfinding and crushing stop
        // seeing it, and another unit may drive underneath.
        game.map.tileOccupation.unoccupyTileRange(gameObject.tile, gameObject);
    }

    isActive(): boolean {
        return this.active;
    }

    /**
     * The Magnetron whose beam is drawn, or undefined once the beam has stopped.
     * Retail draws the beam off the weapon's IsMagBeam flag (TechnoClass::Fire
     * 0x6FF647 -> WaveClass WaveType::Magnetron), not off the lift, so a
     * hypothetical IsLocomotor weapon without the flag lifts in silence.
     */
    getLifter(): any {
        return this.falling || !this.beamWeapon?.rules.isMagBeam ? undefined : this.lifter;
    }

    [NotifyTick.onTick](gameObject: any): void {
        if (!this.active) {
            return;
        }
        if (!this.falling) {
            if (--this.holdTicks <= 0 || !this.lifter || this.lifter.isDestroyed || !this.lifter.isSpawned) {
                this.falling = true;
            }
            else {
                this.stayOutOfTheCell(gameObject);
                this.climb(gameObject);
                if (this.drag(gameObject)) {
                    // Arrived over the Magnetron: retail drops it here.
                    this.falling = true;
                }
                else {
                    return;
                }
            }
        }
        this.fall(gameObject);
    }

    [NotifyUnspawn.onUnspawn](gameObject: any): void {
        // Destroyed or limboed in mid-air: undo the suppression, drop no damage,
        // and leave the cell alone - the unspawn path already cleared it.
        this.reset(gameObject);
    }

    /**
     * A MoveTask already between waypoints keeps stepping for a tick or two
     * after moveTrait is disabled, and MoveTrait.handleTileChange re-occupies
     * the cell it steps into. Airborne means out of every cell, so the claim is
     * dropped again on each tick of the hold rather than only at capture.
     */
    private stayOutOfTheCell(gameObject: any): void {
        const occupation = this.game.map.tileOccupation;
        if (occupation.isTileOccupiedBy(gameObject.tile, gameObject)) {
            occupation.unoccupyTileRange(gameObject.tile, gameObject);
        }
    }

    private climb(gameObject: any): void {
        const target = Coords.worldToTileHeight(gameObject.rules.jumpjetHeight);
        const current = gameObject.position.tileElevation;
        if (current >= target) {
            return;
        }
        const step = Coords.worldToTileHeight(gameObject.rules.jumpjetClimb);
        gameObject.position.tileElevation = Math.min(target, current + step);
    }

    /**
     * One step toward the lifter, at the piggybacked locomotor's speed. Returns
     * true once the victim is over the lifter, which ends the hold.
     * The locomotor holds horizontal speed at zero below half the target height
     * (the integrator at 0x54D0F0), so the victim goes up before it comes in.
     */
    private drag(gameObject: any): boolean {
        const from = gameObject.position.getMapPosition();
        const to = this.lifter.position.getMapPosition();
        if (!from || !to) {
            return false;
        }
        const delta = new Vector2(to.x - from.x, to.y - from.y);
        const distance = delta.length();
        if (distance <= ARRIVAL_LEPTONS) {
            return true;
        }
        const target = Coords.worldToTileHeight(gameObject.rules.jumpjetHeight);
        if (gameObject.position.tileElevation < target / 2) {
            return false;
        }
        const step = Math.min(gameObject.rules.jumpjetSpeed, distance - ARRIVAL_LEPTONS);
        const oldTile = gameObject.tile;
        delta.multiplyScalar(step / distance);
        const next = new Vector2(from.x + delta.x, from.y + delta.y);
        if (!this.game.map.isWithinHardBounds(next)) {
            return false;
        }
        gameObject.position.moveToLeptons(next);
        if (gameObject.tile !== oldTile) {
            this.game.map.technosByTile.updateObject(gameObject);
        }
        return false;
    }

    private fall(gameObject: any): void {
        const current = gameObject.position.tileElevation;
        if (current > 0) {
            if (!this.crashRate) {
                this.crashRate = gameObject.rules.jumpjetCrash;
            }
            gameObject.position.tileElevation =
                Math.max(0, current - Coords.worldToTileHeight(this.crashRate));
            this.crashRate += CRASH_ACCELERATION;
            return;
        }
        this.land(gameObject);
    }

    private land(gameObject: any): void {
        const game = this.game;
        const lifter = this.lifter;
        this.reset(gameObject);
        gameObject.zone = getZoneType(gameObject.tile.landType);
        game.map.tileOccupation.occupyTileRange(gameObject.tile, gameObject);
        game.map.technosByTile.updateObject(gameObject);
        if (gameObject.isDestroyed) {
            return;
        }
        const general = game.rules.general;
        const basis = general.currentStrengthDamage
            ? gameObject.healthTrait.getHitPoints()
            : gameObject.rules.strength;
        // Math::RoundToInt 0x7C5F00 is the CRT _ftol with a truncating control
        // word, so retail truncates toward zero rather than rounding.
        const damage = Math.trunc(general.fallingDamageMultiplier * basis);
        if (damage > 0) {
            // The engine attributes damage with a {player, weapon, obj} source
            // (see Warhead.inflictDamage); retail credits the kill to
            // TechnoClass::BeingManipulatedBy, which is the Magnetron.
            // Undefined when the lifter is already gone - the engine's "nobody"
            // (MindControllerTrait).
            gameObject.healthTrait.inflictDamage(damage, lifter && !lifter.isDestroyed
                ? { player: lifter.owner, weapon: lifter.primaryWeapon, obj: lifter }
                : undefined, game);
        }
    }

    private reset(gameObject: any): void {
        if (!this.active) {
            return;
        }
        this.active = false;
        this.falling = false;
        this.holdTicks = 0;
        this.crashRate = 0;
        this.beamWeapon = undefined;
        if (this.disabledMove) {
            gameObject.moveTrait?.setDisabled(false);
            this.disabledMove = false;
        }
        if (this.disabledAttack) {
            gameObject.attackTrait?.setDisabled(false);
            this.disabledAttack = false;
        }
        this.game = undefined;
        this.lifter = undefined;
    }

    getHash(): number {
        return fnv32a([this.active ? 1 : 0, this.falling ? 1 : 0, this.holdTicks, this.lifter?.id ?? 0]);
    }

    dispose(): void {
        this.game = undefined;
        this.lifter = undefined;
    }
}
