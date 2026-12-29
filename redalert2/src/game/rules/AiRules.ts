export class AiRules {
    public computerBaseDefenseResponse = 3;
    public baseDefenses: string[][] = [];
    public concreteWalls: string[] = [];
    public aiForcePredictionFudge: number[] = [];
    public buildConst: string[] = [];
    public aiBaseSpacing = 1;
    public buildBarracks: string[] = [];
    public buildWeapons: string[] = [];
    public buildRadar: string[] = [];
    public buildPower: string[] = [];
    private buildRefinery: string[] = [];
    // [AI] BuildTech: the battle labs. Retail HouseClass::CanBuild (0x4F7870)
    // reads this list to exempt them from the Superweapons-off build ban,
    // which is what keeps the tech tree reachable with the option off.
    public buildTech: string[] = [];
    // [AI] CompEasyBonus, Rules+0x17E3 (reader asm:1079291-1079299). The
    // RulesClass constructor writes 1 (asm:1062768, :1062934); stock says no.
    // With it set and more than one human, a skirmish computer house takes
    // the next stronger difficulty section (SPEC-DIFF-4).
    public compEasyBonus: boolean = true;
    // [AI] CreditReserve, Rules+0x1758: a computer house starts no repair with
    // less money. The constructor default is 1000 (asm:1062898), stock is 100.
    public creditReserve = 1000;
    // [AI] PatrolScan, Rules+0x1150, in minutes.
    public patrolScan = .016;
    // [AI] PathDelay (asm:1079096), converted from minutes to frames.
    public pathDelay = 9;
    /**
     * [AI] BuildRefinery, Rules+0x8E4. With Short Game off, retail's defeat
     * check counts the on-map buildings of entry [2] (SPEC-END-16).
     */
    get buildRefineries(): readonly string[] {
        return this.buildRefinery;
    }
    readIni(ini: any): AiRules {
        this.computerBaseDefenseResponse = ini.getNumber("ComputerBaseDefenseResponse", this.computerBaseDefenseResponse);
        this.baseDefenses = ['Allied', 'Soviet', 'Third'].map(side => ini.getArray(side + 'BaseDefenses'));
        this.concreteWalls = ini.getArray('ConcreteWalls');
        this.aiForcePredictionFudge = ini.getNumberArray('AIForcePredictionFudge').map(Math.trunc);
        this.buildConst = ini.getArray("BuildConst");
        this.aiBaseSpacing = ini.getNumber("AIBaseSpacing", 1);
        this.buildBarracks = ini.getArray("BuildBarracks");
        this.buildWeapons = ini.getArray("BuildWeapons");
        this.buildRadar = ini.getArray("BuildRadar");
        this.buildPower = ini.getArray("BuildPower");
        this.buildRefinery = ini.getArray("BuildRefinery");
        this.buildTech = ini.getArray("BuildTech");
        this.creditReserve = ini.getNumber("CreditReserve", this.creditReserve);
        this.patrolScan = ini.getDouble("PatrolScan", this.patrolScan);
        // ReadDouble stores .01 just below 9/900.
        this.pathDelay = Math.round(ini.getDouble("PathDelay", .01) * 900);
        this.compEasyBonus = ini.getBool("CompEasyBonus", this.compEasyBonus);
        return this;
    }
}
