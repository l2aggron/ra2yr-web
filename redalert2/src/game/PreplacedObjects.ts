/** Largest `HEALTH` a map line may carry for a structure (retail 0x44F820, c:67822). */
const STRUCTURE_HEALTH_CAP = 256;

/**
 * The hit points a campaign map line gives its object (SPEC-HSCN-23, -24).
 * `field` is the line's `HEALTH`, 256 meaning full. The result is
 * `trunc(Strength x HEALTH / 256)`; a result above `Strength - 3` is `Strength`.
 * A structure caps HEALTH at 256 first and has no floor, so HEALTH 0 gives 0 and
 * the building falls at once; every other object keeps at least 1.
 */
export function preplacedHitPoints(strength: number, field: number, isStructure: boolean): number {
    const health = isStructure ? Math.min(field, STRUCTURE_HEALTH_CAP) : field;
    // Retail Math::RoundToInt runs under the x87 chop mode, so it truncates
    // (kflow/wiki/hypothesis-fpu-chop-mode.md, SPEC-RULES-6). The product of integers
    // times 2^-8 is exact, so trunc equals floor here.
    let hitPoints = Math.trunc((strength * health) / 256);
    if (hitPoints > strength - 3) {
        return strength;
    }
    if (!isStructure && hitPoints < 1) {
        hitPoints = 1;
    }
    return hitPoints;
}

/** The part of a house `sessionHouseFor` reads. */
export interface SessionHouseCandidate {
    isNeutral: boolean;
    isObserver: boolean;
    isAi: boolean;
}

/**
 * The house a skirmish or network map line's OWNER names (SPEC-HSCN-59). Retail creates
 * its houses in SessionClass_AssignHouses (0x687F10) under the names `<human player>`,
 * `Computer` and `Neutral`, and every reader takes the first house of the name
 * (FindByName, c:225443-225460). A country name, `<Player @ A>` or `Special` finds none.
 * `players` is in player-list order.
 * ceiling: no `Special` house in the port (adding one shifts the player list and every
 * hash), so its lines place nothing; humans are taken in seat order where retail sorts
 * them by colour (PlayerInfo+83); an observer is never a `<human player>` here, where retail
 * makes a house of that name for every PlayerInfo, observers included (c:537805-537821,
 * HouseClass_Observer c:537835-537836), so one that sorts first by colour takes the lines;
 * the internet-name mode (mode 4) is not modelled, the port has no WOL. Upgrade path: one
 * colour-ordered list of every PlayerInfo, observers included.
 */
export function sessionHouseFor<T extends SessionHouseCandidate>(ownerName: string, players: readonly T[]): T | undefined {
    switch (ownerName) {
        case 'Neutral':
            return players.find((p) => p.isNeutral);
        case 'Computer':
            return players.find((p) => p.isAi && !p.isNeutral && !p.isObserver);
        case '<human player>':
            return players.find((p) => !p.isAi && !p.isNeutral && !p.isObserver);
        default:
            return undefined;
    }
}
