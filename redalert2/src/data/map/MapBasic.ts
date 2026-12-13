/**
 * The `[Basic]` section of a scenario, as retail ScenarioClass::ReadMapINI
 * 0x689E90 reads it (RA2YR_ReSource `gamemd.exe.c` c:539490-539522,
 * c:539547-539652 for the two lists, c:539695-539716), plus `Player`, which the
 * same routine reads only in a campaign (c:539879-539895). SPEC-HSCN-10, -14.
 *
 * Defaults are the values the scenario object holds before the read, because
 * every read passes the current field as its default: the two scenario names
 * from ScenarioClass::Constructor (c:534312, c:534367-534368), the rest from
 * the reset routine that ReSource names `ScenarioClass_InitTimer` (c:534447;
 * c:534465-534466 for the home cells, c:534541-534593 for the others).
 *
 * Types come from the call and the asm (`gamemd.exe.asm` asm:1118690-1119190),
 * not from the ReSource helper names, which are wrong for two calls:
 * - `INIClass::GetBool` (asm:199214-199245) on Intro, Brief, Win, Lose, Action,
 *   PostScore and PreMapSelect reads a string and looks it up with
 *   LookupNameIndex (the movie list); an unknown name keeps the default -1.
 *   The port keeps the raw text of the value (`Win=<none>` gives "<none>"),
 *   and "" when the key is absent. Resolving the name against the movie list,
 *   with -1 for a name not in it, belongs to the movie consumer (the campaign
 *   shell rows).
 * - `Scenario::FindBuildingTypeByName` (asm:199360-199400) on Theme reads a
 *   string and finds it in a string list (the theme list); an unknown name
 *   (`No theme`) gives -1. The port keeps the name, with "" for "no theme".
 * The key that IDA shows as `off_83E188` (c:539494) sits between Brief and Lose
 * in the reader and in ScenarioClass::SaveToINI; IDA did not decode its text.
 * The port reads it as `Win`, the name the retail maps use in that place
 * (sov06lmd.map writes `Win=<none>` between `Brief=` and `Lose=`).
 */
export class MapBasic {
    /** c:539490, string, buffer 0x104. Default "" (c:534367). */
    nextScenario = "";
    /** c:539491, string, buffer 0x104. Default "" (c:534368). */
    altNextScenario = "";
    /** c:539492, raw movie name (not resolved to the list). Default "" (field -1, c:534541). */
    intro = "";
    /** c:539493, raw movie name (not resolved to the list). Default "". */
    brief = "";
    /** c:539494 (`off_83E188`), raw movie name (not resolved to the list). Default "". */
    win = "";
    /** c:539495, raw movie name (not resolved to the list). Default "". */
    lose = "";
    /** c:539496, raw movie name (not resolved to the list). Default "". */
    action = "";
    /** c:539497, raw movie name (not resolved to the list). Default "". */
    postScore = "";
    /** c:539498, raw movie name (not resolved to the list). Default "". */
    preMapSelect = "";
    /** c:539499, bool, scenario+0x34BC. Default false (c:534572). */
    multiplayerOnly = false;
    /** c:539500, bool, scenario+0x34AD. Default false. */
    timerInherit = false;
    /** c:539501, bool, scenario+0x34AC. Default false. */
    endOfGame = false;
    /** c:539502, theme name. Default "" (field -1, c:534548). */
    theme = "";
    /** c:539503-539507, int, into the global dword_A8ED7C. Default 0 (pushed literally). */
    newIniFormat = 0;
    /**
     * c:539508-539512 (asm `fcomp ds:dbl_7E1718` after ReadDouble), double.
     * Default 0. A value of 1.0 or more becomes 1.0.
     */
    carryOverMoney = 0;
    /** c:539513, int. Default 0. */
    carryOverCap = 0;
    /** c:539514, bool, scenario+0x34AE. Default false. */
    skipScore = false;
    /** c:539515, bool, scenario+0x34AF. Default false. */
    oneTimeOnly = false;
    /** c:539516, bool, scenario+0x34B0. Default false. */
    skipMapSelect = false;
    /** c:539517, bool. Default false. */
    truckCrate = false;
    /** c:539518, bool. Default false. */
    trainCrate = false;
    /** c:539519, bool. Default false. */
    fillSilos = false;
    /** c:539520, bool. Default false. */
    ignoreGlobalAITriggers = false;
    /** c:539521, int. Default 0. */
    percent = 0;
    /** c:539522, int. Default 0. */
    startingDropships = 0;
    /** c:539547-539557 (ReadTechnoTypeList), techno type names. Default empty. */
    allowableUnits: string[] = [];
    /** c:539643-539652 (ReadIntList), ints. Default empty. */
    allowableUnitMaximums: number[] = [];
    /** c:539695, bool. Default true (c:534557). */
    tiberiumGrowthEnabled = true;
    /** c:539696, bool. Default true. */
    veinGrowthEnabled = true;
    /** c:539697-539701, bool. Default true. */
    iceGrowthEnabled = true;
    /** c:539702, bool. Default true (c:534593). */
    tiberiumDeathToVisceroid = true;
    /** c:539705, bool. Default false (c:534555). */
    freeRadar = false;
    /** c:539706-539710, int (a waypoint number). Default 699 (c:534465). */
    homeCell = 699;
    /** c:539711, int. Default 699 (c:534466). */
    altHomeCell = 699;
    /**
     * c:539712-539716, bool, default false. Retail reads the key and drops the
     * result: no `mov` stores AL after the call (asm:1119183-1119188).
     */
    civEvac = false;
    /**
     * c:539885, string, buffer 0x14 (19 characters and the terminator).
     * Default "" (`g_INI_DefaultBuffer`). Read only where GameMode is 0.
     */
    player = "";

    read(section: BasicSection | undefined): this {
        if (!section) {
            return this;
        }
        this.nextScenario = section.getString("NextScenario", this.nextScenario);
        this.altNextScenario = section.getString("AltNextScenario", this.altNextScenario);
        this.intro = section.getString("Intro", this.intro);
        this.brief = section.getString("Brief", this.brief);
        this.win = section.getString("Win", this.win);
        this.lose = section.getString("Lose", this.lose);
        this.action = section.getString("Action", this.action);
        this.postScore = section.getString("PostScore", this.postScore);
        this.preMapSelect = section.getString("PreMapSelect", this.preMapSelect);
        this.multiplayerOnly = section.getBool("MultiplayerOnly", this.multiplayerOnly);
        this.timerInherit = section.getBool("TimerInherit", this.timerInherit);
        this.endOfGame = section.getBool("EndOfGame", this.endOfGame);
        this.theme = section.getString("Theme", this.theme);
        this.newIniFormat = section.getNumber("NewINIFormat", this.newIniFormat);
        this.carryOverMoney = Math.min(section.getDouble("CarryOverMoney", this.carryOverMoney), 1.0);
        this.carryOverCap = section.getNumber("CarryOverCap", this.carryOverCap);
        this.skipScore = section.getBool("SkipScore", this.skipScore);
        this.oneTimeOnly = section.getBool("OneTimeOnly", this.oneTimeOnly);
        this.skipMapSelect = section.getBool("SkipMapSelect", this.skipMapSelect);
        this.truckCrate = section.getBool("TruckCrate", this.truckCrate);
        this.trainCrate = section.getBool("TrainCrate", this.trainCrate);
        this.fillSilos = section.getBool("FillSilos", this.fillSilos);
        this.ignoreGlobalAITriggers = section.getBool("IgnoreGlobalAITriggers", this.ignoreGlobalAITriggers);
        this.percent = section.getNumber("Percent", this.percent);
        this.startingDropships = section.getNumber("StartingDropships", this.startingDropships);
        this.allowableUnits = section.getArray("AllowableUnits", /,\s*/, this.allowableUnits);
        this.allowableUnitMaximums = section.getNumberArray("AllowableUnitMaximums", /,\s*/, this.allowableUnitMaximums);
        this.tiberiumGrowthEnabled = section.getBool("TiberiumGrowthEnabled", this.tiberiumGrowthEnabled);
        this.veinGrowthEnabled = section.getBool("VeinGrowthEnabled", this.veinGrowthEnabled);
        this.iceGrowthEnabled = section.getBool("IceGrowthEnabled", this.iceGrowthEnabled);
        this.tiberiumDeathToVisceroid = section.getBool("TiberiumDeathToVisceroid", this.tiberiumDeathToVisceroid);
        this.freeRadar = section.getBool("FreeRadar", this.freeRadar);
        this.homeCell = section.getNumber("HomeCell", this.homeCell);
        this.altHomeCell = section.getNumber("AltHomeCell", this.altHomeCell);
        this.civEvac = section.getBool("CivEvac", this.civEvac);
        // GetString with a 0x14 buffer keeps at most 19 characters (c:539885).
        this.player = section.getString("Player", this.player).slice(0, 0x14 - 1);
        return this;
    }
}

/** The IniSection readers MapBasic uses. */
interface BasicSection {
    getString(key: string, defaultValue?: string): string;
    getBool(key: string, defaultValue?: boolean): boolean;
    getNumber(key: string, defaultValue?: number): number;
    getDouble(key: string, defaultValue?: number): number;
    getArray(key: string, separator?: RegExp, defaultValue?: string[]): string[];
    getNumberArray(key: string, separator?: RegExp, defaultValue?: number[]): number[];
}
