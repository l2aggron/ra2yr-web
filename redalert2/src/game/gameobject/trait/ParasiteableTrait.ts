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
const ADJACENT_CELL: ReadonlyArray<readonly [number, number]> = [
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
export function navalExitOffset(direction: number): readonly [number, number] {
    const degrees = (((360 - direction) % 360) + 360) % 360;
    const raw = Math.round((degrees * 0x10000) / 360) & 0xffff;
    const turned = (retailOctant(raw) <= 2 ? raw + 0x3fff : raw - 0x3fff) & 0xffff;
    return ADJACENT_CELL[retailOctant(turned)];
}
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
            : weapon.getCooldownTicks();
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
    // its orders cleared, with no ParalysisTimer (gamemd.exe.c:459839-874). A sale after
    // onConsumed finds no parasite and does nothing.
    [NotifySell.onSell](target: any, gameState: any): void {
        if (!this.parasite || this.parasite.isDestroyed)
            return;
        if (!this.parasite.invulnerableTrait.isActive() && this.isSuppressionWindowOpen(gameState)) {
            this.killUncredited(gameState);
        }
        else {
            this.parasiteWeapon.expireCooldown();
            this.evictOrDestroyParasite(target, gameState);
        }
    }
    // Retail's FootClass::ReceiveDamage 0x4D7330:19-29 arms the parasite's
    // SuppressionTimer when the attacker is not that parasite (no attacker
    // qualifies) and the damage exceeds the parasite type's SuppressionThreshold
    // (+0xD6C): Start = the current frame, TimeLeft = 2 * damage - threshold.
    // Each such hit overwrites the timer, a shorter one included; a hit at or
    // below the threshold leaves it as it was.
    // ceiling: `damage` is the post-armour amount, and the hook runs only when
    // the host's hit points change (HealthTrait.inflictDamage). Retail reads the
    // damage before the armour multipliers and so also arms on an Iron-Curtained
    // host; that reading is an inference (0x701900:58-64; 0x5F5390 not read).
    // Upgrade path: pass the warhead's base damage from Warhead.detonate to this
    // hook, and call the hook for a host whose hit points do not change.
    [NotifyDamage.onDamage](target: any, gameState: any, damage: number, attacker: any): void {
        const parasite = this.parasite;
        if (!parasite || parasite.isDestroyed || attacker?.obj === parasite)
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
        const parasite = this.parasite;
        const weapon = this.parasiteWeapon;
        this.evictOrDestroyParasite(target, gameState);
        if (parasite.isDestroyed)
            return;
        this.stunParasite(parasite, weapon, gameState);
        const warhead = attacker.weapon.warhead;
        if (warhead.canDamage(parasite, parasite.tile, parasite.zone)) {
            const damage = warhead.computeDamage(attacker.weapon.rules.damage, parasite, gameState);
            warhead.inflictDamage(damage, parasite, attacker, gameState);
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
    [NotifyTeleport.onBeforeTeleport](target: any, gameState: any, fromTile: any, toTile: any): void {
        if (!fromTile || !toTile || !this.parasite || this.parasite.isDestroyed)
            return;
        this.parasiteWeapon.expireCooldown();
        const parasite = this.parasite;
        const weapon = this.parasiteWeapon;
        this.evictOrDestroyParasite(target, gameState, true);
        if (!parasite.isDestroyed) {
            this.stunParasite(parasite, weapon, gameState);
        }
    }
    // ceiling: only the Naval repair branch, the sonic hit and the teleport call this —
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
    // credit, no DieSound.
    // The teleport branch is the port's own: a non-Organic parasite goes back on
    // the host's tile, with no occupancy test and no search.
    // ceiling: the spiral takes any clear cell; retail's NearByLocation also
    // requires the parasite's MovementZone and the zone (connected area) of the
    // start cell (0x703590 -> 0x56D230). Upgrade path: pass the pathfinder's
    // zone connectivity to the predicate.
    // ceiling: the spiral is centred on the host's cell; retail centres it on
    // the parasite's own coordinates (0x703590 with no target reads the
    // parasite's GetCoords), which the port does not keep for a parasite in
    // limbo. Upgrade path: keep the parasite's coordinates in step with its host.
    private evictOrDestroyParasite(host: any, gameState: any, teleporting: boolean = false): void {
        if (!this.parasite || this.parasite.isDestroyed)
            return;
        const targetTile = this.findExitTile(host, gameState, teleporting);
        if (!targetTile || !this.canExistOnHostCell(host, gameState)) {
            this.killUncredited(gameState);
            return;
        }
        const onBridge = host.onBridge;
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
    private findExitTile(host: any, gameState: any, teleporting: boolean): any {
        const parasite = this.parasite;
        const map = gameState.map;
        const onBridge = host.onBridge;
        const isPassable = (tile: any) => map.terrain.getPassableSpeed(tile, parasite.rules.speedType, parasite.isInfantry(), onBridge) > 0;
        if (teleporting && !parasite.rules.organic) {
            return isPassable(host.tile) ? host.tile : undefined;
        }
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
    // cell's bridge flag (+0x140 & 0x100) and two bridge tile-index ranges
    // (0x4A..0x63, 0xCD..0xE6). Upgrade path: test those ranges against the
    // tile's tileNum if a bridge-less cell with such an index turns up.
    private canExistOnHostCell(host: any, gameState: any): boolean {
        const parasite = this.parasite;
        const map = gameState.map;
        if (host.zone === ZoneType.Air)
            return false;
        const objects = map.getObjectsOnTile(host.tile);
        if (!parasite.rules.naval) {
            if (parasite.isVehicle() && objects.some((obj: any) => obj.isTerrain()))
                return false;
            if ([LandType.Water, LandType.Rock, LandType.Beach].includes(host.tile.landType) &&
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
}
