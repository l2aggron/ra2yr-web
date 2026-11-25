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
