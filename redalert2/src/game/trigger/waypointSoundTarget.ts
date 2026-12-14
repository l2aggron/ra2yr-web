import { Coords } from '@/game/Coords';
import { TriggerSoundTarget } from '@/game/event/TriggerSoundFxEvent';
interface WaypointSoundMap {
    getObjectsOnTile(tile: any): any[];
    tileOccupation: {
        getBridgeOnTile(tile: any): { tileElevation: number } | undefined;
    };
}
/**
 * The target of trigger actions 99 (Play Sound At) and 116 (Stop Sounds At) on a waypoint
 * cell, resolved the same way for both so that 116 finds what 99 started (SPEC-TRIGSND-1).
 * Retail: the cell centre plus the bridge height (0x68BD00), and the cell's building,
 * otherwise its terrain object (0x6E1830 -> CellClass::GetBuilding 0x47C520 /
 * GetTerrain 0x47C550). Reads the map only.
 */
export function resolveWaypointSoundTarget(map: WaypointSoundMap, tile: { rx: number; ry: number; z: number }): TriggerSoundTarget {
    // ceiling: only a high bridge adds its deck height (getBridgeOnTile, as Game.ts places a
    // unit on a bridge); retail adds the bridge height whenever the cell's bridge flags
    // (+0x140 & 0x500) are set. Read those flags if a stock waypoint sits on a low bridge.
    const bridgeElevation = map.tileOccupation.getBridgeOnTile(tile)?.tileElevation ?? 0;
    const worldPos = Coords.tile3dToWorld(tile.rx + 0.5, tile.ry + 0.5, tile.z + bridgeElevation);
    const objects = map.getObjectsOnTile(tile);
    const object = objects.find((obj) => obj.isBuilding()) ?? objects.find((obj) => obj.isTerrain());
    return object ? { worldPos, object } : { worldPos };
}
