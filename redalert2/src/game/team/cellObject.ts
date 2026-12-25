import { ObjectType } from "@/engine/type/ObjectType";
import type { TeamGame, TeamTargetObject, TeamTile } from "./Team";

/** Cell_Object 0x47C5A0 with offset (0,0). Only the nearest-techno pass uses the bridge flag. */
export function cellObject(game: TeamGame, tile: TeamTile, onBridge: boolean): TeamTargetObject | undefined {
    let nearest: TeamTargetObject | undefined;
    let terrain: TeamTargetObject | undefined;
    let best = Infinity;
    for (const obj of game.map.tileOccupation.getGroundObjectsOnTile(tile)) {
        if (!obj.position || obj.id === undefined) continue;
        const target = obj as TeamTargetObject;
        if (!obj.onBridge && obj.type === ObjectType.Aircraft) return target;
        if (!obj.onBridge && obj.isTerrain()) terrain ??= target;
        if (!obj.isTechno() || !!obj.onBridge !== onBridge) continue;
        const position = obj.position.getMapPosition();
        if (!position) continue;
        const x = position.x & 255;
        const y = position.y & 255;
        const distance = Math.trunc(Math.sqrt(x * x + y * y));
        // ceiling: occupation order breaks ties until the port keeps retail's cell lists.
        if (distance < best) {
            best = distance;
            nearest = target;
        }
    }
    return nearest ?? terrain;
}
