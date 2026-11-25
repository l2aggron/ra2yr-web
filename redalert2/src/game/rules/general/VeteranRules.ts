export class VeteranRules {
    public veteranRatio: number = 3;
    private veteranCombat: number = 1;
    private veteranSpeed: number = 1;
    private veteranSight: number = 1;
    private veteranArmor: number = 1;
    private veteranROF: number = 1;
    private veteranCap: number = 2;
    public initialVeteran: boolean = false;
    readIni(ini: any): VeteranRules {
        this.veteranRatio = ini.getDouble("VeteranRatio", 3);
        this.veteranCombat = ini.getDouble("VeteranCombat", 1);
        this.veteranSpeed = ini.getDouble("VeteranSpeed", 1);
        this.veteranSight = Math.max(1, ini.getDouble("VeteranSight", 1));
        this.veteranArmor = ini.getDouble("VeteranArmor", 1);
        this.veteranROF = ini.getDouble("VeteranROF", 1);
        this.veteranCap = ini.getDouble("VeteranCap", 2);
        this.initialVeteran = ini.getBool("InitialVeteran");
        return this;
    }
}
