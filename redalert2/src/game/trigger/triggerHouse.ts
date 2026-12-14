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
 */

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
