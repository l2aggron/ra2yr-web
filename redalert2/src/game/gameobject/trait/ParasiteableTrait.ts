import { DeathType } from '../common/DeathType';
import { ZoneType } from '../unit/ZoneType';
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
export class ParasiteableTrait implements NotifyTick, NotifyHeal, NotifyDamage, NotifyAttack, NotifyDestroy, NotifyTeleport, NotifySell {
    private gameObject: any;
    private beingBoarded: boolean = false;
    private parasite?: any;
    private parasiteWeapon?: any;
    private damageTickCooldown: number = 0;
    private lastExternalDamageInflicted?: number;
    private lastExternalDamageTick?: number;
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
        this.lastExternalDamageInflicted = undefined;
        this.lastExternalDamageTick = undefined;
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
            // ceiling: a failed placement here goes through evictOrDestroyParasite,
            // which kills with credit to the host's owner; retail's failed placement
            // is an uncredited UnInit (ParasiteClass_ExitUnit_0x62A4A0.c:177-179).
            // Upgrade path: SPEC-DRON-20 / task 5.4s.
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
            // ceiling: a failed placement here kills with credit to the host's
            // owner; retail's failed placement sets Health = 0 and UnInits
            // (gamemd.exe.c:459827-838). Upgrade path: SPEC-DRON-20 / task 5.4s.
            this.evictOrDestroyParasite(target, gameState);
        }
    }
    [NotifyDamage.onDamage](target: any, gameState: any, damage: number, attacker: any): void {
        if (attacker?.obj !== this.parasite) {
            this.lastExternalDamageInflicted = damage;
            this.lastExternalDamageTick = gameState.currentTick;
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
    // The port's stand-in for retail's running SuppressionTimer: damage above the
    // parasite's SuppressionThreshold from anyone but the parasite opens a window
    // of twice that damage in ticks.
    private isSuppressionWindowOpen(gameState: any): boolean {
        return !!this.lastExternalDamageInflicted &&
            this.lastExternalDamageInflicted > this.parasite.rules.suppressionThreshold &&
            gameState.currentTick - this.lastExternalDamageTick! <
                2 * this.lastExternalDamageInflicted;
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
    private evictOrDestroyParasite(host: any, gameState: any, teleporting: boolean = false): void {
        if (!this.parasite || this.parasite.isDestroyed)
            return;
        const canEvict = gameState.map.terrain.getPassableSpeed(host.tile, this.parasite.rules.speedType, this.parasite.isInfantry(), host.onBridge) || gameState.map.getObjectsOnTile(host.tile).find((obj: any) => obj.isBuilding());
        if (canEvict) {
            let targetTile = host.tile;
            let onBridge = host.onBridge;
            if ((!teleporting && !host.isDestroyed) || this.parasite.rules.organic) {
                const tileFinder = new RadialTileFinder(gameState.map.tiles, gameState.map.mapBounds, targetTile, { width: 1, height: 1 }, 1, 1, (tile: any) => gameState.map.terrain.getPassableSpeed(tile, this.parasite.rules.speedType, this.parasite.isInfantry(), onBridge) > 0 &&
                    !gameState.map.terrain.findObstacles({ tile, onBridge }, this.parasite).length);
                const foundTile = tileFinder.getNextTile();
                if (!foundTile) {
                    this.parasite.deathType = DeathType.None;
                    gameState.destroyObject(this.parasite, {
                        player: host.owner,
                        obj: host,
                    });
                    this.uninfest();
                    return;
                }
                targetTile = foundTile;
            }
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
        }
        else {
            this.parasite.deathType = DeathType.None;
            gameState.destroyObject(this.parasite, {
                player: host.owner,
                obj: host,
            });
        }
        this.uninfest();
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
