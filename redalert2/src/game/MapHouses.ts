import { IniFile } from '@/data/IniFile';
import { atoi, strtok, type IniSection } from '@/data/IniSection';
import type { Color } from '@/util/Color';
import type { CampaignDifficulty } from '@/game/gameopts/GameOpts';

/**
 * Map houses and map countries (SPEC-HSCN-2..6). Addresses and line numbers
 * are gamemd.exe 1.001 as read in kflow/wiki/map-houses-research.md.
 */

const COUNTRIES_SECTION = 'Countries';
/**
 * The map's `[VariableNames]` holds its local trigger variables (MapFile.readVariableNames, 0x689B20);
 * the global names come from the rules file alone (c:537296-537305 reads CCINIClass_INI_Rules), so the
 * map section never merges into the rules one (SPEC-HSCN-63).
 */
const VARIABLE_NAMES_SECTION = 'VariableNames';

/**
 * Merges the map INI into the rules INI. Every section merges key by key, as
 * retail re-reads every HouseType from the map over the values it already has
 * (0x668BF0 -> 0x679A10 -> 0x511850, c:513056, c:525038-525041). The map's
 * `[Countries]` does not: its find-or-allocate (0x512680, asm:488181-488248)
 * skips `<none>` and `none`, keeps a name the list already holds (ID compare,
 * case-insensitive) and appends any other name after the list
 * (0x5113F0 c:230902-230944). The map's `[VariableNames]` (its locals) is skipped. A
 * section without `Verses` drops the rules value (SPEC-RULES-21e). `rules` is changed
 * in place; `map` is not.
 */
export function mergeMapIni(rules: IniFile, map: IniFile): IniFile {
    map.sections.forEach((mapSection, sectionName) => {
        if (sectionName === COUNTRIES_SECTION) {
            appendMapCountries(rules.getOrCreateSection(COUNTRIES_SECTION), mapSection);
        }
        else if (sectionName === VARIABLE_NAMES_SECTION) {
            return;
        }
        else {
            const section = rules.getOrCreateSection(sectionName);
            section.mergeWith(mapSection);
            // The map pass reads every warhead again (0x679A10, c:525071), and the default of its Verses read is
            // eleven times 100%, not the value it holds (asm:1481160). Only warheads have the key.
            if (!mapSection.has('Verses')) {
                section.entries.delete('Verses');
            }
        }
    });
    return rules;
}

function appendMapCountries(rulesCountries: IniSection, mapCountries: IniSection): void {
    const known = new Set<string>();
    for (const value of rulesCountries.entries.values()) {
        if (typeof value === 'string') {
            known.add(value.toLowerCase());
        }
    }
    let nextIndex = rulesCountries.getHighestNumericIndex() + 1;
    for (const value of mapCountries.entries.values()) {
        if (typeof value !== 'string') {
            continue;
        }
        const id = value.trim();
        const key = id.toLowerCase();
        if (!id || key === '<none>' || key === 'none' || known.has(key)) {
            continue;
        }
        known.add(key);
        rulesCountries.set(String(nextIndex++), id);
    }
}

/** The `Edge=` table at 0x7E1B60 (asm:1673679-1673685), index = the edge value. */
const HOUSE_EDGES = ['north', 'east', 'south', 'west', 'air'];

/** `Edge=` as HouseClass+0x1E0 holds it: North 0 ... Air 4, case-insensitive; else -1 (asm:199431-199452). */
export function parseHouseEdge(text: string): number {
    return HOUSE_EDGES.indexOf(text.trim().toLowerCase());
}

/**
 * The colour scheme `name` names, case-insensitively (asm:197626-197680,
 * near 0x474AA0).
 * ceiling: retail keeps the house's current scheme for an unknown or absent
 * name, and where the HouseClass constructor sets that first index was not
 * read; the port takes the first [Colors] entry. Retail also skips a scheme
 * whose field +0x310 is 1, a field the port does not model.
 */
export function findHouseColor(colors: Map<string, Color>, name: string): Color {
    const wanted = name.trim().toLowerCase();
    if (wanted) {
        for (const [colorName, color] of colors) {
            if (colorName.toLowerCase() === wanted) {
                return color;
            }
        }
    }
    const first = colors.values().next();
    if (first.done) {
        throw new Error('Rules have no [Colors] entry');
    }
    return first.value;
}

/** The fields of a house section that HouseClass::ReadFromINI 0x500B40 reads and the port keeps. */
export interface BaseNode {
    pseudo?: -1;
    placed?: boolean;
    attempts?: number;
    name: string;
    rx: number;
    ry: number;
}

// 0x42EBE0 reads numbered keys in order, independent of section order.
function readNodes(section?: IniSection): BaseNode[] {
    const count = readInt(section, 'NodeCount', 0);
    const nodes: BaseNode[] = [];
    if (!section || count <= 0) return nodes;
    // Bound work by the supplied keys even for a malformed, very large count.
    const keys = [...section.entries.keys()].filter(key => /^\d+$/.test(key)
        && Number(key) < count && key === String(Number(key)).padStart(3, '0'));
    for (const key of keys.sort((a, b) => Number(a) - Number(b))) {
        const [name, x, y] = strtok(section.getString(key) ?? '', ',');
        if (name && x && y) nodes.push({ name: name.trim(), rx: atoi(x), ry: atoi(y) });
    }
    return nodes;
}

export interface MapHouseFields {
    percentBuilt: number;
    baseNodes: BaseNode[];
    /** Percent chance to try AI triggers (house+0x565C). */
    ratioAITriggerTeam: number;
    /** `TechLevel` (house+0x1D4); undefined when the key is absent. */
    techLevel?: number;
    /**
     * The start balance (house+0x1DC): `Credits` x 100 as a 32-bit int multiply (c:217006). A
     * `PlayerControl=yes` campaign house adds the slider's [General] delta and floors at 0
     * (c:217009-217029); any other house keeps the product, negative included (c:217030).
     */
    credits: number;
    /** `PlayerControl` (house+0x1ED, c:217007-217008). */
    playerControl: boolean;
    /** `IQ` (house+0x1D0, +0x24C); above `[IQ] MaxIQLevels` it becomes 1 (c:217066-217070). */
    iq: number;
    /** `Edge` (house+0x1E0, c:217071-217073). */
    edge: number;
    color: Color;
    /** The raw `Allies=` names, split as strtok(",") does (asm:198588-198632); row 1.2b forms the alliances. */
    allyNames: string[];
}

/** An INIClass::ReadInteger read: atoi of the text, the default for an absent or empty key. */
function readInt(section: IniSection | undefined, key: string, defaultValue: number): number {
    const text = section?.getString(key) ?? '';
    return text.trim() === '' ? defaultValue : atoi(text);
}

/**
 * The slider's money delta (c:217009-217027): Rules+0xDFC `CampaignMoneyDeltaEasy` at slider 0,
 * Rules+0xE00 `CampaignMoneyDeltaHard` at 2 (the keys are read at asm:1074442-1074457), none at 1.
 */
function campaignDelta(slider: CampaignDifficulty, easy: number, hard: number): number {
    return slider === 0 ? easy : slider === 2 ? hard : 0;
}

/**
 * The house section keys of 0x500B40 (c:216958-217165), in the port's shape.
 * ceiling: `UIName`, `RatioTeamAircraft`,
 * `RatioTeamInfantry` and `RatioTeamUnits` await their AI readers.
 */
export function readMapHouse(
    section: IniSection | undefined,
    colors: Map<string, Color>,
    maxIqLevels: number,
    slider: CampaignDifficulty,
    campaignMoneyDeltaEasy: number,
    campaignMoneyDeltaHard: number,
): MapHouseFields {
    const techLevelText = section?.getString('TechLevel') ?? '';
    const iq = readInt(section, 'IQ', 0);
    const playerControl = section?.getBool('PlayerControl') ?? false;
    const credits = Math.imul(readInt(section, 'Credits', 0), 100);
    return {
        ratioAITriggerTeam: readInt(section, 'RatioAITriggerTeam', 100),
        techLevel: techLevelText.trim() === '' ? undefined : atoi(techLevelText),
        credits: playerControl ? Math.max(0, (credits + campaignDelta(slider, campaignMoneyDeltaEasy, campaignMoneyDeltaHard)) | 0) : credits,
        playerControl,
        iq: iq > maxIqLevels ? 1 : iq,
        edge: parseHouseEdge(section?.getString('Edge') ?? ''),
        color: findHouseColor(colors, section?.getString('Color') ?? ''),
        allyNames: strtok(section?.getString('Allies') ?? '', ','),
        percentBuilt: readInt(section, 'PercentBuilt', 0),
        baseNodes: readNodes(section),
    };
}
