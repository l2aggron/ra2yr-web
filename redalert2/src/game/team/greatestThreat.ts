import { ObjectType } from "@/engine/type/ObjectType";
import { BuildStatus } from "@/game/gameobject/BuildStatus";
import { currentMission } from "@/game/gameobject/unit/crush";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { isCrossDeckShot } from "@/game/map/bridgeLevel";
import { movementRegion, type Region } from "@/game/map/movementRegion";
import { ArmorType } from "@/game/type/ArmorType";
import { LandType } from "@/game/type/LandType";
import { Mission } from "@/game/type/Mission";
import { VhpScan } from "@/game/type/VhpScan";
import { coordsOf, distance3, isHumanControlled, type TeamGame, type TeamMember, type TeamTargetObject } from "./Team";

// 0x645BB0. Zero asks the leader to supply the weapon flags.
const quarryFlags = [0, 0, 0x20, 0x40, 8, 0x10, 0x1000, 0x2000, 0, 0x800, 0x8000, 0x10000];
export function quarryThreatFlags(quarry: number): number {
    return quarryFlags[quarry] ?? 0;
}

function weaponFlags(weapon: any): number {
    const projectile = weapon?.projectileRules;
    return (projectile?.isAntiAir ? 4 : 0) | (projectile?.isAntiGround ? 0xb8 : 0);
}

/** Unit 0x743190, Infantry 0x51E140. Aircraft go straight to Foot 0x4D9920. */
export function prepareThreatFlags(leader: TeamMember, flags: number, campaign = false): number | undefined {
    const primary: any = leader.primaryWeapon;
    const rules = leader.rules;
    // ceiling: add the medic, engineer and thief searches (0x200/0x240), the
    // VehicleThief bomb test and unarmed vehicle handling with those leaders.
    if (!primary || !leader.attackTrait || rules.engineer || primary.rules?.damage < 0) return undefined;
    if (leader.type === ObjectType.Aircraft) return flags;
    if (!(flags & 0x1b978)) {
        flags |= weaponFlags(primary);
        if (leader.type === ObjectType.Infantry || !rules.turretCount || rules.isGattling) {
            flags |= weaponFlags(leader.secondaryWeapon);
        }
    }
    if (leader.type === ObjectType.Infantry) {
        const verses = primary.warhead.rules.verses;
        if (verses.get(ArmorType.Medium) === 0 && verses.get(ArmorType.Wood) === 0) flags &= ~0xb4;
        // ceiling: veteran C4 also adds 0x20 (asm:507949-507953). No stock type grants it.
        if (rules.c4 && !isHumanControlled(leader.owner!, campaign)) flags |= 0x20;
    }
    return flags;
}

enum Mask { Infantry = 1, Vehicle = 2, Building = 4, Aircraft = 8 }
function typeMask(flags: number): number {
    return (flags & 8 ? Mask.Infantry : 0) | (flags & 0x50 ? Mask.Vehicle : 0) |
        (flags & 0x1ba60 ? Mask.Building : 0) | (flags & 4 ? Mask.Aircraft : 0);
}

function acceptsType(obj: any, mask: Mask): boolean {
    switch (obj.type) {
        case ObjectType.Aircraft: return !!(mask & Mask.Aircraft);
        case ObjectType.Infantry: return !!(mask & Mask.Infantry);
        case ObjectType.Vehicle: return !!(mask & Mask.Vehicle);
        case ObjectType.Building: {
            if (mask & Mask.Building) return true;
            if (!(mask & Mask.Vehicle) || !obj.rules.undeploysInto) return false;
            const size = obj.getFoundation();
            return size.width === 1 && size.height === 1;
        }
        default: return false;
    }
}

// GetCoords uses the foundation centre for a building, even when its tile is the corner.
function cell(game: TeamGame, obj: TeamTargetObject) {
    const pos = coordsOf(obj);
    return game.map.tiles.getByMapCoords(Math.trunc(pos.x / 256), Math.trunc(pos.y / 256));
}

/** EvaluateTarget 0x6F7CA0. Only the disguise gate may consume scenario RNG. */
export function evaluateCandidate(leader: TeamMember, candidate: any, flags: number, mask: number,
    region: Region | undefined, coordsGiven: boolean, game: TeamGame): number | undefined {
    const attack = leader.attackTrait!;
    const owner = leader.owner!;
    const rules = candidate.rules;
    if (candidate === leader || !candidate.owner || candidate.inPlayfield === false ||
        candidate.isDestroyed || candidate.limboData ||
        !game.isValidTarget(candidate) || candidate.healthTrait.getHitPoints() <= 0) return undefined;
    if (!leader.berserkTrait?.isActive() && game.isAlliedWithObject(leader, candidate)) return undefined;
    // ceiling: add AttackFriendlies, the human team owner's +0x41A/+0x41B checks and
    // the mind-controlled open transport exception when those team types are supported.
    if (!acceptsType(candidate, mask) || rules.legalTarget === false || rules.invisibleInGame) return undefined;
    const passive = candidate.owner.isNeutral; // Player derives this from Country.isPassive().
    if (passive && !game.isCampaign) return undefined;
    const building = candidate.type === ObjectType.Building;
    // Retail walls are overlays outside the TechnoClass array.
    if (building && rules.wall) return undefined;
    if (rules.insignificant && (!building || passive) &&
        !candidate.mindControllableTrait?.isActive() && !candidate.mindControllableTrait?.isPermanent()) return undefined;
    if (candidate.cloakableTrait?.isCloaked() && !game.alliances.haveSharedIntel(owner, candidate.owner)) return undefined;
    const mission = building && candidate.buildStatus === BuildStatus.BuildDown ? Mission.Selling :
        candidate.unitOrderTrait ? currentMission(candidate) : Mission.Guard;
    if (game.rules.missionControl(mission).noThreat) return undefined;
    const tile = cell(game, candidate);
    if (!tile || (region && !region(tile, !!candidate.onBridge))) return undefined;
    if (leader.rules.vhpScan === VhpScan.Strong && candidate.healthTrait.getProjectedHitPoints() <= 0) return undefined;
    if (leader.rules.landTargeting === 2 && candidate.zone !== ZoneType.Air && tile.landType !== LandType.Water) return undefined;
    const targetTile = candidate.tile ?? tile;
    if (!(flags & 0x18200) && attack.isFireIllegal(leader, game.createTarget(candidate, targetTile), game)) return undefined;
    const weapon = attack.chosenWeapon(leader, candidate, targetTile, game);
    if (!weapon || weapon.warhead.rules.verses.get(rules.armor) <= Math.fround(.02)) return undefined;

    // asm:1312619-1312656. Later refusals must still spend the blink roll.
    if (candidate.disguiseTrait?.isDisguised() &&
        !attack.canAttackThroughDisguise(leader, candidate, candidate.disguiseTrait, game, false, true, true)) return undefined;

    if ((flags & 0x200) && (!building || !rules.capturable)) return undefined;
    if ((flags & 0x40) && !rules.storage) return undefined;
    if (isCrossDeckShot(game.map.tileOccupation, {
        tile: leader.tile as any, onBridge: leader.onBridge, airborne: false,
    }, candidate)) return undefined;
    const distance = distance3(coordsOf(leader), coordsOf(candidate));
    let score = attack.vhpThreatScore(candidate, leader, weapon, distance, game, coordsGiven);
    if (flags & 0x800) {
        if (!building || !(rules.power > 0)) return undefined;
        score += 1000 * rules.power;
    }
    if ((flags & 0x1000) && building && !rules.factory) return undefined;
    if (flags & 0x2000) {
        if (!building) return undefined;
        if (rules.canBeOccupied ? !candidate.garrisonTrait?.units.length : !candidate.primaryWeapon) return undefined;
    }
    if (flags & 0x8000) {
        if (!building || !(rules.maxNumberOccupants > 0)) return undefined;
        score += 1000 * rules.maxNumberOccupants;
    }
    if (flags & 0x10000) {
        if (!building || !rules.needsEngineer) return undefined;
        score += 1000;
    }
    // ceiling: add the Suppress multiplier for custom rules. Stock never enables it.
    return score === 0 ? undefined : Math.max(1, score);
}

/** Greatest_Threat 0x6F8DF0, whole-map branch (c:629498-629741).
 * ceiling: flags 1/2 and Foot+0x688 require the range scan of row 1.6d-4. */
export function greatestThreat(leader: TeamMember, game: TeamGame, flags: number, onlyHouseEnemy: boolean): TeamMember | undefined {
    const house = leader.owner;
    if (!house || (onlyHouseEnemy && !house.enemyHouse)) return undefined;
    const prepared = prepareThreatFlags(leader, flags, game.isCampaign);
    if (prepared === undefined || !prepared) return undefined;
    const start = cell(game, leader);
    if (!start) return undefined;
    const region = leader.type === ObjectType.Aircraft ? undefined :
        movementRegion(game, leader.rules.movementZone!, start);
    // ceiling: creation id order matches live spawns. Map objects still load in
    // a different class order from retail (SPEC-HSCN-16).
    const objects = game.getAllPlayers().flatMap(p => p.getOwnedObjects())
        .filter(obj => obj.isTechno() && (!onlyHouseEnemy || obj.owner === house.enemyHouse))
        .sort((a, b) => a.id - b.id);
    let best = -1;
    let result: TeamMember | undefined;
    let mask = typeMask(prepared);
    function consider(obj: any, ground: boolean) {
        const score = evaluateCandidate(leader, obj, prepared!, mask, ground ? region : undefined, ground, game);
        if (score !== undefined && score > best) {
            result = obj;
            best = score;
        }
    }
    if (mask & Mask.Aircraft) {
        for (const obj of objects) if (obj.type === ObjectType.Aircraft) consider(obj, false);
    }
    if (prepared & 0x10) mask |= Mask.Aircraft;
    for (const obj of objects) if (obj.zone !== ZoneType.Air) consider(obj, true);
    return result;
}
