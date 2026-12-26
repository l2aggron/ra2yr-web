import { PowerupType } from "@/game/type/PowerupType";

export class CrateRules {
    private crateMaximum: number = 0;
    private crateMinimum: number = 0;
    private crateRadius: number = 0;
    private crateRegen: number = 0;
    private unitCrateType?: string;
    private healCrateSound: string = '';
    public crateImg: string = '';
    public waterCrateImg: string = '';
    public woodCrateImg = "";
    public silverCrate = PowerupType.HealBase;
    public woodCrate = PowerupType.Money;
    public waterCrate = PowerupType.Money;
    public soloCrateMoney = 2000;
    private freeMCV: boolean = false;
    readIni(ini: any): CrateRules {
        this.crateMaximum = ini.getNumber("CrateMaximum");
        this.crateMinimum = ini.getNumber("CrateMinimum");
        this.crateRadius = ini.getDouble("CrateRadius");
        this.crateRegen = ini.getDouble("CrateRegen");
        const unitCrateType = ini.getString("UnitCrateType");
        this.unitCrateType = unitCrateType.toLowerCase() !== "none" ? unitCrateType : undefined;
        this.healCrateSound = ini.getString("HealCrateSound");
        this.crateImg = ini.getString("CrateImg");
        this.waterCrateImg = ini.getString("WaterCrateImg");
        this.woodCrateImg = ini.getString("WoodCrateImg");
        this.silverCrate = ini.getEnum("SilverCrate", PowerupType, PowerupType.HealBase, true);
        this.woodCrate = ini.getEnum("WoodCrate", PowerupType, PowerupType.Money, true);
        this.waterCrate = ini.getEnum("WaterCrate", PowerupType, PowerupType.Money, true);
        this.soloCrateMoney = ini.getNumber("SoloCrateMoney", 2000);
        this.freeMCV = ini.getBool("FreeMCV");
        return this;
    }
}
