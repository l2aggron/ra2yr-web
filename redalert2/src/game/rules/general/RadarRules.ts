import { X87Chop } from "@/game/math/X87Chop";
export enum RadarEventType {
    GenericCombat = 0,
    GenericNonCombat = 1,
    DropZone = 2,
    BaseUnderAttack = 3,
    HarvesterUnderAttack = 4,
    EnemyObjectSensed = 5,
    UnitProduced = 6,
    UnitLost = 7,
    UnitRepaired = 8,
    BuildingInfiltrated = 9,
    BuildingCaptured = 10,
    BeaconPlaced = 11,
    SuperweaponDetected = 12,
    SuperweaponActivated = 13,
    BridgeRepaired = 14,
    GarrisonAbandoned = 15,
    AllyBaseUnderAttack = 16
}
// Retail's hardcoded event table (gamemd 0x7F0998, 16 bytes per type):
// [suppressionDistance, visibilityDuration, duration, suppressible].
// ceiling: retail ignores the rulesmd.ini RadarEvent* arrays and reads only this table;
// we still prefer the ini value where it has an entry (types 0..5). Follow-up: yr-radar-event-static-table.
const RETAIL_EVENT_TABLE: ReadonlyArray<readonly [number, number, number, number]> = [
    [8, 200, 400, 1], [8, 200, 400, 0], [8, 200, 400, 0], [8, 200, 600, 1],
    [8, 200, 400, 1], [6, 200, 400, 1], [2, 0, 200, 1], [8, 0, 200, 1],
    [2, 0, 400, 1], [5, 0, 400, 0], [8, 0, 100, 0], [8, 200, 200, 1],
    [8, 200, 400, 0], [8, 0, 5, 0], [8, 0, 200, 1], [8, 0, 400, 1],
    [8, 200, 600, 1],
];
function retailEntry(eventType: RadarEventType): readonly [number, number, number, number] {
    const entry = RETAIL_EVENT_TABLE[eventType];
    if (!entry) {
        throw new RangeError(`No radar event is defined for type ${eventType}`);
    }
    return entry;
}
export class RadarRules {
    private eventSuppressionDistances: number[] = [];
    private eventVisibilityDurations: number[] = [];
    private eventDurations: number[] = [];
    private flashFrameTime: number = 0;
    private combatFlashTime: number = 0;
    private eventMinRadius: number = 0;
    private eventSpeed: number = 0;
    private eventRotationSpeed: number = 0;
    private eventColorSpeed: number = 0;
    readIni(ini: any): RadarRules {
        this.eventSuppressionDistances = ini.getNumberArray("RadarEventSuppressionDistances");
        this.eventVisibilityDurations = ini.getNumberArray("RadarEventVisibilityDurations");
        this.eventDurations = ini.getNumberArray("RadarEventDurations");
        this.flashFrameTime = ini.getNumber("FlashFrameTime");
        this.combatFlashTime = ini.getNumber("RadarCombatFlashTime");
        this.eventMinRadius = ini.getNumber("RadarEventMinRadius");
        this.eventSpeed = X87Chop.toFloat32(ini.getDouble("RadarEventSpeed"));
        this.eventRotationSpeed = X87Chop.toFloat32(ini.getDouble("RadarEventRotationSpeed"));
        this.eventColorSpeed = X87Chop.toFloat32(ini.getDouble("RadarEventColorSpeed"));
        return this;
    }
    getEventSuppresionDistance(eventType: RadarEventType): number {
        return this.eventSuppressionDistances[eventType] ?? retailEntry(eventType)[0];
    }
    getEventVisibilityDuration(eventType: RadarEventType): number {
        return this.eventVisibilityDurations[eventType] ?? retailEntry(eventType)[1];
    }
    getEventDuration(eventType: RadarEventType): number {
        return this.eventDurations[eventType] ?? retailEntry(eventType)[2];
    }
    isEventSuppressible(eventType: RadarEventType): boolean {
        return retailEntry(eventType)[3] === 1;
    }
}
