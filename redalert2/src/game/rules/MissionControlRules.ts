import { MISSION_INI_NAMES } from "@/game/type/Mission";

/**
 * One mission's control section ([Guard], [Attack], ...): retail
 * MissionControlClass, a 0x20-byte record per mission (table at 0xA8E3A8,
 * GetMissionControl 0x5B3A00, asm:754916). [Guard] feeds the gattling
 * building's guard pass (SPEC-GAT-21); `Scatter=` feeds
 * InfantryClass::Scatter 0x51D0D0 (missionAllowsScatter, SPEC-CRUSH-15);
 * `Retaliate=` feeds TechnoClass::ValidateAttackTarget 0x7087C0
 * (missionAllowsRetaliate); `Recruitable=` feeds the join test of a team
 * 0x6EA610 (Team.validate, SPEC-TEAM-67, -68); `Zombie=` and `Paralyzed=`
 * feed EnterIdleMode of a unit and of an infantryman (team/idleMission.ts,
 * SPEC-TEAM-79).
 * ceiling: `NoThreat` (+4) is not read: TechnoClass::EvaluateTarget refuses
 * such a target (asm:1311995-1311998). UnitClass::Scatter's return on
 * Paralyzed (asm:1436621-1436624) is not ported either. Upgrade path: the
 * target scan for NoThreat; the Scatter gate with the next Scatter row.
 */
export class MissionControlRules {
    // Retail +0x6, `Recruitable`: a team may take the unit while it is on this
    // mission (0x5B36E0, c:362324-362331). The constructor 0x5B3700 sets 1
    // (c:362334-362347), and LoadFromINI 0x5B3760 reads the key with the
    // current value as its default (c:362396-362400). Stock `Recruitable=no`:
    // Sleep, Harmless, Sticky, Retreat, Enter, Eaten, Capture, Harvest, Hunt,
    // Unload, Sabotage, Construction, Selling.
    public recruitable: boolean = true;
    // Retail +0x5, `Zombie`: the constructor 0x5B3700 sets 0 (c:362337) and
    // LoadFromINI reads the key with the current value as its default
    // (c:362387-362391, asm:754642). Stock: [Sleep] only (rulesmd.ini:30448).
    // EnterIdleMode returns on it: unit asm:1419916-1419924, infantry
    // asm:505706-505714.
    public zombie: boolean = false;
    // Retail +0x7, `Paralyzed`: the constructor sets 0 (c:362338), LoadFromINI
    // reads it as Zombie (c:362405-362409, asm:754678). Stock: [Sticky] only
    // (rulesmd.ini:30463). EnterIdleMode returns on it as on Zombie.
    public paralyzed: boolean = false;
    // Retail +0x8, `Retaliate`: the unit may answer a hit while on this
    // mission. The constructor (asm:754543-754561) sets 1, and LoadFromINI
    // reads the key with the current value as its default (asm:754695-754699).
    // TechnoClass::ValidateAttackTarget 0x7087C0 tests it for every house
    // (missionAllowsRetaliate).
    public retaliate: boolean = true;
    // Retail +0x9, `Scatter`: the unit may scatter from threats while on this
    // mission. The constructor (asm:754543-754561) sets 1, and LoadFromINI
    // reads the key with the current value as its default (asm:754711-754717).
    public scatter: boolean = true;
    // Retail +0x10, `Rate`: minutes between mission AI passes. The constructor
    // (asm:754543, mislabelled MissionClass__FindName) sets .016, and
    // MissionClass::LoadFromINI (asm:754582) reads the key with the current
    // value as its default.
    public rate: number = 0.016;
    // Retail +0x18, `AARate`, in minutes as well. The constructor sets .016;
    // LoadFromINI reads the key with 0 as
    // its default and takes Rate when the result is 0 (asm:754749-754763).
    // BuildingClass::Mission_Guard 0x4496B0 waits trunc(AARate x 900) +
    // Random(0, 2) frames to the next pass (asm:129284-129297).
    public aaRate: number = 0.016;
    readIni(ini: any): this {
        this.zombie = ini.getBool("Zombie", this.zombie);
        this.recruitable = ini.getBool("Recruitable", this.recruitable);
        this.paralyzed = ini.getBool("Paralyzed", this.paralyzed);
        this.retaliate = ini.getBool("Retaliate", this.retaliate);
        this.scatter = ini.getBool("Scatter", this.scatter);
        this.rate = ini.getDouble("Rate", this.rate);
        const aaRate = ini.getDouble("AARate", 0);
        this.aaRate = aaRate === 0 ? this.rate : aaRate;
        return this;
    }
}

/**
 * Retail MissionClass::LoadFromINI (asm:754582) for every mission of
 * off_816CAC: one record per mission, indexed by Mission. A mission with no
 * section keeps the constructor's values, as readIq skips a missing [IQ].
 */
export function readMissionControls(ini: { getSection(name: string): any }): MissionControlRules[] {
    return MISSION_INI_NAMES.map((name) => {
        const control = new MissionControlRules();
        const section = ini.getSection(name);
        if (section) {
            control.readIni(section);
        }
        return control;
    });
}
