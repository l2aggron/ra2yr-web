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
 * lifter), falling (the beam let go; descending), and inactive.
 *
 * The hold is a LINK, not a timer. Retail sets IsAttackedByLocomotor once in
 * ImbueLocomotor 0x710000 and clears it only in End_Piggyback, so nothing has
 * to keep re-hitting the victim; ReleaseLocomotor 0x70FEE0 is called when the
 * Magnetron takes another target, is ordered to move, dies, or the victim
 * arrives. That is not a stylistic choice here - the engine CANNOT re-feed a
 * timer, because the lift puts the victim in ZoneType.Air and MagneticBeam's
 * InvisibleHigh projectile declares no AA=, so WeaponTargeting.canTargetZone
 * refuses the Magnetron its own victim from the first tick of the lift onward.
 */
export class MagnetizedTrait {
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
    // Whether the lifter was in motion on the previous tick of the hold, so the
    // release can key off a move ORDER rather than off the fact of moving.
    private lifterWasMoving = false;

    /**
     * A beam hit. The first one lifts the victim out of its cell and opens the
     * link; a repeat hit on a victim already held is a no-op, as it is in retail
     * (ImbueLocomotor returns early on IsAttackedByLocomotor).
     */
    refresh(gameObject: any, game: any, lifter: any, weapon?: any): void {
        // One victim per Magnetron: taking a new one lets the old one go, the
        // way retail releases from BulletClass::Detonate when the Magnetron
        // fires a locomotor beam at something else.
        const previous = lifter?.magnetronVictim;
        if (previous && previous !== gameObject) {
            previous.magnetizedTrait?.letGo();
        }
        if (lifter) {
            lifter.magnetronVictim = gameObject;
        }
        this.game = game;
        this.lifter = lifter;
        this.beamWeapon = weapon;
        // A Magnetron that closed on its target fires the moment the target is
        // in range, so it is usually still rolling when the beam lands. That
        // motion predates the capture and is not the order retail releases on.
        this.lifterWasMoving = !!lifter?.moveTrait?.isMoving();
        if (this.active) {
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

    /** Break the link and start the fall. */
    letGo(): void {
        if (this.active) {
            this.falling = true;
        }
    }

    /**
     * Retail's release triggers, all of them calls to ReleaseLocomotor
     * 0x70FEE0: the Magnetron dies or leaves the field, is ordered to move
     * (FootClass::AssignDestination 0x4D94B0), or takes another target
     * (BulletClass::Detonate). Arrival is the remaining one and lives in drag().
     */
    private shouldLetGo(gameObject: any): boolean {
        const lifter = this.lifter;
        if (!lifter || lifter.isDestroyed || !lifter.isSpawned) {
            return true;
        }
        // AssignDestination is an EVENT: retail releases when the Magnetron is
        // GIVEN a destination, not for every frame it happens to be in motion.
        // Reading the state instead dropped a victim on the tick after the lift
        // whenever the Magnetron was still closing when it fired - measured
        // live: lifted at tick 4453 while moving, released at 4454, elevation
        // never left 0. Only a fresh start of movement counts.
        const moving = !!lifter.moveTrait?.isMoving();
        const startedMoving = moving && !this.lifterWasMoving;
        this.lifterWasMoving = moving;
        if (startedMoving) {
            return true;
        }
        const target = lifter.attackTrait?.currentTarget?.obj;
        return !!target && target !== gameObject;
    }

    [NotifyTick.onTick](gameObject: any): void {
        if (!this.active) {
            return;
        }
        if (!this.falling) {
            if (this.shouldLetGo(gameObject)) {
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
        // A full locomotor step, never one shortened to land ON the arrival
        // ring. Retail's integrator 0x54D0F0 moves at CurrentSpeed toward the
        // destination and lets the Cruising handler notice the 20 leptons on a
        // later frame; clamping the step to `distance - ARRIVAL_LEPTONS` instead
        // made 20 leptons an attracting fixed point, and at map scale (~1.6e4
        // leptons, an ulp of ~4e-12) the final sub-ulp step is lost to rounding:
        // the victim settles a few ULPs ABOVE the ring, so the arrival test can
        // never fire and nothing else can end the hold (SPEC-MAG-20). Measured
        // live: distance 20.00000000000017, step 1.7e-13, position unchanged,
        // held forever. Clamping to `distance` keeps a fast locomotor from
        // sailing past the lifter without reintroducing the fixed point.
        const step = Math.min(gameObject.rules.jumpjetSpeed, distance);
        const oldTile = gameObject.tile;
        delta.multiplyScalar(step / distance);
        const next = new Vector2(from.x + delta.x, from.y + delta.y);
        if (!this.game.map.isWithinHardBounds(next)) {
            // The pull cannot continue and nothing else would ever end the
            // hold: drop it here rather than leave it hanging forever.
            return true;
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

    /**
     * The victim comes down. FallingDamageMultiplier and CurrentStrengthDamage
     * size the damage the dropped unit DOES, not what it takes - the rules
     * comment is explicit ("the damage a dropped unit does will be based off of
     * its current strength") and retail spends it as an absolute-damage warhead
     * on the landing cell. So the faller itself takes nothing; whatever it comes
     * down on takes its weight.
     */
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
        if (damage <= 0) {
            return;
        }
        // Retail's landing bullets are owned by TechnoClass::BeingManipulatedBy,
        // so the Magnetron is credited with whatever the drop kills.
        const source = lifter && !lifter.isDestroyed
            ? { player: lifter.owner, weapon: lifter.primaryWeapon, obj: lifter }
            : undefined;
        // Crush is absolute damage versus every armour, so the hit points go in
        // raw - there is no verses table to scale them by.
        for (const crushed of game.map.getGroundObjectsOnTile(gameObject.tile)) {
            // Not the faller, and not the Magnetron: the pull ends ON the
            // Magnetron's cell, and a Magnetron that killed itself with every
            // drop would be unusable - the bullets are its own, so it is the
            // firer, not a bystander.
            if (crushed === gameObject || crushed === lifter ||
                crushed.isDestroyed || !crushed.healthTrait) {
                continue;
            }
            crushed.healthTrait.inflictDamage(damage, source, game);
        }
    }

    private reset(gameObject: any): void {
        if (!this.active) {
            return;
        }
        this.active = false;
        this.falling = false;
        this.crashRate = 0;
        this.beamWeapon = undefined;
        if (this.lifter?.magnetronVictim === gameObject) {
            this.lifter.magnetronVictim = undefined;
        }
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
        return fnv32a([this.active ? 1 : 0, this.falling ? 1 : 0, this.lifter?.id ?? 0]);
    }

    dispose(): void {
        this.game = undefined;
        this.lifter = undefined;
    }
}
