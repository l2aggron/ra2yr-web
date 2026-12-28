import { NotifyTick } from './interface/NotifyTick';
import { NotifyUnspawn } from './interface/NotifyUnspawn';
import { Coords } from '@/game/Coords';
import { deckBridgeOnTile, placeOnBridgeLevel } from '@/game/map/bridgeLevel';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { Vector2 } from '@/game/math/Vector2';
import { RadialTileFinder } from '@/game/map/tileFinder/RadialTileFinder';
import { SpeedType } from '@/game/type/SpeedType';
import { Warhead } from '@/game/Warhead';
import { fnv32a, pushHashDouble, pushHashString } from '@/util/math';

// JumpjetLocomotionClass::Process, Cruising state (0x54BFF0): a victim dragged
// to within 20 leptons of its DESTINATION is released on the spot - arrival is
// itself the drop trigger. The destination is not the Magnetron: see
// findPullDestination.
const ARRIVAL_LEPTONS = 20;
// MapClass::NearByLocation 0x56DC20 spirals out to at most min(map extent, 0x20)
// rings; a free cell is always found in the first or second ring in practice.
const MAX_DESTINATION_RINGS = 32;
// The Crashing state (0x54CA90) adds a lepton per frame to the fall rate for as
// long as IsAttackedByLocomotor holds, so the drop accelerates from JumpjetCrash.
const CRASH_ACCELERATION = 1;

/**
 * Magnetron suspension (IsLocomotor warheads).
 *
 * Retail piggybacks the JUMPJET locomotor onto the victim - [LocomotorBeam]
 * Locomotor={92612C46-...} is JumpjetLocomotionClass - so a lifted ground
 * vehicle flies on its own type's Jumpjet* fields (TechnoTypeClass ctor defaults, SPEC-RULES-19).
 * The engine already parses those defaults per type (TechnoRules jumpjetHeight
 * 500, jumpjetClimb 5, jumpjetCrash 5, jumpjetSpeed 14), so the lift height,
 * the climb/fall rate and the pull speed are read from the victim's rules
 * rather than invented here.
 *
 * Three states: held (rising toward the cruise height, dragged toward the
 * lifter), falling (the beam let go; descending), and inactive.
 *
 * The hold is the Magnetron's ATTACK, not a timer and not an autonomous beam.
 * Retail sets IsAttackedByLocomotor once in ImbueLocomotor 0x710000 and clears
 * it only through ReleaseLocomotor 0x70FEE0, whose callers are exactly the
 * places where the attack ends: UnitClass::EnterIdleMode 0x738970 (at 0x7389BF,
 * `if (this->LocomotorTarget) ReleaseLocomotor(1)` - the Stop order),
 * FootClass::AssignDestination 0x4D94B0 (at 0x4D9509 - a move order),
 * BulletClass::Detonate 0x4695FD (a beam at somebody else),
 * TechnoClass::PointerExpired 0x7077C0 (either side dies), and the Cruising
 * handler 0x54BFF0 (arrival). Retail keeps the attack alive meanwhile because
 * TechnoClass::GetFireError 0x6FC0B0 answers FireError::REARM(3) - a SOFT error
 * that ValidateAttackTarget 0x7087C0 does not drop a target on - both for
 * `this->LocomotorTarget == target` and for an airborne target the firer is
 * holding, where everyone else gets ILLEGAL(5).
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
    // Where the victim is pulled to, in leptons - fixed at capture the way
    // JumpjetLocomotionClass::MoveTo 0x54B1C0 fixes the locomotor Destination.
    private destination?: Vector2;
    // The object this trait is currently holding. letGo() has no gameObject
    // argument (the retarget path calls it on the previous victim's trait),
    // so the cancel-crash for AirportBound aircraft reads it from here.
    private victim: any;

    /**
     * A beam hit. The first one lifts the victim out of its cell and opens the
     * link; a repeat hit on a victim this trait already has - held or falling
     * - is a no-op, as it is in retail (ImbueLocomotor returns early on
     * IsAttackedByLocomotor, and only landing clears that flag).
     */
    refresh(gameObject: any, game: any, lifter: any, weapon?: any): void {
        // A repeat hit on a victim this trait already has - held OR falling -
        // is a true no-op, matching retail's ImbueLocomotor early return on
        // IsAttackedByLocomotor (target +0x6AD), which ReleaseLocomotor sets
        // but does not clear; only End_Piggyback (landing) does. The gate the
        // Magnetron's OWN beam is checked against lives one level up, in
        // Projectile.ts's IsLocomotor branch (`!magnetizedTrait.isActive()`),
        // so this method never sees a call for a falling victim in production;
        // this guard is what makes a DIRECT call - a bare unit test, or any
        // future caller that skips that gate - refuse one too, ahead of the
        // steal logic and the assignments below so neither runs either.
        if (this.active) {
            return;
        }
        // One victim per Magnetron: taking a new one lets the old one go, the
        // way retail releases from BulletClass::Detonate when the Magnetron
        // fires a locomotor beam at something else. In production this is
        // already done: Projectile.ts's own pre-release clears
        // lifter.magnetronVictim before it ever calls refresh(), so
        // `previous` is normally undefined here. This stays reachable only
        // for a caller that reaches refresh() directly, without going
        // through that gate first - which is how the direct-call tests below
        // exercise it.
        const previous = lifter?.magnetronVictim;
        if (previous && previous !== gameObject) {
            previous.magnetizedTrait?.letGo();
        }
        if (lifter) {
            lifter.magnetronVictim = gameObject;
        }
        gameObject.airSpawnTrait?.releaseForErase(gameObject, game);
        const host = gameObject.parasiteableTrait;
        const parasite = host?.getParasite();
        if (parasite && !parasite.isDestroyed && parasite.rules.naval) {
            host.exitSuppressed(gameObject, game);
        }
        this.game = game;
        this.lifter = lifter;
        this.victim = gameObject;
        this.beamWeapon = weapon;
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
        // tileElevation already includes the deck height (MoveTrait).
        gameObject.onBridge = false;
        // Airborne, but STILL occupying its cell. That is this engine's own
        // convention for a unit off the ground - JumpjetLocomotor never touches
        // tileOccupation either - and every ground query (pathfinding, crushing,
        // Terrain.findObstacles) already filters `zone === Air` through
        // TileOccupation.getGroundObjectsOnTile. Leaving the occupation set is
        // what made a lifted vehicle undamageable: Warhead.detonate enumerates
        // victims with the RAW set (map.getObjectsOnTile), so a unit in no cell
        // is invisible to every warhead in the game.
        this.destination = this.findPullDestination(game, lifter, gameObject);
    }

    /**
     * Where the pull ends. Retail does NOT fly the victim onto the Magnetron:
     * ImbueLocomotor 0x710000 calls `victim->SetDestination(magnetron, true)`,
     * FootClass::AssignDestination 0x4D94B0 hands the Magnetron coordinate to
     * ILocomotion::Move_To, and JumpjetLocomotionClass::MoveTo 0x54B1C0 then
     * REPLACES it with `MapClass::NearByLocation(cell, SpeedType::Hover,
     * MovementZone::Fly, 1x1, closeTo = CellStruct::Empty)` 0x56DC20 - a spiral
     * from ring 0 outward that keeps only cells passing MapClass::CanPlaceAt
     * 0x56E7C0 -> CellClass::IsClearToMove 0x4834A0, which is called with
     * ignoreInfantry = ignoreVehicles = false and refuses any cell whose
     * OccupationFlags are set. Ring 0 is the Magnetron own cell and the
     * Magnetron occupies it - by UnitClass::MarkAllOccupationBits 0x7441B0,
     * which sets the bit under the unit's coordinate with no height or layer
     * test, so an airborne Magnetron standing on its own cell excludes it
     * exactly as a grounded one would (candidates are checked against the RAW
     * occupation, map.getObjectsOnTile, not the ground-only view) - so the
     * destination is always a FREE cell beside the lifter. When no ring up to
     * MAX_DESTINATION_RINGS has one, MapClass::NearByLocation writes
     * CellStruct::Empty and JumpjetLocomotionClass::MoveTo never assigns a
     * locomotor Destination on that answer - there is no fallback to the
     * search's own centre (the Magnetron), so this returns undefined instead.
     * Deviation: retail picks `candidates[frame % count]` within the first
     * successful ring; this takes the first the finder yields, which is
     * deterministic without reproducing retail frame counter.
     * ceiling: the candidate filter reads the RAW per-tile set
     * (map.getObjectsOnTile), the same one AC-4 relies on to keep an
     * airborne Magnetron's own cell excluded - so any OTHER airborne techno
     * caught mid-flight over a candidate also blocks it. Unconfirmed against
     * the decompile for an AircraftClass in flight specifically (only
     * UnitClass::MarkAllOccupationBits was read); recorded here as the
     * consequence of reusing AC-4's occupancy view rather than a
     * ground-only one.
     */
    private findPullDestination(game: any, lifter: any, victim: any): Vector2 | undefined {
        const tile = lifter?.tile;
        if (!tile) {
            return undefined;
        }
        const map = game.map;
        const terrain = map.terrain;
        const finder = new RadialTileFinder(map.tiles, map.mapBounds, tile, { width: 1, height: 1 }, 0, MAX_DESTINATION_RINGS, (candidate: any) => !map
            .getObjectsOnTile(candidate)
            .some((obj: any) => obj !== victim && obj.isTechno()) &&
            terrain.getPassableSpeed(candidate, SpeedType.Hover, false, false) > 0);
        const found = finder.getNextTile();
        if (!found) {
            return undefined;
        }
        const half = Coords.LEPTONS_PER_TILE / 2;
        return new Vector2(found.rx * Coords.LEPTONS_PER_TILE + half, found.ry * Coords.LEPTONS_PER_TILE + half);
    }

    disablesAttack(): boolean {
        return this.disabledAttack;
    }

    isActive(): boolean {
        return this.active;
    }

    /**
     * The victim's LocomotorSource (+0x2B0) is set: a Magnetron holds it in its beam.
     * ReleaseLocomotor 0x70FEE0 clears the field at the release, while the victim still falls,
     * so a falling victim is not lifted. The team join test 0x6EA610 reads it (SPEC-TEAM-63).
     */
    isLifted(): boolean {
        return this.active && !this.falling;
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

    /**
     * Is `obj` the Magnetron currently holding this victim - still airborne
     * and not yet falling? Unlike getLifter(), this does not depend on the
     * weapon having drawn a beam (IsMagBeam): it is "am I still this firer's
     * legal target", the question WeaponTargeting asks, not "should a beam be
     * rendered".
     */
    isHeldBy(obj: any): boolean {
        return this.active && !this.falling && this.lifter === obj;
    }

    /** Break the link and start the fall. */
    letGo(): void {
        if (!this.active) {
            return;
        }
        // Retarget is a cancel: ReleaseLocomotor while the victim is still
        // airborne. AirportBound aircraft crash; everything else falls.
        if (this.victim && this.shouldCrashOnCancel(this.victim)) {
            this.crashOnCancel(this.victim);
            return;
        }
        this.startFalling();
    }

    /**
     * TechnoClass::ReleaseLocomotor 0x70FEE0 clears LocomotorTarget on both
     * sides - the lifter's +0x2AC and the victim's +0x2B0 - at the release
     * itself, while the victim is still airborne, not once it lands. reset()
     * (called from land()) clears the same field, but that is too late for a
     * victim that is merely falling.
     */
    private startFalling(): void {
        this.falling = true;
        if (this.lifter?.magnetronVictim === this.victim) {
            this.lifter.magnetronVictim = undefined;
        }
    }

    /**
     * The hold IS the attack, so it ends when the attack does. Retail funnels
     * every release through ReleaseLocomotor 0x70FEE0, and its callers are the
     * ends of an attack: UnitClass::EnterIdleMode 0x7389BF (the Stop order, and
     * any mission that runs out), FootClass::AssignDestination 0x4D9509 (a move
     * order), BulletClass::Detonate 0x4695FD (a beam fired at somebody else) and
     * TechnoClass::PointerExpired 0x707B70 (either side leaves the field).
     * All of those show up here as "the Magnetron is no longer attacking THIS
     * victim", because AttackTask.onEnd clears attackTrait.currentTarget.
     * Arrival is the remaining trigger and lives in drag().
     */
    private shouldLetGo(gameObject: any): boolean {
        const lifter = this.lifter;
        if (!lifter || lifter.isDestroyed || !lifter.isSpawned) {
            return true;
        }
        return lifter.attackTrait?.currentTarget?.obj !== gameObject;
    }

    [NotifyTick.onTick](gameObject: any): void {
        if (!this.active) {
            return;
        }
        if (!this.falling) {
            if (this.shouldLetGo(gameObject)) {
                if (this.shouldCrashOnCancel(gameObject)) {
                    this.crashOnCancel(gameObject);
                    return;
                }
                this.startFalling();
            }
            else {
                this.climb(gameObject);
                if (this.drag(gameObject)) {
                    // Arrived at the drop cell: retail drops it here AND ends
                    // the attack. The Cruising handler 0x54BFF0 releases with
                    // the target flag set - `mov ecx,[eax+2B0h]; push 1; call
                    // 0x70FEE0` at 0x54C1CB - and that flag is what makes
                    // ReleaseLocomotor finish on `this->SetTarget(NULL)`. Every
                    // release site passes 1 except BulletClass::Detonate
                    // 0x4695FD (`push 0`), which is the Magnetron acquiring a
                    // NEW victim and keeping the target it just took, so letGo()
                    // stays a plain release. Without the flag the standing order
                    // survives the drop, the victim is inside [MagneticBeam]
                    // MinimumRange=3, and the Magnetron reverses out and lifts
                    // it again - a lift/drop/lift chain that walks both units
                    // across the map. Retail ends the engagement instead:
                    // [TELE] CanPassiveAquire=no keeps the idle Magnetron from
                    // picking the same tank back up (TechnoClass::
                    // CanPassiveAcquireTargets 0x7091D0 reads
                    // TechnoTypeClass+0xD99), so the player has to re-order it.
                    this.lifter.attackTrait.dropTarget(this.lifter, gameObject);
                    this.startFalling();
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
        const to = this.destination;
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
            // Airborne but still in a cell (see refresh), so the drag carries
            // the occupation across with it exactly as MoveTrait does on a tile
            // change - otherwise the victim would leave a permanently blocked
            // cell behind and be missing from the one it is actually over.
            const occupation = this.game.map.tileOccupation;
            occupation.unoccupyTileRange(oldTile, gameObject);
            occupation.occupyTileRange(gameObject.tile, gameObject);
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
            const next = current - Coords.worldToTileHeight(this.crashRate);
            const tile = gameObject.tile;
            const bridge = tile?.onBridgeLandType !== undefined
                ? deckBridgeOnTile(this.game.map.tileOccupation, tile)
                : undefined;
            if (bridge && current >= bridge.tileElevation && next < bridge.tileElevation) {
                this.land(gameObject, bridge);
                return;
            }
            gameObject.position.tileElevation = Math.max(0, next);
            this.crashRate += CRASH_ACCELERATION;
            return;
        }
        this.land(gameObject);
    }

    /**
     * The victim comes down. Two separate questions, as in retail's Crashing
     * handler (JumpjetLocomotionClass 0x54CA90):
     *
     * What the faller DOES is FallingDamageMultiplier x its strength (current
     * or type, per CurrentStrengthDamage - "the damage a dropped unit does will
     * be based off of its current strength"), spent on the landing layer
     * through Crush and C4 (0x746100, 0x41BC30); on clear ground it takes
     * nothing back (SPEC-MAG-21).
     *
     * What the faller TAKES is decided by the cell alone, never by a warhead:
     * a Unit or Building already in the cell kills it outright with no
     * passability question asked (SPEC-MAG-50, 52); otherwise IsCellOccupied
     * (UnitClass 0x73F0A0) asks GroundType[LandType].Cost[SpeedType] == 0 with
     * the faller's OWN SpeedType - an aircraft is asked with Wheel instead of
     * Winged - and a blocked cell over water sinks it (IsSinking, SPEC-MAG-48)
     * while a blocked cell on land removes it after the crush and C4 bullets
     * (UnInit, SPEC-MAG-49). A clear cell leaves it grounded and unharmed.
     * Both deaths are credited to the manipulating Magnetron, so the removal
     * goes through Game.destroyObject with the lifter as the killer rather
     * than through Warhead.inflictDamage on the faller, whose Verses could
     * zero it.
     */
    private land(gameObject: any, bridge?: { tileElevation: number }): void {
        const game = this.game;
        const lifter = this.lifter;
        this.reset(gameObject);
        placeOnBridgeLevel(game.map, gameObject, gameObject.tile, bridge);
        // The cell was never given up (see refresh), so there is nothing to
        // reclaim here - only the zone goes back to the ground.
        game.map.technosByTile.updateObject(gameObject);
        if (gameObject.isDestroyed) {
            return;
        }
        // Decided BEFORE the crush: the crush may destroy the vehicle under
        // the faller and empty the cell, and retail asks the question first.
        const doomed = !this.canRestOn(game, gameObject);
        // Retail's landing bullets are owned by TechnoClass::BeingManipulatedBy,
        // so the Magnetron is credited with whatever the drop kills.
        const source: any = lifter && !lifter.isDestroyed
            ? { player: lifter.owner, weapon: lifter.primaryWeapon, obj: lifter }
            : undefined;
        this.crush(game, gameObject, lifter, source);
        if (doomed && !gameObject.isDestroyed) {
            game.destroyObject(gameObject, source);
        }
    }

    /**
     * The cell test of the Crashing handler 0x54CA90: a Unit or Building in
     * the cell blocks unconditionally, then IsCellOccupied 0x73F0A0 asks the
     * land's Cost for the faller's own SpeedType, with Wheel standing in for
     * an aircraft. Retail reads the ground list even on a deck crossing,
     * then checks the landing layer for vehicles (0x54CC96, 0x73F0A0).
     */
    private canRestOn(game: any, gameObject: any): boolean {
        const speedType = gameObject.isAircraft() ? SpeedType.Wheel : gameObject.rules.speedType;
        if (speedType === undefined) {
            // Unreachable for anything liftable - TechnoRules always defaults
            // SpeedType - so a hit here is a real gap, not a quiet pass.
            console.error('[MagnetizedTrait] faller has no SpeedType, sparing it', gameObject.name ?? gameObject.rules?.name);
            return true;
        }
        const tile = gameObject.tile;
        const passable = game.map.terrain.getPassableSpeed(tile, speedType, gameObject.isInfantry(), gameObject.onBridge) > 0;
        const occupied = game.map.getGroundObjectsOnTile(tile).some((obj: any) => obj !== gameObject &&
            !obj.isDestroyed && obj.isTechno() && (!obj.onBridge || gameObject.onBridge) &&
            (obj.isBuilding() || obj.isVehicle()));
        return passable && !occupied;
    }

    /** The damage the faller does to whatever it comes down on. */
    private crush(game: any, gameObject: any, lifter: any, source: any): void {
        const combatDamage = game.rules.combatDamage;
        const basis = combatDamage.currentStrengthDamage
            ? gameObject.healthTrait.getHitPoints()
            : gameObject.rules.strength;
        // Math::RoundToInt 0x7C5F00 is the CRT _ftol with a truncating control
        // word, so retail truncates toward zero rather than rounding.
        const damage = Math.trunc(combatDamage.fallingDamageMultiplier * basis);
        if (damage <= 0) {
            return;
        }
        let crush: Warhead | undefined;
        let c4: Warhead | undefined;
        for (const crushed of game.map.getGroundObjectsOnTile(gameObject.tile)) {
            // Not the faller. The Magnetron is excluded as a belt-and-braces
            // guard only: the pull now ends on a FREE cell beside it
            // (findPullDestination), so a drop can no longer land on the lifter
            // at all - and retail landing bullets are the Magnetron own, so it
            // is the firer rather than a bystander in any case.
            if (crushed === gameObject || crushed === lifter ||
                crushed.isDestroyed || !crushed.healthTrait) {
                continue;
            }
            // A bridge takes damage only from the bridge roll of a blast
            // (SPEC-BRDG-34), and a landing on a clear cell makes no blast.
            if (crushed.isOverlay() && crushed.isBridge()) {
                continue;
            }
            if (!!crushed.onBridge !== gameObject.onBridge) {
                continue;
            }
            const building = crushed.isBuilding();
            // ceiling: keep a single Crush for vehicles under aircraft until
            // a retail oracle scene measures the two radius-zero blasts.
            const first = building && gameObject.isAircraft()
                ? (c4 ??= this.landingWarhead(game, 'c4Warhead'))
                : (crush ??= this.landingWarhead(game, 'crushWarhead'));
            first?.inflictDamage(damage, crushed, source, game, true);
            if (building && !crushed.isDestroyed) {
                c4 ??= this.landingWarhead(game, 'c4Warhead');
                c4?.inflictDamage(damage, crushed, source, game, true);
            }
        }
    }

    private landingWarhead(game: any, key: 'crushWarhead' | 'c4Warhead'): Warhead | undefined {
        const name = game.rules.combatDamage[key];
        if (!name) {
            console.error(`[MagnetizedTrait] [CombatDamage] ${key} is unset`);
            return undefined;
        }
        try {
            const rules = game.rules.getWarhead(name);
            if (rules) return new Warhead(rules);
            console.error(`[MagnetizedTrait] ${key} "${name}" resolved to no rules`);
        }
        catch (e) {
            console.error(`[MagnetizedTrait] Invalid ${key} "${name}"`, e);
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
        this.destination = undefined;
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
        this.victim = undefined;
    }

    /**
     * Named rule, not a unit list. ReleaseLocomotor 0x70FEE0 sets IsCrashing
     * on any airborne victim; FlyLocomotion then wrecks AirportBound types
     * (they have no pad to return to) and lands the rest. The wiki's other
     * "aircraft" (NightHawk, Siege Chopper, Kirov, Disc) are VehicleTypes
     * with a jumpjet locomotor — they already take the ordinary land path.
     * Arrival does not come through here — that is MagnetizedTrait.land.
     */
    private shouldCrashOnCancel(gameObject: any): boolean {
        return typeof gameObject.isAircraft === 'function'
            && gameObject.isAircraft()
            && !!gameObject.rules?.airportBound
            && typeof gameObject.crashableTrait?.crash === 'function';
    }

    private crashOnCancel(gameObject: any): void {
        const lifter = this.lifter;
        const source = lifter && !lifter.isDestroyed
            ? { player: lifter.owner, weapon: this.beamWeapon ?? lifter.primaryWeapon, obj: lifter }
            : undefined;
        this.reset(gameObject);
        gameObject.crashableTrait.crash(source);
    }

    /**
     * SPEC-NET-HASHCOV-6, in debugGetState key order. The beam weapon goes in as its name, the
     * destination as present, then dbl x, y. Skipped: game (a reference to the world).
     */
    getHash(): number {
        const out = [
            this.active ? 1 : 0,
            this.falling ? 1 : 0,
            this.lifter?.id ?? -1,
            this.disabledMove ? 1 : 0,
            this.disabledAttack ? 1 : 0,
        ];
        pushHashDouble(out, this.crashRate);
        pushHashString(out, this.beamWeapon?.name);
        out.push(this.destination ? 1 : 0);
        if (this.destination) {
            pushHashDouble(out, this.destination.x);
            pushHashDouble(out, this.destination.y);
        }
        out.push(this.victim?.id ?? -1);
        return fnv32a(out);
    }
    debugGetState(): {
        active: boolean;
        falling: boolean;
        lifter: number;
        disabledMove: boolean;
        disabledAttack: boolean;
        crashRate: number;
        beamWeapon: string | null;
        destination: boolean;
        destinationX: number | null;
        destinationY: number | null;
        victim: number;
    } {
        return {
            active: this.active,
            falling: this.falling,
            lifter: this.lifter?.id ?? -1,
            disabledMove: this.disabledMove,
            disabledAttack: this.disabledAttack,
            crashRate: this.crashRate,
            beamWeapon: this.beamWeapon?.name ?? null,
            destination: !!this.destination,
            destinationX: this.destination?.x ?? null,
            destinationY: this.destination?.y ?? null,
            victim: this.victim?.id ?? -1,
        };
    }

    dispose(): void {
        this.game = undefined;
        this.lifter = undefined;
        this.victim = undefined;
    }
}
