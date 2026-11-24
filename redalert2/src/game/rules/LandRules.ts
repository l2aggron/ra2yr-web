import { SpeedType } from "@/game/type/SpeedType";
export class LandRules {
    private speedModifiers: Map<SpeedType, number>;
    private buildable: boolean;
    constructor() {
        this.speedModifiers = new Map();
    }
    readIni(ini: any): this {
        this.buildable = ini.getBool("Buildable", false);
        [...ini.entries.keys()].forEach((key) => {
            if (SpeedType[key] !== undefined) {
                this.speedModifiers.set(SpeedType[key as keyof typeof SpeedType], ini.getNumber(key));
            }
        });
        return this;
    }
    /**
     * Retail RulesClass::LoadSpeedTypes (gamemd.exe 0x674000) reads every
     * [<Land>] <SpeedType>= percent with default 1.0 and caps it at 1.0;
     * Winged is forced to 1.0 and never read. Only the Drive (0x4B2630) and
     * Ship (0x6A1C80) locomotors scale speed by this value; every other
     * reader tests it against zero (passability).
     */
    getSpeedModifier(speedType: SpeedType): number {
        if (speedType === SpeedType.Winged) {
            return 1;
        }
        // Port rule with no retail reference (retail 0x674000 reads Foot on
        // its own): Foot is impassable wherever Track is. Stock-equal, since
        // every stock land with Track=0 also has Foot=0 (SPEC-LOCO-26).
        if (speedType === SpeedType.Foot &&
            this.speedModifiers.get(SpeedType.Track) === 0) {
            return 0;
        }
        return Math.min(this.speedModifiers.get(speedType) ?? 1, 1);
    }
}
