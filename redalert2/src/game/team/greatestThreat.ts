import { hiddenByCloak } from '@/game/cloakVisibility';
import { GarrisonBuildingTask } from "@/game/gameobject/task/GarrisonBuildingTask";
import { technoThreatValue } from "@/game/gameobject/trait/AttackTrait";
import { ObjectType } from "@/engine/type/ObjectType";
import { BuildStatus } from "@/game/gameobject/BuildStatus";
import { currentMission } from "@/game/gameobject/unit/crush";
import { RangeHelper } from "@/game/gameobject/unit/RangeHelper";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { isCrossDeckShot } from "@/game/map/bridgeLevel";
import { cachedMovementRegion, type Region } from "@/game/map/movementRegion";
import { ArmorType } from "@/game/type/ArmorType";
import { LandType } from "@/game/type/LandType";
import { Mission } from "@/game/type/Mission";
import { VhpScan } from "@/game/type/VhpScan";
import { coordsOf, distance3, isHumanControlled, type TeamGame, type TeamTile, type TeamMember, type TeamTargetObject } from "./Team";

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
export function prepareThreatFlags(leader: TeamMember, flags: number, campaign = false, hunt = false): number | undefined {
    const primary: any = leader.primaryWeapon;
    const rules = leader.rules;
    // I4: a computer engineer can capture even without a weapon. ceiling:
    // add the ToCapture shortcut when house capture assignments are available.
    const c4 = rules.c4 || (hunt && leader.c4);
    if (hunt && leader.type === ObjectType.Infantry && rules.engineer && !c4) {
        return isHumanControlled(leader.owner!, campaign) ? undefined : 0x200;
    }
    // ceiling: add the medic and thief searches, the
    // VehicleThief bomb test and unarmed vehicle handling with those leaders.
    if (!primary || !leader.attackTrait || (rules.engineer && !hunt) || primary.rules?.damage < 0) return undefined;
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
        // asm:507949-507953. ceiling: team scans still use only the type's C4.
        if (c4 && !isHumanControlled(leader.owner!, campaign)) flags |= 0x20;
    }
    return flags;
}

enum Mask { Infantry = 1, Vehicle = 2, Building = 4, Aircraft = 8 }
function typeMask(flags: number): number {
    return (flags & 8 ? Mask.Infantry : 0) | (flags & 0x50 ? Mask.Vehicle : 0) |
        (flags & 0x1ba60 ? Mask.Building : 0) | (flags & 4 ? Mask.Aircraft : 0);
}

function singleCellUndeployable(obj: any): boolean {
    if (!obj.rules.undeploysInto) return false;
    const size = obj.getFoundation();
    return size.width === 1 && size.height === 1;
}

function acceptsType(obj: any, mask: Mask): boolean {
    switch (obj.type) {
        case ObjectType.Aircraft: return !!(mask & Mask.Aircraft);
        case ObjectType.Infantry: return !!(mask & Mask.Infantry);
        case ObjectType.Vehicle: return !!(mask & Mask.Vehicle);
        case ObjectType.Building: {
            if (mask & Mask.Building) return true;
            return !!(mask & Mask.Vehicle) && singleCellUndeployable(obj);
        }
        default: return false;
    }
}

// GetCoords uses the foundation centre for a building, even when its tile is the corner.
function cell(game: TeamGame, obj: TeamTargetObject) {
    const pos = coordsOf(obj);
    return game.map.tiles.getByMapCoords(Math.trunc(pos.x / 256), Math.trunc(pos.y / 256));
}

/** I1/I2, 0x457CE0. Share the entry task's health, capacity and control gates. */
export function huntGarrison(leader: TeamMember, building: any, game: TeamGame): boolean {
    // ceiling: only Occupier gets the scan exceptions. The port has no assault
    // order for an Assaulter entering an occupied enemy house (asm:152284-152297).
    return leader.type === ObjectType.Infantry && !!leader.rules.occupier &&
        !isHumanControlled(leader.owner!, game.isCampaign) && !!building.rules.canBeOccupied &&
        building.buildStatus === BuildStatus.Ready && (building.owner.isNeutral || building.owner === leader.owner) &&
        !(leader as any).mindControllerTrait?.isActive() && new GarrisonBuildingTask(game, building).isAllowed(leader);
}

/** EvaluateTarget 0x6F7CA0. Only the disguise gate may consume scenario RNG. */
export function evaluateCandidate(leader: TeamMember, candidate: any, flags: number, mask: number,
    region: Region | undefined, coordsGiven: boolean, game: TeamGame, hunt = false): number | undefined {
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
    const building = candidate.type === ObjectType.Building;
    // T4 (asm:1312414-1312599). ceiling: gate on TeamType +0xF6 once decoded.
    const capture = hunt && !!(flags & 0x200) && !!leader.rules.engineer;
    // ceiling: retail can garrison while berserk (asm:509823-509867). Here
    // BerserkTrait keeps Hunt, so admitting the house would force a shot at it.
    const entry = hunt && !game.isCampaign && !leader.berserkTrait?.isActive() && building && leader.type === ObjectType.Infantry &&
        !isHumanControlled(owner, game.isCampaign) &&
        ((capture && rules.needsEngineer && candidate.owner !== owner) || huntGarrison(leader, candidate, game));
    if (passive && !game.isCampaign && !entry) return undefined;
    // Retail walls are overlays outside the TechnoClass array.
    if (building && rules.wall) return undefined;
    if (!entry && rules.insignificant && (!building || passive) &&
        !candidate.mindControllableTrait?.isActive() && !candidate.mindControllableTrait?.isPermanent()) return undefined;
    if (hiddenByCloak(owner, candidate, game.alliances)) return undefined;
    const mission = building && candidate.buildStatus === BuildStatus.BuildDown ? Mission.Selling :
        candidate.unitOrderTrait ? currentMission(candidate) : Mission.Guard;
    if (game.rules.missionControl(mission).noThreat) return undefined;
    const tile = cell(game, candidate);
    if (!tile || (region && !region(tile, !!candidate.onBridge))) return undefined;
    if (leader.rules.vhpScan === VhpScan.Strong && candidate.healthTrait.getProjectedHitPoints() <= 0) return undefined;
    if (leader.rules.landTargeting === 2 && candidate.zone !== ZoneType.Air && tile.landType !== LandType.Water) return undefined;
    if (capture && (!building || !rules.capturable || candidate.buildStatus === BuildStatus.BuildDown)) return undefined;
    const targetTile = candidate.tile ?? tile;
    // ceiling: unarmed engineers have no weapon for ComputeThreat. Use its
    // distance term until the unarmed scoring path is mapped.
    if (capture && !leader.primaryWeapon) {
        if (isCrossDeckShot(game.map.tileOccupation, {
            tile: leader.tile as any, onBridge: leader.onBridge, airborne: false,
        }, candidate)) return undefined;
        if ("allToHunt" in owner && owner.allToHunt && owner.enemyHouse && candidate.owner !== owner.enemyHouse) return 1;
        return 100000 - distance3(coordsOf(leader), coordsOf(candidate));
    }
    if (!(flags & 0x18200) && attack.isFireIllegal(leader, game.createTarget(candidate, targetTile), game)) return undefined;
    const weapon = attack.chosenWeapon(leader, candidate, targetTile, game);
    if (!weapon || weapon.warhead.rules.verses.get(rules.armor) <= Math.fround(.02)) return undefined;

    // asm:1312619-1312656. Later refusals must still spend the blink roll.
    if (candidate.disguiseTrait?.isDisguised() &&
        !attack.canAttackThroughDisguise(leader, candidate, candidate.disguiseTrait, game, false, true, true)) return undefined;

    // 0x6F7CA0, asm:1312685-1312735. Even threat 1 suffices for an armed building.
    if (building && !leader.team && isHumanControlled(owner, game.isCampaign) &&
        !leader.rules.engineer && !singleCellUndeployable(candidate) &&
        (!candidate.primaryWeapon || technoThreatValue(candidate, game) === 0)) return undefined;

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

/** Greatest_Threat 0x6F8DF0, c:629743-630119. The radius counts rings
 * including the centre. Without GuardRange, IsCloseEnough checks each shot. */
function rangeThreat(leader: TeamMember, game: TeamGame, flags: number, start: TeamTile,
    onlyHouseEnemy: boolean): TeamMember | undefined {
    const guard = leader.rules.guardRange ?? 0;
    // WeaponRules maps Range=-2 to Infinity. The signed maximum at c:629779-629799 uses -512 leptons.
    const cells = (range: number) => range === Infinity ? -2 : range;
    const longest = Math.max(cells((leader.primaryWeapon as any).range), cells((leader.secondaryWeapon as any)?.range ?? 0));
    // ceiling: stock patrol leaders use the two ordinary weapon slots.
    // Add the special weapon selectors of c:629770-629791 with those leaders.
    const n = guard ? Math.trunc(guard) : Math.trunc(longest) + Math.trunc(leader.rules.airRangeBonus ?? 0) + 1;
    const range = new RangeHelper(game.map.tileOccupation as unknown as ConstructorParameters<typeof RangeHelper>[0]);
    let mask = typeMask(flags);
    let best = -1;
    let result: TeamMember | undefined;
    function consider(obj: any, types: number) {
        if (onlyHouseEnemy && obj.owner !== leader.owner!.enemyHouse) return;
        if (guard) {
            // An airborne target is measured in 2D (c:629025-629043).
            const from = coordsOf(leader);
            const to = coordsOf(obj);
            if (distance3(from, obj.zone === ZoneType.Air ? { ...to, z: from.z } : to) > guard * 256) return;
        } else {
            const weapon = leader.attackTrait!.chosenWeapon(leader, obj, obj.tile, game);
            if (!weapon || !range.isInWeaponRange(leader as any, obj, weapon, game.rules as any)) return;
        }
        const score = evaluateCandidate(leader, obj, flags, types, undefined, false, game);
        if (score !== undefined && score > best) {
            best = score;
            result = obj;
        }
    }
    if (flags & 4) {
        // ceiling: use creation order within the search box until the port
        // has the buckets of AircraftTrackerClass (c:629804).
        const air = game.getAllPlayers().flatMap(p => p.getOwnedObjects())
            .filter(obj => obj.isTechno() && obj.zone === ZoneType.Air)
            .sort((a, b) => a.id - b.id);
        for (const obj of air) {
            const tile = cell(game, obj);
            if (tile && Math.abs(tile.rx - start.rx) <= n && Math.abs(tile.ry - start.ry) <= n) {
                consider(obj, mask | Mask.Infantry | Mask.Vehicle);
            }
        }
    }
    if (flags === 5) return result;
    if (flags & 0x10) mask |= Mask.Aircraft;
    function visit(dx: number, dy: number) {
        const tile = game.map.tiles.getByMapCoords(start.rx + dx, start.ry + dy);
        if (!tile || !game.map.isWithinBounds(tile)) return;
        // 0x6F8960. A nonempty deck hides the entire ground list.
        // ceiling: port occupation order stands in for retail linked-list order.
        const objects = game.map.tileOccupation.getGroundObjectsOnTile(tile);
        const deck = objects.some(obj => obj.onBridge);
        for (const obj of objects) {
            if (!!obj.onBridge !== deck || !obj.isTechno() || (obj as unknown) === leader ||
                (!leader.berserkTrait?.isActive() && game.isAlliedWithObject(leader, obj))) continue;
            consider(obj, mask);
            break;
        }
        // ceiling: stock difficulty disables wall targets (0x6F8C10).
    }
    for (let r = 0; r < n; r++) {
        for (let x = -r; x <= r; x++) {
            visit(x, -r);
            visit(x, r);
        }
        for (let y = 1 - r; y < r; y++) {
            visit(-r, y);
            visit(r, y);
        }
        if (result && (r === Math.trunc(n / 4) || r === Math.trunc(n / 2))) break;
    }
    return result;
}

/** Greatest_Threat 0x6F8DF0. Whole-map branch c:629498-629741.
 * ceiling: flag 2 needs GetGuardRange(1/2) and its mission-dependent cap.
 * Foot+0x688 has no port field. */
export function greatestThreat(leader: TeamMember, game: TeamGame, flags: number, onlyHouseEnemy: boolean, hunt = false,
    center?: TeamMember): TeamMember | undefined {
    const house = leader.owner;
    if (!house || (onlyHouseEnemy && !house.enemyHouse)) return undefined;
    const prepared = prepareThreatFlags(leader, flags, game.isCampaign, hunt);
    if (prepared === undefined || !prepared) return undefined;
    const start = cell(game, center ?? leader);
    if (!start) return undefined;
    if (prepared & 1) return rangeThreat(leader, game, prepared, start, onlyHouseEnemy);
    const region = leader.type === ObjectType.Aircraft ? undefined :
        cachedMovementRegion(game, leader.rules.movementZone!, start);
    // ceiling: creation id order matches live spawns. Map objects still load in
    // a different class order from retail (SPEC-HSCN-16).
    const objects = game.getAllPlayers().flatMap(p => p.getOwnedObjects())
        .filter(obj => obj.isTechno() && (!onlyHouseEnemy || obj.owner === house.enemyHouse))
        .sort((a, b) => a.id - b.id);
    let best = -1;
    let result: TeamMember | undefined;
    let mask = typeMask(prepared);
    function consider(obj: any, ground: boolean) {
        const score = evaluateCandidate(leader, obj, prepared!, mask, ground ? region : undefined, ground, game, hunt);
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
