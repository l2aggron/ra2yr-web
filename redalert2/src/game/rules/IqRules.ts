/**
 * [IQ]: the house IQ levels at which the computer takes over a decision.
 * Retail RulesClass::ReadIQSection (gamemd.exe.asm:1079788) reads each key with
 * the current value as its default, so a key the ini leaves out keeps the
 * RulesClass constructor value (asm:1062757, :1062764).
 */
export class IqRules {
    // Retail Rules+0x1434, `MaxIQLevels` (reader asm:1079804-1079811),
    // constructor default 5, stock 5. A skirmish computer house gets this IQ
    // (AssignSessionHouses, asm:1115326-1115332).
    public maxIqLevels: number = 5;
    // Rules+0x1438 (asm:1062756-1062758, 1079812-1079820).
    public superWeapons = 4;
    // Retail Rules+0x144C, `Scatter` (reader asm:1079851-1079859), constructor
    // default 3, stock 2. CellClass::ScatterContent (0x481670) lets an
    // occupant whose house IQ is at least this scatter.
    public scatter: number = 3;
    // Retail Rules+0x1448, `AutoCrush`, constructor default 2, stock 2.
    // UnitClass::ShouldCrashIt (0x7438F0) lets a computer house whose IQ
    // (HouseClass+0x24C) is at least this drive at an attacker to crush it.
    public autoCrush: number = 2;
    // Retail Rules+0x1440, `GuardArea`: the constructor sets 4 (asm:1062756-1062760) and
    // ReadIQSection reads the key with the current value as its default (asm:1079827-1079835);
    // stock 2 (rulesmd.ini:3161). EnterIdleMode of a unit (0x738970 c:679348-679357) and of an
    // infantryman (0x51CBA0 c:239521) picks Area Guard for a computer house whose IQ
    // (HouseClass+0x24C) is at least this (SPEC-TEAM-79).
    public guardArea: number = 4;
    // ceiling: stock value until the constructor default is traced.
    public repairSell = 1;
    public production = 5;
    // Rules+0x1458 (asm:1062767, 1079872).
    public harvester = 3;
    readIni(ini: any): this {
        this.maxIqLevels = ini.getNumber("MaxIQLevels", this.maxIqLevels);
        this.superWeapons = Math.trunc(ini.getNumber("SuperWeapons", this.superWeapons));
        this.harvester = Math.trunc(ini.getNumber("Harvester", this.harvester));
        this.repairSell = ini.getNumber("RepairSell", this.repairSell);
        this.production = Math.trunc(ini.getNumber("Production", this.production));
        this.scatter = ini.getNumber("Scatter", this.scatter);
        this.autoCrush = ini.getNumber("AutoCrush", this.autoCrush);
        this.guardArea = ini.getNumber("GuardArea", this.guardArea);
        return this;
    }
}
