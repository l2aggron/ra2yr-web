import { LandType } from '@/game/type/LandType';
import { ObjectRules } from '@/game/rules/ObjectRules';
import { ArmorType } from '@/game/type/ArmorType';
import { ObjectType } from '@/engine/type/ObjectType';
export class OverlayRules extends ObjectRules {
    public armor!: ArmorType;
    public chainReaction!: boolean;
    public crate!: boolean;
    public crateTrigger!: boolean;
    public drawFlat!: boolean;
    public isARock!: boolean;
    public isRubble!: boolean;
    public isVeinholeMonster!: boolean;
    public isVeins!: boolean;
    public land!: LandType;
    public noUseTileLandType!: boolean;
    /** The section names the key, whatever its value: the renderer tells bridge overlays by it. */
    public setsNoUseTileLandType!: boolean;
    public strength!: number;
    public tiberium!: boolean;
    public wall!: boolean;
    public radarInvisible!: boolean;
    constructor(type: ObjectType, ini: any, index: number = -1, generalRules?: any) {
        super(type, ini, index, generalRules);
        this.parse();
    }
    protected parse(): void {
        super.parse();
        this.armor = this.ini.getEnum("Armor", ArmorType, ArmorType.None, true);
        // OverlayTypeClass+689, read at gamemd.exe.c:426357-426359 (default 0,
        // :426081). MapClass::DamageArea 0x489280 wears this overlay's ore
        // down only when it is set; no stock overlay sets it.
        this.chainReaction = this.ini.getBool("ChainReaction");
        this.crate = this.ini.getBool("Crate");
        this.crateTrigger = this.ini.getBool("CrateTrigger");
        this.drawFlat = this.ini.getBool("DrawFlat", true);
        const isARock = this.ini.getBool("IsARock");
        this.isARock = isARock;
        this.isRubble = this.ini.getBool("IsRubble");
        this.isVeinholeMonster = this.ini.getBool("IsVeinholeMonster");
        this.isVeins = this.ini.getBool("IsVeins");
        this.land = this.ini.getEnum("Land", LandType, LandType.Clear);
        this.setsNoUseTileLandType = this.ini.has("NoUseTileLandType");
        this.noUseTileLandType = this.ini.getBool("NoUseTileLandType", true);
        this.strength = this.ini.getNumber("Strength");
        this.tiberium = this.ini.getBool("Tiberium");
        const isWall = this.ini.getBool("Wall");
        this.wall = isWall;
        this.radarInvisible = this.ini.getBool("RadarInvisible", !isWall && !isARock);
    }
}
