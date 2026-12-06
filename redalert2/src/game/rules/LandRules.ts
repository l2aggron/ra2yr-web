import { SpeedType } from "@/game/type/SpeedType";
import { X87Chop } from "@/game/math/X87Chop";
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
                // Retail LoadSpeedTypes (asm:1079584-1079605): `fcomp dbl_7E1718` keeps the value
                // only when it is below 1.0 (a negative one too), else loads 1.0; then
                // `fstp dword` stores it as a float32 under the game's chop mode. Every read
                // pushes the default 1.0 (`push 3FF00000h; push 0`, asm:1079579-1079580), so a
                // present but empty key (`Track=`) reads 1.0, not 0.
                this.speedModifiers.set(SpeedType[key as keyof typeof SpeedType],
                    X87Chop.toFloat32(Math.min(ini.getDouble(key, 1), 1)));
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
        // readIni stores the value already capped at 1.0.
        return this.speedModifiers.get(speedType) ?? 1;
    }
}
