import { IniSection } from '@/data/IniSection';
/** A `[CellTags]` line: the tag the cell at `coords` holds, named by the tag id as the line writes it. */
export interface CellTag {
    tagId: string;
    coords: {
        x: number;
        y: number;
    };
}
export class CellTagsReader {
    /**
     * The tag id stays the string of the line ("01000123"): retail looks the tag up by its name,
     * TagTypeClass::FindOrCreate (c:145575), and `[Tags]` keys its tags by the same string (TagsReader.ts),
     * so a number here would match no tag (SPEC-TRIG-112).
     */
    read(section: IniSection, version: number): CellTag[] {
        const result: CellTag[] = [];
        for (const [key, rawValue] of section.entries) {
            const tagId = String(rawValue);
            const coords = this.readCoords(Number(key), version);
            result.push({ tagId, coords });
        }
        return result;
    }
    readCoords(key: number, version: number): {
        x: number;
        y: number;
    } {
        const divisor = version < 4 ? 128 : 1000;
        return {
            x: key % divisor,
            y: Math.floor(key / divisor)
        };
    }
}
