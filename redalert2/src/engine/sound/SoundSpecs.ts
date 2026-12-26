import { X87Chop } from "@/game/math/X87Chop";
import { SoundSpec } from "./SoundSpec";
export enum SoundType {
    Global = 0,
    Normal = 1,
    Screen = 2,
    Local = 3,
    Player = 4,
    Unshroud = 5,
    Shroud = 6
}
export enum SoundPriority {
    Lowest = 0,
    Low = 1,
    Normal = 2,
    High = 3,
    Critical = 4
}
export enum SoundControl {
    All = 0,
    Loop = 1,
    Random = 2,
    Predelay = 3,
    Interrupt = 4,
    Attack = 5,
    Decay = 6,
    Ambient = 7
}
export class SoundSpecs {
    private ini: any;
    /** Keyed by the lower-case name: retail matches with __strcmpi (VocClass::FindIndex 0x7514D0). */
    private specs: Map<string, SoundSpec>;
    private defaults: any;
    constructor(ini: any) {
        this.ini = ini;
        this.specs = new Map();
        this.parse();
    }
    private parse(): void {
        let defaultsSection = this.ini.getSection("Defaults");
        if (defaultsSection) {
            this.defaults = {
                minVolume: X87Chop.toFloat32(defaultsSection.getDouble("MinVolume")),
                range: defaultsSection.getNumber("Range"),
                volume: X87Chop.toFloat32(defaultsSection.getDouble("Volume")),
                limit: defaultsSection.getNumber("Limit"),
                type: defaultsSection.getEnumArray("Type", SoundType, /\s+/, [], true),
                priority: defaultsSection.getEnum("Priority", SoundPriority, SoundPriority.Normal, true),
            };
            let soundListSection = this.ini.getSection("SoundList");
            if (soundListSection) {
                for (let soundName of new Set(soundListSection.entries.values())) {
                    if (soundName) {
                        let soundSection = this.ini.getSection(soundName);
                        if (soundSection) {
                            this.specs.set((soundName as string).toLowerCase(), new SoundSpec().read(soundSection, this.defaults));
                        }
                        else {
                            console.warn(`Missing sound section [${soundName}]`);
                        }
                    }
                }
            }
            else {
                console.warn("Missing sound [SoundList] section. Sounds will not be played.");
            }
        }
        else {
            console.warn("Missing sound [Defaults] section. Sounds will not be played.");
        }
    }
    getSpec(name: string): SoundSpec | undefined {
        return this.specs.get(name.toLowerCase());
    }
    getAll(): SoundSpec[] {
        return [...this.specs.values()];
    }
}
