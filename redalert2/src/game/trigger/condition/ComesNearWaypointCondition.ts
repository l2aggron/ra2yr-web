import { Coords } from "@/game/Coords";
import { EventType } from "@/game/event/EventType";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { TriggerCondition } from "@/game/trigger/TriggerCondition";
/** The distance of event 34, in leptons (0x71E940 c:657632). */
const NEAR_RADIUS = 1280;
/**
 * Event 34 "Comes near waypoint", P2 = a waypoint number. Retail 0x71E940 c:657615-657634: the distance between the
 * world coordinates of the waypoint and those of the raise object, rounded (Math::RoundToInt), is at most 1280
 * leptons (5 cells). No house is tested and the persistent flag is not set (SPEC-TRIG-115). The raise of 34 comes
 * from the object's own tag at each cell entry (triggerRaise.ts `cellRaises`, 0x6F5090 c:626965-626967); on the one
 * walk per tick the entry of an object of the tag stands for that raise.
 * ceiling: the port measures from the centre of the waypoint's cell at its height (`Coords.tile3dToWorld`) to the
 * object's `worldPosition`; that Cell::GetWorldCoords gives the centre and that the port's height unit equals the
 * retail lepton were not checked. Upgrade path: read Cell::GetWorldCoords and compare the height scales.
 */
export class ComesNearWaypointCondition extends TriggerCondition {
    private waypointCenter?: { x: number; y: number; z: number };
    constructor(event: any, player: any) {
        super(event, player);
    }
    init(game: any, house?: any): void {
        super.init(game, house);
        const waypointId = Number(this.event.params[1]);
        const waypointTile = game.map.getTileAtWaypoint(waypointId);
        if (!waypointTile) {
            console.warn(`No valid location found for waypoint ${waypointId}. ` +
                `Skipping event ${this.getDebugName()}.`);
            return;
        }
        this.waypointCenter = Coords.tile3dToWorld(waypointTile.rx + 0.5, waypointTile.ry + 0.5, waypointTile.z);
    }
    check(_game: any, events: any[]): boolean {
        const center = this.waypointCenter;
        if (center === undefined) {
            return false;
        }
        return events.some((event) => {
            if (event.type !== EventType.EnterTile || event.source.zone === ZoneType.Air || !this.targets.includes(event.source)) {
                return false;
            }
            const at = event.source.position.worldPosition;
            const distance = Math.sqrt((at.x - center.x) ** 2 + (at.y - center.y) ** 2 + (at.z - center.z) ** 2);
            return Math.round(distance) <= NEAR_RADIUS;
        });
    }
}
