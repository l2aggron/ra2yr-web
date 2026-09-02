import { NotifyTick } from './interface/NotifyTick';
import { NotifyUnspawn } from './interface/NotifyUnspawn';
import { Coords } from '@/game/Coords';
import { ZoneType, getZoneType } from '@/game/gameobject/unit/ZoneType';
import { Vector2 } from '@/game/math/Vector2';
import { fnv32a } from '@/util/math';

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

    /**
     * A beam hit. The first one lifts the victim out of its cell; every one
     * after that only extends the hold.
     */
    refresh(gameObject: any, game: any, lifter: any, weapon?: any): void {
        this.game = game;
        this.lifter = lifter;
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

    /** The Magnetron holding the beam, or undefined once the beam has stopped. */
    getLifter(): any {
        return this.falling ? undefined : this.lifter;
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
                this.drag(gameObject);
                return;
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

    /** One step toward the lifter, at the piggybacked locomotor's speed. */
    private drag(gameObject: any): void {
        const from = gameObject.position.getMapPosition();
        const to = this.lifter.position.getMapPosition();
        if (!from || !to) {
            return;
        }
        const delta = new Vector2(to.x - from.x, to.y - from.y);
        const distance = delta.length();
        const step = gameObject.rules.jumpjetSpeed;
        if (distance <= step) {
            return;
        }
        const oldTile = gameObject.tile;
        delta.multiplyScalar(step / distance);
        const next = new Vector2(from.x + delta.x, from.y + delta.y);
        if (!this.game.map.isWithinHardBounds(next)) {
            return;
        }
        gameObject.position.moveToLeptons(next);
        if (gameObject.tile !== oldTile) {
            this.game.map.technosByTile.updateObject(gameObject);
        }
    }

    private fall(gameObject: any): void {
        const current = gameObject.position.tileElevation;
        if (current > 0) {
            const step = Coords.worldToTileHeight(gameObject.rules.jumpjetCrash);
            gameObject.position.tileElevation = Math.max(0, current - step);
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
        const damage = Math.floor(general.fallingDamageMultiplier * basis);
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
