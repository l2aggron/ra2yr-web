// Retail's ParticleSystemTypeClass::BehavesLike table (.data:00836EE0). This
// is a DIFFERENT ordering than ParticleTypeClass's own table (see
// ParticleRules.ts) -- YRpp/ReSource mislabel the two as one shared enum.
const behavesLikeTable = {
    Smoke: 0,
    Gas: 1,
    Fire: 2,
    Spark: 3,
    Railgun: 4,
};
export class ParticleSystemRules {
    public holdsWhat!: string;
    public behavesLike!: number;
    public lifetime!: number;
    readIni(ini: any): this {
        this.holdsWhat = ini.getString("HoldsWhat");
        this.behavesLike = ini.getEnumNumeric("BehavesLike", behavesLikeTable, -1);
        this.lifetime = ini.getNumber("Lifetime", -1);
        return this;
    }
}
