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
    public particleCap!: number;
    public sparkSpawnFrames!: number;
    public lightSize!: number;
    public oneFrameLight!: boolean;
    public spawnSparkPercentage!: number;
    public spawnDirection!: number[];
    public holdsWhat!: string;
    public behavesLike!: number;
    public lifetime!: number;
    readIni(ini: any): this {
        // ParticleSystemTypeClass ctor 0x6440A0: cap +0x2A4, direction +0x2BC,
        // probability +0x2F8, frames +0x300, light +0x304 and +0x30C.
        this.particleCap = ini.getNumber("ParticleCap", 50);
        this.sparkSpawnFrames = ini.getNumber("SparkSpawnFrames");
        this.lightSize = ini.getNumber("LightSize");
        this.oneFrameLight = ini.getBool("OneFrameLight");
        this.spawnSparkPercentage = ini.getDouble("SpawnSparkPercentage");
        this.spawnDirection = ini.getNumberArray("SpawnDirection", /,\s*/, [0, 0, 0]);
        this.holdsWhat = ini.getString("HoldsWhat");
        this.behavesLike = ini.getEnumNumeric("BehavesLike", behavesLikeTable, -1);
        this.lifetime = ini.getNumber("Lifetime", -1);
        return this;
    }
}
