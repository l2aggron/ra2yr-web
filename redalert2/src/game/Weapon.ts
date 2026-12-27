import { Warhead } from "@/game/Warhead";
import { FlhCoords } from "@/game/art/FlhCoords";
import { WeaponFireEvent } from "@/game/event/WeaponFireEvent";
import * as geometry from "@/game/math/geometry";
import { ObjectRules } from "@/game/rules/ObjectRules";
import { Coords } from "@/game/Coords";
import { ObjectType } from "@/engine/type/ObjectType";
export { weaponShooter } from "@/game/WeaponTargeting";
import { firingHouse, WeaponTargeting, weaponShooter } from "@/game/WeaponTargeting";
import { WeaponType } from "@/game/WeaponType";
import { Vector2 } from "@/game/math/Vector2";
import { Vector3 } from "@/game/math/Vector3";
import { scatterCellContent } from "@/game/gameobject/unit/scatterContent";
import { X87Chop } from "@/game/math/X87Chop";
import { fnv32a, pushHashDouble, pushHashString } from "@/util/math";
interface GameMap {
    isWithinHardBounds(position: any): boolean;
    tiles: {
        getByMapCoords(x: number, y: number): any;
    };
}
interface GameEngine {
    currentTick: number;
    map: GameMap;
    events: {
        dispatch(event: WeaponFireEvent): void;
    };
    createProjectile(name: string, gameObject: GameObject, weapon: Weapon, target: Target, flag: boolean): GameObject;
    spawnObject(obj: GameObject, tile: any): void;
    unlimboObject(obj: GameObject, tile: any): void;
    limboObject(obj: GameObject, options: {
        selected: boolean;
        controlGroup: number;
    }): void;
    getUnitSelection(): {
        isSelected(obj: GameObject): boolean;
        getOrCreateSelectionModel(obj: GameObject): {
            getControlGroupNumber(): number;
        };
    };
    generateRandomInt(min: number, max: number): number;
    diskLaserTrait: {
        fire(firer: GameObject, target: Target, weapon: Weapon, damage: number): void;
    };
    mapShroudTrait: {
        getPlayerShroud(owner: any): {
            isShrouded(tile: any, elevation: number): boolean;
            revealTemporarily(obj: GameObject): void;
        } | null;
    };
}
interface GameObject {
    rules: any;
    position: {
        getMapPosition(): any;
        moveToLeptons(position: any): void;
        moveByLeptons(x: number, y: number): void;
        moveByLeptons3(vector: Vector3): void;
        tileElevation: number;
        tile: any;
        worldPosition: Vector3;
    };
    direction: number;
    art: {
        turretOffset: number;
    };
    tile: any;
    tileElevation: number;
    owner: {
        removeOwnedObject(obj: GameObject): void;
        /** House ROF multiplier, retail HouseClass+0x1A8 (SPEC-DIFF-5). */
        rofMultiplier: number;
        /** House firepower multiplier, retail HouseClass+0x188 (SPEC-DIFF-6). */
        firepowerMultiplier: number;
    };
    baseDamageMultiplier?: number;
    lastFireTick?: number;
    isBuilding(): boolean;
    isUnit(): boolean;
    isAircraft(): boolean;
    isInfantry(): boolean;
    isVehicle(): boolean;
    isTechno(): boolean;
    dispose(): void;
    overpoweredTrait?: any;
    primaryWeapon?: Weapon;
    /** A Tank Bunker's dug-in unit; GetROF reads its promotion (SPEC-DIFF-18). */
    tankBunkerTrait?: { getUnit(): GameObject | undefined };
    garrisonTrait?: {
        isOccupied(): boolean;
        canOccupyFire(): boolean;
        advanceFiringOccupant(): void;
        applyOccupyRof(rof: number): number;
        applyOccupyDamage(damage: number): number;
        getOccupyWeaponRange(): number;
        units: {
            length: number;
        };
    };
    openToppedTrait?: {
        getArmedPassengerCount(): number;
        getShortestPassengerRange(transport: GameObject): number | undefined;
    };
    veteranTrait?: {
        getVeteranRofMultiplier(): number;
        getVeteranDamageMultiplier(): number;
    };
    isDestroyed?: boolean;
    ammoTrait?: {
        ammo: number;
    };
    airSpawnTrait?: {
        prepareLaunch(gameObject: GameObject, target: Target, engine: GameEngine): GameObject | null;
        availableSpawns: number;
    };
    turretTrait?: {
        facing: number;
    };
    cloakableTrait?: {
        uncloak(engine: GameEngine): void;
    };
    drainTrait?: any;
    disguiseTrait?: {
        startFakeBlink(time: number, tick: number): void;
    };
    parasiteableTrait?: {
        beingBoarded: boolean;
    };
    crateBonuses: {
        firepower: number;
    };
    getFoundationCenterOffset(): {
        x: number;
        y: number;
    };
}
interface Target {
    obj?: GameObject;
    getWorldCoords(): Vector3;
}
interface WeaponRules {
    name: string;
    damage: number;
    warhead: string;
    projectile: string;
    spawner?: boolean;
    minimumRange: number;
    range: number;
    rof: number;
    burst: number;
    iniSpeed: number;
    speedByte: number;
    limboLaunch?: boolean;
    drainWeapon?: boolean;
    diskLaser?: boolean;
    revealOnFire?: boolean;
    decloakToFire?: boolean;
    disguiseFakeBlinkTime: number;
    isSonic?: boolean;
    useSparkParticles?: boolean;
}
interface ProjectileRules {
    name: string;
    arcing?: boolean;
    rot?: boolean;
    inviso?: boolean;
    iniRot: number;
    floater?: boolean;
}
interface WarheadRules {
    parasite?: boolean;
}
interface RulesEngine {
    getWeapon(name: string): WeaponRules;
    getWarhead(name: string): any;
    getProjectile(name: string): ProjectileRules;
    getObject(type: string, objectType: ObjectType): GameObject;
    general: {
        v3Rocket: {
            type: string;
        };
        cMisl: {
            type: string;
        };
        dMisl: {
            type: string;
        };
    };
    combatDamage: {
        v3Warhead: string;
        cMislWarhead: string;
        dMislWarhead: string;
    };
}
const ARCING_PROJECTILE_SPEED = 50;
const AIRCRAFT_BURST_COUNT_HIGH_ROT = 5;
const AIRCRAFT_BURST_COUNT_MEDIUM = 2;
const AIRCRAFT_BURST_COUNT_LOW = 1;
export class Weapon {
    static readonly NUKE_PAYLOAD_NAME = "NukePayload";
    public readonly type: WeaponType;
    public readonly gameObject: GameObject;
    public readonly rules: WeaponRules;
    public readonly warhead: Warhead;
    public readonly projectileRules: ProjectileRules;
    // Mutable: an open-topped gunner's slot follows its place in the passenger list (OpenToppedTrait.gunnerFlh).
    public flh: FlhCoords;
    public readonly targeting: WeaponTargeting;
    private cooldownTicks: number = 0;
    private burstsLeft: number = 0;
    private burstIndex: number = 0;
    private useBurstDelay: boolean = false;
    private lateralMuzzleMult: number = 1;
    private distributedFireAngle: number;
    public rangeBonus: number = 0;
    // [CombatDamage]BunkerROFMultiplier, set by TankBunkerTrait.store on the
    // weapons it hands the bunker and left undefined everywhere else - retail's
    // divide runs only while BunkerLinkedItem is set.
    public bunkerRofMultiplier?: number;
    // The passenger or dug-in tank whose traits carry the shot's effect
    // (mind control, temporal, airstrike). Shots and kill credit stay with gameObject.
    public effectSource?: any;
    static factory(weaponName: string, weaponType: WeaponType, gameObject: GameObject, rulesEngine: RulesEngine, flh?: FlhCoords): Weapon {
        const weaponRules = rulesEngine.getWeapon(weaponName);
        let warheadName = weaponRules.warhead;
        if (warheadName === Warhead.SPECIAL_WARHEAD_NAME) {
            warheadName = this.findSpecialWarheadName(weaponRules, gameObject, rulesEngine);
        }
        const warhead = new Warhead(rulesEngine.getWarhead(warheadName));
        const projectileRules = rulesEngine.getProjectile(weaponRules.projectile);
        const targeting = new WeaponTargeting(weaponType, projectileRules as any, weaponRules as any, warhead.rules, weaponShooter(gameObject), rulesEngine.general as any, gameObject as any);
        return new this(weaponType, gameObject, weaponRules, warhead, projectileRules, flh || new FlhCoords(), targeting);
    }
    static findSpecialWarheadName(weaponRules: WeaponRules, gameObject: GameObject, rulesEngine: RulesEngine): string {
        if (!weaponRules.spawner) {
            throw new Error(`Weapon "${weaponRules.name}" can't use "Special" warhead without Spawner=yes`);
        }
        let warheadName: string;
        if ((gameObject as any).rules.spawns === rulesEngine.general.v3Rocket.type) {
            warheadName = rulesEngine.combatDamage.v3Warhead;
        }
        else if ((gameObject as any).rules.spawns === rulesEngine.general.cMisl.type) {
            // [CruiseLauncher] Warhead=Special and [CMISL] carries no Primary=,
            // so without this branch the Boomer's secondary throws on the
            // spawned-unit lookup below. Retail's Explode @0x663030 never reads
            // a Primary either - the pair in [CombatDamage] is the whole story.
            warheadName = rulesEngine.combatDamage.cMislWarhead;
        }
        else if ((gameObject as any).rules.spawns === rulesEngine.general.dMisl.type) {
            warheadName = rulesEngine.combatDamage.dMislWarhead;
        }
        else {
            if (!(gameObject as any).rules.spawns) {
                throw new Error(`Can't use "Special" warhead on unit type "${(gameObject as any).rules.name || (gameObject as any).name}" without "Spawns"`);
            }
            const spawnedUnitRules: any = rulesEngine.getObject((gameObject as any).rules.spawns, ObjectType.Aircraft);
            if (!spawnedUnitRules.primary) {
                throw new Error(`Spawned unit doesn't have a primary weapon`);
            }
            warheadName = rulesEngine.getWeapon(spawnedUnitRules.primary).warhead;
        }
        return warheadName;
    }
    static computeSpeed(weaponRules: WeaponRules, projectileRules: ProjectileRules): number {
        if (projectileRules.arcing) {
            return 0.75 * ObjectRules.iniSpeedToLeptonsPerTick(ARCING_PROJECTILE_SPEED, 100);
        }
        if (!projectileRules.rot ||
            projectileRules.inviso ||
            (weaponRules as any).isLaser ||
            (weaponRules as any).isElectricBolt) {
            return Number.POSITIVE_INFINITY;
        }
        return (weaponRules as any).speed;
    }
    constructor(type: WeaponType, gameObject: GameObject, rules: WeaponRules, warhead: Warhead, projectileRules: ProjectileRules, flh: FlhCoords, targeting: WeaponTargeting) {
        this.type = type;
        this.gameObject = gameObject;
        this.rules = rules;
        this.warhead = warhead;
        this.projectileRules = projectileRules;
        this.flh = flh;
        this.targeting = targeting;
        const firer = weaponShooter(gameObject);
        this.distributedFireAngle =
            firer.rules.distributedFire && firer.rules.radialFireSegments ? -90 : 0;
    }
    get name(): string {
        return this.rules.name;
    }
    get minRange(): number {
        return this.rules.minimumRange;
    }
    get range(): number {
        // Retail @0x6F727A assigns the occupy range over the weapon's own, for
        // any weapon index, so this comes before every other adjustment.
        const garrisonTrait = this.gameObject.garrisonTrait;
        if (garrisonTrait?.canOccupyFire()) {
            return garrisonTrait.getOccupyWeaponRange();
        }
        if (this.gameObject.isBuilding() &&
            !this.gameObject.overpoweredTrait &&
            this.type === WeaponType.Secondary &&
            this.gameObject.primaryWeapon) {
            return Math.min(this.gameObject.primaryWeapon.rules.range, this.rules.range);
        }
        const range = this.rules.range + this.rangeBonus;
        // Retail TechnoClass::GetWeaponRange @0x7012C0: an OpenTopped transport
        // reaches no further than the shortest primary among its passengers, so
        // a Battle Fortress closes until its gunners can fire. A gunner's own
        // weapon is exempt - it belongs to the passenger (effectSource) and
        // retail resolves its range on the passenger, not on the transport.
        if (!this.effectSource && this.gameObject.openToppedTrait) {
            const passengerRange = this.gameObject.openToppedTrait.getShortestPassengerRange(this.gameObject);
            if (passengerRange !== undefined) {
                return Math.min(range, passengerRange);
            }
        }
        return range;
    }
    get speed(): number {
        return Weapon.computeSpeed(this.rules, this.projectileRules);
    }
    get rof(): number {
        return this.calculateRof();
    }
    private calculateRof(engine?: Pick<GameEngine, "generateRandomInt">): number {
        // Retail TechnoClass::GetROF 0x6FCFA0, last shot of a burst
        // (gamemd.exe.asm:1320210-1320224): fild Weapon.ROF; fmul
        // Owner.ROFMultiplier; fiadd Random::Range(0, 2); RoundToInt
        // (SPEC-DIFF-5, SPEC-DIFF-10). Only a completed burst supplies
        // the generator. Rate queries and non-shot resets leave it alone.
        // Retail returns the raw Weapon.ROF for an IsSonic weapon (WeaponType
        // +0x130, asm:1320135-1320137 -> loc_6FD1FA asm:1320339). The return
        // comes before every step below: house, promotion, occupy and bunker
        // (SPEC-DIFF-5, SPEC-DIFF-15). A UseSparkParticles weapon takes it too:
        // the shot creates its spark system (asm:1323196) before it asks for
        // the ROF (asm:1323318), so the system is always live here.
        if (this.rules.isSonic || this.rules.useSparkParticles) {
            // Retail stores ROF as an integer dword (fild [edi+0B0h]).
            return Math.trunc(this.rules.rof);
        }
        // ceiling: UseFireParticles and IsRailgun take the same return
        // (asm:1320138-1320159) and no stock weapon sets them. Upgrade path:
        // parse both keys and add them to the test above.
        const product = X87Chop.mul(this.rules.rof, firingHouse(this.gameObject).rofMultiplier);
        let rateOfFire = Math.trunc(engine ? X87Chop.add(product, engine.generateRandomInt(0, 2)) : product);
        // Step 2, the promotion (asm:1320225-1320269): fild; fmul
        // Rules.VeteranROF (qword +0x690); RoundToInt, which truncates. A
        // veteran needs ROF in VeteranAbilities, an elite in either list.
        // A gunner fires "as-is": the passenger's promotion, not the transport's.
        // A Tank Bunker holds the dug-in tank's weapons on the building, while
        // retail runs GetROF on the tank, so the tank's promotion counts.
        const veteranSource = this.effectSource ?? weaponShooter(this.gameObject);
        const veteranRof = veteranSource.veteranTrait?.getVeteranRofMultiplier() ?? 1;
        if (veteranRof !== 1) {
            rateOfFire = Math.trunc(X87Chop.mul(rateOfFire, veteranRof));
        }
        // Step 3, the two occupy divisions (asm:1320273-1320304): an integer
        // idiv by the occupant count, then / OccupyROFMultiplier truncated.
        const garrisonTrait = this.gameObject.garrisonTrait;
        if (garrisonTrait?.canOccupyFire()) {
            rateOfFire = garrisonTrait.applyOccupyRof(rateOfFire);
        }
        // Step 4, last, the bunker division (TechnoClass::GetROF @0x6FD1B1,
        // asm:1320308-1320325): ROF is a frame delay, so the bunker modifier
        // divides - a bigger multiplier fires faster. The guard is asymmetric
        // on purpose: the occupy division above skips on <= 0, this one only
        // on == 0, so a negative multiplier really does yield a negative
        // delay. fdiv runs under chop and F2I truncates towards zero.
        if (this.bunkerRofMultiplier !== undefined && this.bunkerRofMultiplier !== 0) {
            rateOfFire = Math.trunc(X87Chop.div(rateOfFire, this.bunkerRofMultiplier));
        }
        return rateOfFire;
    }
    /**
     * The damage one shot carries before the crate, veterancy and warhead terms
     * that Projectile.computeBaseDamage applies.
     * Retail TechnoClass::Fire @0x6FE3E3 (gamemd.exe.asm:1322115-1322181)
     * applies house firepower x crate and truncates, then veterancy and
     * truncates, then the [CombatDamage]OccupyDamageMultiplier (x1.2f) for an
     * occupy-firing building. The house x crate factor is houseFirepowerFactor,
     * folded into the projectile's baseDamageMultiplier in fire().
     * ceiling: ours truncates damage x 1.2f first, then multiplies by
     * baseDamageMultiplier and veteranDamageMult without intermediate
     * truncation. The result differs only for an occupy-firing building with
     * veterancy or a house firepower bonus. Upgrade path: move the multiplier
     * into computeBaseDamage after those terms.
     */
    get damage(): number {
        const garrisonTrait = this.gameObject.garrisonTrait;
        if (garrisonTrait?.canOccupyFire()) {
            return garrisonTrait.applyOccupyDamage(this.rules.damage);
        }
        return this.rules.damage;
    }
    getCooldownTicks(): number {
        return this.cooldownTicks;
    }
    /**
     * Retail holds the rate-of-fire timer on the techno, not on the weapon, so a
     * garrison swapping to the next occupant's OccupyWeapon carries the one
     * shared cooldown across instead of resetting it.
     */
    setCooldownTicks(ticks: number): void {
        this.cooldownTicks = ticks;
    }
    expireCooldown(): void {
        this.cooldownTicks = 0;
    }
    // Without a generator there is no draw: AttackTask cancels a burst and
    // DeployerTrait resets the other weapon, and retail calls GetROF for
    // neither (SPEC-DIFF-10).
    resetCooldown(engine?: Pick<GameEngine, "generateRandomInt">): void {
        this.cooldownTicks = this.calculateRof(engine);
    }
    inheritBurst(previous: Weapon): void {
        this.cooldownTicks = previous.cooldownTicks;
        this.burstsLeft = Math.min(previous.burstsLeft, Math.max(0, this.rules.burst - 1));
        this.burstIndex = previous.burstIndex;
        this.useBurstDelay = previous.useBurstDelay;
        this.lateralMuzzleMult = previous.lateralMuzzleMult;
    }
    hasBurstsLeft(): boolean {
        return this.burstsLeft > 0;
    }
    resetBursts(engine?: Pick<GameEngine, "generateRandomInt">): void {
        this.burstsLeft = 0;
        this.burstIndex = 0;
        this.resetCooldown(engine);
        const ammo = weaponShooter(this.gameObject).ammoTrait;
        if (ammo && ammo.ammo > 0) {
            ammo.ammo--;
        }
    }
    tick(): void {
        if (this.cooldownTicks > 0) {
            this.cooldownTicks--;
        }
    }
    getBurstsFired(): number {
        return this.burstIndex;
    }
    fire(target: Target, engine: GameEngine, damageMultiplier: number = 1, volleyIndex?: number): void {
        const gameObject = this.gameObject;
        const firer = weaponShooter(gameObject);
        if (this.rules.drainWeapon) {
            // Floating Disc: the "shot" only establishes the drain link (DrainTrait);
            // no projectile, no damage.
            if (target.obj && firer.drainTrait) {
                firer.drainTrait.startDrain(target.obj, this, engine);
            }
            return;
        }
        // Retail TechnoClass::Fire @0x6FF074: a firing building advances
        // FiringOccupantIndex modulo GetOccupantCount() as the shot goes out,
        // so garrison occupants take turns and the kill credit follows the one
        // that fired.
        gameObject.garrisonTrait?.advanceFiringOccupant();
        let spawnedProjectile: GameObject | null = null;
        let availableSpawns = 0;
        if (firer.airSpawnTrait && this.rules.spawner) {
            spawnedProjectile = firer.airSpawnTrait.prepareLaunch(firer, target, engine);
            availableSpawns = firer.airSpawnTrait.availableSpawns;
            if (!spawnedProjectile) {
                return;
            }
        }
        if (this.burstsLeft > 0) {
            this.burstsLeft--;
            this.burstIndex++;
            this.lateralMuzzleMult *= -1;
        }
        else {
            this.useBurstDelay = false;
            this.burstIndex = 0;
            if (spawnedProjectile) {
                this.burstsLeft = availableSpawns;
            }
            else if (gameObject.isAircraft()) {
                this.burstsLeft =
                    this.projectileRules.iniRot <= 1
                        ? AIRCRAFT_BURST_COUNT_HIGH_ROT - 1
                        : gameObject.rules.fighter
                            ? AIRCRAFT_BURST_COUNT_LOW - 1
                            : AIRCRAFT_BURST_COUNT_MEDIUM - 1;
            }
            else {
                this.burstsLeft = this.rules.burst - 1;
                this.useBurstDelay = true;
            }
            this.lateralMuzzleMult = 1;
        }
        if (this.burstsLeft > 0) {
            if (spawnedProjectile && availableSpawns > 0) {
                this.cooldownTicks = this.rules.iniSpeed;
            }
            else if (gameObject.isAircraft()) {
                this.cooldownTicks = this.rules.rof;
            }
            else {
                this.cooldownTicks =
                    this.useBurstDelay && firer.rules.burstDelay?.[this.burstIndex] !== undefined
                        ? firer.rules.burstDelay[this.burstIndex]
                        : engine.generateRandomInt(3, 5);
            }
        }
        else {
            // A spawner's shot returns before GetROF (asm:1321705-1321803).
            this.resetBursts(this.rules.spawner ? undefined : engine);
        }
        // Retail TechnoClass::FireWeapon 0x6FDD50
        // (out/TechnoClass_Fire_0x6FDD50.c:690-697): `rof = GetROF(); if
        // (Berzerk) rof = rof / 2;` - an integer division, after every GetROF
        // term, on whichever delay the shot sets (the in-burst one or the full
        // one). An open-topped gunner fires as itself, so its own state counts.
        // Only here: resetCooldown()/resetBursts() also run outside a shot.
        // The DiskLaser branch of the same function (:334-344) sets ROF from
        // GetROF with no Berzerk test and returns, so it keeps the full delay.
        // ceiling: the engine's spawner in-burst delay (iniSpeed) and aircraft
        // in-burst delay (rof) are halved as "the delay the shot sets"; whether
        // retail's spawner launch spacing goes through GetROF is unread.
        // Upgrade path: read the spawn manager's launch timer and exempt it here.
        const shooter = this.effectSource ?? firer;
        if (!this.rules.diskLaser && shooter.berserkTrait?.isActive()) {
            this.cooldownTicks = Math.trunc(this.cooldownTicks / 2);
        }
        if (this.rules.limboLaunch) {
            const unitSelection = engine.getUnitSelection();
            engine.limboObject(gameObject, {
                selected: unitSelection.isSelected(gameObject),
                controlGroup: unitSelection.getOrCreateSelectionModel(gameObject).getControlGroupNumber(),
            });
            if ((this.warhead.rules as any).parasite &&
                (target.obj?.isVehicle() || target.obj?.isAircraft()) &&
                target.obj.parasiteableTrait) {
                target.obj.parasiteableTrait.beingBoarded = true;
            }
        }
        // Retail TechnoClass::Fire @0x6FE40B: while a bunker holds a tank, every
        // shot it fires is multiplied by [CombatDamage]BunkerDamageMultiplier.
        if ((gameObject as any).tankBunkerTrait?.isOccupied()) {
            damageMultiplier *= (engine as any).rules.combatDamage.bunkerDamageMultiplier;
        }
        if (this.rules.diskLaser) {
            // Retail TechnoClass::FireWeapon 0x6FDD50 (gamemd.exe.c:633277-633294):
            // a DiskLaser weapon builds a DiskLaserClass, hands it the shot's
            // damage and returns 0 - there is no bullet. The hit lands from the
            // link's last ring step, 16 frames later (DiskLaserTrait, SPEC-LASER-11).
            // The off-map refusal is the bullet path's, kept for parity.
            if (!engine.map.isWithinHardBounds(gameObject.position.getMapPosition())) {
                return;
            }
            engine.diskLaserTrait.fire(gameObject, target, this, this.computeDiskLaserDamage(damageMultiplier));
            this.afterShot(target, engine);
            return;
        }
        const projectile = spawnedProjectile ??
            engine.createProjectile(this.projectileRules.name, gameObject, this, target, false);
        if (!projectile.isAircraft()) {
            projectile.baseDamageMultiplier = damageMultiplier * this.houseFirepowerFactor();
        }
        const gameObjectPosition = gameObject.position.getMapPosition();
        if (!engine.map.isWithinHardBounds(gameObjectPosition)) {
            if (spawnedProjectile) {
                spawnedProjectile.owner.removeOwnedObject(spawnedProjectile);
                spawnedProjectile.dispose();
            }
            return;
        }
        projectile.position.moveToLeptons(gameObjectPosition);
        projectile.position.tileElevation = gameObject.position.tileElevation;
        const muzzleFacing = this.getMuzzleFacing() + this.distributedFireAngle;
        const lateral = volleyIndex === undefined ? this.lateralMuzzleMult : volleyIndex % 2 ? -1 : 1;
        const position3D = this.getFlhOffset(lateral);
        if (firer.rules.radialFireSegments && firer.rules.distributedFire) {
            const segmentAngle = Math.floor(180 / firer.rules.radialFireSegments);
            this.distributedFireAngle =
                ((this.distributedFireAngle + segmentAngle + 90) % 180) - 90;
        }
        projectile.direction = muzzleFacing;
        if (gameObject.isBuilding() && gameObject.rules.turretAnim) {
            const turretAnimOffset = Coords.screenDistanceToWorld(gameObject.rules.turretAnimX, gameObject.rules.turretAnimY);
            const foundationOffset = gameObject.getFoundationCenterOffset();
            projectile.position.moveByLeptons(-foundationOffset.x + turretAnimOffset.x, -foundationOffset.y + turretAnimOffset.y);
        }
        const worldPosition = position3D.clone().add(projectile.position.worldPosition);
        if (engine.map.isWithinHardBounds(worldPosition)) {
            projectile.position.moveByLeptons3(position3D);
        }
        if (projectile.tileElevation < 0) {
            projectile.position.tileElevation = 0;
        }
        if (projectile.isAircraft()) {
            engine.unlimboObject(projectile, projectile.position.tile);
        }
        else {
            engine.spawnObject(projectile, projectile.position.tile);
        }
        // Retail FireWeapon 0x6FDD50 writes CurrentFrame to +0x120
        // LastFireBulletFrame only here, once the bullet is out
        // (gamemd.exe.asm:1323781-1323782); the DiskLaser, drain, failed-spawn
        // and off-map returns above leave it alone.
        gameObject.lastFireTick = engine.currentTick;
        if (firer !== gameObject) firer.lastFireTick = engine.currentTick;
        // Retail UnitClass::Fire 0x741340 (asm:1432622-1432637), after the bullet: a type with
        // DisguiseWhenStill (+0xD32) starts DisguiseBlinkTimer for this weapon's
        // DisguiseFakeBlinkTime and keeps its disguise (SPEC-DIS-26). UnitClass only, so a
        // vehicle; the DiskLaser and the early returns above launch no bullet and start nothing.
        if (firer.isVehicle() && firer.rules.disguiseWhenStill) {
            firer.disguiseTrait?.startFakeBlink(this.rules.disguiseFakeBlinkTime, engine.currentTick);
        }
        this.afterShot(target, engine);
    }
    /** What every shot does once it is out, whether a bullet carries it or not. */
    private afterShot(target: Target, engine: GameEngine): void {
        const gameObject = this.gameObject;
        if (this.rules.revealOnFire && target.obj?.isTechno()) {
            const playerShroud = engine.mapShroudTrait.getPlayerShroud(target.obj.owner);
            if (playerShroud?.isShrouded(gameObject.tile, gameObject.tileElevation)) {
                playerShroud.revealTemporarily(gameObject);
            }
        }
        if (this.rules.decloakToFire) {
            weaponShooter(gameObject).cloakableTrait?.uncloak(engine);
        }
        // Retail AircraftClass::Mission_Attack 0x417FE0 runs
        // CellClass::ScatterContent 0x481670 on the cell of the target's
        // coordinate after every Fire (gamemd.exe.asm:44472, :44701, :44824,
        // :44924, :45027, :45118), so AttackTask and AirstrikeTrait both reach
        // it here (SPEC-CRUSH-39). A crashing aircraft's death weapon is not a
        // Mission_Attack shot and scatters nothing.
        // ceiling: retail calls it even when Fire launched nothing; fire()'s
        // early returns (a drain link, a failed spawn, a firer off the map)
        // skip afterShot and with it the scatter. Upgrade path: an aircraft
        // branch at each of those returns.
        //
        // Retail InfantryClass FireTechnoAtTarget 0x5206B0 (gamemd.exe.asm:
        // 511922-512032) does the same after Fire for an infantryman whose
        // PRIMARY weapon's +0xA8 byte (the elite one for an elite) is strictly
        // below [CombatDamage] Incoming - whichever weapon fired. The byte is
        // the one CalculateSpeed 0x7729F0 leaves after load, so a weapon with
        // a ROT 0 projectile compares its range-derived value (SPEC-CRUSH-40).
        // ceiling: retail also scatters when CanFire fails at the fire frame
        // (asm:511952-511996 jumps to loc_520A57 without calling Fire), and
        // when fire() returns early (see above); here only a shot that reaches
        // afterShot scatters. Retail's `from` argument (the firer) is not used
        // by our scatterCellContent. Upgrade path: run the scatter from the
        // infantry fire-frame code instead of afterShot.
        const primary = gameObject.primaryWeapon;
        const incomingScatter = gameObject.isInfantry() && primary !== undefined &&
            ObjectRules.retailWeaponSpeedByte(primary.rules, primary.projectileRules,
                (engine as any).rules.audioVisual.gravity) < (engine as any).rules.combatDamage.incoming;
        if ((gameObject.isAircraft() || incomingScatter) && this.type !== WeaponType.DeathWeapon) {
            const coords = target.getWorldCoords();
            const cell = engine.map.tiles.getByMapCoords(Math.floor(coords.x / Coords.LEPTONS_PER_TILE), Math.floor(coords.z / Coords.LEPTONS_PER_TILE));
            if (cell) {
                scatterCellContent(engine as any, cell);
            }
        }
        engine.events.dispatch(new WeaponFireEvent(this, gameObject));
    }
    /**
     * The muzzle point relative to the firer's position: the FLH forward and
     * lateral turned by the muzzle facing, the art's TurretOffset turned by the
     * body, the FLH height straight up (retail TechnoClass::GetFLH).
     */
    getFlhOffset(lateralMult: number = 1): Vector3 {
        const muzzleOffset = geometry.rotateVec2(new Vector2(this.flh.lateral * lateralMult, this.flh.forward), this.getMuzzleFacing() + this.distributedFireAngle);
        const hull = this.muzzleSource();
        muzzleOffset.add(geometry.rotateVec2(new Vector2(0, hull.art.turretOffset), hull.direction));
        return new Vector3(muzzleOffset.x, this.flh.vertical, -muzzleOffset.y);
    }
    /**
     * The damage a DiskLaser link carries: the same terms a bullet multiplies
     * in (Projectile.computeBaseDamage - the caller's multiplier, the crate
     * firepower bonus, the promotion), taken when the shot is fired, as
     * retail hands FireWeapon's damage to DiskLaserClass::Fire (+0x3C).
     */
    private computeDiskLaserDamage(damageMultiplier: number): number {
        const bonusSource: any = this.effectSource ?? this.gameObject;
        const veteranMult = bonusSource.veteranTrait && !bonusSource.isDestroyed
            ? bonusSource.veteranTrait.getVeteranDamageMultiplier()
            : 1;
        return this.damage * damageMultiplier * this.houseFirepowerFactor() * veteranMult;
    }
    /**
     * Retail TechnoClass::Fire 0x6FDD50 (gamemd.exe.asm:1321411-1321413 and
     * 1322117-1322119): fld Owner.FirepowerMultiplier; fmul techno+0x160
     * (the crate firepower bonus); fimul damage; RoundToInt. This is the
     * house x techno product, under chop and in that order (SPEC-DIFF-6).
     * Retail applies the product only when the damage is > 0 (test edi,edi;
     * jle asm:1322113-1322114, test eax,eax; jle asm:1321406-1321407), so a
     * heal or repair weapon (RepairBullet Damage=-50) takes neither term.
     * A gunner's crate bonus is the passenger's, as before.
     * ceiling: the x damage step and its truncation stay in
     * Projectile.computeBaseDamage, which multiplies the caller's multiplier
     * and the promotion in before any truncation (see the `damage` getter).
     * Equal to retail while the product times the damage is an integer, which
     * holds at stock (every house 1.0, no crate). Upgrade path: the same as
     * the `damage` getter's.
     * An IsSonic weapon takes neither term: TechnoClass::Fire reads
     * WeaponType+0x130 and zeroes the damage, jumping past the product
     * (xor edi,edi; jmp loc_6FE3DF, asm:1322097-1322109) (SPEC-DIFF-6).
     * ceiling: the same branch zeroes a UseFireParticles weapon
     * (WeaponType+0x129, asm:1322103-1322105); this engine does not read that
     * key, so such a weapon still takes the product. Upgrade path: read
     * UseFireParticles and exempt it here.
     * A death weapon takes neither term: retail fires it through 0x70D690,
     * whose damage is fild Damage; fmul TechnoType DeathWeaponDamageModifier;
     * RoundToInt (asm:1346151-1346153), with no house multiplier and no crate
     * bonus (SPEC-DIFF-6).
     */
    private houseFirepowerFactor(): number {
        if (this.rules.damage <= 0 || this.rules.isSonic || this.type === WeaponType.DeathWeapon) {
            return 1;
        }
        const bonusSource = this.effectSource ?? this.gameObject;
        const crateFirepower = bonusSource.crateBonuses?.firepower ?? 1;
        return X87Chop.mul(firingHouse(this.gameObject).firepowerMultiplier, crateFirepower);
    }
    /**
     * The weapon's share of ArmedTrait.getHash (SPEC-NET-HASHCOV-2), in debugGetState key order.
     * Skipped: rangeBonus and bunkerRofMultiplier are set from other state on every change
     * of it; effectSource is the gunner a transport already holds. The weapon type goes in
     * as its rules name (8.2c-2): an elite or Gattling-stage swap with equal timers then
     * hashes apart (SPEC-NET-HASHCOV-6).
     */
    getHash(): number {
        const out = [this.cooldownTicks, this.burstsLeft, this.burstIndex, this.useBurstDelay ? 1 : 0];
        pushHashDouble(out, this.lateralMuzzleMult);
        pushHashDouble(out, this.distributedFireAngle);
        pushHashString(out, this.name);
        return fnv32a(out);
    }
    debugGetState(): {
        cooldownTicks: number;
        burstsLeft: number;
        burstIndex: number;
        useBurstDelay: boolean;
        lateralMuzzleMult: number;
        distributedFireAngle: number;
        name: string;
    } {
        return {
            cooldownTicks: this.cooldownTicks,
            burstsLeft: this.burstsLeft,
            burstIndex: this.burstIndex,
            useBurstDelay: this.useBurstDelay,
            lateralMuzzleMult: this.lateralMuzzleMult,
            distributedFireAngle: this.distributedFireAngle,
            name: this.name,
        };
    }
    private muzzleSource(): GameObject {
        const owner = this.gameObject;
        return owner.turretTrait ? owner : weaponShooter(owner);
    }
    getMuzzleFacing(): number {
        const gameObject = this.muzzleSource();
        if (!gameObject.isInfantry() &&
            !gameObject.isAircraft() &&
            (gameObject.isBuilding() || gameObject.isVehicle()) &&
            gameObject.turretTrait) {
            return gameObject.turretTrait.facing;
        }
        return gameObject.direction;
    }
}
