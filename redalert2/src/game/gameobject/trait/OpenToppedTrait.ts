import { NotifyTick } from './interface/NotifyTick';
import { Weapon } from '@/game/Weapon';
import { WeaponType } from '@/game/WeaponType';
import { RangeHelper } from '@/game/gameobject/unit/RangeHelper';
import { LosHelper } from '@/game/gameobject/unit/LosHelper';
import { Coords } from '@/game/Coords';

export interface Gunner {
    passenger: any;
    weapon: any;
    target?: any;
}

/**
 * OpenTopped=yes transports (YR Battle Fortress): every eligible passenger
 * fires its own weapon from the transport, on its own cooldown, at its own
 * target (retail TechnoClass::EnteredOpenTopped — passengers keep their
 * targeting, shots originate at the transport). Passengers are limboed and
 * never ticked, so the transport hosts one gunner per passenger: a Weapon
 * built from the passenger's primary with the transport as shooter, plus
 * [CombatDamage] OpenToppedRangeBonus / OpenToppedDamageMultiplier. A gunner
 * prefers the transport's ordered target when it can engage it, otherwise
 * scans for its own. The transport keeps its own weapons.
 */
export class OpenToppedTrait implements NotifyTick {
    private gunners: Gunner[] = [];
    private rangeHelper?: RangeHelper;
    private losHelper?: LosHelper;
    getArmedPassengerCount(): number {
        return this.gunners.length;
    }
    hasArmedPassengers(): boolean {
        return this.gunners.length > 0;
    }
    getGunners(): Gunner[] {
        return this.gunners;
    }
    [NotifyTick.onTick](transport: any, game: any): void {
        this.syncGunners(transport, game);
        if (!this.gunners.length) {
            return;
        }
        const canFire = !transport.isDestroyed && transport.isSpawned &&
            !transport.attackTrait?.isDisabled() &&
            !transport.warpedOutTrait?.isActive();
        const ordered = transport.attackTrait?.currentTarget?.obj;
        const damageMultiplier = game.rules.combatDamage.openToppedDamageMultiplier;
        for (const gunner of this.gunners) {
            gunner.weapon.tick();
            if (!canFire) {
                gunner.target = undefined;
                continue;
            }
            if (gunner.weapon.getCooldownTicks() > 0) {
                continue;
            }
            let target = gunner.target;
            if (target && !this.canEngage(transport, gunner, target, game)) {
                target = undefined;
            }
            if (!target && ordered && this.canEngage(transport, gunner, ordered, game)) {
                target = ordered;
            }
            if (!target) {
                target = this.findTarget(transport, gunner, game);
            }
            gunner.target = target;
            if (target) {
                gunner.weapon.fire(game.createTarget(target, target.tile), game, damageMultiplier);
            }
        }
    }
    /** Keep one gunner per eligible passenger; rebuild a gunner whose passenger swapped weapons (promotion). */
    private syncGunners(transport: any, game: any): void {
        const passengers: any[] = (transport.transportTrait?.units ?? []).filter((unit: any) => this.canFireFromInside(unit));
        this.gunners = this.gunners.filter((gunner) => passengers.includes(gunner.passenger) &&
            gunner.weapon.rules.name === gunner.passenger.primaryWeapon.rules.name);
        for (const passenger of passengers) {
            if (!this.gunners.some((gunner) => gunner.passenger === passenger)) {
                this.gunners.push({ passenger, weapon: this.createGunnerWeapon(passenger, transport, game) });
            }
        }
    }
    protected canFireFromInside(unit: any): boolean {
        const weapon = unit.primaryWeapon;
        if (!weapon || !unit.isInfantry()) {
            return false;
        }
        // Retail FireInTransport=no (dogs, brutes, drones, bombs, kits), plus effects
        // the transport cannot proxy: mind control needs the shooter's own
        // mindControllerTrait, temporal its temporalTrait, limbo-launch would
        // limbo the transport, spawners need an airSpawnTrait.
        return weapon.rules.fireInTransport !== false &&
            !weapon.warhead.rules.mindControl &&
            !weapon.warhead.rules.temporal &&
            !weapon.rules.limboLaunch &&
            !weapon.rules.spawner;
    }
    protected createGunnerWeapon(passenger: any, transport: any, game: any): any {
        const weapon = Weapon.factory(passenger.primaryWeapon.rules.name, WeaponType.Primary, transport, game.rules, transport.art.primaryFireFlh);
        weapon.rangeBonus = game.rules.combatDamage.openToppedRangeBonus;
        return weapon;
    }
    protected canEngage(transport: any, gunner: Gunner, target: any, game: any): boolean {
        if (!target || target.isDestroyed || target.isDisposed || !target.isSpawned ||
            !game.isValidTarget(target) || game.areFriendly(transport, target)) {
            return false;
        }
        const weapon = gunner.weapon;
        if (!weapon.targeting.canTarget(target, target.tile, game, false, false)) {
            return false;
        }
        if (target.isTechno() && transport.attackTrait &&
            !transport.attackTrait.checkArmor(weapon.warhead.rules, target.rules.armor, true)) {
            return false;
        }
        this.rangeHelper ??= new RangeHelper(game.map.tileOccupation);
        this.losHelper ??= new LosHelper(game.map.tiles, game.map.tileOccupation);
        return this.rangeHelper.isInWeaponRange(transport, target, weapon, game.rules) &&
            this.losHelper.hasLineOfSight(transport, target, weapon);
    }
    /** Threat-weighted scan within the gunner weapon's range, like AttackTrait.scanForTarget. */
    protected findTarget(transport: any, gunner: Gunner, game: any): any {
        const attackTrait = transport.attackTrait;
        if (!attackTrait) {
            return undefined;
        }
        this.rangeHelper ??= new RangeHelper(game.map.tileOccupation);
        const radius = Math.ceil(gunner.weapon.range) + 1;
        let best: any;
        let bestThreat = Number.NEGATIVE_INFINITY;
        for (const candidate of attackTrait.scanTechnosAround(transport, radius, game)) {
            if (candidate === transport ||
                !attackTrait.canPassiveAcquire(candidate, game) ||
                !this.canEngage(transport, gunner, candidate, game)) {
                continue;
            }
            const distance = this.rangeHelper.distance3(transport, candidate) / Coords.LEPTONS_PER_TILE;
            const threat = attackTrait.computeThreat(candidate, transport, gunner.weapon, distance, game.rules.general.threat);
            if (threat > bestThreat) {
                best = candidate;
                bestThreat = threat;
            }
        }
        return best;
    }
    getHash(): number {
        return this.gunners.reduce((hash, gunner) => hash * 31 + gunner.weapon.getCooldownTicks() + 1, this.gunners.length) | 0;
    }
    debugGetState() {
        return { gunners: this.gunners.map((gunner) => ({ passenger: gunner.passenger.id, weapon: gunner.weapon.rules.name, target: gunner.target?.id })) };
    }
    dispose(): void {
        this.gunners = [];
    }
}
