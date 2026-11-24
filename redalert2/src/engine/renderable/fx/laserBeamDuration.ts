/**
 * How many game frames a laser beam stays on screen.
 *
 * A Prism Tower support beam is drawn by retail BuildingClass::FireLaser
 * 0x44ABD0, called from BuildingClass::UpdatePrism 0x4503F0: it builds the
 * LaserDrawClass itself and gives it [General] PrismSupportDuration
 * (Rules+0x4A8) as the duration, not the weapon's LaserDuration. Every other
 * laser takes its weapon's LaserDuration (TechnoClass::FireWeapon 0x6FE4C0).
 */
export function laserBeamDurationTicks(weaponRules: any, isPrismSupportBeam: boolean, prismRules: any): number {
    return isPrismSupportBeam ? prismRules.supportDuration : weaponRules.laserDuration;
}
