import { weaponShooter } from "@/game/WeaponTargeting";
import { DeathType } from "@/game/gameobject/common/DeathType";
import { InfDeathType } from "@/game/gameobject/infantry/InfDeathType";
import { StanceType } from "@/game/gameobject/infantry/StanceType";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { ScatterTask } from "@/game/gameobject/task/ScatterTask";
import { nextPanicFrames, scattersFromCrushWarning, scattersFromDamage } from "@/game/gameobject/unit/crush";
import { queueScatter } from "@/game/gameobject/unit/scatterContent";
import { VeteranAbility } from "@/game/gameobject/unit/VeteranAbility";
import type { HealthLevel } from "@/game/gameobject/unit/HealthLevel";
import { BridgeOverlayTypes } from "@/game/map/BridgeOverlayTypes";
import { NotifyAttack } from "@/game/trait/interface/NotifyAttack";
import { ArmorType } from "@/game/type/ArmorType";
import { CollisionType } from "@/game/gameobject/unit/CollisionType";
import { RangeHelper } from "@/game/gameobject/unit/RangeHelper";
import type { BridgeTileOccupation } from "@/game/map/bridgeLevel";
import { deckBridgeOnTile, hasDeck } from "@/game/map/bridgeLevel";
import { RadialTileFinder } from "@/game/map/tileFinder/RadialTileFinder";
import { Coords } from "@/game/Coords";
import * as MathUtils from "@/util/math";
import { FacingUtil } from "@/game/gameobject/unit/FacingUtil";
import { ObjectType } from "@/engine/type/ObjectType";
import { WarheadDetonateEvent } from "@/game/event/WarheadDetonateEvent";
import { WeaponType } from "@/game/WeaponType";
import { WeaponRules } from "@/game/rules/WeaponRules";
import { IniSection } from "@/data/IniSection";
import { ProjectileRules } from "@/game/rules/ProjectileRules";
import { AnimTerrainEffect } from "@/game/gameobject/common/AnimTerrainEffect";
import { ObjectAttackedEvent } from "@/game/event/ObjectAttackedEvent";
import { TiberiumTrait } from "@/game/gameobject/trait/TiberiumTrait";
import { X87Chop } from "@/game/math/X87Chop";
// Retail's warhead rocker, BulletClass::Detonate (gamemd.exe 0x489280).
const ROCKER_MAX_MAGNITUDE = 4;
const ROCKER_MIN_MAGNITUDE = 0.3;
const ROCKER_SOURCE_DISTANCE = 10;
// Retail DamageArea's bridge roll (see Warhead.rollBridgeDamage): the height
// window around a raised deck, in levels, and the damage stages of a piece.
const BRIDGE_ROLL_LEVELS_BELOW_DECK = 2;
const BRIDGE_ROLL_LEVELS_ABOVE_DECK = 1;
const BRIDGE_DAMAGE_STAGES = 2;
interface GameObject {
    isSpawned: boolean;
    isDisposed: boolean;
    isDestroyed: boolean;
    isCrashing: boolean;
    healthTrait?: HealthTrait;
    rules: GameObjectRules;
    position: Position;
    direction: number;
    owner: Player;
    name: string;
    zone?: ZoneType;
    overlayId?: number;
    tileElevation: number;
    onBridge?: boolean;
    isTechno(): boolean;
    isUnit(): boolean;
    isBuilding(): boolean;
    isInfantry(): boolean;
    isAircraft(): boolean;
    isVehicle(): boolean;
    isOverlay(): boolean;
    isTerrain(): boolean;
    isBridge(): boolean;
    onAttack(source: GameObject, weaponInfo?: WeaponInfo): void;
    applyRocking(facing: number, magnitude: number, sourceDistance: number): void;
    getBridge?(): GameObject;
    isTiberium?(): boolean;
    traits: { get(type: unknown): TiberiumTrait };
}
type DamageTarget = Pick<GameObject,
    "isTechno" | "isAircraft" | "isOverlay" | "isInfantry" | "isTerrain" |
    "isBuilding" | "zone" | "onBridge" | "tileElevation"
> & {
    rules: Pick<GameObjectRules, "armor" | "wall">;
    // Only overlays have isBridge, and computeDamage calls it only after isOverlay().
    isBridge?(): boolean;
};

interface TechnoObject extends GameObject {
    warpedOutTrait: WarpedOutTrait;
    invulnerableTrait: InvulnerableTrait;
    veteranTrait?: VeteranTrait;
    moveTrait: MoveTrait;
    unitOrderTrait: UnitOrderTrait;
    missileSpawnTrait?: MissileSpawnTrait;
    crashableTrait?: CrashableTrait;
    delayedKillTrait?: DelayedKillTrait;
    attackTrait?: { isAnsweringHit(): boolean };
    crateBonuses: CrateBonuses;
}
interface InfantryObject extends TechnoObject {
    stance: StanceType;
    /** The panic counter, InfantryClass+0x6D4 (PanicTrait). */
    panicTrait?: { frames: number };
    infDeathType: InfDeathType;
    deathAnimRemapHouse?: Player;
    tile: any;
}
interface HealthTrait {
    health: number;
    level: HealthLevel;
    getHitPoints(): number;
    getMaxHitPoints(): number;
    inflictDamage(amount: number, weaponInfo?: WeaponInfo, gameWorld?: GameWorld): void;
    healBy(amount: number, healer: GameObject | undefined, gameWorld: GameWorld): void;
}
interface GameObjectRules {
    naval?: boolean;
    underwater?: boolean;
    toProtect?: boolean;
    armor: ArmorType;
    warpable: boolean;
    immune: boolean;
    immuneToRadiation: boolean;
    immuneToPsionics: boolean;
    immuneToPsionicWeapons: boolean;
    immuneToPoison: boolean;
    invisibleInGame: boolean;
    fraidycat: boolean;
    fearless?: boolean;
    insignificant: boolean;
    typeImmune: boolean;
    wall: boolean;
    isHuman: boolean;
    jumpJet: boolean;
    tiberium?: boolean;
    chainReaction?: boolean;
    cost?: number;
    strength?: number;
}
interface WarheadRules {
    temporal: boolean;
    radiation: boolean;
    psychedelic: boolean;
    psychicDamage: boolean;
    poison: boolean;
    proneDamage: number;
    verses: Map<ArmorType, number>;
    wallAbsoluteDestroyer: boolean;
    wall: boolean;
    wood: boolean;
    infDeath: InfDeathType;
    affectsAllies: boolean;
    causesDelayKill: boolean;
    delayKillAtMax: number;
    delayKillFrames: number;
    rocker: boolean;
    conventional: boolean;
    emEffect: boolean;
    animList: string[];
    name: string;
    cellSpread: number;
    percentAtMax: number;
    radLevel: number;
    penetratesBunker: boolean;
    tiberium: boolean;
}
interface WeaponInfo {
    // A gas cloud can credit a player without a weapon.
    minRange?: number;
    range?: number;
    speed?: number;
    type?: WeaponType;
    rules?: WeaponRules;
    projectileRules?: ProjectileRules;
    warhead?: Warhead;
    weapon?: WeaponRules;
    obj?: GameObject;
    player?: Player;
    /**
     * Retail's destroyer techno (the TechnoClass* that 0x5F5390 receives) where it differs
     * from `obj`, the veterancy scorer: a sub-bullet's parent shooter (bullet +0xB0, 0x46A310
     * c:84823-84830) and a spawned missile itself (0x663030 c:509047). Read by
     * DestroyCounterPath.isHousePath, and by Game.destroyObject as the kill-credit scorer
     * when `obj` is empty (0x702D40 c:636174-636223, task 1.9g); retaliation and the rest
     * read `obj` only.
     */
    destroyer?: GameObject;
}
interface GameWorld {
    isCampaign?: boolean;
    houseProduction?: { respondToAttack(victim: GameObject, attacker: GameObject): void };
    map: GameMap;
    alliances: AllianceManager;
    traits: TraitContainer;
    events: EventDispatcher;
    rules: GameRules;
    gameOpts: GameOptions;
    mapRadiationTrait: MapRadiationTrait;
    animToInfantryTrait: AnimToInfantryTrait;
    gasCloudTrait: GasCloudTrait;
    destroyObject(obj: GameObject, source?: WeaponInfo, cause?: any, isDirectHit?: boolean, ignoreDefenses?: boolean): void;
    generateRandomInt(min: number, max: number): number;
    unspawnObject(obj: GameObject): void;
}
interface GameMap {
    tiles: Tile[][];
    mapBounds: Rectangle;
    tileOccupation: TileOccupation;
    getObjectsOnTile(tile: Position): GameObject[];
}
interface Player {
    isCombatant(): boolean;
    updateAnger(amount: number, house: Player, isAllied: (other: Player) => boolean): void;
}
interface Position {
    worldPosition: Vector3;
    getMapPosition(): Vector3;
    clone(): Position;
    sub(other: Vector3): Position;
}
interface Vector3 {
    x: number;
    y: number;
    z: number;
}
interface Rectangle {
    width: number;
    height: number;
}
interface WarpedOutTrait {
    isInvulnerable(): boolean;
}
interface InvulnerableTrait {
    isActive(): boolean;
}
interface VeteranTrait {
    getVeteranArmorMultiplier(): number;
    hasVeteranAbility(ability: VeteranAbility): boolean;
}
interface MoveTrait {
    reservedPathNodes: PathNode[];
    isIdle(): boolean;
}
interface PathNode {
    tile: Position;
}
interface UnitOrderTrait {
    hasTasks(): boolean;
    addTask(task: any): void;
}
interface MissileSpawnTrait {
}
interface CrashableTrait {
    crash(source?: WeaponInfo): void;
}
interface DelayedKillTrait {
    isActive(): boolean;
    activate(frames: number, weaponInfo: WeaponInfo): void;
}
interface CrateBonuses {
    armor: number;
}
interface TraitContainer {
    filter(trait: any): any[];
}
interface EventDispatcher {
    dispatch(event: any): void;
}
interface GameRules {
    audioVisual: AudioVisualRules;
    combatDamage: CombatDamageRules;
    general: { infantryVirus: string };
}
interface AudioVisualRules {
    weaponNullifyAnim: string;
    weatherConBoltExplosion: string;
}
interface CombatDamageRules {
    splashList: string[];
    c4Warhead: string;
    maxDamage: number;
    bridgeStrength: number;
    playerScatter: boolean;
}
interface GameOptions {
    destroyableBridges: boolean;
}
interface MapRadiationTrait {
    createRadSite(position: Position, level: number, spread: number): void;
}
interface AnimToInfantryTrait {
    scheduleMutation(infantry: GameObject, killer: Player | undefined, gameWorld: GameWorld): boolean;
}
interface GasCloudTrait {
    playAnimation(animName: string, tile: any, gameWorld: GameWorld, owner?: Player): void;
    spawnParticleOf(animName: string, tile: any, gameWorld: GameWorld): void;
}
interface AllianceManager {
    areAllied(player1: Player, player2: Player): boolean;
}
interface Tile {
}
interface TileOccupation extends BridgeTileOccupation {
}
export class Warhead {
    static readonly SPECIAL_WARHEAD_NAME = "Special";
    static readonly HE_WARHEAD_NAME = "HE";
    constructor(public rules: WarheadRules) { }
    canDamage(obj: GameObject, tile: object, zone: ZoneType): boolean {
        if (!obj.isSpawned || obj.isDisposed || obj.isDestroyed || obj.isCrashing) {
            return false;
        }
        if (obj.isTechno() && (obj as TechnoObject).warpedOutTrait.isInvulnerable() && !this.rules.temporal) {
            return false;
        }
        if (obj.isUnit()) {
            const unitObj = obj as TechnoObject;
            if (unitObj.moveTrait.reservedPathNodes.find(node => node.tile === tile)) {
                return false;
            }
        }
        if (!obj.healthTrait) {
            return false;
        }
        if (obj.isUnit() && obj.zone === ZoneType.Air && zone !== ZoneType.Air) {
            return false;
        }
        if (!obj.isUnit() && zone === ZoneType.Air) {
            return false;
        }
        if (obj.isBuilding() && obj.rules.invisibleInGame) {
            return false;
        }
        if ((obj.isTechno() || obj.isTerrain()) && obj.rules.immune && !this.rules.temporal) {
            return false;
        }
        if (obj.isTechno() && !obj.rules.warpable && this.rules.temporal) {
            return false;
        }
        if (this.rules.radiation && (!obj.isUnit() || obj.rules.immuneToRadiation)) {
            return false;
        }
        // ImmuneToPsionics (TechnoTypeClass+0xD35) refuses a Psychedelic warhead
        // twice in retail: TechnoClass::GetFireError 0x6FC0B0 @0x6FC410 will not
        // fire one at such a target, and the Psychedelic branch of
        // TechnoClass::ReceiveDamage 0x701900 @0x701D0B returns before the
        // berserk if one lands anyway.
        if (this.rules.psychedelic && obj.isTechno() && obj.rules.immuneToPsionics) {
            return false;
        }
        // ImmuneToPsionicWeapons (+0xD36) is the OTHER psionic immunity, and its
        // one and only read site is ReceiveDamage 0x701900 @0x701C31:
        // `if (warhead->PsychicDamage && type->ImmuneToPsionicWeapons) *pDamage = 0`.
        // [BORIS] declares ImmuneToPsionics=yes with ImmuneToPsionicWeapons=no,
        // so he cannot be controlled and the psi-wave still hurts him.
        if (this.rules.psychicDamage && (!obj.isInfantry() || obj.rules.immuneToPsionicWeapons)) {
            return false;
        }
        // Same per-damage-type shape: [VirusGas] Poison=yes vs [VIRUS]
        // ImmuneToPoison=yes. Both halves are live retail code with no stock
        // weapon firing the warhead behind them.
        if (this.rules.poison && obj.isTechno() && obj.rules.immuneToPoison) {
            return false;
        }
        if (obj.isOverlay() && BridgeOverlayTypes.isLowBridgeHead(obj.overlayId!)) {
            return false;
        }
        return true;
    }
    /**
     * The warhead's Verses against a target's own armour. WarheadRules fills all
     * eleven armours (an absent key reads 100%), so the `?? 1` never runs. Retail TechnoClass::GetFireError 0x6FC0B0 @0x6FCB53 refuses a
     * shot outright when this is zero, and CanAutoTargetObject 0x6F7CA0 refuses
     * acquisition below 0.02. Weapon selection already reads the same map
     * (AttackTrait.checkArmor), so this is for the paths that bypass selection:
     * force fire, splash onto a neighbour, open-topped gunners.
     */
    versesAgainst(target: GameObject): number {
        return this.rules.verses.get(target.rules.armor) ?? 1;
    }
    /**
     * Retail InfantryClass::ReceiveDamage @0x517FA0, before the InfDeath
     * switch: `if (pWH->InfDeath == 9 && this->GetHeight() > 0) *pDamage = 0`
     * (InfantryClass_ReceiveDamage_0x517FA0.c:66-69). A mutator cannot reach a
     * man off the ground - a paradropper still in the air, or a jumpjet
     * infantryman. A man on a bridge stands on his surface, so his height is 0
     * and he mutates normally. The test is not under IgnoreDefenses, so the
     * defence-ignoring sweep of the Genetic Mutator asks it too.
     */
    isOutOfMutateReach(target: DamageTarget): boolean {
        return (this.rules.infDeath === InfDeathType.Mutate &&
            target.isInfantry() &&
            (target.onBridge ? 0 : target.tileElevation) > 0);
    }
    /** A wall overlay or wall building: the targets DamageArea treats outside Verses and falloff. */
    private isWallHit(target: DamageTarget): boolean {
        return (target.isOverlay() || target.isBuilding()) && !!target.rules.wall;
    }
    computeDamage(baseDamage: number, target: DamageTarget, gameWorld: GameWorld, isWeatherStorm = false): number {
        let damage = baseDamage;
        if (this.isOutOfMutateReach(target)) {
            return 0;
        }
        if (damage > 0 && target.isTechno() && (target as TechnoObject).invulnerableTrait.isActive()) {
            return 0;
        }
        if (target.isAircraft()) {
            const aircraft = target as TechnoObject;
            if (aircraft.missileSpawnTrait && target.zone !== ZoneType.Air) {
                return 0;
            }
        }
        // A bridge takes no damage from the object loop at all: retail
        // DamageArea 0x489280 hurts it only through the one roll per blast in
        // rollBridgeDamage (SPEC-BRDG-34).
        if (target.isOverlay() && target.isBridge()) {
            return 0;
        }
        if (!this.rules.radiation && !this.rules.temporal && target.isInfantry()) {
            const infantry = target as InfantryObject;
            // Retail InfantryClass::ReceiveDamage 0x517FA0 (gamemd.exe.asm:498300-498315):
            // a prone (+0x6DB) infantryman hit for a positive amount takes
            // RoundToInt(damage * ProneDamage) - RoundToInt truncates - and at
            // least 1, before TechnoClass::ReceiveDamage applies Verses.
            // A negative (healing) amount and an IgnoreDefenses hit skip it;
            // no IgnoreDefenses caller reaches computeDamage (the Genetic
            // Mutator sweep calls inflictDamage directly) (SPEC-CRUSH-42g).
            if (infantry.stance === StanceType.Prone && damage > 0) {
                // fmul runs under the game's chop rounding (X87Chop): 10 x 70% is 6, not 7.
                damage = Math.max(1, Math.trunc(X87Chop.mul(damage, this.rules.proneDamage)));
            }
        }
        if (target.isTechno() || target.isOverlay() || target.isTerrain()) {
            const armorType = target.isTerrain() ? ArmorType.Wood : target.rules.armor;
            if (!(isWeatherStorm && target.isOverlay() && target.rules.wall)) {
                // `?? 1`, not `|| 1`: an explicit Verses=0% is a real zero and
                // must not fall through to the "armour not listed" default of
                // 1. [LocomotorBeam] is 0% against every building armour, and
                // with `||` a force-fired magnetic beam detonated 5000 on a
                // power plant. Selection was already right - AttackTrait.checkArmor
                // reads the same map with a plain .get() - so this only ever bit
                // the paths that bypass selection: force fire, CellSpread splash
                // onto a 0%-armour neighbour, and open-topped gunners.
                damage *= this.rules.verses.get(armorType) ?? 1;
            }
            if (damage > 0 && target.isTechno()) {
                const techno = target as TechnoObject;
                if (techno.veteranTrait) {
                    damage /= techno.veteranTrait.getVeteranArmorMultiplier();
                }
                if (damage > 0) damage /= techno.crateBonuses.armor;
            }
        }
        if (this.isWallHit(target)) {
            if (this.rules.wallAbsoluteDestroyer) {
                damage = Number.POSITIVE_INFINITY;
            }
            else if (!this.rules.wall && !(this.rules.wood && target.rules.armor === ArmorType.Wood)) {
                damage = 0;
            }
            else {
                // Retail DamageArea 0x489280 (gamemd.exe.c:110106-110115) hands
                // a wall the undiminished base damage: no Verses, no falloff.
                // Rounding stays ours (floor after, retail rounds before).
                damage = baseDamage;
            }
        }
        return damage > 0 ? Math.floor(damage) : Math.ceil(damage);
    }
    inflictDamage(damage: number, target: GameObject, weaponInfo: WeaponInfo | undefined, gameWorld: GameWorld, isDirectHit = false, preventPassengerEscape = false, buildingAnswered = false): boolean {
        const healthTrait = target.healthTrait!;
        if (damage === Number.POSITIVE_INFINITY) {
            damage = healthTrait.getHitPoints();
        }
        const hitPointsBefore = healthTrait.getHitPoints();
        const beforeLevel = healthTrait.level;
        const attacker = damage >= 0 && gameWorld.houseProduction && target.isTechno() && weaponInfo?.obj;
        // Building 0x4422BC runs before the common ReceiveDamage body, even on a fatal hit.
        if (attacker && target.isBuilding() && !buildingAnswered) gameWorld.houseProduction?.respondToAttack(target, attacker);
        healthTrait.inflictDamage(damage, weaponInfo, gameWorld);
        if (attacker && healthTrait.health && healthTrait.getHitPoints() < hitPointsBefore) {
            // 0x7027E9 needs damage state 1. A ToProtect building asks here again, after its own call.
            // Whiner alone never requests defence.
            if ((!gameWorld.isCampaign || target.rules.toProtect) && beforeLevel === healthTrait.level) {
                gameWorld.houseProduction?.respondToAttack(target, attacker);
            }
        }
        this.addHitAnger(target, weaponInfo?.obj, hitPointsBefore - healthTrait.getHitPoints(), gameWorld, weaponInfo?.weapon);
        gameWorld.traits.filter(NotifyAttack).forEach((trait: any) => {
            trait[NotifyAttack.onAttack](target, weaponInfo?.obj, gameWorld);
        });
        target.onAttack(gameWorld as any, weaponInfo);
        gameWorld.events.dispatch(new ObjectAttackedEvent(target, weaponInfo, isDirectHit, damage));
        if (!healthTrait.health) {
            this.killTarget(target, weaponInfo, gameWorld, isDirectHit, preventPassengerEscape);
            return true;
        }
        // Retail runs the scatter step last in ReceiveDamage 0x701900, and
        // only for a victim that survived; Temporal and the Iron Curtain
        // leave the function earlier (SPEC-CRUSH-41). Retail skips the Iron
        // Curtain exit when IgnoreDefenses (param_5) is set (.c:89); no path
        // here reaches this gate with IgnoreDefenses, so the test is left out.
        // ceiling: retail also returns before the step on the vtable +0x1D4
        // test (.c:100-103), unread, possibly IsBeingWarpedOut. An idle AI
        // unit frozen by the Chronosphere (warpedOutTrait) and hit here queues
        // a ScatterTask it runs when the freeze ends. Upgrade path: read +0x1D4
        // and add a warpedOutTrait term to this gate.
        if (target.isTechno() && !this.rules.temporal && !(target as TechnoObject).invulnerableTrait?.isActive()) {
            this.suppressOrScatterTarget(target as TechnoObject, weaponInfo, gameWorld);
        }
        return false;
    }
    /**
     * The death half of a lethal hit, for a target whose health is 0: the
     * warhead's InfDeath on an infantryman, the Temporal death type, then the
     * crash of a flying unit or the destroy. inflictDamage runs it after the
     * attack notifications. The defeat sweep (Game.removeAllPlayerAssets,
     * SPEC-END-19) runs it without them, because its hit has no attacker.
     * `preventPassengerEscape` is retail's ReceiveDamage argument of that
     * name: the passengers die inside and no crew leaves the wreck.
     */
    killTarget(target: GameObject, weaponInfo: WeaponInfo | undefined, gameWorld: GameWorld, isDirectHit = false, preventPassengerEscape = false, ignoreDefenses = false): void {
        if (target.isInfantry()) {
            const infantry = target as InfantryObject;
            infantry.infDeathType = this.rules.infDeath;
            if (infantry.stance === StanceType.Paradrop) {
                // Retail 0x517FA0.c:184-202: a man on the parachute dies
                // as InfDeath=3 whatever the warhead (after the JumpJet
                // test, which is also 3); InfDeath=8 first emits one particle.
                if (this.rules.infDeath === InfDeathType.Virus) {
                    this.playVirusDeath(infantry, weaponInfo, gameWorld);
                }
                infantry.infDeathType = InfDeathType.ExplodeAlt;
            }
            else if (this.rules.infDeath === InfDeathType.Mutate) {
                this.mutateOrDie(infantry, weaponInfo, gameWorld);
            }
            else if (this.rules.infDeath === InfDeathType.Virus) {
                this.playVirusDeath(infantry, weaponInfo, gameWorld);
            }
        }
        if (this.rules.temporal) {
            (target as any).deathType = DeathType.Temporal;
        }
        if (target.isUnit() && (target as TechnoObject).crashableTrait && target.zone === ZoneType.Air && !this.rules.temporal) {
            (target as TechnoObject).crashableTrait!.crash(weaponInfo);
        }
        else {
            gameWorld.destroyObject(target, weaponInfo, preventPassengerEscape || undefined, isDirectHit, ignoreDefenses);
        }
    }
    /**
     * Retail TechnoClass::ReceiveDamage @0x701900, right after
     * ObjectClass::ReceiveDamage (@0x701E4x, gamemd.exe.asm:1327957-1327985;
     * SPEC-TGT-36): when the hit has an attacker techno, the victim's house
     * calls UpdateAngerNodes @0x504790 for the attacker's house with
     *
     *   RoundToInt(Cost x (damage / Strength))
     *
     * `fild damage / fild Strength / fdivr`, then `fild Cost / fmul`, every op
     * under the chop control word, and RoundToInt @0x7C5F00 truncates. Cost is
     * TechnoTypeClass::GetCost (vtable +0xAC, `mov eax, [ecx+610h]`), the raw
     * Cost= the type read; Strength is ObjectTypeClass+0xA0. `damage` is what
     * the hit removed, so a lethal hit counts only the hit points that were
     * left. The call also runs on a hit that removed nothing: it re-picks the
     * enemy. Kills and buildings count; a capture changes the owner without a
     * hit and adds none.
     *
     * Retail leaves ReceiveDamage before this point for a Temporal warhead and
     * an Iron Curtained victim, so neither adds anger
     * (TechnoClass_ReceiveDamage_0x701900.c:88-98, :145-170; the call is :198-208).
     * ceiling: retail adds negative anger for a heal (ReceiveDamage with a
     * negative damage). Detonate here routes a negative hit to
     * HealthTrait.healBy, which adds none; the upgrade path is the same call
     * from that branch with the healed hit points negated.
     */
    private addHitAnger(target: GameObject, attacker: GameObject | undefined, applied: number, gameWorld: GameWorld, weapon?: WeaponRules): void {
        if (!attacker || attacker.isDestroyed || !attacker.isTechno() || !target.isTechno() || this.rules.temporal) {
            return;
        }
        if ((target as TechnoObject).invulnerableTrait?.isActive() || applied < 0) {
            return;
        }
        const strength = target.rules.strength ?? 0;
        if (strength <= 0) {
            return;
        }
        const victimHouse = target.owner;
        const amount = Math.trunc(X87Chop.mul(target.rules.cost ?? 0, X87Chop.div(applied, strength)));
        victimHouse.updateAnger(amount, weaponShooter(attacker, weapon).owner, (other) => gameWorld.alliances.areAllied(victimHouse, other));
    }
    /**
     * The InfDeath=9 death of InfantryClass::ReceiveDamage @0x517FA0, in
     * retail's order. Two type tests run before the InfDeath switch and so
     * before the mutation arm (InfantryClass_ReceiveDamage_0x517FA0.c):
     * - :178-183 a `JumpJet=yes` type (TechnoTypeClass+0xD94) plays
     *   [General] InfantryExplode (Rules+0x9C) whatever the warhead;
     * - :221-239 a `NotHuman=yes` type (InfantryTypeClass+0xEAD) plays the
     *   Die1 sequence. The death type stays Mutate, which
     *   sequenceMap.getDeathSequence already maps to Die1 for a non-human.
     * Neither reaches GENDEATH, so neither leaves a Brute. Only a human
     * reaches the guarded arm: the mutation animation replaces the death when
     * the cell allows it, and an ordinary Die2 death plays when it does not.
     */
    private mutateOrDie(infantry: InfantryObject, weaponInfo: WeaponInfo | undefined, gameWorld: GameWorld): void {
        if (infantry.rules.jumpJet) {
            // ExplodeAlt is this engine's InfDeath=3, the arm that draws
            // [General] InfantryExplode (sequenceMap.getDeathAnim).
            infantry.infDeathType = InfDeathType.ExplodeAlt;
            return;
        }
        if (!infantry.rules.isHuman) {
            return;
        }
        if (!gameWorld.animToInfantryTrait.scheduleMutation(infantry, weaponInfo?.player, gameWorld)) {
            infantry.infDeathType = InfDeathType.Explode;
            return;
        }
        // InfantryClass_ReceiveDamage_0x517FA0.c:352-363, arm 9 only: the
        // GENDEATH anim gets the killer's house and `LightConvert (+0xD4) =
        // ColorSchemes[house->ColorSchemeIndex]->+0x30C`, which AnimClass::Render
        // draws with (asm loc_4232A3). The renderer remaps the anim with it.
        // The house is the attacker's owner first (:353-363), the argument house otherwise.
        infantry.deathAnimRemapHouse = weaponInfo?.obj ? weaponShooter(weaponInfo.obj, weaponInfo.weapon).owner : weaponInfo?.player;
    }
    /**
     * The InfDeath=8 death of InfantryClass::ReceiveDamage @0x517FA0, in
     * retail's order (InfantryClass_ReceiveDamage_0x517FA0.c):
     * - :178-183 a `JumpJet=yes` type plays [General] InfantryExplode whatever
     *   the warhead, before any Virus arm;
     * - :186-200 a man in the Paradrop sequence, and :223-237 a `NotHuman=yes`
     *   type, build VIRUSD, emit ONE particle of its SpawnsParticle and delete
     *   the anim at once. The NotHuman death stays Die1 (sequenceMap);
     * - :286-301 everyone else: `new AnimClass(Rules->InfantryVirus)` at the
     *   victim's location, owned by the killer's house (SetOwnerHouse
     *   0x424CA0) - and with no LightConvert, so it is drawn untinted. Its
     *   SpawnsParticle=VirusCloud1 cloud is the Virus's area effect.
     */
    private playVirusDeath(infantry: InfantryObject, weaponInfo: WeaponInfo | undefined, gameWorld: GameWorld): void {
        if (infantry.rules.jumpJet) {
            infantry.infDeathType = InfDeathType.ExplodeAlt;
            return;
        }
        const animName = gameWorld.rules.general.infantryVirus;
        if (!animName) {
            return;
        }
        if (infantry.stance === StanceType.Paradrop || !infantry.rules.isHuman) {
            gameWorld.gasCloudTrait.spawnParticleOf(animName, infantry.tile, gameWorld);
            return;
        }
        // :293-301: killer->Owner, or the house argument when there is no killer object.
        gameWorld.gasCloudTrait.playAnimation(animName, infantry.tile, gameWorld, weaponInfo?.obj ? weaponShooter(weaponInfo.obj, weaponInfo.weapon).owner : weaponInfo?.player);
    }
    /**
     * Retail TechnoClass::ReceiveDamage @0x701B67 swaps the hit between a bunker
     * and the tank dug into it: a warhead without `PenetratesBunker` lands on
     * the bunker and cannot touch the tank, one with it lands on the tank and
     * cannot touch the bunker. Stock rules set the flag on five warheads -
     * [DroneJump], [Super], [Crush], [ORCAAP], [DiskWH] - which is why a Terror
     * Drone, a Floating Disc and C4-class damage are the counters to a bunkered
     * tank while ordinary fire only chips the bunker.
     */
    bunkerDamageRecipient(obj: GameObject): GameObject {
        if (!this.rules.penetratesBunker || !obj.isBuilding()) {
            return obj;
        }
        return (obj as any).tankBunkerTrait?.getUnit() ?? obj;
    }
    /**
     * What a surviving techno does after a hit.
     * - An infantryman runs InfantryClass::ReceiveDamage 0x517FA0
     *   (out/InfantryClass_ReceiveDamage_0x517FA0.c:78-122): WHEN the hit has
     *   an attacker object (param_4), Scatter(attacker's coordinate, 0, 0)
     *   (asm:499390-499398), whose filter is scattersFromCrushWarning with
     *   ignoreMission=false; one that passes runs away from the attacker
     *   (queueScatter with awayFrom). Then the panic counter
     *   (nextPanicFrames). The hit puts no one prone: PanicTrait's tick
     *   lays a non-Fraidycat down from that counter (0x5200B0).
     * - Then the scatter step of TechnoClass::ReceiveDamage 0x701900
     *   (scattersFromDamage) queues one ScatterTask with an empty coordinate,
     *   for an infantryman that did not run, and for any other Foot.
     * ceiling: retail runs the 0x701900 step first (FUN_004d7330 at c:70,
     * before the infantry block), so an infantryman can get both an empty
     * Scatter and the directed one from the same hit; here the directed one
     * replaces it, and one hit queues at most one ScatterTask. The PRNG stream
     * already differs (the roll is drawn when the ScatterTask starts), so the
     * order cannot be matched draw for draw. The infantryman's position is
     * read at that same later point: retail takes the flee bearing and the
     * swept cell from the position at the hit (asm:506299, 506486-506514),
     * while ScatterTask.onStart reads it after a walking Fraidycat finishes
     * its current step, so the run can start one cell off retail's. Drawing
     * the roll and capturing the position here, at the hit, fixes both.
     * ceiling: the same block also switches a computer-house Fraidycat on
     * Guard or Area_Guard to Hunt (c:89-93, vtable +0x1E8 with mission 0xF);
     * this engine has no mission layer to switch, so the block is left out.
     * A mission layer adds it here.
     */
    private suppressOrScatterTarget(target: TechnoObject, weaponInfo: WeaponInfo | undefined, gameWorld: GameWorld): void {
        const attacker = weaponInfo?.obj?.isTechno() ? weaponInfo.obj : undefined;
        const playerScatter = gameWorld.rules.combatDamage.playerScatter;
        let directed = false;
        if (target.isInfantry()) {
            const infantry = target as InfantryObject;
            if (attacker && scattersFromCrushWarning(infantry as any, playerScatter, gameWorld.rules as any, false)) {
                const at = attacker.position.worldPosition;
                queueScatter(gameWorld as any, infantry as any, { x: at.x, y: at.z });
                directed = true;
            }
        }
        if (!directed) {
            const answering = !!target.attackTrait?.isAnsweringHit();
            if (scattersFromDamage(target as any, playerScatter, answering)) {
                target.unitOrderTrait.addTask(new ScatterTask(gameWorld));
            }
        }
        if (target.isInfantry()) {
            const infantry = target as InfantryObject;
            const panic = infantry.panicTrait;
            if (panic && infantry.healthTrait) {
                panic.frames = nextPanicFrames(panic.frames, {
                    attacker: !!attacker,
                    fraidycat: !!infantry.rules.fraidycat,
                    fearless: !!infantry.rules.fearless ||
                        !!infantry.veteranTrait?.hasVeteranAbility(VeteranAbility.FEARLESS),
                    level: infantry.healthTrait.level,
                });
            }
        }
    }
    createDummyWeaponInfo(): WeaponInfo {
        return {
            minRange: 0,
            range: 0,
            speed: Number.POSITIVE_INFINITY,
            type: WeaponType.Primary,
            rules: new WeaponRules(new IniSection("Dummy")),
            projectileRules: new ProjectileRules(ObjectType.Projectile, new IniSection("Dummy")),
            warhead: this
        };
    }
    // `isWeatherStorm` belongs to the Weather Control storm alone: it suppresses
    // the AnimList explosion, skips verses against walls, and marks
    // the event so the renderer draws a WCLBOLT and plays thunder. It is not a
    // general "no explosion animation" switch.
    /**
     * Rocks a vehicle caught in the blast, as retail's BulletClass::Detonate does
     * (gamemd.exe 0x489280): the magnitude is the blast's own damage over 100,
     * capped at 4; a blow under 0.3 rocks nothing; and the rock source sits ten
     * leptons from the hull on the side the blast came from.
     */
    private rockVehicle(obj: GameObject, baseDamage: number, centerCoords: Vector3): void {
        if (!obj.isVehicle() || !this.rules.rocker) {
            return;
        }
        const magnitude = Math.min(baseDamage / 100, ROCKER_MAX_MAGNITUDE);
        if (magnitude <= ROCKER_MIN_MAGNITUDE) {
            return;
        }
        const facing = FacingUtil.fromMapCoords((obj.position.getMapPosition() as any)
            .clone()
            .sub(Coords.vecWorldToGround(centerCoords as any) as any) as any) - obj.direction;
        (obj as any).applyRocking(facing, magnitude, ROCKER_SOURCE_DISTANCE);
    }
    detonate(gameWorld: GameWorld, baseDamage: number, centerTile: Position & { rx: number; ry: number; z: number }, elevation: number, centerCoords: Vector3, zone: ZoneType, collisionType: CollisionType | undefined, target: {
        obj?: GameObject;
        getBridge?(): GameObject;
    }, weaponInfo: WeaponInfo | undefined, friendly: boolean, areaEffectSmudge: string | undefined, customSpread?: number, isWeatherStorm = false, explodeAnim = true): void {
        const weapon = weaponInfo?.weapon ?? this.createDummyWeaponInfo() as any;
        const sourceObj = weaponInfo?.obj;
        const sourcePlayer = weaponInfo?.player;
        const cellSpread = customSpread ? customSpread / Coords.LEPTONS_PER_TILE : this.rules.cellSpread;
        const percentAtMax = this.rules.percentAtMax;
        const processedObjects = new Set<GameObject>();
        const objectDistances = new Map<GameObject, number[]>();
        const rangeHelper = new RangeHelper(gameWorld.map.tileOccupation as any);
        // Retail MapClass::DamageArea 0x489280 (gamemd.exe.c:110080, :110115)
        // never consults the collision that produced the blast. It classifies by
        // the detonation's OWN altitude over the blast cell -
        // `blastZ > BridgeHeight/2 + Cell::GetGroundHeight(cell)`, BridgeHeight
        // = 416 leptons = BridgeLevels(4) * LevelHeight(104) - and then admits
        // only that side's occupant chain: cell->AltObject (+0xE8) above the
        // threshold, cell->FirstObject (+0xE4) at or below. Our equivalent of
        // BridgeHeight is the deck overlay's own tileElevation (Game.ts:252),
        // so the threshold is half of it. A cell with no raised deck has no
        // second chain, and `undefined` keeps the split out of the way of every
        // ordinary detonation.
        const deckElevation = deckBridgeOnTile(gameWorld.map.tileOccupation, centerTile)?.tileElevation;
        const blastOnBridge = deckElevation === undefined ? undefined : elevation > deckElevation / 2;
        const tileFinder = new RadialTileFinder(gameWorld.map.tiles as any, gameWorld.map.mapBounds as any, centerTile as any, { width: 1, height: 1 }, 0, Math.ceil(cellSpread), () => true);
        let currentTile: any;
        while ((currentTile = tileFinder.getNextTile())) {
            // ceiling: retail walks its own spread table - RoundToInt(CellSpread
            // + 0.99) rings of 0x7ED3D0/0xABD490 (gamemd.exe.c:110082-110090),
            // with no distance test - while we take the square of radius
            // ceil(CellSpread) cut to CellSpread by distance. Edge cells can
            // differ; porting the two tables is the upgrade path.
            if (rangeHelper.distance3(currentTile as any, centerTile as any) / Coords.LEPTONS_PER_TILE <= cellSpread) {
                this.reduceTiberium(currentTile, Math.trunc(baseDamage / 10), gameWorld);
            }
            for (const obj of gameWorld.map.getObjectsOnTile(currentTile)) {
                if (processedObjects.has(obj) && !obj.isBuilding())
                    continue;
                // The deck's own overlay belongs to the on-deck chain; every
                // other overlay (walls, ore, low-bridge heads) stands on the
                // ground under it. A flyer stands on neither, so the split
                // leaves it alone - retail keeps air objects out of both cell
                // chains, and filtering them here would make every AA burst
                // over a bridge harmless.
                if (blastOnBridge !== undefined && obj.zone !== ZoneType.Air &&
                    blastOnBridge !== (obj.isOverlay() ? obj.isBridge() : !!obj.onBridge))
                    continue;
                if (sourceObj && obj.isTechno() && obj.rules.typeImmune && obj.owner === sourcePlayer && obj.name === sourceObj.name)
                    continue;
                if (!this.canDamage(obj, currentTile, zone))
                    continue;
                // Off a bridge cell an overlay is only reached by a blast at its
                // own elevation; on one, the deck classification has decided
                // already and this altitude match would only re-litigate it.
                if (obj.isOverlay() && blastOnBridge === undefined && !collisionType &&
                    Math.abs(obj.tileElevation - elevation) > 0.1)
                    continue;
                let distance: number;
                if (obj.isBuilding()) {
                    distance = currentTile === centerTile ? 0 : rangeHelper.distance3(currentTile as any, centerCoords) / Coords.LEPTONS_PER_TILE;
                }
                else if (obj.isTerrain() || obj.isOverlay()) {
                    distance = rangeHelper.distance3(currentTile as any, centerTile as any) / Coords.LEPTONS_PER_TILE;
                }
                else {
                    distance = rangeHelper.distance3(obj as any, centerCoords) / Coords.LEPTONS_PER_TILE;
                }
                if (distance < 0.001)
                    distance = 0;
                if (friendly && obj.isInfantry() && sourcePlayer) {
                    if (obj.owner === sourcePlayer || gameWorld.alliances.areAllied(obj.owner, sourcePlayer)) {
                        continue;
                    }
                }
                if (!cellSpread) {
                    if (obj.isTerrain()) {
                        if (currentTile !== centerTile || !this.rules.wall)
                            continue;
                    }
                    else if (!friendly && (currentTile !== centerTile || (!obj.isBuilding() && obj !== (target.obj || target.getBridge?.())))) {
                        continue;
                    }
                }
                if (cellSpread && distance > cellSpread)
                    continue;
                processedObjects.add(obj);
                const distances = obj.isBuilding() ? (objectDistances.get(obj) || []).concat(distance) : [distance];
                objectDistances.set(obj, distances);
            }
        }
        let hasInvulnerableHit = false;
        let directHitTarget: GameObject | undefined;
        for (const hitObject of processedObjects) {
            if (hitObject.isDestroyed || hitObject.isCrashing)
                continue;
            // The bunker keeps the geometry - it is the thing standing on the
            // cells - but the hit may belong to the tank inside it.
            const obj = this.bunkerDamageRecipient(hitObject);
            let damage = this.computeDamage(baseDamage, obj, gameWorld, isWeatherStorm);
            if (baseDamage > 0 && !this.rules.affectsAllies && obj.isTechno() && sourcePlayer) {
                if (gameWorld.alliances.areAllied(obj.owner, sourcePlayer) || obj.owner === sourcePlayer) {
                    damage = 0;
                }
            }
            const buildingAnswered = !!gameWorld.houseProduction && obj.isBuilding();
            if (buildingAnswered && baseDamage >= 0 && sourceObj) gameWorld.houseProduction?.respondToAttack(obj, sourceObj);
            if (!damage)
                continue;
            for (const distance of objectDistances.get(hitObject)!) {
                let finalDamage = damage;
                const isWall = this.isWallHit(obj);
                if (cellSpread > 0 && Number.isFinite(finalDamage) && !isWall) {
                    // SPEC-WHDET-12: retail halves the measured distance for an
                    // aircraft in the air (gamemd.exe.c:110241-110244).
                    const falloffDistance = hitObject.isAircraft() && hitObject.zone === ZoneType.Air ? distance / 2 : distance;
                    finalDamage = MathUtils.lerp(finalDamage, percentAtMax * finalDamage, falloffDistance / cellSpread);
                }
                // SPEC-WHDET-13: MapClass::GetTotalDamage 0x489180 caps one hit
                // after falloff and Verses. A wall takes the raw base damage
                // and an infinite hit is the WallAbsoluteDestroyer kill.
                if (!isWall && Number.isFinite(finalDamage)) {
                    finalDamage = Math.min(finalDamage, gameWorld.rules.combatDamage.maxDamage);
                }
                if (Math.abs(finalDamage) < 1 && (!cellSpread || finalDamage / damage >= 0.25)) {
                    finalDamage = Math.sign(finalDamage);
                }
                finalDamage = finalDamage > 0 ? Math.floor(finalDamage) : Math.ceil(finalDamage);
                if (!finalDamage)
                    continue;
                const healthTrait = obj.healthTrait!;
                if (finalDamage < 0) {
                    // A heal bullet whose Owner expired heals with a null source, as retail
                    // ReceiveDamage takes negative damage from a null attacker (task 1.9h).
                    healthTrait.healBy(-finalDamage, sourceObj, gameWorld);
                    if (healthTrait.health === 100)
                        break;
                }
                else {
                    if (hitObject === target.obj && distance < 1) {
                        directHitTarget = hitObject;
                    }
                    if (this.rules.causesDelayKill && obj.isBuilding() && (obj as any).delayedKillTrait) {
                        const currentHP = healthTrait.getHitPoints();
                        if (finalDamage >= currentHP) {
                            finalDamage = currentHP - 1;
                            const delayedKill = (obj as any).delayedKillTrait;
                            if (!delayedKill.isActive()) {
                                const maxDelay = this.rules.delayKillAtMax;
                                let delayFrames = this.rules.delayKillFrames;
                                delayFrames = MathUtils.lerp(delayFrames, maxDelay * delayFrames, distance / cellSpread);
                                delayedKill.activate(delayFrames, weaponInfo);
                            }
                        }
                    }
                    if (this.inflictDamage(finalDamage, obj, weaponInfo, gameWorld, !directHitTarget, false, buildingAnswered)) {
                        break;
                    }
                    this.rockVehicle(obj, baseDamage, centerCoords);
                }
            }
            if (obj.isTechno() && (obj as TechnoObject).invulnerableTrait.isActive()) {
                hasInvulnerableHit = true;
            }
        }
        this.rollBridgeDamage(gameWorld, baseDamage, centerTile, elevation, weaponInfo);
        const radLevel = (weapon as any).rules.radLevel;
        if (radLevel > 0) {
            gameWorld.mapRadiationTrait.createRadSite(centerTile, radLevel, Math.trunc(cellSpread));
        }
        // explodeAnim = false is retail MapClass::DamageArea called bare: the
        // AnimList pick is the bullet's (BulletClass::Detonate), not the area
        // damage's, so a caller with no bullet (the DiskLaser hit) shows none.
        const animation = isWeatherStorm || !explodeAnim ? undefined :
            hasInvulnerableHit ? gameWorld.rules.audioVisual.weaponNullifyAnim :
                this.pickExplodeAnim(baseDamage, directHitTarget, zone, gameWorld, isWeatherStorm);
        if (!hasInvulnerableHit && zone === ZoneType.Ground) {
            const terrainEffect = new AnimTerrainEffect();
            if (animation)
                terrainEffect.destroyOre(animation, centerTile, gameWorld);
            if (areaEffectSmudge)
                terrainEffect.spawnSmudges(areaEffectSmudge, centerTile, gameWorld);
            if (animation)
                terrainEffect.spawnSmudges(animation, centerTile, gameWorld);
        }
        gameWorld.events.dispatch(new WarheadDetonateEvent(this, centerCoords, animation, isWeatherStorm));
    }
    /**
     * The one bridge roll of a blast - retail MapClass::DamageArea 0x489280
     * (gamemd.exe.c:110393-110483), after the object loop. The gates run in
     * retail's order: DestroyableBridges (Scenario flag, asm:1198056-1198061)
     * and the warhead's Wall (+0x144); a bridge piece on the blast cell itself
     * (a spread never reaches a neighbour's piece); for a raised deck a blast
     * height in (deck - 2 levels, deck + 1 level] (c:110435-110436, cell Level
     * +0x11B, BridgeHeight 416 = 4 levels of 104); a low span has no height
     * test. Then `Random::Range(1, BridgeStrength) < damage` on the RAW damage
     * - no Verses, no falloff, no armour. Success advances the bridge one
     * damage stage (0x587180).
     *
     * Every bridge kind has two stages before it is gone: a high deck's frame
     * goes 0-5 -> 6 -> destroyed and 9-14 -> 15 -> destroyed (0x576BA0,
     * c:312082-312161); a low span's overlay goes 74-79 -> 80 -> 100 (the
     * destroyed placeholder) through 0x57BAA0 -> 0x57BCF0 (c:316002-316031),
     * and 205-210 -> 211 -> 231 through 0x57CCF0 -> 0x57CF60 (c:317033-317062). Our piece
     * carries hit points instead of a stage, so one stage is half of them:
     * ceil(maxHP/2) twice always reaches 0, and the damaged art already
     * switches at 50% (Bridges.ts).
     *
     * One piece spans the bridge's whole 3-cell cross-section
     * (Overlay.getFoundation, one piece per row in Game.createInitialMapOverlays),
     * so damaging the blast cell's piece stages the same three cells 0x57BCF0
     * writes together.
     *
     * ceiling: three parts of retail's block are not ported (bridges.md Known
     * gaps 14-16). IonCannonWarhead passes without a draw and retries the
     * stage up to 3 times - no stock YR weapon fires it. A low-bridge head
     * cell is skipped, where 0x57BAA0 moves the stage to the centre row and
     * 0x57BCF0 turns head 92 into 93. The upgrade path is a head-aware stage
     * call beside inflictDamage.
     */
    private rollBridgeDamage(gameWorld: GameWorld, baseDamage: number, centerTile: Position, elevation: number, weaponInfo: WeaponInfo | undefined): void {
        if (!gameWorld.gameOpts.destroyableBridges || !this.rules.wall) {
            return;
        }
        const piece = gameWorld.map.getObjectsOnTile(centerTile).find((obj: GameObject) => obj.isOverlay() && obj.isBridge());
        if (!piece || piece.isDestroyed || !piece.healthTrait ||
            BridgeOverlayTypes.isLowBridgeHead(piece.overlayId!)) {
            return;
        }
        if (hasDeck(piece) && !(elevation > piece.tileElevation - BRIDGE_ROLL_LEVELS_BELOW_DECK &&
            elevation <= piece.tileElevation + BRIDGE_ROLL_LEVELS_ABOVE_DECK)) {
            return;
        }
        if (gameWorld.generateRandomInt(1, gameWorld.rules.combatDamage.bridgeStrength) >= baseDamage) {
            return;
        }
        this.inflictDamage(Math.ceil(piece.healthTrait.getMaxHitPoints() / BRIDGE_DAMAGE_STAGES), piece, weaponInfo, gameWorld);
    }
    /**
     * Retail DamageArea 0x489280 (gamemd.exe.c:110101-110103): the cell's
     * overlay must have ChainReaction (+689), and a Tiberium (+681) overlay
     * also needs a Tiberium (+328) warhead; then CellClass::ReduceTiberium
     * takes damage / 10 bails. No stock overlay has ChainReaction.
     * ceiling: retail's gate has a third term, DamageArea's 5th argument
     * (affectsTiberium, gamemd.exe.c:109860), and some callers pass 0
     * (c:32547, :32710, :104659, :104674, :596511). detonate has no such flag,
     * so every blast may reduce ore. No stock overlay has ChainReaction, so
     * stock play cannot show it; the upgrade path is a flag on detonate set by
     * those callers' counterparts.
     */
    private reduceTiberium(tile: Position, bails: number, gameWorld: GameWorld): void {
        if (bails <= 0) {
            return;
        }
        const overlay = gameWorld.map.getObjectsOnTile(tile).find((obj: GameObject) => obj.isOverlay() &&
            !!obj.rules.chainReaction && (!obj.rules.tiberium || this.rules.tiberium));
        if (!overlay?.isTiberium?.()) {
            return;
        }
        const trait = overlay.traits.get(TiberiumTrait);
        trait.removeBails(bails);
        if (!trait.getBailCount()) {
            gameWorld.unspawnObject(overlay);
        }
    }
    private pickExplodeAnim(damage: number, directHitTarget: GameObject | undefined, zone: ZoneType, gameWorld: GameWorld, isWeatherStorm: boolean): string | undefined {
        if (!damage)
            return undefined;
        if (isWeatherStorm) {
            return gameWorld.rules.audioVisual.weatherConBoltExplosion;
        }
        if (this.rules.conventional && zone === ZoneType.Water) {
            if (!directHitTarget || directHitTarget.isBuilding() ||
                (directHitTarget.isVehicle() && directHitTarget.rules.naval && directHitTarget.rules.underwater)) {
                const splashList = gameWorld.rules.combatDamage.splashList;
                const index = MathUtils.clamp(Math.floor(damage / 50), 0, splashList.length - 1);
                return splashList[index];
            }
        }
        const animCount = this.rules.animList.length;
        if (!animCount)
            return undefined;
        let animIndex: number;
        if (gameWorld.rules.combatDamage.c4Warhead === this.rules.name) {
            animIndex = animCount - 1;
        }
        else if (this.rules.emEffect) {
            animIndex = gameWorld.generateRandomInt(0, animCount - 1);
        }
        else {
            animIndex = MathUtils.clamp(Math.floor(damage / 25), 0, animCount - 1);
        }
        return this.rules.animList[animIndex];
    }
}
