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
