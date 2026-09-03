export enum AnimationType {
    IDLE = 0,
    PRODUCTION = 1,
    ACTIVE = 2,
    SPECIAL = 3,
    SUPER = 4,
    BUILDUP = 5,
    UNBUILD = 6,
    FACTORY_DEPLOYING = 7,
    FACTORY_ROOF_DEPLOYING = 8,
    SUPER_IDLE = 9,
    SUPER_CHARGE_START = 10,
    SUPER_CHARGE_LOOP = 11,
    SUPER_CHARGE_END = 12,
    SPECIAL_DOCKING = 13,
    SPECIAL_REPAIR_START = 14,
    SPECIAL_REPAIR_LOOP = 15,
    SPECIAL_REPAIR_END = 16,
    SPECIAL_SHOOT = 17,
    FACTORY_UNDER_DOOR = 18,
    FACTORY_UNDER_ROOF_DOOR = 19,
    SPECIAL_GRINDING = 20,
    /**
     * Retail's `LowPower` art family (BuildingTypeClass anim slot 0x13), played
     * in place of the `PoweredSpecial` slots while a `PoweredSpecial=yes`
     * building is power-offline. Only [NANRCT] declares one (`LowPower=NANRCT_P`).
     */
    LOW_POWER = 21
}
/**
 * Whether an anim type stands in for the building's own sprite, so the sprite
 * must be hidden while it plays. Only the buildup pair does: `Buildup` is a
 * full-building sequence and the finished sprite is what it builds up to.
 *
 * `DeployingAnim` / `RoofDeployingAnim` (the war-factory door) are overlays,
 * not replacements. Measured on all three war factories: their SHP frame 0
 * carries the roof and the front wall but neither the base platform nor the
 * gate, and its bounds sit strictly inside the building's own (GAWEAP
 * 175x128 at x51 vs 199x128 at x51; YAWEAP 129x155 at x75 vs 177x155 at x63).
 * Hiding the building for them punched a hole in the factory — platform,
 * machinery and gate gone, the bib strip left floating — for the whole second
 * and a half a vehicle takes to drive out.
 */
export function animReplacesBuildingSprite(animType: AnimationType): boolean {
    return animType === AnimationType.BUILDUP || animType === AnimationType.UNBUILD;
}
