export class AiRules {
    private buildPower: string[] = [];
    private buildRefinery: string[] = [];
    // [AI] BuildTech: the battle labs. Retail HouseClass::CanBuild (0x4F7870)
    // reads this list to exempt them from the Superweapons-off build ban,
    // which is what keeps the tech tree reachable with the option off.
    public buildTech: string[] = [];
    readIni(ini: any): AiRules {
        this.buildPower = ini.getArray("BuildPower");
        this.buildRefinery = ini.getArray("BuildRefinery");
        this.buildTech = ini.getArray("BuildTech");
        return this;
    }
}
