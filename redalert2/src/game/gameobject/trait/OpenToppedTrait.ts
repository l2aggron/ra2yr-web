import { NotifyTick } from './interface/NotifyTick';
import { Weapon } from '@/game/Weapon';
import { WeaponType } from '@/game/WeaponType';
import { RangeHelper } from '@/game/gameobject/unit/RangeHelper';
import { LosHelper } from '@/game/gameobject/unit/LosHelper';
import { Coords } from '@/game/Coords';
import { FlhCoords } from '@/game/art/FlhCoords';
import { fnv32a } from '@/util/math';

// TechnoClass::GetFLH 0x6F3AD0 reads five AlternateFLH keys; a passenger past slot 5 gets (0,0,0).
const ALTERNATE_FLH_SLOTS = 5;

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
 * built from the slot gunnerWeaponOf picks (the passenger's OpenTransportWeapon
 * index, primary or secondary) with the transport as shooter, plus
 * [CombatDamage] OpenToppedRangeBonus / OpenToppedDamageMultiplier. A gunner
 * prefers the transport's ordered target when it can engage it, otherwise
 * scans for its own. The transport keeps its own weapons.
 */
/** The AlternateFLH index of a passenger's gun port (see gunnerFlh), undefined for a passenger with no port. */
export function gunPortIndex(transport: any, passenger: any): number | undefined {
    const units: any[] = transport.transportTrait.units;
    const index = units.indexOf(passenger);
    const port = units.length - index - 1;
    return index >= 0 && port < ALTERNATE_FLH_SLOTS ? port : undefined;
}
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
    /**
     * The shortest range among the transport's passengers' gunner weapons (the
     * OpenTransportWeapon slot, primary or secondary), or undefined when none of
     * them is armed. Retail TechnoClass::GetWeaponRange @0x7012C0 walks the
     * passenger list, skips anyone without a weapon and takes the minimum; the
     * transport's own range is then clamped to it (Weapon.range). Read off the
     * passengers rather than the gunners so a passenger whose weapon cannot fire
     * from inside still shortens the approach, as retail's walk does.
     */
    getShortestPassengerRange(transport: any): number | undefined {
        let shortest: number | undefined;
        for (const passenger of transport.transportTrait?.units ?? []) {
            const range = this.gunnerWeaponOf(passenger)?.range;
            if (range !== undefined && (shortest === undefined || range < shortest)) {
                shortest = range;
            }
        }
        return shortest;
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
            (!transport.attackTrait?.isDisabled() || transport.magnetizedTrait?.disablesAttack()) &&
            !transport.warpedOutTrait?.isActive();
        const ordered = transport.attackTrait?.currentTarget?.obj;
        const damageMultiplier = game.rules.combatDamage.openToppedDamageMultiplier;
        for (const gunner of this.gunners) {
            gunner.weapon.flh = this.gunnerFlh(transport, gunner.passenger);
            gunner.weapon.tick();
            if (!canFire) {
                gunner.target = undefined;
                this.releaseTemporalLink(gunner, game);
                continue;
            }
            if (this.holdsTemporalLink(transport, gunner, game)) {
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
        const kept = this.gunners.filter((gunner) => passengers.includes(gunner.passenger) &&
            gunner.weapon.rules.name === this.gunnerWeaponOf(gunner.passenger)?.rules.name);
        for (const gunner of this.gunners) {
            if (!kept.includes(gunner)) {
                this.releaseTemporalLink(gunner, game);
            }
        }
        this.gunners = kept;
        for (const passenger of passengers) {
            if (!this.gunners.some((gunner) => gunner.passenger === passenger)) {
                this.gunners.push({ passenger, weapon: this.createGunnerWeapon(passenger, transport, game) });
            }
        }
    }
    /**
     * Chrono Legionnaire inside: the erase link lives on the passenger's
     * TemporalTrait, which is never ticked while limboed, so the gunner keeps or
     * drops it here. Retail lets go once the transport is more than
     * [CombatDamage] OpenToppedWarpDistance tiles from the target.
     */
    private holdsTemporalLink(transport: any, gunner: Gunner, game: any): boolean {
        const link = gunner.passenger.temporalTrait?.getTarget();
        if (!link) {
            return false;
        }
        if (link.isDestroyed || link.isDisposed || !link.isSpawned ||
            !this.withinWarpDistance(transport, link, game)) {
            this.releaseTemporalLink(gunner, game);
            return false;
        }
        return true;
    }
    private releaseTemporalLink(gunner: Gunner, game: any): void {
        if (gunner.passenger.temporalTrait?.getTarget()) {
            gunner.passenger.temporalTrait.releaseCurrentTarget(game);
        }
    }
    protected withinWarpDistance(transport: any, target: any, game: any): boolean {
        this.rangeHelper ??= new RangeHelper(game.map.tileOccupation);
        const tiles = this.rangeHelper.distance3(transport, target) / Coords.LEPTONS_PER_TILE;
        return tiles <= game.rules.combatDamage.openToppedWarpDistance;
    }
    /**
     * The passenger weapon a gunner proxies: retail TechnoClass::SelectWeapon
     * 0x6F3330 / InfantryClass::SelectWeapon 0x5218E0 pick the passenger's
     * OpenTransportWeapon index while riding, never DeployFireWeapon (that only
     * applies to the deployed animation sequences). -1, the retail default,
     * falls through to the primary. Mirrors ArmedTrait.getDeployFireWeapon: index
     * 0 is the Primary, any other declared index is the Secondary (the engine
     * only carries two weapon slots).
     */
    protected gunnerWeaponOf(passenger: any): any {
        const index = passenger.rules?.openTransportWeapon ?? -1;
        if (index === -1 || index === WeaponType.Primary) {
            return passenger.primaryWeapon;
        }
        return passenger.secondaryWeapon;
    }
    protected canFireFromInside(unit: any): boolean {
        const weapon = this.gunnerWeaponOf(unit);
        if (!weapon || !unit.isInfantry()) {
            return false;
        }
        // Retail FireInTransport=no (dogs, brutes, drones, bombs, kits), plus the two
        // shapes the transport cannot host: limbo-launch would limbo the transport,
        // spawners need an airSpawnTrait. Mind control, temporal and airstrike ride
        // through the weapon's effectSource (the passenger) - Yuri and the Chrono
        // Legionnaire do fire from a Battle Fortress in retail.
        return weapon.rules.fireInTransport !== false &&
            !weapon.rules.limboLaunch &&
            !weapon.rules.spawner;
    }
    /**
     * The launch point of a passenger's shot. Retail InfantryClass::GetFLH
     * 0x523250 takes i = Passengers.IndexOf(passenger) (1-based from the list
     * head, counting every passenger, armed or not) and asks the transport for
     * GetFLH(-i), which reads AlternateFLH{i-1} (TechnoClass::GetFLH 0x6F3AD0).
     * AddPassenger 0x4733A0 puts the newest passenger at the head. Our `units`
     * list runs oldest first (EnterTransportTask pushes, EvacuateTransportTask
     * pops the end), so the head-based index is length - position. Slots 6 and
     * up have no key: the FLH is (0,0,0).
     */
    protected gunnerFlh(transport: any, passenger: any): FlhCoords {
        const port = gunPortIndex(transport, passenger);
        return port === undefined ? new FlhCoords() : transport.art.getAlternateFlh(port);
    }
    protected createGunnerWeapon(passenger: any, transport: any, game: any): any {
        const weapon = Weapon.factory(this.gunnerWeaponOf(passenger).rules.name, WeaponType.Primary, transport, game.rules, this.gunnerFlh(transport, passenger));
        weapon.rangeBonus = game.rules.combatDamage.openToppedRangeBonus;
        weapon.effectSource = passenger;
        return weapon;
    }
    protected canEngage(transport: any, gunner: Gunner, target: any, game: any): boolean {
        if (!target || target.isDestroyed || target.isDisposed || !target.isSpawned ||
            // ceiling: retail's open-topped passenger target scan was not
            // read; the direction (the transport's house decides, directed)
            // is taken by analogy with EvaluateObject 0x6F7CA0 (c:628980,
            // map-houses-research Q2). Upgrade path: read retail's
            // passenger scan and match its alliance query.
            !game.isValidTarget(target) || game.isAlliedWithObject(transport, target)) {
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
            // The int score of the passive scan (CanAutoTargetObject @0x6F7CA0):
            // see AttackTrait.autoTargetScore.
            const threat = attackTrait.autoTargetScore(candidate, transport, gunner.weapon, this.rangeHelper.distance3(transport, candidate), game);
            if (threat > bestThreat) {
                best = candidate;
                bestThreat = threat;
            }
        }
        return best;
    }
    /**
     * SPEC-NET-HASHCOV-6, in debugGetState key order. A gunner's weapon is owned by this trait,
     * not a world object, so its own getHash goes in (timers, burst state, rules name).
     * Skipped: rangeHelper, losHelper (lazy query helpers); weapon.flh (set from the passenger's
     * list place on every tick).
     */
    getHash(): number {
        const out = [this.gunners.length];
        for (const gunner of this.gunners) {
            out.push(gunner.passenger.id, gunner.weapon.getHash(), gunner.target?.id ?? -1);
        }
        return fnv32a(out);
    }
    debugGetState(): { gunners: Array<{ passenger: number; weapon: unknown; target: number }> } {
        return {
            gunners: this.gunners.map((gunner) => ({
                passenger: gunner.passenger.id,
                weapon: gunner.weapon.debugGetState(),
                target: gunner.target?.id ?? -1,
            })),
        };
    }
    dispose(): void {
        this.gunners = [];
    }
}
