import { SideType } from "@/game/SideType";
const sideMap = new Map<string, SideType>()
    .set("GDI", SideType.GDI)
    .set("Nod", SideType.Nod)
    .set("Civilian", SideType.Civilian)
    .set("Mutant", SideType.Mutant)
    .set("ThirdSide", SideType.Yuri);
const tooltipMap = new Map<string, string>([
    ["Americans", "STT:PlayerSideAmerica"],
    ["Alliance", "STT:PlayerSideKorea"],
    ["French", "STT:PlayerSideFrance"],
    ["Germans", "STT:PlayerSideGermany"],
    ["British", "STT:PlayerSideBritain"],
    ["Africans", "STT:PlayerSideLibya"],
    ["Arabs", "STT:PlayerSideIraq"],
    ["Confederation", "STT:PlayerSideCuba"],
    ["Russians", "STT:PlayerSideRussia"],
]);
export class CountryRules {
    private id: string;
    public name!: string;
    public uiName!: string;
    private uiTooltip: string;
    public side!: SideType;
    public multiplay: boolean;
    private multiplayPassive: boolean;
    private veteranAircraft: string[];
    private veteranInfantry: string[];
    private veteranUnits: string[];
    // HouseTypeClass+0xC8 `Firepower` and +0xE8 `ROF`, read by
    // HouseTypeClass::LoadFromINI (gamemd.exe.asm:486921-486927 and
    // 486957-486963) over the constructor's 1.0 (asm:486416-486428). The
    // float32 of the text (SPEC-RULES-20). Stock countries set neither.
    // AssignHandicap multiplies them into the house (SPEC-DIFF-5, SPEC-DIFF-6).
    public firepowerMult: number = 1;
    public rofMult: number = 1;
    constructor(id: string) {
        this.id = id;
    }
    readIni(ini: any): CountryRules {
        this.name = ini.name;
        this.uiName = ini.getString("UIName");
        this.uiTooltip = ini.getString("UITooltip") || tooltipMap.get(this.name);
        const sideStr = ini.getString("Side");
        if (!sideStr) {
            throw new Error(`Missing Side for country "${this.name}"`);
        }
        const side = sideMap.get(sideStr);
        if (side === undefined) {
            throw new Error(`Unknown side "${sideStr}" for country "${this.name}"`);
        }
        this.side = side;
        this.multiplay = ini.getBool("Multiplay");
        this.multiplayPassive = ini.getBool("MultiplayPassive");
        this.veteranAircraft = ini.getArray("VeteranAircraft");
        this.veteranInfantry = ini.getArray("VeteranInfantry");
        this.veteranUnits = ini.getArray("VeteranUnits");
        // The house type spells it `Firepower`; the difficulty sections spell
        // it `FirePower`. The lookup is case-sensitive (SPEC-RULES-17).
        if (ini.has("Firepower")) {
            this.firepowerMult = Math.fround(ini.getNumber("Firepower"));
        }
        if (ini.has("ROF")) {
            this.rofMult = Math.fround(ini.getNumber("ROF"));
        }
        return this;
    }
}
