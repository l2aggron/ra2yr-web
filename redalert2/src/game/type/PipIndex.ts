/**
 * Retail pip-name table (0x81B958..0x81B9B0, read by INIClass::GetPipIdx
 * 0x4748A0). The value of each name is its frame in pips.shp, as
 * TechnoClass::DrawPips 0x709A90 draws it. Not PipColor, which is a 0-based
 * index into pips2.shp for the health/ammo pips.
 */
export enum PipIndex {
    Green = 1,
    Yellow = 2,
    White = 3,
    Red = 4,
    Blue = 5,
    PersonGreen = 7,
    PersonYellow = 8,
    PersonWhite = 9,
    PersonRed = 10,
    PersonBlue = 11,
    PersonPurple = 12,
}

/** pips.shp frame of an empty occupant slot (the hollow man). */
export const PERSON_EMPTY_PIP = 6;
