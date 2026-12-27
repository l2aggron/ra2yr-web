export class CrewRules {
    public alliedCrew: string = '';
    public alliedSurvivorDivisor: number = 0;
    public thirdCrew = '';
    public thirdSurvivorDivisor = 0;
    public crewEscape: number = 0;
    public sovietCrew: string = '';
    public sovietSurvivorDivisor: number = 0;
    private survivorRate: number = 0;
    readIni(ini: any): CrewRules {
        this.alliedCrew = ini.getString("AlliedCrew");
        this.alliedSurvivorDivisor = ini.getNumber("AlliedSurvivorDivisor");
        this.crewEscape = ini.getDouble("CrewEscape");
        this.sovietCrew = ini.getString("SovietCrew");
        this.sovietSurvivorDivisor = ini.getNumber("SovietSurvivorDivisor");
        this.thirdCrew = ini.getString("ThirdCrew");
        this.thirdSurvivorDivisor = ini.getNumber("ThirdSurvivorDivisor");
        this.survivorRate = ini.getDouble("SurvivorRate");
        return this;
    }
}
