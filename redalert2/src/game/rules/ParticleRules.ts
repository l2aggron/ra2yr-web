import { X87Chop } from "@/game/math/X87Chop";
// Retail's ParticleTypeClass::BehavesLike table (.data:008370BC). This is a
// DIFFERENT ordering than ParticleSystemTypeClass's own table (see
// ParticleSystemRules.ts) -- YRpp/ReSource mislabel the two as one shared
// enum, which turns damaging gas clouds into smoke if the tables are shared.
const behavesLikeTable = {
    Gas: 0,
    Smoke: 1,
    Fire: 2,
    Spark: 3,
    Railgun: 4,
};
export class ParticleRules {
    public xVelocity!: number;
    public yVelocity!: number;
    public minZVelocity!: number;
    public zVelocityRange!: number;
    public colorList!: [number, number, number][];
    public startColor1!: number[];
    public startColor2!: number[];
    public colorSpeed!: number;
    public image!: string;
    public maxDC!: number;
    public maxEC!: number;
    public damage!: number;
    public warhead!: string;
    public endStateAI!: number;
    public startStateAI!: number;
    public stateAIAdvance!: number;
    public deleteOnStateLimit!: boolean;
    public translucency!: number;
    public windEffect!: number;
    public nextParticle!: string;
    public nextParticleOffset!: number[];
    public velocity!: number;
    public deacc!: number;
    public behavesLike!: number;
    readIni(ini: any): this {
        // ParticleTypeClass ctor 0x644BE0, velocities +0x2A0..0x2AC,
        // ColorSpeed +0x2B0, empty ColorList +0x2B8 (count +0x2C8).
        this.xVelocity = ini.getNumber("XVelocity", 1);
        this.yVelocity = ini.getNumber("YVelocity", 1);
        this.minZVelocity = ini.getNumber("MinZVelocity");
        this.zVelocityRange = ini.getNumber("ZVelocityRange", 1);
        this.startColor1 = ini.getNumberArray("StartColor1", /,\s*/, [0, 0, 0]);
        this.startColor2 = ini.getNumberArray("StartColor2", /,\s*/, [0, 0, 0]);
        this.colorSpeed = ini.getDouble("ColorSpeed");
        this.colorList = [];
        const colors: string = ini.getString("ColorList");
        for (const [, r, g, b] of colors.matchAll(/\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/g)) {
            if (Math.max(+r, +g, +b) <= 255) this.colorList.push([+r, +g, +b]);
        }
        this.image = ini.getString("Image");
        this.maxDC = ini.getNumber("MaxDC");
        this.maxEC = ini.getNumber("MaxEC");
        this.damage = ini.getNumber("Damage");
        this.warhead = ini.getString("Warhead");
        this.endStateAI = ini.getNumber("EndStateAI");
        this.startStateAI = ini.getNumber("StartStateAI");
        this.stateAIAdvance = ini.getNumber("StateAIAdvance");
        this.deleteOnStateLimit = ini.getBool("DeleteOnStateLimit");
        this.translucency = ini.getNumber("Translucency");
        this.windEffect = ini.getNumber("WindEffect");
        this.nextParticle = ini.getString("NextParticle");
        this.nextParticleOffset = ini.getNumberArray("NextParticleOffset");
        this.velocity = X87Chop.toFloat32(ini.getDouble("Velocity"));
        this.deacc = X87Chop.toFloat32(ini.getDouble("Deacc"));
        this.behavesLike = ini.getEnumNumeric("BehavesLike", behavesLikeTable, -1);
        return this;
    }
}
