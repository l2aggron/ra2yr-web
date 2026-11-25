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
    // Retail Rules+0x144C, `Scatter` (reader asm:1079851-1079859), constructor
    // default 3, stock 2. CellClass::ScatterContent (0x481670) lets an
    // occupant whose house IQ is at least this scatter.
    public scatter: number = 3;
    // Retail Rules+0x1448, `AutoCrush`, constructor default 2, stock 2.
    // UnitClass::ShouldCrashIt (0x7438F0) lets a computer house whose IQ
    // (HouseClass+0x24C) is at least this drive at an attacker to crush it.
    public autoCrush: number = 2;
    readIni(ini: any): this {
        this.maxIqLevels = ini.getNumber("MaxIQLevels", this.maxIqLevels);
        this.scatter = ini.getNumber("Scatter", this.scatter);
        this.autoCrush = ini.getNumber("AutoCrush", this.autoCrush);
        return this;
    }
}
