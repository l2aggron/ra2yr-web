/**
 * The colour of the beam a weapon draws from the firer to its target, or
 * undefined when it draws none.
 *
 * Retail has two beam classes and two flags: IsLaser builds a LaserDrawClass,
 * DiskLaser builds a DiskLaserClass (both from TechnoClass::FireWeapon
 * 0x6FE4C0). Retail YR's [DiskLaser] declares DiskLaser=yes and leaves IsLaser
 * commented out, so watching IsLaser alone draws nothing for the Floating Disc.
 * The colour is LaserInnerColor unless IsHouseColor overrides it; red is the
 * fallback for a weapon that declares neither, which is what every stock
 * IsLaser weapon that is not IsHouseColor declares anyway (255,0,0).
 */
export function laserBeamColor(weaponRules: any, houseColorHex: number): number | undefined {
    if (!(weaponRules.isLaser || weaponRules.diskLaser)) {
        return undefined;
    }
    if (weaponRules.isHouseColor) {
        return houseColorHex;
    }
    const inner: number[] = weaponRules.laserInnerColor;
    return inner?.length === 3 ? (inner[0] << 16) | (inner[1] << 8) | inner[2] : 0xff0000;
}
