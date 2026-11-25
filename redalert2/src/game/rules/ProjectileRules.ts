import { ObjectRules } from './ObjectRules';
import { ObjectType } from '@/engine/type/ObjectType';
export class ProjectileRules extends ObjectRules {
    public acceleration!: number;
    public airburst!: boolean;
    public airburstWeapon?: string;
    public arcing!: boolean;
    public arm!: number;
    public cluster!: number;
    public courseLockDuration!: number;
    public degenerates!: boolean;
    public detonationAltitude!: number;
    public dropping!: boolean;
    public elasticity!: number;
    public firersPalette!: boolean;
    public flakScatter!: boolean;
    public floater!: boolean;
    public inaccurate!: boolean;
    public inviso!: boolean;
    public isAntiAir!: boolean;
    public isAntiGround!: boolean;
    public level!: boolean;
    public ranged!: boolean;
    public rot!: number;
    public iniRot!: number;
    public shadow!: boolean;
    public shrapnelWeapon?: string;
    public shrapnelCount!: number;
    public subjectToCliffs!: boolean;
    public subjectToElevation!: boolean;
    public subjectToWalls!: boolean;
    public vertical!: boolean;
    public veryHigh!: boolean;
    constructor(type: ObjectType, ini: any, index: number = -1, generalRules?: any) {
        super(type, ini, index, generalRules);
        this.parse();
    }
    protected parse(): void {
        super.parse();
        const rot = this.ini.getNumber("ROT", 0);
        let acceleration = this.ini.getNumber("Acceleration");
        if (rot === 1 && !acceleration) {
            acceleration = Number.POSITIVE_INFINITY;
        }
        acceleration = acceleration || 3;
        this.acceleration = acceleration;
        this.airburst = this.ini.getBool("Airburst");
        this.airburstWeapon = this.ini.getString("AirburstWeapon") || undefined;
        this.arcing = this.ini.getBool("Arcing");
        // Frames of flight before the proximity fuse may fire (BulletClass::MoveTo 0x468670).
        this.arm = this.ini.getNumber("Arm");
        // Repeat detonations, not sub-projectiles (BulletClass::Explode 0x468D80). Ctor default 1.
        this.cluster = this.ini.getNumber("Cluster", 1);
        this.courseLockDuration = this.ini.getNumber("CourseLockDuration");
        this.degenerates = this.ini.getBool("Degenerates");
        this.detonationAltitude = this.ini.getNumber("DetonationAltitude");
        this.dropping = this.ini.getBool("Dropping");
        // Ballistic bounce coefficient; retail ctor default 0.75 (BulletTypeClass 0x46BBC0).
        this.elasticity = this.ini.getDouble("Elasticity", 0.75);
        this.firersPalette = this.ini.getBool("FirersPalette");
        this.flakScatter = this.ini.getBool("FlakScatter");
        this.floater = this.ini.getBool("Floater");
        this.inaccurate = this.ini.getBool("Inaccurate");
        this.inviso = this.ini.getBool("Inviso");
        this.isAntiAir = this.ini.getBool("AA");
        this.isAntiGround = this.ini.getBool("AG", true);
        this.level = this.ini.getBool("Level");
        // Turns the proximity fuse on for a non-homing bullet. It sets no travel
        // limit - the name is misleading (BulletClass::Update 0x4666E0).
        this.ranged = this.ini.getBool("Ranged");
        this.rot = ObjectRules.iniRotToDegsPerTick(rot);
        this.iniRot = rot;
        this.shadow = this.ini.getBool("Shadow", true);
        this.shrapnelWeapon = this.ini.getString("ShrapnelWeapon") || undefined;
        this.shrapnelCount = this.ini.getNumber("ShrapnelCount");
        this.subjectToCliffs = this.ini.getBool("SubjectToCliffs");
        this.subjectToElevation = this.ini.getBool("SubjectToElevation");
        this.subjectToWalls = this.ini.getBool("SubjectToWalls");
        this.vertical = this.ini.getBool("Vertical");
        this.veryHigh = this.ini.getBool("VeryHigh");
    }
}
