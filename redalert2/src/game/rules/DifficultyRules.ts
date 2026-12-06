/**
 * One of the three difficulty sections `[Easy]`, `[Normal]`, `[Difficult]`
 * (retail `DifficultyStruct`, 0x50 bytes). Retail INIClass::
 * ReadDifficultyModifiers 0x66D270 (gamemd.exe.asm:1070559-1070665) reads the
 * twelve keys with the defaults it pushes itself, and returns at once when the
 * section is missing (asm:1070571-1070576). RulesClass::Addition calls it three
 * times (asm:1064912-1064923), so the section index `d` is 0 = `[Easy]`,
 * 1 = `[Normal]`, 2 = `[Difficult]` (SPEC-DIFF-1).
 *
 * `[Easy]` is the bonus section: it is what the strongest computer house takes
 * (SPEC-DIFF-2). Only `FirePower` and `ROF` reach play through the house
 * multipliers (SPEC-DIFF-5, SPEC-DIFF-6). The other keys are held so that a
 * later reader finds them, and change nothing: retail stores them in the house
 * and feeds them to the sync checksum only (SPEC-DIFF-8).
 */
export class DifficultyRules {
    // The defaults are the doubles 0x66D270 pushes (asm:1070578-1070641).
    public firePower = 1;
    public groundspeed = 1;
    public airspeed = 1;
    public armor = 1;
    public rof = 1;
    public cost = 1;
    public buildTime = 1;
    // 0x3F947AE1_47AE147B, the double 0.02 (asm:1070620-1070621).
    public repairDelay = 0.02;
    // 0x3F9EB851_EB851EB8, the double 0.03 (asm:1070627-1070628).
    public buildDelay = 0.03;
    public buildSlowdown = false;
    public destroyWalls = true;
    public contentScan = false;

    readIni(ini: any): this {
        // INIClass::ReadDouble 0x5283D0 returns the pushed default unchanged
        // when the key is absent (loc_528525, asm:526090-526092) and the sscanf("%f") float32
        // when it is present (SPEC-RULES-20).
        const read = (key: string, current: number) => ini.has(key) ? Math.fround(ini.getNumber(key)) : current;
        // Key order as in 0x66D270. Retail spells the key `FirePower`
        // (string at asm:1794628); a key that differs in case is a different
        // key (SPEC-RULES-17).
        this.firePower = read("FirePower", this.firePower);
        this.groundspeed = read("Groundspeed", this.groundspeed);
        this.airspeed = read("Airspeed", this.airspeed);
        this.armor = read("Armor", this.armor);
        this.rof = read("ROF", this.rof);
        this.cost = read("Cost", this.cost);
        this.repairDelay = read("RepairDelay", this.repairDelay);
        this.buildDelay = read("BuildDelay", this.buildDelay);
        this.buildSlowdown = ini.getBool("BuildSlowdown", this.buildSlowdown);
        this.buildTime = read("BuildTime", this.buildTime);
        this.destroyWalls = ini.getBool("DestroyWalls", this.destroyWalls);
        this.contentScan = ini.getBool("ContentScan", this.contentScan);
        return this;
    }
}

/** The section names in index order: `Rules.difficulty[d]` is `[DIFFICULTY_SECTIONS[d]]`. */
export const DIFFICULTY_SECTIONS = ["Easy", "Normal", "Difficult"] as const;
