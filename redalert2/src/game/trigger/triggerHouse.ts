/**
 * The houses a trigger reads (SPEC-TRIG-62..65, SPEC-HSCN-9, SPEC-HSCN-62). Addresses are gamemd.exe 1.001,
 * `c:` lines of kflow/sources/gamemd-decompile/RA2YR_ReSource/decompile-results/gamemd.exe.c.
 *
 * - The trigger's own house: the TriggerType reader 0x727240 (c:665507-665512) stores the HouseType
 *   that `House=` names (`<none>` gives HouseType 0, else 0x5117D0 by `Name=` or ID without case),
 *   and RegisterEvent / FireActions take the first house of that type, 0x502D30 (c:664627,
 *   c:664664; finder asm:460097-460124).
 * - The house in an event value: 0x502D30 of the value, compared by identity (0x71E940
 *   c:657558-657565, c:657581-657583).
 * - The house in an action value: 0x6E45E0 (c:613572-613583), inlined in ChangeHouse 0x6E0AA0
 *   (c:611262-611290) and AllChangeHouse 0x6E0B60 (c:611325-611350).
 * - The counters of the value house that events 9, 10, 11, 55 and 56 read (0x71E940 c:657741-657773,
 *   SPEC-TRIG-119): the level reads at the end of this file.
 */
import { ObjectType } from "@/engine/type/ObjectType";
import { countsAsShortGameBuilding, countsAsShortGameOffAsset } from "@/game/houseTracking";

/** The `House=` token that names no house type by name: HouseType 0 (0x727240, `_strcmpi`). */
const NO_HOUSE_NAME = '<none>';
/** Action house value: the house that raised the trigger, Trigger+0x2C (0x6E45E0 c:613576-613577). */
export const EVENT_HOUSE_VALUE = 8997;
/** Action house value and event value: no house (0x6E45E0 c:613578-613579). */
export const NO_HOUSE_VALUE = -1;
/** Action house values 4475..4482: the house on start location 0..7 (0x510ED0 c:230615-230656). */
const START_LOCATION_HOUSE_FIRST = 4475;
const START_LOCATION_HOUSE_LAST = 4482;

/** What the resolvers read of a house. */
export interface TriggerHouse {
    country?: { id: number | string };
    startLocation?: unknown;
}

/** What the resolvers read of the rules: the HouseType list in index order and the 0x5117D0 lookup. */
export interface HouseTypeRules {
    findCountryByName(text: string): string | undefined;
    getCountryNames(): string[];
}

/** The two houses of a trigger instance that an action reads. */
export interface TriggerHouses<P extends TriggerHouse = TriggerHouse> {
    /** The trigger's own house, fixed when the instance is made. */
    house: P | undefined;
    /** The owner of the object of the last entry event that held (retail Trigger+0x2C, 0 at the ctor). */
    eventHouse: P | undefined;
}

/**
 * The HouseType index that a trigger's `House=` names, or undefined when no type has that name.
 * `<none>` (any case) is HouseType 0.
 */
export function ownerHouseType(houseName: string, rules: HouseTypeRules): number | undefined {
    if (houseName.toLowerCase() === NO_HOUSE_NAME) {
        return 0;
    }
    const id = rules.findCountryByName(houseName);
    return id === undefined ? undefined : rules.getCountryNames().indexOf(id);
}

/**
 * The first house, in house order, whose HouseType has index `index` (0x502D30), or undefined.
 * A value of -1 or one no type has gives undefined.
 */
export function houseOfType<P extends TriggerHouse>(index: number, players: readonly P[]): P | undefined {
    return players.find((player) => player.country !== undefined && Number(player.country.id) === index);
}

/**
 * The house an action value names (0x6E45E0): 8997 the event house of the instance, -1 none,
 * 4475..4482 the house on that start location, any other value the first house of that HouseType.
 * ceiling: retail reads the start-location house from the table at Scenario+0x1180 (0x68C030), whose
 * writer was not read; the port takes the player whose `startLocation` is the slot, which holds in a
 * skirmish and gives no house in a campaign (no start locations there).
 */
export function actionHouse<P extends TriggerHouse>(value: number, houses: TriggerHouses<P>, players: readonly P[]): P | undefined {
    if (value === EVENT_HOUSE_VALUE) {
        return houses.eventHouse;
    }
    if (value === NO_HOUSE_VALUE) {
        return undefined;
    }
    if (value >= START_LOCATION_HOUSE_FIRST && value <= START_LOCATION_HOUSE_LAST) {
        const slot = value - START_LOCATION_HOUSE_FIRST;
        return players.find((player) => player.startLocation === slot);
    }
    return houseOfType(value, players);
}

/**
 * The house test of an entry event (kinds 1, 24, 25, 26, 59; 0x71E940 c:657550-657573): a value of
 * -1 takes an object of any house; any other value needs a house of that HouseType, and then the
 * object's owner must be that house. `valueHouse` is `houseOfType(value)`.
 */
export function entryHouseHolds(value: number, valueHouse: unknown, owner: unknown): boolean {
    return value === NO_HOUSE_VALUE || (valueHouse !== undefined && owner === valueHouse);
}

/**
 * The house counters of the value events 9, 10, 11, 55 and 56 (HasOccured 0x71E940 c:657741-657773, SPEC-TRIG-119),
 * read from the house's owned objects at the time of the walk. `house` is a Player, `rules` the game rules.
 * - Owned (AddTracking 0x4FF700 c:216210-216264): the house constructs or gains the object, limbo included; a type
 *   with Insignificant (type+562) or DontScore (type+3231) is never counted.
 * - Active (+21860 units, +21880 infantry): the object is on the map; RegisterGain 0x502A80 and RegisterLoss
 *   0x5025F0 move them on Unlimbo and Limbo and test DontScore only (countsAsShortGameOffAsset, SPEC-END-16).
 * ceiling: every read walks the house's objects, O(objects of the house) per event per walk; retail keeps the counts
 * on the house. Upgrade path: per-house counters raised and lowered where Player.addOwnedObject,
 * removeOwnedObject and the limbo calls run.
 */
function countOwned(house: any, type: ObjectType, includeLimbo: boolean, counts: (obj: any) => boolean): number {
    let count = 0;
    for (const obj of house.getOwnedObjectsByType(type, includeLimbo)) {
        if (counts(obj)) {
            count++;
        }
    }
    return count;
}

/** True for a type AddTracking counts at all: neither Insignificant nor DontScore (c:216213-216216). */
const tracked = (obj: any): boolean => !obj.rules.insignificant && !obj.rules.dontScore;

/**
 * OwnedBuildings, house+752 (AddTracking case 5 else-branch, c:216242-216250): the buildings that neither undeploy
 * into a gatherer nor have a 1x1 undeploy foundation (BuildingTypeClass::IsVehicle 0x465D40), limbo included.
 */
export function ownedBuildingCount(house: any, rules: any): number {
    return countOwned(house, ObjectType.Building, true, (obj) => countsAsShortGameBuilding(obj, rules));
}

/**
 * The Active unit and infantry totals, house+21860 and +21880, which event 9 and the unit half of event 11 read
 * (c:657751-657753, c:657758-657759): the vehicles and infantrymen on the map, and a vehicle dug into a Tank Bunker;
 * DontScore is the only type test. Aircraft are not read (F3).
 */
export function activeUnitInfantryCount(house: any, rules: any): number {
    return countOwned(house, ObjectType.Vehicle, true, (obj) => countsAsShortGameOffAsset(obj, rules)) +
        countOwned(house, ObjectType.Infantry, true, (obj) => countsAsShortGameOffAsset(obj, rules));
}

/**
 * OwnedUnits, house+744 (AddTracking case 0, c:216221-216222; case 5 first branch, c:216242-216246): every tracked vehicle,
 * and the tracked buildings that undeploy into a gatherer (YAREFN -> SMIN) or whose type IsVehicle (1x1), limbo
 * included.
 */
export function ownedUnitCount(house: any, rules: any): number {
    return countOwned(house, ObjectType.Vehicle, true, tracked) +
        countOwned(house, ObjectType.Building, true, (obj) => tracked(obj) && !countsAsShortGameBuilding(obj, rules));
}

/**
 * OwnedNavy, house+748 (AddTracking case 0, c:216228-216232): the tracked vehicles with Naval=yes (type+3278), limbo
 * included.
 * ceiling: retail also needs the type field +1504 to be 0, which is unread; every tracked Naval vehicle counts here.
 * Upgrade path: name type+1504 in the decompile and test it here.
 */
export function ownedNavyCount(house: any): number {
    return countOwned(house, ObjectType.Vehicle, true, (obj) => tracked(obj) && !!obj.rules.naval);
}

/**
 * OwnedInfantry, house+756 (AddTracking case 14, c:216257-216263): the tracked infantrymen, limbo included.
 * ceiling: retail counts an infantryman only while its bytes +1080 and +1081 are 0, and sets +1080; +1081 is unread,
 * so every tracked infantryman counts here. Upgrade path: name byte +1081 in the decompile and test it here.
 */
export function ownedInfantryCount(house: any): number {
    return countOwned(house, ObjectType.Infantry, true, tracked);
}
