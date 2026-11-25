export class RepairRules {
    private reloadRate: number = 0;
    private repairPercent: number = 0;
    private repairRate: number = 0;
    private repairStep: number = 0;
    private uRepairRate: number = 0;
    private iRepairRate: number = 0;
    private iRepairStep: number = 0;
    readIni(ini: any): RepairRules {
        this.reloadRate = ini.getDouble("ReloadRate");
        this.repairPercent = ini.getDouble("RepairPercent");
        // Retail RulesClass ctor 0x665650 stores 0.016 into Rules+0x16E0 when the key is absent.
        this.repairRate = ini.getDouble("RepairRate", 0.016);
        this.repairStep = ini.getNumber("RepairStep");
        this.uRepairRate = ini.getDouble("URepairRate");
        this.iRepairRate = ini.getDouble("IRepairRate");
        this.iRepairStep = ini.getNumber("IRepairStep");
        return this;
    }
}
