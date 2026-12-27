import { MindControlCaptureEvent } from '@/game/event/MindControlCaptureEvent';
import { RadarTrait } from "@/game/trait/RadarTrait";
import { GameObject } from './GameObject';
import { ObjectType } from '@/engine/type/ObjectType';
import { weaponShooter } from '@/game/WeaponTargeting';
import { Weapon } from '@/game/Weapon';
import { WeaponType } from '@/game/WeaponType';
import { FacingUtil } from './unit/FacingUtil';
import { Coords } from '@/game/Coords';
import { ZoneType } from './unit/ZoneType';
import { TileOccupation, LayerType } from '@/game/map/TileOccupation';
import { RadialTileFinder } from '@/game/map/tileFinder/RadialTileFinder';
import { RangeHelper } from './unit/RangeHelper';
import { TargetUtil } from './unit/TargetUtil';
import * as geometry from '@/game/math/geometry';
import { RandomTileFinder } from '@/game/map/tileFinder/RandomTileFinder';
import { clamp, lerp, pushHashDouble, pushHashString } from '@/util/math';
import { TriggerAnimEvent } from '@/game/event/TriggerAnimEvent';
import { MovementZone } from '@/game/type/MovementZone';
import { StanceType } from './infantry/StanceType';
import { MovePositionHelper } from './unit/MovePositionHelper';
import { GameSpeed } from '@/game/GameSpeed';
import { Warhead } from '@/game/Warhead';
import { ObjectRules } from '@/game/rules/ObjectRules';
import { BuildStatus } from '@/game/gameobject/BuildStatus';
import { CollisionHelper } from './unit/CollisionHelper';
import { CollisionType } from './unit/CollisionType';
import { Vector2 } from '@/game/math/Vector2';
import { Vector3 } from '@/game/math/Vector3';
import { BulletFuse, FuseVerdict } from './BulletFuse';
/** A vector as hash terms: 1 and its three doubles, or 0 when absent (SPEC-NET-HASHCOV-7). */
function pushHashVector(out: number[], vector: { x: number; y: number; z: number } | undefined): void {
    out.push(vector ? 1 : 0);
    if (vector) {
        pushHashDouble(out, vector.x);
        pushHashDouble(out, vector.y);
        pushHashDouble(out, vector.z);
    }
}
const vectorState = (vector: { x: number; y: number; z: number } | undefined) => (vector ? [vector.x, vector.y, vector.z] : null);
export enum ProjectileState {
    Travel = 0,
    Impact = 1,
    Detonation = 2
}
export class Projectile extends GameObject {
    /** Retail 0x5B20F0: the cruise altitude a VeryHigh/Airburst homing bullet holds. */
    static readonly VERY_HIGH_ELEVATION = 10;
    /** Retail BulletClass::Detonate 0x4690B0 launches every airburst sub-bullet at speed 50. */
    static readonly AIRBURST_SPEED = 0x32;
    /** The eight compass neighbours an airburst aims its first eight sub-bullets at. */
    static readonly AIRBURST_DIRECTIONS: [number, number][] = [
        [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1],
    ];
    private _fromObject?: any;
    private tileOccupation: TileOccupation;
    private state: ProjectileState;
    private detonationTimer: number;
    private collisionType: CollisionType;
    private direction: number;
    private zone: ZoneType;
    private isShrapnel: boolean;
    private isNuke: boolean;
    private baseDamageMultiplier: number;
    private veteranDamageMult: number;
    private snapToTarget: boolean;
    private targetLockLost: boolean;
    private limboTravelTicks: number;
    private homingTravelDistance: number;
    private homingTravelTicks: number;
    private velocity: Vector3;
    private fuse?: BulletFuse;
    private sonicVisitedObjects: Map<any, Set<any>>;
    private collisionHelper: CollisionHelper;
    private initialSelfPosition?: Vector3;
    private target: any;
    private fromWeapon: any;
    private fromPlayer: any;
    /**
     * A sub-bullet's parent shooter: retail 0x46A310 (c:84823-84830) and the airburst in
     * 0x4690B0 (c:84491-84581) build the child with the parent bullet's Owner (+0xB0). Set
     * only on shrapnel and airburst sub-bullets; `_fromObject` stays empty there, so the
     * flight code of a sub-bullet is unchanged. The blast names this Owner as `destroyer`,
     * and Game.destroyObject scores a kill for it when `obj` is empty (0x702D40
     * c:636174-636223, task 1.9g), so a fragment's kill gives the same XP as a direct one.
     * ceiling: the blast's `obj` stays empty, so every other reader of the source techno
     * (retaliation, NotifyAttack, the crush and the guard responses) sees no attacker for a
     * sub-bullet, where retail passes the Owner to all of them through DamageArea
     * (c:84305-84315). Upgrade path: set `obj` to the Owner once those readers' retail
     * behaviour is read.
     */
    private inheritedOwner?: any;
    /**
     * Retail BulletClass::PointerExpired 0x4684E0 nulls Owner (+0xB0) when the object that
     * leaves is that Owner (c:83357-83359). An object leaves on death and on Limbo
     * (Disappear, c:419003 and c:418541; AnnounceExpiredPointer 0x7258D0 walks every object,
     * c:664103-664116), and only the constructor and Init write +0xB0 (c:82093), so the flag
     * never clears: an unloaded shooter does not get its bullet back. `_fromObject` is kept,
     * because the flight code and the LimboLaunch return read it. Set by Game.expireBulletOwners.
     * ceiling: still on the shooter after it expired, not on the null Owner: the sonic wave
     * (`update`), the parasite infantry kill, the Ivan bomb plant and the temporal hit pass
     * `fromPlayer` with `fromObject`; the NukeMaker payload, the mind-control, magnetron,
     * airstrike, disguise and electric-assault branches and the death-weapon modifier read
     * `fromObject` (most of them stop on `isDestroyed`, none on limbo). Upgrade path: read
     * each branch's retail Owner test and move it onto `bulletOwner`.
     */
    private ownerExpired: boolean;
    private maxSpeed?: number;
    private initialTileDistToTarget?: number;
    private homingMoveDir?: Vector3;
    private aimPoint?: Vector3;
    private overshootTiles?: number;
    private lastTargetLockPosition?: Vector3;
    private speed?: number;
    private impactAnim?: string;
    get fromObject() {
        return this._fromObject;
    }
    /**
     * Retail bullet +0xB0 (Owner): the shooter, or for a sub-bullet the parent's shooter;
     * empty once that shooter died or went into limbo in flight (`ownerExpired`).
     */
    get bulletOwner(): any {
        return this.ownerExpired ? undefined : this._fromObject ?? this.inheritedOwner;
    }
    /**
     * The house a blast is made for: retail DamageArea takes Owner->Owner (+0x21C), read at
     * detonation (0x4690B0 c:84305-84308), so a shooter that changed owner in flight blasts
     * for its new house. A bullet whose Owner expired blasts for no house (house 0, c:84306).
     * A loose bullet that never had an Owner keeps the house it was launched for.
     */
    detonationHouse(): any {
        if (this.ownerExpired) {
            return undefined;
        }
        return this.bulletShooter?.owner ?? this.fromPlayer;
    }
    private get bulletShooter(): any {
        const owner = this.bulletOwner;
        return owner && weaponShooter(owner, this.fromWeapon);
    }
    /** Retail PointerExpired 0x4684E0 (c:83357-83359): `obj` leaves, and if it is the Owner, Owner = null. */
    expireOwner(obj: any): void {
        if (obj && (this.bulletOwner === obj || this.bulletShooter === obj)) {
            this.ownerExpired = true;
        }
    }
    /** A shot in flight cannot re-establish a link after its vehicle leaves the bunker. */
    get effectSource(): any {
        const source = this.fromWeapon?.effectSource;
        if (source && this.fromObject?.tankBunkerTrait && this.fromObject.tankBunkerTrait.getUnit() !== source) {
            return undefined;
        }
        return source ?? this.fromObject;
    }
    set fromObject(value: any) {
        this._fromObject = value;
        // fromWeapon is assigned before fromObject (Game.createProjectile); a gunner's
        // passenger contributes its own promotion.
        const source = this.fromWeapon?.effectSource ?? value;
        // A death weapon takes no promotion (SPEC-VET-22): retail fires it
        // through TechnoClass::ComputeCombatDamage 0x70D690, which never reads
        // VeteranCombat; only TechnoClass::Fire 0x6FDD50 does. The multiplier
        // stays 1, so sub-projectiles copied from this one carry 1 as well.
        if (source && source.veteranTrait && !source.isDestroyed &&
            this.fromWeapon?.type !== WeaponType.DeathWeapon) {
            this.veteranDamageMult = source.veteranTrait.getVeteranDamageMultiplier();
        }
    }
    get rot(): number {
        return this.fromWeapon.rules.isSonic
            ? ObjectRules.iniRotToDegsPerTick(this.iniRot)
            : this.rules.rot;
    }
    get iniRot(): number {
        return this.fromWeapon.rules.isSonic ? 10 : this.rules.iniRot;
    }
    static factory(name: string, rules: any, art: any, tileOccupation: TileOccupation): Projectile {
        return new this(name, rules, art, tileOccupation);
    }
    constructor(name: string, rules: any, art: any, tileOccupation: TileOccupation) {
        super(ObjectType.Projectile, name, rules, art);
        this.tileOccupation = tileOccupation;
        this.state = ProjectileState.Travel;
        this.detonationTimer = 0;
        this.collisionType = CollisionType.None;
        this.direction = 0;
        this.zone = ZoneType.Air;
        this.isShrapnel = false;
        this.isNuke = false;
        this.baseDamageMultiplier = 1;
        this.veteranDamageMult = 1;
        this.ownerExpired = false;
        this.snapToTarget = false;
        this.targetLockLost = false;
        this.limboTravelTicks = 0;
        this.homingTravelDistance = 0;
        this.homingTravelTicks = 0;
        this.velocity = new Vector3();
        this.sonicVisitedObjects = new Map();
        this.collisionHelper = new CollisionHelper(tileOccupation);
    }
    /**
     * SPEC-NET-HASHCOV-7, in debugGetFields key order. A projectile has no traits, so these
     * fields are its whole state in the hash. The shooter goes in as `_fromObject`, never
     * through the `fromObject` setter, which writes veteranDamageMult.
     * Skipped: tileOccupation and collisionHelper (references to the map, no state of their
     * own); impactAnim (written once, right after the projectile is created, and read only on
     * detonation); the getters rot, iniRot and effectSource (derived from the fields here).
     */
    getHashFields(out: number[]): void {
        super.getHashFields(out);
        out.push(this.state);
        // A double: `2.5 * 15` sets it to 37.5, and the countdown keeps the fraction.
        pushHashDouble(out, this.detonationTimer);
        out.push(this.collisionType);
        pushHashDouble(out, this.direction);
        out.push(this.zone, this.isShrapnel ? 1 : 0, this.isNuke ? 1 : 0);
        pushHashDouble(out, this.baseDamageMultiplier);
        pushHashDouble(out, this.veteranDamageMult);
        out.push(this.snapToTarget ? 1 : 0, this.targetLockLost ? 1 : 0, this.limboTravelTicks);
        pushHashDouble(out, this.homingTravelDistance);
        out.push(this.homingTravelTicks);
        pushHashDouble(out, this.velocity.x);
        pushHashDouble(out, this.velocity.y);
        pushHashDouble(out, this.velocity.z);
        out.push(this.fuse ? 1 : 0);
        if (this.fuse) {
            out.push(this.fuse.getHash());
        }
        out.push(this.sonicVisitedObjects.size);
        for (const [obj, tiles] of this.sonicVisitedObjects) {
            out.push(obj?.id ?? -1, tiles.size);
            for (const tile of tiles) {
                out.push(tile.rx, tile.ry);
            }
        }
        pushHashVector(out, this.initialSelfPosition);
        out.push(this.target?.obj?.id ?? -1, this.target?.tile?.rx ?? -1, this.target?.tile?.ry ?? -1);
        pushHashString(out, this.fromWeapon?.rules?.name);
        out.push(this._fromObject?.id ?? -1, this.inheritedOwner?.id ?? -1, this.ownerExpired ? 1 : 0);
        pushHashString(out, this.fromPlayer?.name);
        pushHashDouble(out, this.maxSpeed);
        pushHashDouble(out, this.initialTileDistToTarget);
        pushHashVector(out, this.homingMoveDir);
        pushHashVector(out, this.aimPoint);
        pushHashVector(out, this.lastTargetLockPosition);
        pushHashDouble(out, this.overshootTiles);
        pushHashDouble(out, this.speed);
    }
    debugGetFields(): Record<string, unknown> {
        return {
            ...super.debugGetFields(),
            state: this.state,
            detonationTimer: this.detonationTimer,
            collisionType: this.collisionType,
            direction: this.direction,
            zone: this.zone,
            isShrapnel: this.isShrapnel,
            isNuke: this.isNuke,
            baseDamageMultiplier: this.baseDamageMultiplier,
            veteranDamageMult: this.veteranDamageMult,
            snapToTarget: this.snapToTarget,
            targetLockLost: this.targetLockLost,
            limboTravelTicks: this.limboTravelTicks,
            homingTravelDistance: this.homingTravelDistance,
            homingTravelTicks: this.homingTravelTicks,
            velocity: vectorState(this.velocity),
            fuse: this.fuse?.debugGetState() ?? null,
            sonicVisitedObjects: [...this.sonicVisitedObjects].map(([obj, tiles]) => [obj?.id ?? -1, [...tiles].map((tile: any) => [tile.rx, tile.ry])]),
            initialSelfPosition: vectorState(this.initialSelfPosition),
            targetObj: this.target?.obj?.id ?? -1,
            targetRx: this.target?.tile?.rx ?? -1,
            targetRy: this.target?.tile?.ry ?? -1,
            fromWeapon: this.fromWeapon?.rules?.name ?? null,
            fromObject: this._fromObject?.id ?? -1,
            inheritedOwner: this.inheritedOwner?.id ?? -1,
            ownerExpired: this.ownerExpired,
            fromPlayer: this.fromPlayer?.name ?? null,
            maxSpeed: this.maxSpeed ?? null,
            initialTileDistToTarget: this.initialTileDistToTarget ?? null,
            homingMoveDir: vectorState(this.homingMoveDir),
            aimPoint: vectorState(this.aimPoint),
            lastTargetLockPosition: vectorState(this.lastTargetLockPosition),
            overshootTiles: this.overshootTiles ?? null,
            speed: this.speed ?? null,
        };
    }
    onSpawn(game: any): void {
        super.onSpawn(game);
        this.initialSelfPosition = this.position.worldPosition.clone();
        if (!this.target.obj ||
            this.fromWeapon.type === WeaponType.DeathWeapon ||
            this.fromWeapon.rules.limboLaunch ||
            (!this.isHoming() && this.fromWeapon.speed === Number.POSITIVE_INFINITY) ||
            this.rules.inaccurate ||
            this.rules.arcing ||
            this.rules.flakScatter ||
            this.isPrismSupportBeam(game)) {
        }
        else {
            let damage = this.computeBaseDamage(game);
            if (damage > 0) {
                damage = this.fromWeapon.warhead.computeDamage(damage, this.target.obj, game);
                this.target.obj.healthTrait?.projectDamage(damage);
            }
        }
        // Retail BulletClass::MoveTo 0x468670 arms the fuse once, at launch, off
        // the target point of that moment - and an aircraft target arms it at once.
        this.fuse = new BulletFuse(this.position.worldPosition, this.target.getWorldCoords(), this.target.obj?.isAircraft() ? 0 : this.rules.arm);
        game.afterTick(new SetLaunchSpeed(this, game), 'projectile-launch-speed', this);
        if (this.isHoming()) {
            if (this.iniRot === 1) {
                this.homingMoveDir = this.target
                    .getWorldCoords()
                    .clone()
                    .sub(this.position.worldPosition);
            }
        }
        else if (this.rules.vertical) {
            const pos = this.position.clone();
            pos.tileElevation = this.fromWeapon.warhead.rules.nukeMaker
                ? Coords.worldToTileHeight(this.fromWeapon.projectileRules.detonationAltitude)
                : 0;
            this.aimPoint = pos.worldPosition.clone();
        }
        else {
            const initialTargetPos = this.target.getWorldCoords().clone();
            game.afterTick(new AimProjectile(this, game, initialTargetPos), 'projectile-aim', this);
        }
    }
    setLaunchSpeed(game: any): void {
        const rangeHelper = new RangeHelper(this.tileOccupation);
        const tileDistance = rangeHelper.distance2(this.target.getWorldCoords(), this as any) / Coords.LEPTONS_PER_TILE;
        this.initialTileDistToTarget = tileDistance;
        this.maxSpeed = this.computeMaxSpeed(this.fromWeapon.speed, tileDistance, this.getGravity(game));
    }
    aimAtLaunch(game: any, initialTargetPos: Vector3): void {
        const targetMovement = this.target.getWorldCoords().clone().sub(initialTargetPos);
        const targetMoved = targetMovement.length() > Coords.LEPTONS_PER_TILE;
        let aimPoint = targetMoved
            ? initialTargetPos
            : this.target.obj?.isUnit() &&
                this.target.obj.moveTrait.velocity.length() &&
                isFinite(this.maxSpeed!)
                ? this.computeAimPointVersusMovingTarget(this.target.obj, this.maxSpeed!, this.position.worldPosition, game.map)
                : this.target.getWorldCoords().clone();
        this.aimPoint = aimPoint;
        this.snapToTarget = !targetMoved &&
            isFinite(this.maxSpeed!) &&
            !this.fromWeapon.warhead.rules.sonic &&
            !this.rules.airburst;
        if (this.rules.inaccurate || this.rules.flakScatter) {
            this.adjustAimForBallisticScatter(game, aimPoint);
            this.snapToTarget = false;
        }
        if (!targetMoved && this.rules.arcing) {
            if (this.rules.inaccurate) {
                this.overshootTiles = this.calculateInaccurateBallisticOvershoot(game);
                this.snapToTarget = false;
            }
            else if (this.target.obj?.isVehicle() &&
                this.target.obj.moveTrait.isMoving()) {
                this.overshootTiles = this.calculateBallisticOvershootVsMoving(game, this.target.obj);
                if (this.overshootTiles) {
                    this.snapToTarget = false;
                }
            }
        }
        const toTarget = aimPoint.clone().sub(this.position.worldPosition);
        if (toTarget.length() < this.fromWeapon.speed) {
            this.update(game);
        }
    }
    private adjustAimForBallisticScatter(game: any, aimPoint: Vector3): void {
        let scatter = game.rules.combatDamage.ballisticScatter;
        let scatterAmount: number;
        if (this.rules.flakScatter) {
            if (this.rules.inviso) {
                scatter *= 2;
            }
            scatterAmount = game.generateRandom() * scatter;
        }
        else {
            scatterAmount = scatter / 2 + game.generateRandom() * (scatter / 2);
        }
        let scatterDistance = scatterAmount * Coords.LEPTONS_PER_TILE;
        if (this.rules.flakScatter) {
            const distanceToTarget = aimPoint.clone().sub(this.initialSelfPosition!).length();
            scatterDistance *= distanceToTarget / (this.fromWeapon.range * Coords.LEPTONS_PER_TILE);
        }
        const scatterVec = geometry.rotateVec2(new Vector2(scatterDistance, 0), game.generateRandomInt(0, 360));
        const scatterTile = Coords.vecWorldToGround(aimPoint)
            .add(scatterVec)
            .multiplyScalar(1 / Coords.LEPTONS_PER_TILE)
            .floor();
        if (game.map.tiles.getByMapCoords(scatterTile.x, scatterTile.y)) {
            aimPoint.add(new Vector3(scatterVec.x, 0, scatterVec.y));
        }
    }
    private calculateBallisticOvershootVsMoving(game: any, target: any): number {
        const toTarget = this.target
            .getWorldCoords()
            .clone()
            .sub(this.initialSelfPosition!);
        const toTargetGround = Coords.vecWorldToGround(toTarget);
        const velocityGround = Coords.vecWorldToGround(target.moveTrait.velocity);
        const angle = geometry.angleDegBetweenVec2(toTargetGround, velocityGround);
        const angleFactor = (angle > 90 ? 180 - angle : angle) / 90;
        const distance = toTarget.length() / Coords.LEPTONS_PER_TILE;
        const overshootChance = (angleFactor * distance) / 5;
        return game.generateRandom() <= overshootChance ? 2 * Math.min(1, distance / 5) : 0;
    }
    private calculateInaccurateBallisticOvershoot(game: any): number {
        return game.generateRandom() <= 0.5 ? 2 : 0;
    }
    update(game: any): void {
        if (this.maxSpeed === undefined)
            return;
        super.update(game);
        if (this.state === ProjectileState.Impact) {
            if (this.detonationTimer > 0) {
                this.detonationTimer--;
            }
            else {
                this.detonate(game, this.collisionType);
            }
            return;
        }
        const oldVelocity = this.velocity.clone();
        const oldPosition = this.position.clone();
        this.velocity.set(0, 0, 0);
        if (this.fromWeapon.rules.limboLaunch) {
            if (!this.fromObject) {
                throw new Error("Limbo launch projectile must be fired from a unit");
            }
            if (this.fromObject.isDestroyed) {
                game.destroyObject(this);
                return;
            }
        }
        const currentSpeed = this.updateSpeed(this.maxSpeed);
        this.speed = currentSpeed;
        let targetPos = this.target.getWorldCoords();
        if (this.lastTargetLockPosition &&
            (this.targetLockLost ||
                targetPos.clone().sub(this.lastTargetLockPosition).length() >= Coords.LEPTONS_PER_TILE)) {
            targetPos = this.lastTargetLockPosition;
            this.targetLockLost = true;
        }
        else {
            this.lastTargetLockPosition = targetPos.clone();
        }
        if (this.isHoming()) {
            if (this.target.obj?.isUnit() &&
                (this.target.obj.isDestroyed ||
                    this.target.obj.isCrashing ||
                    !this.target.obj.isSpawned) &&
                (this.fromWeapon.rules.limboLaunch ||
                    this.homingTravelDistance >= 2 * Coords.LEPTONS_PER_TILE)) {
                this.detonate(game);
                return;
            }
            if (!this.homingMoveDir) {
                const facingCoords = FacingUtil.toMapCoords(this.direction);
                this.homingMoveDir = new Vector3(facingCoords.x, 0, facingCoords.y);
                if (this.fromObject?.isAircraft()) {
                    this.homingMoveDir.y = -9999999;
                    this.homingMoveDir.normalize();
                }
            }
            if (this.fromWeapon.rules.limboLaunch) {
                if (!this.targetLockLost) {
                    if (this.limboTravelTicks > 10) {
                        this.position.moveToLeptons(this.target.obj.position.getMapPosition());
                        this.position.tileElevation = this.target.obj.position.tileElevation;
                        this.detonate(game);
                        return;
                    }
                    this.limboTravelTicks++;
                }
            }
            else if (!this.isInHomingRange(targetPos, game)) {
                this.detonate(game);
                return;
            }
            const rangeHelper = new RangeHelper(this.tileOccupation);
            const tileDistance = Math.floor(rangeHelper.distance2(targetPos, this as any) / Coords.LEPTONS_PER_TILE);
            const shouldTurn = tileDistance > 2 && this.iniRot > 1;
            const toTarget = targetPos.clone().sub(this.position.worldPosition);
            let verticalAdjustment = 0;
            if (this.homingTravelTicks >= this.rules.courseLockDuration) {
                if (shouldTurn) {
                    geometry.rotateVec3Towards(this.homingMoveDir, new Vector3(toTarget.x, this.homingMoveDir.y, toTarget.z), this.rot);
                    // Retail 0x5B20F0: a homing bullet starts climbing at 3 cells,
                    // 6 with VeryHigh (Airburst climbs at any distance), and then
                    // holds 10 levels instead of the min(cells, 5) ramp.
                    if (!this.rules.level &&
                        (this.rules.airburst || !this.rules.veryHigh || tileDistance > 5)) {
                        const targetElevation = this.rules.veryHigh || this.rules.airburst
                            ? Projectile.VERY_HIGH_ELEVATION
                            : clamp(Math.floor(this.initialTileDistToTarget!) - 1, 0, 2) + clamp(tileDistance - 2, 0, 3);
                        const bridgeElevation = this.tileOccupation.getBridgeOnTile(this.tile)?.tileElevation ?? 0;
                        const elevationDiff = targetElevation - (this.position.tileElevation - bridgeElevation);
                        if (elevationDiff) {
                            const maxElevationChange = 0.25 + (6 / this.iniRot) * 0.1;
                            verticalAdjustment = Coords.tileHeightToWorld(Math.sign(elevationDiff) * Math.min(Math.abs(elevationDiff), maxElevationChange));
                        }
                    }
                }
                else {
                    geometry.rotateVec3Towards(this.homingMoveDir, toTarget, this.rot);
                }
            }
            this.direction = FacingUtil.fromMapCoords(new Vector2(this.homingMoveDir.x, this.homingMoveDir.z));
            const distanceToTarget = toTarget.length();
            const moveDistance = Math.min(distanceToTarget, currentSpeed);
            this.homingTravelDistance += moveDistance;
            this.homingTravelTicks++;
            let shouldDetonate = false;
            let collisionType = CollisionType.None;
            let collisionTarget: any;
            if (moveDistance >= 1) {
                const moveVector = this.homingMoveDir.clone().setLength(moveDistance);
                if (verticalAdjustment) {
                    moveVector.y += verticalAdjustment;
                }
                if (moveDistance === currentSpeed) {
                    this.velocity.copy(moveVector);
                }
                const newPos = moveVector.clone().add(this.position.worldPosition);
                if (game.map.mapBounds.isWithinHardBounds(newPos)) {
                    this.position.moveByLeptons3(moveVector);
                }
                else {
                    shouldDetonate = true;
                }
                const collision = this.checkObstacles(oldPosition, game);
                collisionType = collision.type;
                collisionTarget = collision.target;
                if (collisionType || moveDistance < currentSpeed) {
                    shouldDetonate = true;
                }
            }
            else {
                this.position.moveByLeptons3(toTarget);
                shouldDetonate = true;
            }
            const verdict = this.checkFuse();
            let movedOntoTarget = false;
            if (verdict !== FuseVerdict.Flying) {
                shouldDetonate = true;
                // Retail runs the move after a same-tick collision's own
                // SetLocation (BulletClass_Update_0x4666E0.c:643/:650 vs
                // :713-714), so the move wins over the wall and deck snaps.
                movedOntoTarget = this.moveOntoFusedTarget(game, verdict);
                if (movedOntoTarget) {
                    // The blast is at the target now, not where the bullet
                    // collided: the detonation zone comes from the new spot.
                    collisionType = CollisionType.None;
                }
            }
            if (shouldDetonate) {
                if (!movedOntoTarget) {
                    if (collisionTarget && collisionType === CollisionType.Wall) {
                        const wallPos = collisionTarget.position.worldPosition;
                        this.position.moveByLeptons3(wallPos.clone().sub(this.position.worldPosition));
                    }
                    this.snapToBridgeDeck(collisionType, collisionTarget);
                }
                this.collisionType = collisionType;
                this.detonate(game, collisionType);
            }
        }
        else {
            const toAimPoint = this.aimPoint!
                .clone()
                .sub(this.position.worldPosition);
            if (!this.rules.vertical) {
                this.direction = FacingUtil.fromMapCoords(new Vector2(toAimPoint.x, toAimPoint.z));
            }
            if (this.rules.arcing) {
                toAimPoint.y = 0;
            }
            const moveDistance = Math.min(toAimPoint.length(), currentSpeed);
            toAimPoint.setLength(moveDistance);
            if (this.rules.arcing) {
                const currentOffset = Coords.vecWorldToGround(this.position.worldPosition
                    .clone()
                    .sub(this.initialSelfPosition!)
                    .add(toAimPoint));
                const totalOffset = this.aimPoint!
                    .clone()
                    .sub(this.initialSelfPosition!);
                const currentDistance = currentOffset.length();
                const totalDistance = Coords.vecWorldToGround(totalOffset).length();
                const targetHeight = totalOffset.y;
                const gravity = this.getGravity(game);
                // A target straight above or below the muzzle leaves no arc: the shell goes to the aim
                // point at once. The arc formula divides by the distance and gave the blast a NaN height.
                toAimPoint.y = totalDistance === 0
                    ? this.aimPoint!.y - this.position.worldPosition.y
                    : (((targetHeight / totalDistance) * currentSpeed + ((gravity / 2) * totalDistance) / currentSpeed) * currentDistance) / currentSpeed -
                        (gravity * (currentDistance / currentSpeed) * (currentDistance / currentSpeed)) / 2 +
                        this.initialSelfPosition!.y -
                        this.position.worldPosition.y;
            }
            let shouldDetonate = false;
            const newPos = toAimPoint.clone().add(this.position.worldPosition);
            if (game.map.isWithinHardBounds(newPos)) {
                this.position.moveByLeptons3(toAimPoint);
            }
            else {
                shouldDetonate = true;
            }
            let collisionType = CollisionType.None;
            let collisionTarget: any;
            if (moveDistance >= 1) {
                if (moveDistance !== currentSpeed && !this.overshootTiles) {
                }
                else {
                    this.velocity.copy(toAimPoint);
                }
                const collision = this.checkObstacles(oldPosition, game);
                collisionType = collision.type;
                collisionTarget = collision.target;
                if (collisionType || moveDistance < currentSpeed) {
                    shouldDetonate = true;
                }
            }
            else {
                shouldDetonate = true;
            }
            const verdict = this.checkFuse();
            let movedOntoTarget = false;
            if (verdict !== FuseVerdict.Flying) {
                shouldDetonate = true;
                // Retail's move runs after a same-tick collision's SetLocation
                // (BulletClass_Update_0x4666E0.c:643/:650 vs :713-714): it wins.
                movedOntoTarget = this.moveOntoFusedTarget(game, verdict);
                if (movedOntoTarget) {
                    // The blast is at the target now, not where the bullet
                    // collided: the detonation zone comes from the new spot.
                    collisionType = CollisionType.None;
                }
            }
            if (shouldDetonate) {
                if (movedOntoTarget) {
                    // The fuse already put the bullet on the live target: no
                    // collision snap, overshoot or aim-point snap moves it off again.
                }
                else if (collisionType) {
                    if (collisionTarget && collisionType === CollisionType.Wall) {
                        const wallPos = collisionTarget.isBuilding()
                            ? Coords.tile3dToWorld(collisionTarget.tile.rx + 0.5, collisionTarget.tile.ry + 0.5, collisionTarget.tile.z)
                            : collisionTarget.position.worldPosition;
                        this.position.moveByLeptons3(wallPos.clone().sub(this.position.worldPosition));
                    }
                    this.snapToBridgeDeck(collisionType, collisionTarget);
                }
                else if (this.overshootTiles) {
                    const overshootVec = Coords.vecWorldToGround(oldVelocity).setLength(this.overshootTiles * Coords.LEPTONS_PER_TILE);
                    geometry.rotateVec2(overshootVec, game.generateRandomInt(-45, 45));
                    const overshootPos = Coords.vecGroundToWorld(overshootVec).add(this.position.worldPosition);
                    if (!game.map.isWithinHardBounds(overshootPos)) {
                        game.unspawnObject(this);
                        return;
                    }
                    this.position.moveByLeptons(overshootVec.x, overshootVec.y);
                }
                else if (this.snapToTarget && !this.targetLockLost) {
                    if (!game.map.isWithinHardBounds(targetPos)) {
                        game.unspawnObject(this);
                        return;
                    }
                    this.position.moveByLeptons3(targetPos.clone().sub(this.position.worldPosition));
                }
                this.collisionType = collisionType;
                if (this.isNuke) {
                    // Retail BulletClass::Update 0x467EA7: NUKE warhead impact raises SuperweaponActivated at the bullet cell.
                    game.traits.get(RadarTrait).addSuperweaponActivatedEvent(this.tile, game);
                    this.state = ProjectileState.Impact;
                    this.detonationTimer = 2.5 * GameSpeed.BASE_TICKS_PER_SECOND;
                }
                else {
                    this.detonate(game, collisionType);
                }
            }
        }
        const warhead = this.fromWeapon.warhead;
        if (warhead.rules.sonic) {
            const sonicRadius = (11 / 30) * Coords.LEPTONS_PER_TILE;
            const sonicPos = this.position.worldPosition
                .clone()
                .add(this.velocity.clone().setLength(sonicRadius));
            const sonicTile = Coords.vecWorldToGround(sonicPos)
                .multiplyScalar(1 / Coords.LEPTONS_PER_TILE)
                .floor();
            const tile = game.map.tiles.getByMapCoords(sonicTile.x, sonicTile.y);
            if (tile && tile !== this.fromObject?.tile) {
                const tileZone = game.map.getTileZone(tile);
                for (const obj of game.map.getGroundObjectsOnTile(tile)) {
                    if ((!obj.isUnit() || !obj.onBridge) &&
                        (!obj.isTechno() ||
                            !obj.rules.typeImmune ||
                            obj.owner !== this.fromPlayer ||
                            obj.name !== this.fromObject?.name) &&
                        (!obj.isAircraft() || !obj.rules.spawned) &&
                        warhead.canDamage(obj, tile, tileZone)) {
                        let visitedTiles = this.sonicVisitedObjects.get(obj) ?? new Set();
                        visitedTiles.add(tile);
                        this.sonicVisitedObjects.set(obj, visitedTiles);
                    }
                }
            }
            for (const [obj, tiles] of this.sonicVisitedObjects) {
                for (const visitedTile of tiles) {
                    if (game.map.tileOccupation.isTileOccupiedBy(visitedTile, obj) &&
                        obj.isSpawned) {
                        let damage = this.fromWeapon.rules.ambientDamage *
                            this.veteranDamageMult *
                            this.baseDamageMultiplier;
                        damage = warhead.computeDamage(damage, obj, game);
                        warhead.inflictDamage(damage, obj, {
                            player: this.fromPlayer,
                            weapon: this.fromWeapon,
                            obj: this.fromObject,
                        }, game, obj !== this.target.obj);
                    }
                }
            }
        }
    }
    private isHoming(): boolean {
        return !!this.rot && !this.rules.arcing;
    }
    /** Retail 0x48ACF0: a Floater bullet falls at half the rules gravity. */
    private getGravity(game: any): number {
        return game.rules.audioVisual.gravity * (this.rules.floater ? 0.5 : 1);
    }
    /**
     * One tick of the proximity fuse; anything but Flying means detonate here.
     * Retail BulletClass::Update 0x4666E0 runs it for every homing bullet but
     * only for a non-homing one that declares `Ranged=yes`, and `Dropping=yes`
     * makes the bullet fly on through any verdict.
     */
    private checkFuse(): FuseVerdict {
        if (!this.fuse || (this.iniRot < 1 && !this.rules.ranged)) {
            return FuseVerdict.Flying;
        }
        const verdict = this.fuse.advance(this.position.worldPosition);
        return this.rules.dropping ? FuseVerdict.Flying : verdict;
    }
    /**
     * Retail BulletClass::Update 0x4666E0 (BulletClass_Update_0x4666E0.c:682-714)
     * puts a fused bullet onto its target's live position (`Target->vt+0x48`
     * into `SetLocation` `vt+0x1b4`) before `Explode` 0x468D80. The fuse point
     * itself was recorded at launch, so without this a missile at a target that
     * moved since would burst where the target used to be.
     *
     * The block runs when there is a target, the verdict is Hit or `local_199`
     * is set, and the type is neither `Airburst` (+0x294) nor `Inaccurate`
     * (+0x2a2). So a Missed verdict never moves the bullet here. A collision
     * on the same tick does not stop it: :676 sends a collided bullet into the
     * block too, and the move comes after the collision's own SetLocation.
     * There is no target-lock condition either - a chronoshifted target still
     * pulls the bullet in.
     *
     * Not modelled:
     * - `local_199` (set at :365 when the cell under the bullet holds its own
     *   firer), which lets a Missed verdict in too, gated by the distance
     *   (vertical difference halved, cut to a third) against
     *   `max(128, 2 * |velocity|)`.
     * - :667-672 turn a Missed verdict into Hit when the firer's type has byte
     *   +0xD94 set (the spec's JumpJet quirk; possibly BalloonHover -
     *   unresolved), so for such a firer retail moves a Missed bullet too.
     * - :676 skips a Dropping bullet only when nothing collided; with a
     *   collision a Dropping Hit would still move. checkFuse reports Flying
     *   for every Dropping bullet, and no stock non-Airburst type drops.
     * - Retail moves to `vt+0x48`, a coordinate getter that is not resolved;
     *   it is `getWorldCoords()` here.
     *
     * @returns whether the bullet was moved
     */
    private moveOntoFusedTarget(game: any, verdict: FuseVerdict): boolean {
        if (verdict !== FuseVerdict.Hit || this.rules.airburst || this.rules.inaccurate) {
            return false;
        }
        // Retail clears Target when the object dies; a limboed one is gone too.
        const targetObj = this.target.obj;
        if (targetObj && (targetObj.isDestroyed || !targetObj.isSpawned)) {
            return false;
        }
        const targetPos = this.target.getWorldCoords();
        if (!game.map.isWithinHardBounds(targetPos)) {
            return false;
        }
        this.position.moveByLeptons3(targetPos.clone().sub(this.position.worldPosition));
        return true;
    }
    private isInHomingRange(targetPos: Vector3, game: any): boolean {
        let inRange = true;
        const targetObj = this.target.obj;
        if (targetObj?.isUnit() && this.fromObject) {
            const rangeHelper = new RangeHelper(this.tileOccupation);
            const weaponRange = rangeHelper.computeWeaponRangeVsTarget(this.fromObject, targetObj, this.fromWeapon, game.rules).range;
            if (this.fromWeapon.rules.limboLaunch) {
                inRange = rangeHelper.isInRange3(this.initialSelfPosition!, targetPos, 0, weaponRange + 0.5);
            }
            else {
                const targetSpeed = targetObj.moveTrait.velocity.length();
                if (targetSpeed) {
                    if (this.fromObject.rules.movementZone === MovementZone.Fly) {
                        if (this.speed! / targetSpeed > 5) {
                            inRange = rangeHelper.isInRange2(this.initialSelfPosition!, this.position.worldPosition, 0, weaponRange);
                        }
                    }
                    else if (isFinite(this.fromWeapon.speed) &&
                        this.fromWeapon.speed / targetObj.rules.speed > 3.5) {
                        inRange = rangeHelper.isInRange3(this.initialSelfPosition!, this.position.worldPosition, 0, weaponRange);
                    }
                }
            }
        }
        return inRange;
    }
    private updateSpeed(maxSpeed: number): number {
        let speed: number;
        if (this.isHoming() || this.rules.vertical) {
            if (this.speed === undefined) {
                speed = Math.min(maxSpeed, this.rules.acceleration);
            }
            else {
                speed = Math.min(maxSpeed, this.speed + this.rules.acceleration);
            }
        }
        else {
            speed = maxSpeed;
        }
        return speed;
    }
    private computeMaxSpeed(weaponSpeed: number, tileDistance: number, gravity: number): number {
        let maxSpeed = weaponSpeed;
        if (this.rules.arcing) {
            maxSpeed *= (1 + gravity / 6) / 2;
            const floorDistance = Math.floor(tileDistance);
            maxSpeed *= floorDistance <= 8 ? 1 : 1 + (floorDistance / 8) * 0.5;
        }
        if (this.fromWeapon.warhead.rules.sonic) {
            maxSpeed = Math.ceil((tileDistance * Coords.LEPTONS_PER_TILE) / 21);
        }
        return maxSpeed;
    }
    /**
     * Retail BulletClass::Update 0x4666E0 clamps a bullet that crossed a bridge
     * deck to `BridgeHeight + Cell::GetGroundHeight(v161)` and detonates it
     * there, not wherever the step happened to land. Warhead.detonate reads that
     * altitude to decide whether the blast hits the deck or the ground under it.
     * The ground is the one under the cell the bullet ENTERED, the same coord
     * CollisionHelper measured the crossing against.
     */
    private snapToBridgeDeck(collisionType: CollisionType, bridge: any): void {
        if (!bridge ||
            (collisionType !== CollisionType.OnBridge &&
                collisionType !== CollisionType.UnderBridge)) {
            return;
        }
        const deckHeight = Coords.tileHeightToWorld(this.position.tile.z + bridge.tileElevation);
        this.position.moveByLeptons3(new Vector3(0, deckHeight - this.position.worldPosition.y, 0));
    }
    private checkObstacles(oldPosition: any, game: any): {
        type: CollisionType;
        target?: any;
    } {
        if (this.fromWeapon.rules.limboLaunch) {
            return { type: CollisionType.None };
        }
        return this.collisionHelper.checkCollisions(this.position, oldPosition, {
            cliffs: this.rules.subjectToCliffs,
            ground: this.isHoming(),
            shore: this.rules.level,
            walls: this.rules.subjectToWalls,
            units: !this.rules.inaccurate &&
                ((owner: any) => this.fromPlayer !== owner &&
                    !game.alliances.areAllied(this.fromPlayer, owner)),
        });
    }
    private isPrismSupportBeam(game: any): boolean {
        const prismType = game.rules.general.prism.type;
        return !!prismType &&
            this.fromWeapon.type === WeaponType.Secondary &&
            !!this.fromObject?.isBuilding() &&
            this.fromObject.name === prismType;
    }

    private computeBaseDamage(game: any): number {
        const weapon = this.fromWeapon;
        const warhead = weapon.warhead;
        let damage = weapon.damage;
        if (weapon.type === WeaponType.DeathWeapon && warhead.rules.ivanBomb) {
            damage = game.rules.combatDamage.ivanDamage;
        }
        let totalDamage = damage * this.baseDamageMultiplier;
        if (weapon.type === WeaponType.DeathWeapon) {
            // Retail 0x70D690: fild Damage; fmul DeathWeaponDamageModifier;
            // call Math::RoundToInt (asm:1346151-1346153), an _ftol that
            // truncates toward zero. No veterancy term (SPEC-VET-22).
            // ceiling: baseDamageMultiplier still carries the tank bunker's
            // BunkerDamageMultiplier from Weapon.fire, which retail applies
            // only in TechnoClass::Fire. Upgrade path: skip that term for a
            // death weapon in Weapon.fire.
            if (this.fromObject) {
                totalDamage *= this.fromObject.rules.deathWeaponDamageModifier;
            }
            return Math.trunc(totalDamage);
        }
        totalDamage *= this.veteranDamageMult;
        return totalDamage;
    }
    private detonate(game: any, collisionType: CollisionType = CollisionType.None): void {
        const weapon = this.fromWeapon;
        let warhead = weapon.warhead;
        const detonationZone = this.zone = this.collisionHelper.computeDetonationZone(this.tile, this.tileElevation, collisionType);
        const detonationTile = this.tile;
        if (weapon.type === WeaponType.DeathWeapon && warhead.rules.ivanBomb) {
            warhead = new Warhead(game.rules.getWarhead(game.rules.combatDamage.ivanWarhead));
        }
        const damage = this.computeBaseDamage(game);
        game.destroyObject(this);
        this.state = ProjectileState.Detonation;
        const targetObj = this.target.obj;
        let parasiteSuccess = false;
        // Flag for a parasite warhead instantly killing infantry (distinct from vehicle parasitism; after an infantry kill the attacking unit must return to the map)
        let parasiteInfantryKill = false;
        let parasiteRefused = false;
        if (warhead.rules.parasite &&
            targetObj?.isUnit() &&
            detonationTile === targetObj.tile &&
            warhead.canDamage(targetObj, detonationTile, detonationZone)) {
            if (targetObj.isInfantry()) {
                // Attack dog and Terror Drone parasite warheads deal infinite damage to infantry for an instant kill
                const infiniteDamage = Number.POSITIVE_INFINITY;
                warhead.inflictDamage(infiniteDamage, targetObj, {
                    player: this.fromPlayer,
                    weapon: weapon,
                    obj: this.fromObject,
                }, game, true);
                // Do not set parasiteSuccess, so the attacking unit can return to the map from limbo
                parasiteInfantryKill = true;
            }
            else if (targetObj.parasiteableTrait && this.fromObject?.isUnit()) {
                if (!(this.fromWeapon instanceof Weapon)) {
                    throw new Error("Projectile with parasite warhead must have a weapon reference");
                }
                if (targetObj.parasiteableTrait.infest(this.fromObject, this.fromWeapon)) {
                    parasiteSuccess = true;
                }
                else {
                    // Retail's TryInfect 0x62A980 refuses an occupied victim
                    // (CanInfect 0x62A8E0, gamemd.exe.c:460129) and unlimbos the incoming
                    // drone (gamemd.exe.c:460206-229) without a detonation; the limboLaunch
                    // return path below puts it back.
                    parasiteRefused = true;
                }
            }
        }
        let shouldDetonate = true;
        // Skip normal warhead detonation after a vehicle infestation (taken or refused) or an infantry instant kill
        if (parasiteSuccess || parasiteRefused || parasiteInfantryKill) {
            shouldDetonate = false;
        }
        if (warhead.rules.sonic) {
            shouldDetonate = false;
        }
        if (warhead.rules.ivanBomb) {
            shouldDetonate = false;
            if (targetObj?.isTechno() &&
                targetObj.tntChargeTrait &&
                !targetObj.tntChargeTrait.hasCharge() &&
                !targetObj.isDestroyed &&
                !targetObj.warpedOutTrait.isInvulnerable()) {
                const delay = game.rules.combatDamage.ivanTimedDelay;
                targetObj.tntChargeTrait.setCharge(delay, game.currentTick, {
                    player: this.fromPlayer,
                });
            }
        }
        if (warhead.rules.bombDisarm) {
            shouldDetonate = false;
            if (targetObj?.isTechno() &&
                targetObj.tntChargeTrait?.hasCharge() &&
                !targetObj.isDestroyed) {
                targetObj.tntChargeTrait.removeCharge();
            }
        }
        if (warhead.rules.mindControl) {
            shouldDetonate = false;
            const controller = this.effectSource;
            // Retail CaptureManagerClass::CanCapture 0x471C90, clause by clause,
            // plus the two Verses/immunity gates TechnoClass::GetFireError
            // 0x6FC0B0 applies before it (@0x6FCB24 and @0x6FCB53). The house
            // test is same-OWNER only - there is no alliance clause, so an
            // ally's unit or building can be taken - and the class test is the
            // absence of MindControllableTrait, which ObjectFactory withholds
            // from an ImmuneToPsionics type. Verses is what keeps a Yuri clone
            // and the Psychic Tower ([Controller], 0 % against Wood, Steel and
            // Concrete) off structures while Yuri Prime's [ControllerBuilding]
            // (100 % across all eleven armours) takes them.
            if (controller &&
                !controller.isDestroyed &&
                controller.mindControllerTrait &&
                targetObj?.isTechno() &&
                targetObj.mindControllableTrait &&
                !targetObj.mindControllableTrait.isActive() &&
                !targetObj.mindControllableTrait.isPermanent() &&
                targetObj.owner !== controller.owner &&
                !targetObj.limboData &&
                !(targetObj.isBuilding() && targetObj.buildStatus !== BuildStatus.Ready) &&
                warhead.versesAgainst(targetObj) !== 0 &&
                warhead.canDamage(targetObj, detonationTile, detonationZone) &&
                !targetObj.invulnerableTrait.isActive()) {
                // Warhead__ApplyDamage 0x4692BD-0x46930D plays the cue only after a successful capture.
                const prevOwner = targetObj.owner;
                controller.mindControllerTrait.control(targetObj, game);
                if (targetObj.mindControllableTrait.getController() === controller) {
                    game.events.dispatch(new MindControlCaptureEvent(targetObj, controller, prevOwner));
                }
            }
        }
        if (warhead.rules.isLocomotor) {
            // Magnetron beam: no detonation — the victim is lifted and dragged
            // until the beam lets go. Retail's capture branch in
            // BulletClass::Detonate 0x4690B0 tests WhatAmI() == Unit or Aircraft
            // and has no owner or alliance test, so a force-fired Magnetron
            // lifts your own tanks (and parked aircraft) too.
            shouldDetonate = false;
            const lifter = this.fromObject?.tankBunkerTrait ? this.effectSource : this.fromObject;
            if (lifter && !lifter.isDestroyed) {
                // Retail releases the firer's CURRENT victim before it even
                // tests the new target for capture (`if (firer->LocomotorTarget)
                // ReleaseLocomotor()` at BulletClass::Detonate 0x4690B0:227-229)
                // - so a beam that lands on a target the capture gate below
                // refuses (already held or falling) still frees the old victim
                // on this same hit, not a tick late through shouldLetGo().
                const previous = lifter.magnetronVictim;
                if (previous && previous !== targetObj) {
                    previous.magnetizedTrait?.letGo();
                }
                if ((targetObj?.isVehicle() || targetObj?.isAircraft()) &&
                    !targetObj.isDestroyed &&
                    targetObj.magnetizedTrait &&
                    // Retail's capture branch gates on IsAttackedByLocomotor
                    // (target +0x6AD) being clear. ReleaseLocomotor starts the
                    // fall but does not clear that flag - only landing
                    // (End_Piggyback) does - so a victim already falling after
                    // release stays "attacked" and this beam must not re-imbue
                    // it, per MagnetizedTrait.isActive().
                    !targetObj.magnetizedTrait.isActive() &&
                    warhead.canDamage(targetObj, detonationTile, detonationZone) &&
                    !targetObj.invulnerableTrait.isActive()) {
                    targetObj.magnetizedTrait.refresh(targetObj, game, lifter, this.fromWeapon);
                }
            }
        }
        if (warhead.rules.airstrike) {
            shouldDetonate = false;
            const caller = this.effectSource;
            if (caller &&
                !caller.isDestroyed &&
                caller.airstrikeTrait &&
                targetObj?.isBuilding() &&
                !targetObj.isDestroyed) {
                // Warhead::ApplyDamage (@0x469753) gates the call on the
                // airstrike's own readiness before starting the mission.
                if (caller.airstrikeTrait.canStartMission(caller, targetObj, game)) {
                    caller.airstrikeTrait.startMission(caller, targetObj, game);
                }
            }
        }
        if (warhead.rules.psychedelic) {
            shouldDetonate = false;
            // Berserk gas: no health damage; instead all vehicles/infantry in the
            // spread go berserk. Vanilla YR derives the berserk duration (in ticks)
            // from the verses-adjusted warhead damage.
            const cellSpread = Math.max(warhead.rules.cellSpread, 0.5);
            const rangeHelper = new RangeHelper(game.map.tileOccupation);
            const affected = new Set<any>();
            const gasHouse = this.detonationHouse();
            const tileFinder = new RadialTileFinder(game.map.tiles, game.map.mapBounds, detonationTile, { width: 1, height: 1 }, 0, Math.ceil(cellSpread), () => true);
            let gasTile: any;
            while ((gasTile = tileFinder.getNextTile())) {
                for (const obj of game.map.getObjectsOnTile(gasTile)) {
                    if (affected.has(obj))
                        continue;
                    // Retail reaches the Psychedelic branch through
                    // TechnoClass::ReceiveDamage, so overlays, terrain and
                    // smudges on the cell never see the gas at all.
                    if (!obj.isTechno())
                        continue;
                    // Then the branch's own three tests, in its order: allied to
                    // the house that fired (the very first line - the drone no
                    // longer sends its own side berserk), ImmuneToPsionics
                    // (Warhead.canDamage's psychedelic clause), and the single
                    // class exclusion, Building - which is why an aircraft in
                    // the cloud DOES go berserk.
                    // The house is DamageArea's: the shooter's owner read at
                    // detonation (SPEC-PROJ-19).
                    if (obj.owner === gasHouse ||
                        game.alliances.areAllied(obj.owner, gasHouse))
                        continue;
                    if (obj.isBuilding())
                        continue;
                    if (!warhead.canDamage(obj, gasTile, detonationZone))
                        continue;
                    if (!obj.berserkTrait)
                        continue;
                    const distance = rangeHelper.distance3(obj, this.position.worldPosition) / Coords.LEPTONS_PER_TILE;
                    if (distance > cellSpread)
                        continue;
                    affected.add(obj);
                    // The falloff-adjusted damage number IS the duration in
                    // frames: ReceiveDamage assigns it straight to
                    // BerzerkDurationLeft (+0x29C) and returns before the
                    // ordinary damage path, so no hit points are ever taken.
                    // MapClass::GetTotalDamage clamps at [CombatDamage] MaxDamage.
                    let duration = warhead.computeDamage(damage, obj, game);
                    if (duration > 0) {
                        duration = lerp(duration, warhead.rules.percentAtMax * duration, Math.min(1, distance / cellSpread));
                    }
                    duration = Math.min(duration, game.rules.combatDamage.maxDamage);
                    if (duration > 0) {
                        obj.berserkTrait.refresh(duration, game);
                    }
                }
            }
            // Normal detonation is skipped, so play the gas anim manually
            if (warhead.rules.animList.length) {
                game.events.dispatch(new TriggerAnimEvent(warhead.rules.animList[0], detonationTile));
            }
        }
        if (warhead.rules.temporal) {
            shouldDetonate = false;
            const eraser = this.effectSource;
            if (eraser && !eraser.isDestroyed && this.fromObject &&
                !this.fromObject.isDestroyed &&
                targetObj?.isTechno() &&
                warhead.canDamage(targetObj, detonationTile, detonationZone)) {
                // Retail TemporalClass::Fire 0x71AF20 lets the shot through to
                // the link; the CanWarpTarget gates live in updateTarget.
                if (!targetObj.invulnerableTrait.isActive()) {
                    warhead.inflictDamage(0, targetObj, {
                        player: this.fromPlayer,
                        weapon: weapon,
                        obj: this.fromObject,
                    }, game);
                }
                eraser.temporalTrait.updateTarget(targetObj, weapon, game);
            }
        }
        if (warhead.rules.makesDisguise) {
            shouldDetonate = false;
            const firer = this.fromObject?.tankBunkerTrait ? this.effectSource : this.fromObject;
            if (firer && !firer.isDestroyed &&
                (firer.isInfantry() || firer.isVehicle()) &&
                targetObj?.isUnit() &&
                targetObj.type === firer.type) {
                firer.disguiseTrait?.disguiseAs(targetObj, firer, game);
            }
        }
        if (warhead.rules.electricAssault) {
            // Retail BulletClass::Detonate 0x4690B0 (c:84068-84081): infantry shooter,
            // building target, no owner test.
            if (this.fromObject?.isInfantry() &&
                !this.fromObject.isDestroyed &&
                targetObj?.isBuilding() &&
                !targetObj.isDestroyed &&
                targetObj.overpoweredTrait) {
                targetObj.overpoweredTrait.chargeFrom(this.fromObject);
            }
            shouldDetonate = false;
        }
        if (this.isPrismSupportBeam(game)) {
            shouldDetonate = false;
        }
        if (shouldDetonate) {
            // Retail BulletClass::Explode 0x468D80: an Airburst bullet detonates
            // once, any other repeats up to Cluster times. Each repeat lands a
            // random 256-512 leptons from the first point (0x46905F), not from the
            // last blast. Cluster defaults to 1; Cluster=0 gives a bullet that
            // never goes off at all.
            const repeats = this.rules.airburst ? 1 : this.rules.cluster;
            const firstPos = this.position.worldPosition.clone();
            let blastPos = firstPos;
            let blastTile = detonationTile;
            for (let i = 0; i < repeats; i++) {
                if (i > 0) {
                    const hop = geometry.rotateVec2(new Vector2(game.generateRandomInt(0x100, 0x200), 0), game.generateRandomInt(0, 360));
                    blastPos = firstPos.clone().add(new Vector3(hop.x, 0, hop.y));
                    const hopTile = game.map.tiles.getByMapCoords(Math.floor(blastPos.x / Coords.LEPTONS_PER_TILE), Math.floor(blastPos.z / Coords.LEPTONS_PER_TILE));
                    if (!hopTile) {
                        // A hop off the map ends the chain: there is no cell to
                        // detonate in, and retail's own loop stops on a dead bullet.
                        break;
                    }
                    blastTile = hopTile;
                }
                // Retail DamageArea gets Owner and Owner's current house (c:84305-84315). A
                // sub-bullet's Owner is the parent's shooter, named as `destroyer`: the loss
                // counters read it, and Game.destroyObject scores the kill for it when `obj` is
                // empty, as on a sub-bullet (c:636174-636223; see `inheritedOwner`).
                // An expired Owner gives a null source and a null house (c:84305-84308):
                // RegisterDestruction(null) scores nobody (c:418997, c:636174-636225).
                warhead.detonate(game, damage, blastTile, this.tileElevation, blastPos, detonationZone, collisionType, this.target, {
                    player: this.detonationHouse(),
                    weapon: weapon,
                    obj: this.ownerExpired ? undefined : this.fromObject,
                    destroyer: this.ownerExpired ? undefined : this.inheritedOwner,
                }, this.isShrapnel, this.impactAnim, undefined);
            }
        }
        // Retail BulletClass::Detonate 0x4690B0: nine sub-bullets of AirburstWeapon
        // at speed 50 - one at each compass neighbour, one on the bullet's own cell (0x469EE4).
        if (this.rules.airburst && this.rules.airburstWeapon) {
            for (const [dx, dy] of Projectile.AIRBURST_DIRECTIONS) {
                const tile = game.map.tiles.getByMapCoords(detonationTile.rx + dx, detonationTile.ry + dy);
                if (tile) {
                    this.createSubProjectile(game, game.createTarget(undefined, tile), this.rules.airburstWeapon, { speed: Projectile.AIRBURST_SPEED });
                }
            }
            this.createSubProjectile(game, game.createTarget(undefined, detonationTile), this.rules.airburstWeapon, { speed: Projectile.AIRBURST_SPEED });
        }
        if (warhead.rules.nukeMaker) {
            let nukeProjectile: Projectile;
            if (this.fromObject) {
                const nukeWeapon = Weapon.factory(Weapon.NUKE_PAYLOAD_NAME, WeaponType.Primary, this.fromObject, game.rules);
                nukeProjectile = game.createProjectile(nukeWeapon.projectileRules.name, this.fromObject, nukeWeapon, this.target, false);
            }
            else {
                nukeProjectile = game.createLooseProjectile(Weapon.NUKE_PAYLOAD_NAME, this.fromPlayer, this.target);
            }
            nukeProjectile.isNuke = true;
            nukeProjectile.impactAnim = "NUKEBALL";
            const nukeTile = this.target.tile;
            nukeProjectile.position.moveToTileCoords(nukeTile.rx + 0.5, nukeTile.ry + 0.5);
            nukeProjectile.position.tileElevation = this.position.tileElevation;
            game.spawnObject(nukeProjectile, nukeTile);
        }
        if (this.rules.shrapnelCount &&
            this.rules.shrapnelWeapon &&
            ((this.target.obj
                ? !this.target.obj.isBuilding()
                : game.map
                    .getGroundObjectsOnTile(this.target.tile)
                    .some((obj: any) => obj.isTerrain()) &&
                    !weapon.projectileRules.isAntiAir) ||
                this.isShrapnel)) {
            const shrapnelWeapon = game.rules.getWeapon(this.rules.shrapnelWeapon);
            const shrapnelProjectile = game.rules.getProjectile(shrapnelWeapon.projectile);
            let shrapnelCount = this.rules.shrapnelCount;
            const rangeHelper = new RangeHelper(game.map.tileOccupation);
            const tileFinder = new RadialTileFinder(game.map.tiles, game.map.mapBounds, detonationTile, { width: 1, height: 1 }, 1, shrapnelWeapon.range, (tile: any) => rangeHelper.isInTileRange(detonationTile, tile, shrapnelWeapon.minimumRange, shrapnelWeapon.range));
            // Retail 0x46A310 (gamemd.exe.asm:179225-179237) admits a ring-cell occupier O only
            // when O != Owner, Owner != null and !IsAlliedWithObjectHouse(Owner->House, O)
            // (0x4F9A90, asm 444366-444416: asked from the Owner's house only; false for an O
            // with no house, so terrain is admitted while there is an Owner). Owner is bullet
            // +0xB0, the shooter (ctor 0x4664C0 c:82083-82110); a fragment and the random
            // remainder carry the same Owner (c:84823-84830, c:84948-84961). The bullet's target
            // gets no exemption: the ring walk starts at ring 1, so only the target's own cell is
            // out of reach. With no Owner no occupier is picked and every fragment goes to a
            // random cell (c:84937-84961). Owner is read now, so its current house counts, and
            // a shooter that died or went into limbo in flight is no Owner (PointerExpired
            // c:83357-83359, `ownerExpired`).
            const owner = this.bulletShooter;
            const shrapnelTargets = new Set<any>();
            while (Math.floor(shrapnelCount) > 0) {
                const tile = tileFinder.getNextTile();
                if (!tile)
                    break;
                const objects = game.map.tileOccupation
                    .getObjectsOnTileByLayer(tile, shrapnelProjectile.isAntiAir ? LayerType.Air : LayerType.Ground)
                    .filter((obj: any) => owner &&
                    obj !== owner && obj !== this.bulletOwner &&
                    game.isValidTarget(obj) &&
                    (obj.isTerrain() ||
                        (obj.isTechno() &&
                            !game.isAlliedWithObject(owner, obj) &&
                            !(obj.isInfantry() && obj.stance === StanceType.Paradrop))));
                for (const obj of objects) {
                    if (!shrapnelTargets.has(obj)) {
                        shrapnelTargets.add(obj);
                        shrapnelCount = Math.max(0, shrapnelCount - 1 - (obj.isTechno() ? 0.5 : 0));
                        if (Math.floor(shrapnelCount) <= 0)
                            break;
                    }
                }
            }
            for (const target of shrapnelTargets) {
                const shrapnelTarget = game.createTarget(target.isTerrain() ? undefined : target, target.tile);
                this.createSubProjectile(game, shrapnelTarget, shrapnelWeapon.name, { isShrapnel: true });
            }
            shrapnelCount = Math.floor(shrapnelCount);
            const randomTileFinder = new RandomTileFinder(game.map.tiles, game.map.mapBounds, detonationTile, shrapnelWeapon.range, game, (tile: any) => rangeHelper.isInTileRange(detonationTile, tile, shrapnelWeapon.minimumRange, shrapnelWeapon.range));
            for (let i = 0; i < shrapnelCount; i++) {
                const tile = randomTileFinder.getNextTile();
                if (!tile)
                    break;
                const target = game.createTarget(undefined, tile);
                this.createSubProjectile(game, target, shrapnelWeapon.name, { isShrapnel: true });
            }
        }
        if (weapon.rules.limboLaunch && !parasiteSuccess && this.fromObject?.isUnit()) {
            const unit = this.fromObject;
            if (warhead.rules.parasite &&
                (this.target.obj.isVehicle() || this.target.obj?.isAircraft()) &&
                this.target.obj.parasiteableTrait) {
                this.target.obj.parasiteableTrait.beingBoarded = false;
            }
            let returnTile: any;
            let onBridge: boolean;
            const isAircraft = unit.rules.movementZone === MovementZone.Fly;
            if (isAircraft) {
                returnTile = detonationTile;
                onBridge = false;
            }
            else {
                const targetBridge = this.target.obj.isUnit() &&
                    this.target.obj.tile.onBridgeLandType &&
                    !this.target.obj.onBridge
                    ? undefined
                    : game.map.tileOccupation.getBridgeOnTile(detonationTile);
                const moveHelper = new MovePositionHelper(game.map);
                const returnTileFinder = new RadialTileFinder(game.map.tiles, game.map.mapBounds, detonationTile, { width: 1, height: 1 }, 0, 1, (tile: any) => {
                    const tileBridge = game.map.tileOccupation.getBridgeOnTile(tile);
                    return (game.map.terrain.getPassableSpeed(tile, unit.rules.speedType, unit.isInfantry(), !!tileBridge) > 0 &&
                        moveHelper.isEligibleTile(tile, tileBridge, targetBridge, detonationTile) &&
                        (tile === detonationTile ||
                            !game.map.terrain.findObstacles({ tile: tile, onBridge: targetBridge }, unit).length));
                });
                returnTile = returnTileFinder.getNextTile();
                onBridge = !!returnTile?.onBridgeLandType;
            }
            if (returnTile) {
                if (!isAircraft && this.target.obj.isUnit()) {
                    unit.onBridge = onBridge;
                    unit.position.tileElevation = onBridge
                        ? (game.map.tileOccupation.getBridgeOnTile(returnTile)?.tileElevation ?? 0)
                        : 0;
                }
                game.unlimboObject(unit, returnTile);
                if (unit.isInfantry()) {
                    unit.position.subCell = this.target.obj.position.subCell;
                }
                unit.direction = this.direction;
            }
            else {
                unit.owner.removeOwnedObject(unit);
            }
        }
    }
    /** Spawns a shrapnel or airburst sub-bullet at this bullet's own position. */
    private createSubProjectile(game: any, target: any, weaponName: string, options: {
        isShrapnel?: boolean;
        speed?: number;
    } = {}): any {
        const sub = game.createLooseProjectile(weaponName, this.fromPlayer, target);
        // Retail child +0xB0 = parent +0xB0 (0x46A310 c:84823-84830): null after the parent's
        // Owner expired, so the child blasts for no house either.
        sub.inheritedOwner = this.bulletShooter;
        sub.ownerExpired = this.ownerExpired;
        sub.isShrapnel = !!options.isShrapnel;
        if (options.speed !== undefined) {
            sub.fromWeapon.speed = options.speed;
        }
        sub.veteranDamageMult = this.veteranDamageMult;
        sub.position.moveToLeptons(this.position.getMapPosition());
        sub.position.tileElevation = this.position.tileElevation;
        game.spawnObject(sub, sub.position.tile);
        return sub;
    }
    private computeAimPointVersusMovingTarget(target: any, projectileSpeed: number, projectilePos: Vector3, map: any): Vector3 {
        const targetPos = target.position.worldPosition;
        const aimPoint = targetPos.clone();
        const targetSpeed = target.moveTrait.velocity.length();
        if (projectileSpeed < 3 * targetSpeed) {
            return targetPos.clone();
        }
        const interceptPoint = TargetUtil.computeInterceptPoint(projectilePos, projectileSpeed, targetPos, target.moveTrait.velocity);
        if (interceptPoint.length()) {
            const toIntercept = interceptPoint.clone().sub(targetPos);
            const distance = toIntercept.length();
            const travelTime = targetSpeed ? Math.ceil(distance / targetSpeed) : 0;
            const finalIntercept = targetPos.clone().add(toIntercept.setLength(travelTime * targetSpeed));
            if (map.isWithinHardBounds(finalIntercept)) {
                if (target.zone !== ZoneType.Air) {
                    finalIntercept.multiplyScalar(1 / Coords.LEPTONS_PER_TILE);
                    const pos = target.position.clone();
                    pos.moveToTileCoords(finalIntercept.x, finalIntercept.z);
                    return pos.worldPosition;
                }
                else {
                    return finalIntercept;
                }
            }
            else {
                return targetPos;
            }
        }
        return aimPoint.clone();
    }
}

export class SetLaunchSpeed {
    constructor(private readonly projectile: Projectile, private readonly game: any) {}
    run(): void {
        this.projectile.setLaunchSpeed(this.game);
    }
}

export class AimProjectile {
    constructor(private readonly projectile: Projectile, private readonly game: any, private readonly initialTargetPos: Vector3) {}
    run(): void {
        this.projectile.aimAtLaunch(this.game, this.initialTargetPos);
    }
}
