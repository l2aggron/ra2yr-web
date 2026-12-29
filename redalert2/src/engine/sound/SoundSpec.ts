import { clamp, getRandomInt } from "../../util/math";
import { SoundControl, SoundPriority, SoundType } from "./SoundSpecs";
interface MinMaxPair {
    min: number;
    max: number;
}
interface SoundDefaults {
    minVolume: number;
    range: number;
    volume: number;
    limit: number;
    type: SoundType[];
    priority: SoundPriority;
}
/** One start of a sound loses 0 to VShift percent of its volume (retail 0x4055C0, 0x4054A0). */
export function rollVolumeShift(spec: { vShift?: number }): number {
    return 1 - getRandomInt(0, spec.vShift ?? 0) / 100;
}
export class SoundSpec {
    name!: string;
    control!: Set<SoundControl>;
    sounds!: string[];
    volume!: number;
    delay?: MinMaxPair;
    priority!: SoundPriority;
    type!: SoundType[];
    fShift?: MinMaxPair;
    limit!: number;
    loop?: number;
    range!: number;
    minVolume!: number;
    vShift?: number;
    attack?: number;
    decay?: number;
    read(section: any, defaults: SoundDefaults): SoundSpec {
        let range = section.getNumber("Range", defaults.range);
        if (range === -2) {
            range = Number.POSITIVE_INFINITY;
        }
        this.name = section.name;
        this.control = new Set(section.getEnumArray("Control", SoundControl, /\s+/, [], true));
        this.sounds = section
            .getArray("Sounds", /\s+/)
            .map((sound: string) => sound.replace(/^\$/, ""));
        this.volume = section.has("Volume")
            ? section.getDouble("Volume", defaults.volume)
            : section.getDouble("volume", defaults.volume);
        this.delay = this.createMinMaxPair(section.getNumberArray("Delay", /\s+/, []));
        this.priority = section.getEnum("Priority", SoundPriority, defaults.priority, true);
        this.type = section.getEnumArray("Type", SoundType, /\s+/, defaults.type, true);
        if (!this.type.some((type) => [SoundType.Screen, SoundType.Local, SoundType.Global].includes(type))) {
            const fallbackType = defaults.type.find((type) => [SoundType.Screen, SoundType.Local, SoundType.Global].includes(type));
            if (fallbackType) {
                this.type.push(fallbackType);
            }
        }
        this.fShift = this.createMinMaxPair(section.getNumberArray("FShift", /\s+/, []));
        this.limit = section.getNumber("Limit", defaults.limit);
        this.loop = section.getNumber("Loop");
        this.range = range;
        this.minVolume = section.getDouble("MinVolume", defaults.minVolume);
        this.vShift = clamp(section.getNumber(section.has("Vshift") ? "Vshift" : "VShift", 0), 0, 100);
        this.attack = section.getNumber("Attack");
        this.decay = section.getNumber("Decay");
        return this;
    }
    private createMinMaxPair(values: number[]): MinMaxPair | undefined {
        if (values.length) {
            let [min, max] = values;
            if (max === undefined) {
                max = min;
            }
            return { min, max };
        }
    }
}
