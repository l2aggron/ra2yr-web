import { X87Chop } from "@/game/math/X87Chop";
import { SuperWeaponType } from '../type/SuperWeaponType';
export class SuperWeaponRules {
    public aiDefendAgainst: boolean;
    public index: number;
    public disableableFromShell: boolean;
    public isPowered: boolean;
    /** [SW] LineMultiplier=: rings per cell of the armed range indicator; <= 0 draws one circle of radius Range. */
    public lineMultiplier: number;
    public name: string;
    public preClick: boolean;
    public preDependent?: SuperWeaponType;
    public postClick: boolean;
    public range: number;
    public rechargeTime: number;
    public showTimer: boolean;
    /** [SW] StartSound= (SWType+0xC0): played by SuperClass::Launch case 10 (Force Shield) at the target cell. */
    public startSound?: string;
    /** [SW] SpecialSound= (SWType+0xC4): Force Shield fade cue; read only - the playback is a new sim event (group B). */
    public specialSound?: string;
    public sidebarImage: string;
    public type?: SuperWeaponType;
    public uiName: string;
    public weaponType?: string;
    constructor(index: number) {
        this.index = index;
    }
    readIni(ini: any): this {
        this.aiDefendAgainst = ini.getBool("AIDefendAgainst");
        this.disableableFromShell = ini.getBool("DisableableFromShell");
        this.isPowered = ini.getBool("IsPowered", true);
        this.name = ini.name;
        this.preClick = ini.getBool("PreClick");
        this.preDependent = ini.getEnum("PreDependent", SuperWeaponType, undefined);
        this.postClick = ini.getBool("PostClick");
        this.range = X87Chop.toFloat32(ini.getDouble("Range"));
        this.lineMultiplier = ini.getNumber("LineMultiplier", 0);
        this.rechargeTime = ini.getDouble("RechargeTime", 5);
        this.showTimer = ini.getBool("ShowTimer");
        this.startSound = ini.getString("StartSound") || undefined;
        this.specialSound = ini.getString("SpecialSound") || undefined;
        this.sidebarImage = ini.getString("SidebarImage").toLowerCase();
        this.type = ini.getEnum("Type", SuperWeaponType, undefined);
        this.uiName = ini.getString("UIName");
        this.weaponType = ini.getString("WeaponType") || undefined;
        return this;
    }
}
