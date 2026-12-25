import { ObjectType } from "@/engine/type/ObjectType";
import { technoThreatValue } from "@/game/gameobject/trait/AttackTrait";
import { coordsOf, distance3, type TeamGame, type TeamHouse, type TeamMember, type TeamTargetObject, type TeamTile } from "./Team";

/**
 * Cell threat 0x56BCD0. Each hostile techno contributes to its own 4x4 block and eight neighbours.
 * ceiling: recompute the running-game rule (c:103640-103658). A persistent grid would also retain
 * the clamp history and the distinct AI rebuild rule of 0x509400.
 */
export function houseCellThreat(game: TeamGame, house: TeamHouse, tile: TeamTile): number {
    let sum = 0;
    for (const player of game.getAllPlayers()) {
        if (game.isAlliedWithObject({ owner: house }, { owner: player })) continue;
        for (const obj of player.getOwnedObjects()) {
            if (!obj.isSpawned || obj.isDestroyed || obj.limboData || !obj.isTechno()) continue;
            const value = technoThreatValue(obj, game);
            if (value <= 0) continue;
            const pos = coordsOf(obj);
            const dx = Math.abs((tile.rx >> 2) - (pos.x >> 10));
            const dy = Math.abs((tile.ry >> 2) - (pos.y >> 10));
            if (dx <= 1 && dy <= 1) sum += value >> (dx + dy);
        }
    }
    return sum;
}

/** 0x6EEBD0. Filtering to the declared enemy before scoring gives the same strict best as +0xF7. */
export function findEnemyStructure(game: TeamGame, typeName: string, head: TeamMember, selector: number,
    onlyEnemy: boolean): TeamTargetObject | undefined {
    const house = head.owner;
    if (!house || selector < 0 || selector > 3) return undefined;
    const buildings = game.getAllPlayers().flatMap(player => player.getOwnedObjectsByType(ObjectType.Building, true));
    let best = -1;
    let result: TeamTargetObject | undefined;
    const origin = coordsOf(head);
    // ceiling: id order stands for retail's building vector until the port keeps creation order.
    for (const building of buildings.sort((a, b) => a.id - b.id)) {
        if (building.name !== typeName) continue;
        if (building.owner !== house.enemyHouse &&
            (onlyEnemy || (game.isAlliedWithObject(head, building) && !building.owner.isNeutral))) continue;
        const pos = coordsOf(building);
        let value: number;
        if (selector < 2) {
            value = houseCellThreat(game, house, { rx: pos.x >> 8, ry: pos.y >> 8 });
        } else {
            // Location is the top-left cell centre, GetCoords is the foundation centre.
            if (building.tile) {
                pos.x = building.tile.rx * 256 + 128;
                pos.y = building.tile.ry * 256 + 128;
            }
            value = distance3(origin, pos);
        }
        const score = selector & 1 ? value : 0x7fffffff - value;
        if (score > best) {
            best = score;
            result = building;
        }
    }
    return result;
}
