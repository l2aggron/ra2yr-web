import { ObjectType } from "@/engine/type/ObjectType";
import type { Game } from "@/game/Game";
import type { Player } from "@/game/Player";
import { crushesAllWalls } from "@/game/gameobject/unit/crush";
import { nearByLocation } from "@/game/map/nearByLocation";
import { retailAtan2 } from "@/game/math/RetailAtan";
import { retailCos, retailSin } from "@/game/math/RetailSin";
import { X87Chop } from "@/game/math/X87Chop";
import { SpeedType } from "@/game/type/SpeedType";
import { coordsOf, distance3, type Team, type TeamHouse, type TeamMember, type TeamTargetObject } from "./Team";
import type { ScriptLine } from "./TeamTypes";
import { findEnemyStructure, houseCellThreat } from "./enemyStructure";

// 0x50DF30, asm:478263-478329. HouseProduction.base applies +5494 before +5490.
// The cell's GetCoords returns the centre, 128 leptons along each axis.
function start(game: Game, house: TeamHouse) {
    const tile = game.houseProduction?.base(house as unknown as Player).tile;
    return tile && coordsOf(tile);
}

type Point = { x: number; y: number };
const empty = { x: 0, y: 0 };

function bearing(from: Point, to: Point): number {
    // 0x4CAE30 returns zero for coincident centres.
    const angle = retailAtan2(from.y - to.y, to.x - from.x);
    return Math.trunc(X87Chop.mul(X87Chop.sub(angle, Math.PI / 2), -10430.06004058427));
}

// 0x6EF700 and 0x6EFA10. Only 53 rejects an empty enemy centre.
export function gather(team: Team, line: ScriptLine, first: boolean): void {
    if (first) {
        const leader = team.fetchLeader();
        // ceiling: retail 54 dereferences the leader unconditionally. Finish a malformed team.
        if (!leader?.owner) {
            team.stepCompleted = true;
            return;
        }
        const game = team.game as unknown as Game;
        const enemy = leader.owner.enemyHouse;
        const home = start(game, leader.owner);
        const away = enemy && start(game, enemy);
        let origin: Point, facing: number;
        if (line.action === 53) {
            if (!away) {
                team.stepCompleted = true;
                return;
            }
            origin = away;
            facing = bearing(origin, home ?? coordsOf(leader));
        } else {
            origin = home ?? empty;
            facing = enemy ? bearing(origin, away ?? empty) : game.generateRandomInt(0, 255) << 8;
        }
        const angle = X87Chop.mul(((facing << 16) >> 16) - 0x3fff, -0.00009587672516830327);
        const radius = game.rules.general.aiSafeDistance << 8;
        const y = Math.trunc(X87Chop.sub(origin.y, X87Chop.mul(retailSin(angle), radius)));
        const x = Math.trunc(X87Chop.add(origin.x, X87Chop.mul(retailCos(angle), radius)));
        const cell = { rx: Math.trunc(x / 256), ry: Math.trunc(y / 256) };
        team.assignMissionTarget(nearByLocation(game, cell, leader.rules.speedType!, -1, 3, 3));
    }
    team.updateMembers();
}

// ObjectClass.Location is the top left cell centre even for a wide foundation.
function location(building: TeamTargetObject) {
    const pos = coordsOf(building);
    const rx = building.tile?.rx ?? Math.trunc(pos.x / 256);
    const ry = building.tile?.ry ?? Math.trunc(pos.y / 256);
    return { rx, ry, x: rx * 256 + 128, y: ry * 256 + 128, z: pos.z };
}

// 0x6EEEA0. A tie keeps the first building in the house list.
function friendly(team: Team, name: string, member: TeamMember, selector: number) {
    const house = member.owner;
    if (!house || selector > 3) return;
    let best = -1;
    let result: TeamTargetObject | undefined;
    const origin = coordsOf(member);
    for (const building of house.getOwnedObjectsByType(ObjectType.Building, true)) {
        if (building.name !== name) continue;
        const pos = coordsOf(building);
        const value = selector < 2
            ? houseCellThreat(team.game, house, { rx: Math.trunc(pos.x / 256), ry: Math.trunc(pos.y / 256) })
            : distance3(origin, location(building));
        const score = selector & 1 ? value : 0x7fffffff - value;
        if (score > best) {
            best = score;
            result = building;
        }
    }
    return result;
}

function approach(team: Team, member: TeamMember, building: TeamTargetObject) {
    const game = team.game as unknown as Game;
    const speed = member.rules.speedType!;
    const pos = coordsOf(member);
    const tile = game.map.tiles.getByMapCoords(Math.trunc(pos.x / 256), Math.trunc(pos.y / 256));
    if (!tile) return;
    // ceiling: Terrain models MovementZone through speed and the CrusherAll wall flag.
    const walls = crushesAllWalls(member.rules.movementZone);
    const islands = game.map.terrain.getIslandIdMap(speed, speed === SpeedType.Foot, walls);
    const zone = islands.get(tile, !!member.onBridge);
    // ceiling: 0x56D230 reads a zone even on blocked ground. Until Terrain maps
    // those cells and distinguishes a missing bridge region (-1), fail the search.
    if (zone === undefined) return;
    return nearByLocation(game, location(building), speed, zone, 1, 1, null, walls);
}

// 0x6EE3F0 retries from the head. 0x6EE5C0 selects once from the leader.
export function moveToStructure(team: Team, line: ScriptLine, first: boolean): void {
    const own = line.action === 58;
    if (!team.missionTarget && (!own || first)) {
        const member = own ? team.fetchLeader() : team.members[0];
        if (member) {
            const name = team.game.rules.getBuildingNameByIndex(line.argument & 0xffff);
            const selector = line.argument >>> 16;
            const building = name && (own ? friendly(team, name, member, selector)
                : findEnemyStructure(team.game, name, member, selector, team.type.onlyTargetHouseEnemy));
            if (building) team.assignMissionTarget(approach(team, member, building));
            if (!team.missionTarget && !own) team.stepCompleted = true;
        }
    }
    if (own && !team.missionTarget) {
        team.stepCompleted = true;
        return;
    }
    team.updateMembers();
}
