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
    /**
     * HouseTypeClass `Name=` (type+0x64), read by the AbstractTypeClass reader
     * with the ID as default. `Country=` of a map house matches it or the ID,
     * case-insensitively (0x5117D0, c:231060-231083).
     */
    public nameKey!: string;
    /**
     * HouseTypeClass `ParentCountry=` (type+0x98), default the type's own ID
     * (0x511850 c:231178-231200). Retail reads it only to pick the `Owner=`
     * bit of a type "owned" by the house (map-houses-research Q1); nothing
     * is copied from the parent.
     * ceiling: no reader yet; the `Owner=` checks through the parent come with
     * the AI build-list rows.
     */
    public parentCountry!: string;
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
        this.nameKey = ini.getString("Name") || ini.name;
        this.parentCountry = ini.getString("ParentCountry") || ini.name;
        this.uiName = ini.getString("UIName");
        this.uiTooltip = ini.getString("UITooltip") || tooltipMap.get(this.name);
        // No `Side=`: the type keeps the constructor's -1 (0x5113F0) and the
        // house turns -1 into side 0 (0x500B40 c:217062-217065), so the port
        // stores side 0 on the type.
        const sideStr = ini.getString("Side");
        const side = sideStr ? sideMap.get(sideStr) : SideType.GDI;
        if (side === undefined) {
            // ceiling: retail allocates a new SideClass for an unknown side
            // name (0x4756F0, asm:199111-199190); no stock country needs it.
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
        // INIClass::ReadDouble keeps the default when the key is absent.
        this.firepowerMult = ini.getDouble("Firepower", this.firepowerMult);
        this.rofMult = ini.getDouble("ROF", this.rofMult);
        return this;
    }
}
