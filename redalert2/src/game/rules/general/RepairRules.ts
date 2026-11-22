export class RepairRules {
    private reloadRate: number = 0;
    private repairPercent: number = 0;
    private repairRate: number = 0;
    private repairStep: number = 0;
    private uRepairRate: number = 0;
    private iRepairRate: number = 0;
    private iRepairStep: number = 0;
    readIni(ini: any): RepairRules {
        this.reloadRate = ini.getNumber("ReloadRate");
        this.repairPercent = ini.getNumber("RepairPercent");
        // Retail RulesClass ctor 0x665650 stores 0.016 into Rules+0x16E0 when the key is absent.
        this.repairRate = ini.getNumber("RepairRate", 0.016);
        this.repairStep = ini.getNumber("RepairStep");
        this.uRepairRate = ini.getNumber("URepairRate");
        this.iRepairRate = ini.getNumber("IRepairRate");
        this.iRepairStep = ini.getNumber("IRepairStep");
        return this;
    }
}
