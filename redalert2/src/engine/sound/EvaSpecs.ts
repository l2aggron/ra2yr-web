import { SideType } from "../../game/SideType";
/**
 * Retail VoxClass type (`+0x4C`), YRpp GeneralDefinitions.h:1506-1511. It decides how
 * `VoxClass::PlayIndex` 0x752480 queues a line; see Eva.ts.
 */
export enum VoxType {
    Standard = 0,
    Queue = 1,
    Interrupt = 2,
    QueuedInterrupt = 3
}
/** Retail evamd `Type=` values, compared with `_strcmpi` (0x752DB0 c:699602-699628). */
const voxTypeByName = new Map<string, VoxType>([
    ["standard", VoxType.Standard],
    ["queue", VoxType.Queue],
    ["interrupt", VoxType.Interrupt],
    ["queued_interrupt", VoxType.QueuedInterrupt],
]);
/**
 * Retail VoxClass priority (`+0x48`), YRpp GeneralDefinitions.h:1514-1520. evamd `Priority=`
 * LOW / NORMAL / IMPORTANT / CRITICAL, any case, give 0..3; empty or unknown keeps NORMAL
 * (0x752DB0 c:699629-699661, ctor c:699567).
 */
export enum EvaPriority {
    Low = 0,
    Normal = 1,
    Important = 2,
    Critical = 3
}
interface EvaSpec {
    text: string;
    sound: string;
    priority: EvaPriority;
    type: VoxType;
}
/** Retail evamd `Priority=` values, compared with `_strcmpi` (0x752DB0 c:699629-699661). */
const evaPriorityByName = new Map<string, EvaPriority>([
    ["low", EvaPriority.Low],
    ["normal", EvaPriority.Normal],
    ["important", EvaPriority.Important],
    ["critical", EvaPriority.Critical],
]);
export class EvaSpecs {
    private sideType: SideType;
    private specs = new Map<string, EvaSpec>();
    constructor(sideType: SideType) {
        this.sideType = sideType;
    }
    readIni(ini: any): EvaSpecs {
        let dialogListSection = ini.getSection("DialogList");
        if (!dialogListSection) {
            throw new Error("Missing eva.ini [DialogList] section");
        }
        const dialogNames = new Set(dialogListSection.entries.values());
        const sidePrefix = this.sideType === SideType.GDI
            ? "Allied"
            : this.sideType === SideType.Yuri
                ? "Yuri"
                : "Russian";
        for (let dialogName of dialogNames) {
            if (dialogName) {
                let dialogSection = ini.getSection(dialogName);
                if (dialogSection) {
                    // Fall back across voice columns for entries a side does
                    // not record (RA2's eva.ini has no Yuri column at all).
                    const sound = dialogSection.getString(sidePrefix) ||
                        dialogSection.getString("Russian") ||
                        dialogSection.getString("Allied");
                    const spec: EvaSpec = {
                        text: dialogSection.getString("Text"),
                        sound,
                        priority: this.readPriority(dialogName as string, dialogSection.getString("Priority")),
                        type: this.readType(dialogName as string, dialogSection.getString("Type")),
                    };
                    this.specs.set(dialogName as string, spec);
                }
                else {
                    console.warn(`Missing eva section [${dialogName}]`);
                }
            }
        }
        return this;
    }
    /**
     * Retail reads `Type=` for every entry and keeps STANDARD when it is empty or matches none
     * of the four names (ctor c:699568, 0x752DB0 c:699602-699628). Retail is silent on an
     * unknown value; the port warns once per entry so a typo in a mod's evamd is visible.
     */
    private readType(dialogName: string, value: string): VoxType {
        const name = value.trim().toLowerCase();
        if (!name) {
            return VoxType.Standard;
        }
        const type = voxTypeByName.get(name);
        if (type === undefined) {
            console.warn(`[EvaSpecs] [${dialogName}] Type=${value} is not STANDARD, QUEUE, INTERRUPT or QUEUED_INTERRUPT; using STANDARD`);
            return VoxType.Standard;
        }
        return type;
    }
    /**
     * Retail reads `Priority=` by name only and keeps NORMAL when it is empty or matches none
     * of the four names (ctor c:699567, 0x752DB0 c:699629-699661); a number such as `2` is
     * not a name. The port warns once per entry, as for `Type=`.
     */
    private readPriority(dialogName: string, value: string): EvaPriority {
        const name = value.trim().toLowerCase();
        if (!name) {
            return EvaPriority.Normal;
        }
        const priority = evaPriorityByName.get(name);
        if (priority === undefined) {
            console.warn(`[EvaSpecs] [${dialogName}] Priority=${value} is not LOW, NORMAL, IMPORTANT or CRITICAL; using NORMAL`);
            return EvaPriority.Normal;
        }
        return priority;
    }
    getSpec(name: string): EvaSpec | undefined {
        return this.specs.get(name);
    }
}
