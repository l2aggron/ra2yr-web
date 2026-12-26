import { DeathType } from '../common/DeathType';
import { ZoneType } from '../unit/ZoneType';
import { LandType } from '../../type/LandType';
import { ROCKING_TICKS } from '../Vehicle';
import { NotifyAttack } from './interface/NotifyAttack';
import { NotifyDestroy } from './interface/NotifyDestroy';
import { NotifyHeal } from './interface/NotifyHeal';
import { NotifyDamage } from './interface/NotifyDamage';
import { NotifyTeleport } from './interface/NotifyTeleport';
import { NotifySell } from './interface/NotifySell';
import { NotifyTick } from './interface/NotifyTick';
import { WaitTicksTask } from '../task/system/WaitTicksTask';
import { RadialTileFinder } from '../../map/tileFinder/RadialTileFinder';
import { AttackTask } from '../task/AttackTask';
import { fnv32a, pushHashString } from '@/util/math';
const getRockingTicks = (): number => ROCKING_TICKS + 2;
// Retail's ParasiteClass::Update (gamemd.exe 0x629FD0) rocks the victim on every
// damage tick with TechnoClass::Rock(source, 1.5f, false), the source sitting two
// leptons off the hull, to one randomly chosen side of the victim's facing.
const PARASITE_ROCK_MAGNITUDE = 1.5;
const PARASITE_ROCK_DISTANCE = 2;
// Retail's squid takes UpdateSquid (0x6297F0), which plays the SQDG grapple anim
// and never calls Rock. The port has no per-host grapple anim and shakes the host
// instead, so its rock saturates (0x70B280 caps the tilt speed at 0.05 rad/frame)
// regardless of how heavy the host is.
const ORGANIC_PARASITE_ROCK_MAGNITUDE = Infinity;
// ParasiteClass::ExitUnit 0x62A4A0 falls back on TechnoClass::NearbyLocation
// 0x703590, which calls MapClass::NearByLocation 0x56DC20: at most 0x20 rings.
const MAX_EXIT_RINGS = 32;
// Retail AdjacentCell (YRpp Unsorted.h, 0x89F688): {X, Y} cell offsets by
// FacingType, N = 0 clockwise. The array sits in .data past the file's raw
// bytes (zero on disk); the static initializer 0x49F2F0 fills it:
//   0 N (0,-1)  1 NE (1,-1)  2 E (1,0)  3 SE (1,1)
//   4 S (0,1)   5 SW (-1,1)  6 W (-1,0) 7 NW (-1,-1)
export const ADJACENT_CELL: ReadonlyArray<readonly [number, number]> = [
    [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1],
];
// Retail's DirStruct octant: ((raw >> 12) + 1 >> 1) & 7, the raw 16-bit facing
// rounded to the nearest of eight.
const retailOctant = (raw: number): number => (((raw >>> 12) + 1) >>> 1) & 7;
// The cell a Naval parasite tries first. ExitUnit 0x62A4A0 (disasm
// 0x62A4C6-0x62A555) reads the victim's primary facing (+0x388), turns it by
// +0x3FFF when its octant is 0..2 and by -0x3FFF otherwise, and adds AdjacentCell
// of the turned octant to the victim's cell. Octant map: 0->2 1->3 2->4 3->1
// 4->2 5->3 6->4 7->5.
// The port's Vehicle.direction is degrees counter-clockwise from map north
// (FacingUtil.toMapCoords: 0 -> (0,-1), 90 -> (-1,0), 180 -> (0,1),
// 270 -> (1,0)); retail's raw facing runs clockwise from the same north, so
// raw = (360 - direction) * 0x10000 / 360. By port direction:
//   0 -> (1,0)   45 -> (-1,1)   90 -> (0,1)   135 -> (1,1)
//   180 -> (1,0) 225 -> (1,-1)  270 -> (0,1)  315 -> (1,1)
const retailRawFacing = (direction: number): number => {
    const degrees = (((360 - direction) % 360) + 360) % 360;
    return Math.round((degrees * 0x10000) / 360) & 0xffff;
};
export function navalExitOffset(direction: number): readonly [number, number] {
    const raw = retailRawFacing(direction);
    const turned = (retailOctant(raw) <= 2 ? raw + 0x3fff : raw - 0x3fff) & 0xffff;
    return ADJACENT_CELL[retailOctant(turned)];
}
// The sale's fallback cell. 0x62AC30 (gamemd.exe.c:460331-460333) reads the same
// primary facing (+0x388) and takes AdjacentCell of its octant, with no turn.
// By port direction: 0 -> (0,-1), 90 -> (-1,0), 180 -> (0,1), 270 -> (1,0).
export function facingNeighbourOffset(direction: number): readonly [number, number] {
    return ADJACENT_CELL[retailOctant(retailRawFacing(direction))];
}
const EXIT_REFUSED_LAND: ReadonlyArray<LandType> = [LandType.Water, LandType.Rock, LandType.Beach];
export class ParasiteableTrait implements NotifyTick, NotifyHeal, NotifyDamage, NotifyAttack, NotifyDestroy, NotifyTeleport, NotifySell {
    private gameObject: any;
    private beingBoarded: boolean = false;
    private parasite?: any;
    private parasiteWeapon?: any;
    private damageTickCooldown: number = 0;
    constructor(gameObject: any) {
        this.gameObject = gameObject;
    }
    // Retail refuses a second parasite on the victim: ParasiteClass::CanInfect
    // (gamemd.exe 0x62A8E0) fails while the victim's ParasiteEatingMe is set
    // (gamemd.exe.c:460129), and TryInfect 0x62A980 then puts the incoming drone back
    // (gamemd.exe.c:460206-233); the incumbent is untouched. A false return tells the
    // projectile to take that return path.
    infest(parasite: any, weapon: any): boolean {
        if (this.parasite && !this.parasite.isDestroyed) {
            return false;
        }
        this.beingBoarded = false;
        this.parasite = parasite;
        this.parasiteWeapon = weapon;
        this.damageTickCooldown = parasite.rules.organic ? getRockingTicks() : 0;
        if (weapon.warhead.rules.paralyzes) {
            this.gameObject.moveTrait.setDisabled(true);
        }
        return true;
    }
    isInfested(): boolean {
        return (!(!this.parasite || this.parasite.isDestroyed)) || this.beingBoarded;
    }
    isParalyzed(): boolean {
        return !!this.parasiteWeapon?.warhead.rules.paralyzes;
    }
    uninfest(): void {
        if (this.parasite) {
            if (this.parasiteWeapon.warhead.rules.paralyzes &&
                !this.gameObject.robotControlTrait?.isOffline()) {
                this.gameObject.moveTrait.setDisabled(false);
            }
            this.parasite = undefined;
            this.parasiteWeapon = undefined;
        }
    }
    getParasite(): any {
        return this.parasite;
    }
    [NotifyTick.onTick](target: any, gameState: any): void {
        if (!this.parasite)
            return;
        if (this.parasite.isDestroyed) {
            this.uninfest();
            return;
        }
        if (this.damageTickCooldown > 0) {
            this.damageTickCooldown--;
            return;
        }
        const weapon = this.parasiteWeapon;
        this.damageTickCooldown = this.parasite.rules.organic
            ? getRockingTicks()
            // The raw Weapon.ROF, no house term and no draw, and the next hit comes
            // exactly ROF frames later (asm:958099-958117). This tick is the first.
            : Math.max(0, Math.trunc(weapon.rules.rof) - 1);
        let damage = weapon.rules.damage;
        if (this.parasite.veteranTrait) {
            damage *= this.parasite.veteranTrait.getVeteranDamageMultiplier();
        }
        let computedDamage = weapon.warhead.computeDamage(damage, target, gameState);
        if (this.canBeCulled(target, this.parasite, weapon, gameState)) {
            computedDamage = target.healthTrait.getHitPoints();
        }
        weapon.warhead.inflictDamage(computedDamage, target, {
            player: this.parasite.owner,
            obj: this.parasite,
            weapon: weapon,
        }, gameState);
        if (target.isCrashing) {
            this.parasiteWeapon.expireCooldown();
            this.evictOrDestroyParasite(target, gameState);
        }
        else if (!target.isDestroyed &&
            target.isVehicle() &&
            target.zone !== ZoneType.Air &&
            weapon.warhead.rules.rocker) {
            target.applyRocking(90 * (gameState.generateRandom() >= 0.5 ? 1 : -1), this.parasite.rules.organic
                ? ORGANIC_PARASITE_ROCK_MAGNITUDE
                : PARASITE_ROCK_MAGNITUDE, PARASITE_ROCK_DISTANCE);
        }
    }
    private canBeCulled(target: any, parasite: any, weapon: any, gameState: any): boolean {
        if (!weapon.warhead.rules.culling)
            return false;
        const audioVisual = gameState.rules.audioVisual;
        const threshold = parasite.veteranTrait?.isElite()
            ? audioVisual.conditionYellow
            : audioVisual.conditionRed;
        return target.healthTrait.health <= 100 * threshold;
    }
    [NotifyHeal.onHeal](target: any, gameState: any, amount: number, healer: any): void {
        if (!this.parasite ||
            this.parasite.isDestroyed ||
            healer === target ||
            (target.isAircraft() && healer?.rules.unitReload)) {
            return;
        }
        this.exitSuppressed(target, gameState);
    }
    // Retail's armed ParasiteClass::ExitUnit (gamemd.exe 0x62A4A0), reached by
    // FootClass::ReceiveDamage 0x4D7330:30-36 on negative damage and by the depot's
    // RadioCommand 0x1C (0x6F4AB0:89-100), both arming the SuppressionTimer first.
    // It forks on the parasite type's Naval flag (:30-31,39), not on Organic: a
    // Naval parasite is placed and stunned (:66-70, :148-153), any other one is
    // killed by UnInit (:40-53).
    // ceiling: retail writes 50 into the SuppressionTimer before this exit (repair
    // 0x4D740E and 0x6F4DA6, grinder 0x73A18D); the port does not. No stock effect:
    // the Naval branch never reads it, and a placed Squid is stunned 3 x 99 = 297
    // frames, past the 50. Upgrade path: arm the timer here if a mod shows a gap.
    private exitSuppressed(host: any, gameState: any): void {
        if (this.parasite.rules.naval) {
            const parasite = this.parasite;
            const weapon = this.parasiteWeapon;
            this.evictOrDestroyParasite(host, gameState);
            if (!parasite.isDestroyed) {
                this.stunParasite(parasite, weapon, gameState);
            }
        }
        else {
            this.killUncredited(gameState);
        }
    }
    // Retail's ExitUnit sets Health = 0 and calls ObjectClass::UnInit (vt+0xF8,
    // 0x62A4A0:40-53): no ReceiveDamage, no RegisterDestruction, no attacker, so no
    // kill credit, no DieSound and no death weapon. `destroyedByUnInit` is the
    // marker that keeps the DieSound silent, and the death weapon is disarmed
    // before the destroy (see TransportTrait.destroyPassengersUncredited).
    // ceiling: the destroy still counts the drone as a loss for its owner; retail's
    // UnInit without RegisterDestruction probably does not (inferred, not read).
    private killUncredited(gameState: any): void {
        this.parasite.deathType = DeathType.None;
        this.parasite.limboData.destroyedByUnInit = true;
        if (this.parasite.armedTrait) {
            this.parasite.armedTrait.deathWeapon = undefined;
        }
        gameState.destroyObject(this.parasite, undefined, true);
        this.uninfest();
    }
    // Retail's Grinder (UnitClass 0x739EC0, the consume-on-entry branch for a unit
    // on mission Eaten) credits the parasite's TechnoClass::GetRefund (vt+0x2BC)
    // to the grinder's owner (gamemd.exe.c:680311-315,
    // UnitClass_sub739EC0_frees_MC_0x739EC0.c:110-112), then arms the
    // SuppressionTimer to 50 and calls ParasiteClass::ExitUnit 0x62A4A0
    // (gamemd.exe.c:680316-320), before the vehicle's own UnInit (gamemd.exe.c:680336).
    // ceiling: computeRefundValue returns the flat Soylent; retail's
    // TechnoTypeClass::GetRefund 0x711F60 scales it by the house cost multiplier
    // (SPEC-DRON-21, D6 — every Soylent unit, not only the drone).
    onConsumed(host: any, payee: any, gameState: any): void {
        if (!this.parasite || this.parasite.isDestroyed)
            return;
        payee.credits += gameState.sellTrait.computeRefundValue(this.parasite);
        this.exitSuppressed(host, gameState);
    }
    // Retail's unit sale (0x4D9F70, gamemd.exe.c:181371-392) never reads the parasite: the
    // host's UnInit reaches FootClass::PointerExpired 0x4D9960, which calls the
    // parasite's PointerExpired 0x62A260 (ParasiteClass vtable 0x7EF890, slot
    // +0x28). With the SuppressionTimer running and the drone not Iron-Curtained
    // the drone is UnInit'd silently (gamemd.exe.c:459880-885); otherwise it is placed and
    // its orders cleared, with no ParalysisTimer (gamemd.exe.c:459839-874). The
    // placement is 0x62AC30, not ExitUnit (placeOnSale). A sale after onConsumed
    // finds no parasite and does nothing.
    [NotifySell.onSell](target: any, gameState: any): void {
        if (!this.parasite || this.parasite.isDestroyed)
            return;
        if (!this.parasite.invulnerableTrait.isActive() && this.isSuppressionWindowOpen(gameState)) {
            this.killUncredited(gameState);
        }
        else {
            this.parasiteWeapon.expireCooldown();
            this.placeOnSale(target, gameState);
        }
    }
    // Retail's sale placement, 0x62AC30 (gamemd.exe.c:460285-460436). It has no
    // IsClearToMove test and no ring search. Where 0x62AB40 passes on the victim's
    // cell, the drone takes the victim's own coordinates and bridge level
    // (:460408-460431). Otherwise it takes the neighbour in the victim's facing
    // octant (:460331-460333), and is destroyed only when it is non-naval, that
    // neighbour is Water, Rock or Beach, and the victim's cell has no bridge
    // (:460334-460350; the land type is the neighbour's, the bridge test the
    // victim's cell). 0x62A260 then Unlimbos with IKnowWhatImDoing raised
    // (:459825-459832), so occupancy does not refuse; a failed Unlimbo would UnInit.
    // On the neighbour, the drone goes on its bridge when the victim is on a bridge
    // or the neighbour's ground lies below the victim's cell (:460367-460392).
    private placeOnSale(host: any, gameState: any): void {
        const map = gameState.map;
        if (this.canExistOnHostCell(host, gameState)) {
            this.placeParasite(host, host.tile, host.onBridge, gameState);
            return;
        }
        const [dx, dy] = facingNeighbourOffset(host.direction ?? 0);
        const tile = map.tiles.getByMapCoords(host.tile.rx + dx, host.tile.ry + dy);
        // Retail's GetNeighbourContent never fails; off the map the port has no
        // tile, and the drone is destroyed as retail's invalid coordinate would be.
        if (!tile ||
            (!this.parasite.rules.naval &&
                EXIT_REFUSED_LAND.includes(tile.landType) &&
                !map.tileOccupation.getBridgeOnTile(host.tile))) {
            this.killUncredited(gameState);
            return;
        }
        const onBridge = !!map.tileOccupation.getBridgeOnTile(tile) &&
            (!!host.onBridge || tile.z < host.tile.z);
        this.placeParasite(host, tile, onBridge, gameState);
    }
    // Retail's FootClass::ReceiveDamage 0x4D7330:19-29 arms the parasite's
    // SuppressionTimer when the attacker is not that parasite (no attacker
    // qualifies) and the damage exceeds the parasite type's SuppressionThreshold
    // (+0xD6C): Start = the current frame, TimeLeft = 2 * damage - threshold.
    // Each such hit overwrites the timer, a shorter one included; a hit at or
    // below the threshold leaves it as it was.
    // A sonic hit arms nothing: its branch (0x4D735F, 0x4D7330:15-18) runs
    // ExitUnit first, ExitUnit clears the victim's ParasiteEatingMe (+0x694,
    // 0x62A4A0:49 and :186) on every path, and the arming test re-reads that
    // null pointer (0x4D7330:19-20). Warhead.inflictDamage runs this hook before
    // [NotifyAttack.onAttack], which must see the timer as it stood.
    // ceiling: `damage` is the post-armour amount, and the hook runs only when
    // the host's hit points change (HealthTrait.inflictDamage). Retail reads the
    // damage before the armour multipliers and so also arms on an Iron-Curtained
    // host; that reading is an inference (0x701900:58-64; 0x5F5390 not read).
    // Upgrade path: pass the warhead's base damage from Warhead.detonate to this
    // hook, and call the hook for a host whose hit points do not change.
    [NotifyDamage.onDamage](target: any, gameState: any, damage: number, attacker: any): void {
        const parasite = this.parasite;
        if (!parasite || parasite.isDestroyed || attacker?.obj === parasite ||
            attacker?.weapon?.warhead.rules.sonic)
            return;
        const threshold = parasite.rules.suppressionThreshold;
        if (damage > threshold) {
            parasite.suppressionTimer = { startTick: gameState.currentTick, timeLeft: 2 * damage - threshold };
        }
    }
    [NotifyAttack.onAttack](target: any, attacker: any, gameState: any): void {
        if (!this.parasite ||
            this.parasite.isDestroyed ||
            !attacker?.weapon?.warhead.rules.sonic) {
            return;
        }
        // Retail's sonic branch (FootClass::ReceiveDamage 0x4D735F) calls ExitUnit
        // with the SuppressionTimer as it stands (this hit arms nothing, see onDamage), and then
        // clears the attacker's target whatever the exit did (0x4D7330:14-17).
        const parasite = this.parasite;
        const weapon = this.parasiteWeapon;
        if (!parasite.rules.naval && this.isSuppressionWindowOpen(gameState)) {
            this.killUncredited(gameState);
        }
        else {
            this.evictOrDestroyParasite(target, gameState);
        }
        if (!parasite.isDestroyed) {
            this.stunParasite(parasite, weapon, gameState);
            const warhead = attacker.weapon.warhead;
            if (warhead.canDamage(parasite, parasite.tile, parasite.zone)) {
                const damage = warhead.computeDamage(attacker.weapon.rules.damage, parasite, gameState);
                warhead.inflictDamage(damage, parasite, attacker, gameState);
            }
        }
        const currentTask = attacker.obj?.unitOrderTrait.getCurrentTask();
        if (currentTask instanceof AttackTask &&
            currentTask.getWeapon().warhead.rules.sonic) {
            currentTask.cancel();
        }
    }
    [NotifyDestroy.onDestroy](target: any, gameState: any, destroyer: any, forced: boolean): void {
        if (!this.parasite || this.parasite.isDestroyed)
            return;
        if (forced ||
            (!this.parasite.invulnerableTrait.isActive() &&
                this.shouldSupressParasite(gameState, this.parasite, destroyer))) {
            this.parasite.deathType = DeathType.None;
            gameState.destroyObject(this.parasite, destroyer, forced);
            this.uninfest();
        }
        else {
            this.parasiteWeapon.expireCooldown();
            this.evictOrDestroyParasite(target, gameState);
        }
    }
    private shouldSupressParasite(gameState: any, parasite: any, destroyer: any): boolean {
        return destroyer?.obj !== parasite || this.isSuppressionWindowOpen(gameState);
    }
    // Retail's running SuppressionTimer (ExitUnit 0x62A4A0:56-57): open while
    // CurrentFrame - Start < TimeLeft.
    private isSuppressionWindowOpen(gameState: any): boolean {
        const timer = this.parasite.suppressionTimer;
        return !!timer && gameState.currentTick - timer.startTick < timer.timeLeft;
    }
    // Retail's TeleportLocomotionClass::Process 0x7192F0 calls a plain ExitUnit
    // (0x7195CF, gamemd.exe.c:653029-653031) with the victim still on its cell and
    // the SuppressionTimer as it stands. That call sits in the branch Process
    // takes while the unit's byte +0x27C is clear (`else if (v3 <= 0)`,
    // gamemd.exe.c:652933): a teleport the unit makes itself, the Chrono Miner's.
    // A Chronosphere warp sets +0x27C (SuperClass::Launch 0x6CC390,
    // out/SuperClass_Launch_0x6CC390.c:569). Process then takes the other branch
    // (gamemd.exe.c:652921) and runs the warp states 1..7
    // (gamemd.exe.c:653081-653205), which hold no ExitUnit call, and neither does
    // their placement helper 0x718260 (gamemd.exe.c:652132-652362). So a
    // Chronosphere warp does not run this exit: a Terror Drone stays in its host
    // and arrives with it. A Naval parasite has left the host before the warp,
    // at the launch (onChronoWarpLaunch).
    // ceiling: preserveMovement stands in for retail's +0x27C byte. It is true
    // from the unit's own teleport (TeleportMoveToRefineryTask, MoveTask) and
    // false from ChronoSphereEffect. Upgrade path: an argument that names the
    // cause of the teleport, when a caller needs a third combination.
    [NotifyTeleport.onBeforeTeleport](target: any, gameState: any, fromTile: any, preserveMovement: boolean): void {
        if (!fromTile || !preserveMovement || !this.parasite || this.parasite.isDestroyed)
            return;
        if (!this.parasite.rules.naval && this.isSuppressionWindowOpen(gameState)) {
            this.killUncredited(gameState);
            return;
        }
        this.parasiteWeapon.expireCooldown();
        const parasite = this.parasite;
        const weapon = this.parasiteWeapon;
        this.evictOrDestroyParasite(target, gameState);
        if (!parasite.isDestroyed) {
            this.stunParasite(parasite, weapon, gameState);
        }
    }
    // Retail's ChronoWarp arm of SuperClass::Launch 0x6CC390
    // (out/SuperClass_Launch_0x6CC390.c:393-400, the call at 0x6CC7B7). For each
    // Foot object of the source area that is not in the air, and whose parasite's
    // type is Naval (TechnoType+0xCCE), it writes the parasite's SuppressionTimer
    // (ParasiteClass+0x2C = the current frame 0xA8ED84, +0x34 = 500) and calls
    // ExitUnit 0x62A4A0. The arm's own skips come after it (:423-430: the organic
    // kill, the Iron Curtain, a unit already warping, the war-factory contact),
    // so the Squid also leaves a host that the Chronosphere then does not move.
    // ExitUnit's Naval branch does not read the timer
    // (out/ParasiteClass_ExitUnit_0x62A4A0.c:39, 66-70): the Squid is placed and
    // stunned, which is exitSuppressed. A non-naval parasite fails the Naval test
    // and stays (onBeforeTeleport).
    // The 500-frame timer matters later: PointerExpired 0x62A260 reads it with
    // no Naval test (gamemd.exe.c:459880-459885), so a Squid whose next host is
    // removed inside those 500 frames is UnInit'd with it (onDestroy, onSell).
    onChronoWarpLaunch(host: any, gameState: any): void {
        if (!this.parasite || this.parasite.isDestroyed || !this.parasite.rules.naval)
            return;
        this.parasite.suppressionTimer = { startTick: gameState.currentTick, timeLeft: 500 };
        this.exitSuppressed(host, gameState);
    }
    // ceiling: only the Naval exits (repair, Chronosphere launch), the sonic hit and the teleport call this —
    // the host's death (onDestroy) and the crashing host (onTick) still place a
    // parasite with no stun, unlike retail's ExitUnit, which stuns every placement.
    private stunParasite(parasite: any, weapon: any, gameState: any): void {
        // Retail's ParasiteClass::ExitUnit (gamemd.exe 0x62A4A0:148-153) stuns for
        // 3 * the infesting weapon's raw rules ROF, reading WeaponTypeClass::ROF
        // rather than TechnoClass::GetROF, so veterancy never scales the stun.
        const stunTicks = 3 * weapon.rules.rof;
        parasite.unitOrderTrait.addTaskToFront(new WaitTicksTask(stunTicks).setCancellable(false));
        if (parasite.isVehicle() && parasite.submergibleTrait) {
            parasite.submergibleTrait.emerge(parasite, gameState);
            parasite.cloakableTrait?.uncloak(gameState);
            parasite.submergibleTrait.setCooldown(stunTicks);
        }
    }
    // The placement half of retail's ParasiteClass::ExitUnit 0x62A4A0. The start
    // cell is the host's octant neighbour for a Naval parasite and the host's
    // own cell for any other one. CellClass::IsClearToMove 0x4834A0 decides it:
    // passable for the parasite's speed type and unoccupied, where a live host
    // occupies its cell and a destroyed one does not. A start cell that fails
    // sends the search to TechnoClass::NearbyLocation 0x703590, at most 32 rings.
    // 0x62AB40 then refuses on the host's cell (canExistOnHostCell). Any failure
    // is Health = 0 + UnInit (the branch before LAB_0062a862): no killer, no
    // credit, no DieSound. The sale does not come here (placeOnSale).
    // ceiling: the spiral takes any clear cell; retail's NearByLocation also
    // requires the parasite's MovementZone and the zone (connected area) of the
    // start cell (0x703590 -> 0x56D230). Upgrade path: pass the pathfinder's
    // zone connectivity to the predicate.
    // ceiling: the spiral is centred on the host's cell; retail centres it on
    // the parasite's own coordinates (0x703590 with no target reads the
    // parasite's GetCoords), which the port does not keep for a parasite in
    // limbo. Upgrade path: keep the parasite's coordinates in step with its host.
    private evictOrDestroyParasite(host: any, gameState: any): void {
        if (!this.parasite || this.parasite.isDestroyed)
            return;
        const targetTile = this.findExitTile(host, gameState);
        if (!targetTile || !this.canExistOnHostCell(host, gameState)) {
            this.killUncredited(gameState);
            return;
        }
        this.placeParasite(host, targetTile, host.onBridge, gameState);
    }
    private placeParasite(host: any, targetTile: any, onBridge: boolean, gameState: any): void {
        this.parasite.onBridge = onBridge;
        this.parasite.position.subCell = this.parasite.isInfantry()
            ? host.position.subCell
            : 0;
        this.parasite.zone = gameState.map.getTileZone(targetTile, !onBridge);
        this.parasite.position.tileElevation = onBridge
            ? gameState.map.tileOccupation.getBridgeOnTile(targetTile).tileElevation
            : 0;
        this.parasite.resetGuardModeToIdle();
        gameState.unlimboObject(this.parasite, targetTile, true);
        this.uninfest();
    }
    private findExitTile(host: any, gameState: any): any {
        const parasite = this.parasite;
        const map = gameState.map;
        const onBridge = host.onBridge;
        const isPassable = (tile: any) => map.terrain.getPassableSpeed(tile, parasite.rules.speedType, parasite.isInfantry(), onBridge) > 0;
        const isClear = (tile: any) => isPassable(tile) &&
            !map.terrain
                .findObstacles({ tile, onBridge }, parasite)
                .some((obstacle: any) => !(obstacle.obj === host && host.isDestroyed));
        let start = host.tile;
        if (parasite.rules.naval) {
            const [dx, dy] = navalExitOffset(host.direction ?? 0);
            start = map.tiles.getByMapCoords(host.tile.rx + dx, host.tile.ry + dy);
        }
        if (start && isClear(start)) {
            return start;
        }
        return new RadialTileFinder(map.tiles, map.mapBounds, host.tile, { width: 1, height: 1 }, 1, MAX_EXIT_RINGS, isClear).getNextTile();
    }
    // Retail's 0x62AB40, read on the victim's cell: no parasite comes out of a
    // host in the air (vt+0x54); a non-Naval Unit parasite does not come out onto
    // a terrain object (CellClass::GetTerrain 0x47C550); a non-Naval parasite does
    // not come out onto Water, Rock or Beach with no bridge; no parasite comes out
    // onto a building (CellClass::GetBuilding 0x47C520).
    // ceiling: "with a bridge" is the port's bridge on the tile; retail reads the
    // cell's bridge flag (+0x140 & 0x100) and the value at cell+0x44 against
    // 74..99 and 205..230 (gamemd.exe.c:460274-460277). Those ranges are exactly
    // the low-bridge overlay ids (BridgeOverlayTypes.isLowBridge), so +0x44 is most
    // likely the cell's overlay index, not a tile number (an inference: the field
    // is unnamed). Upgrade path: also pass a cell whose Overlay.isLowBridge() holds.
    private canExistOnHostCell(host: any, gameState: any): boolean {
        const parasite = this.parasite;
        const map = gameState.map;
        if (host.zone === ZoneType.Air)
            return false;
        const objects = map.getObjectsOnTile(host.tile);
        if (!parasite.rules.naval) {
            if (parasite.isVehicle() && objects.some((obj: any) => obj.isTerrain()))
                return false;
            if (EXIT_REFUSED_LAND.includes(host.tile.landType) &&
                !map.tileOccupation.getBridgeOnTile(host.tile)) {
                return false;
            }
        }
        return !objects.some((obj: any) => obj.isBuilding());
    }
    destroyParasite(destroyer: any, gameState: any): void {
        if (this.parasite) {
            this.parasite.deathType = DeathType.None;
            gameState.destroyObject(this.parasite, destroyer);
            this.uninfest();
        }
    }
    dispose(): void {
        this.gameObject = undefined;
    }
    /**
     * SPEC-NET-HASHCOV-6, in debugGetState key order. The weapon goes in as its name.
     * beingBoarded is set by a parasite weapon's fire (Weapon) and cleared on impact
     * (Projectile); isInfested, MorphIntoTask and DeployOrder read it.
     */
    getHash(): number {
        const out = [this.parasite?.id ?? -1];
        pushHashString(out, this.parasiteWeapon?.name);
        out.push(this.damageTickCooldown, this.beingBoarded ? 1 : 0);
        return fnv32a(out);
    }
    debugGetState(): { parasite: number; parasiteWeapon: string | null; damageTickCooldown: number; beingBoarded: boolean } {
        return {
            parasite: this.parasite?.id ?? -1,
            parasiteWeapon: this.parasiteWeapon?.name ?? null,
            damageTickCooldown: this.damageTickCooldown,
            beingBoarded: this.beingBoarded,
        };
    }
}
