function rgb(color: number): number[] {
    return [color >> 16, (color >> 8) & 255, color & 255];
}

function pack([r, g, b]: number[]): number {
    return (r << 16) | (g << 8) | b;
}

export function houseLaserColor(house: number): number {
    if (!house) return 0xffffff;
    const normalize = (channels: number[]) => {
        const length = Math.hypot(...channels);
        return channels.map(value => value * 240 / length);
    };
    const bright = normalize(rgb(house)).map(value => value < 96 ? 0 : value);
    return pack(normalize(bright).map(value => Math.min(255, Math.trunc(value))));
}

export function laserCrossSection(color: number, thickness: number, supported: boolean): number[] {
    const rows = Array<number>(2 * thickness + 1).fill(0);
    rows[thickness] = color;
    const center = rgb(color);
    for (let k = 1; k <= thickness; k++) {
        const factor = 2 ** ((supported ? 2 : 0) - k);
        const pair = center.map(value => Math.min(255, Math.trunc(value * factor)));
        if (Math.max(...pair) < 8) break;
        rows[thickness - k] = rows[thickness + k] = pack(pair);
    }
    return rows;
}

/**
 * The rows of a beam that is not house-coloured and has a LaserOuterColor: retail draws one
 * line of the outer colour a pixel to each side of the inner one (0x550260, .c:281600-281850,
 * the offset table .c:281551-281585). A black outer colour draws no side line, so the beam
 * stays the plain additive line.
 * ceiling: LaserOuterSpread, a random shift of the outer colour on each frame, is not drawn;
 * every stock weapon with an outer colour has a spread of 0,0,0.
 */
export function laserSheathRows(weaponRules: any): number[] | undefined {
    const outer: number[] = weaponRules.laserOuterColor;
    if (weaponRules.isHouseColor || outer?.length !== 3 || !outer.some(channel => channel > 0)) {
        return undefined;
    }
    const inner: number[] = weaponRules.laserInnerColor;
    return [pack(outer), inner?.length === 3 ? pack(inner) : 0xff0000, pack(outer)];
}

interface LaserShot {
    firer: 'prism' | 'building' | 'unit' | undefined;
    supportBeam: boolean;
    damage: number;
    firepower: number;
}

export function laserBeamRows(houseColor: boolean, color: number, shot: LaserShot): number[] | undefined {
    if (!houseColor) return undefined;
    // ceiling: takeDamageMultiplier clears the charge before rendering. A zero
    // support modifier would require a separate shot flag on the projectile.
    const tower = shot.firer === 'prism';
    const supported = tower && !shot.supportBeam && shot.damage > shot.firepower;
    const thickness = supported ? 5 : tower || shot.supportBeam ? 3 : shot.firer === 'unit' ? 2 : 1;
    return laserCrossSection(color, thickness, supported);
}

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
export function laserBeamColor(weaponRules: any, houseColorHex: number, supportBeam = false): number | undefined {
    if (!(weaponRules.isLaser || weaponRules.diskLaser)) {
        return undefined;
    }
    if (weaponRules.isHouseColor) {
        if (weaponRules.diskLaser) return houseColorHex;
        const color = houseLaserColor(houseColorHex);
        return supportBeam ? color : (color & 0xfefefe) >> 1;
    }
    const inner: number[] = weaponRules.laserInnerColor;
    return inner?.length === 3 ? (inner[0] << 16) | (inner[1] << 8) | inner[2] : 0xff0000;
}
