import { X87Chop } from "@/game/math/X87Chop";

/** The double at gamemd.exe 0x7E3808 (bytes 0x3F847AE147AE147B), ReadDouble's `%` scale. */
export const READ_DOUBLE_PERCENT = 0.01;

/** The default text of retail WarheadTypeClass::LoadFromINI's `Verses` read (asm:1811267). */
const RETAIL_VERSES_DEFAULT = Array(11).fill("100%").join(",");

/**
 * CRT `atoi`: leading whitespace, an optional sign, then decimal digits up to the first other
 * character; no digits gives 0. The accumulator wraps at 32 bits like the MSVC one, which has
 * no overflow check.
 */
export function atoi(text: string): number {
    const match = /^[ \t\n\v\f\r]*([+-]?)(\d*)/.exec(text)!;
    let total = 0;
    for (const digit of match[2]) {
        total = (Math.imul(total, 10) + (digit.charCodeAt(0) - 48)) | 0;
    }
    return match[1] === "-" ? -total | 0 : total;
}

/**
 * CRT `atof`: leading whitespace, an optional sign, digits with an optional '.', then an
 * optional exponent introduced by e, E, d or D (the MSVC CRT accepts the FORTRAN letters); the
 * parse stops at the first character that does not fit, and text with no digits gives 0.
 * ceiling: the value is the correctly rounded double of the prefix; an old CRT can miss by an
 * ulp on a long digit string, which no stock value has. A bit-exact `_fltin` port is the upgrade.
 */
export function atof(text: string): number {
    const match = /^[ \t\n\v\f\r]*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eEdD][+-]?\d+)?)/.exec(text);
    return match ? Number(match[1].replace(/[dD]/, "e")) : 0;
}

/** C `strtok` over the whole text: the non-empty pieces between delimiter runs, in order. */
export function strtok(text: string, delimiter: string): string[] {
    return text.split(delimiter).filter((token) => token !== "");
}

/**
 * Retail `INIClass::ReadBool` 0x5295F0 (c:249817-249831): only the first character of the value
 * decides. `1`, `T`, `Y` (either case) give true, `0`, `F`, `N` give false, anything else gives
 * the default, so `on` and `off` keep it. An absent key or an empty value gives the default.
 * IniSection.getBool compares whole words instead; the rules readers keep that one.
 */
export function iniReadBool(section: IniSection | undefined, key: string, defaultValue: boolean): boolean {
    const value = section?.get(key);
    if (typeof value !== "string" || value === "") {
        return defaultValue;
    }
    switch (value[0].toUpperCase()) {
        case "1": case "T": case "Y":
            return true;
        case "0": case "F": case "N":
            return false;
        default:
            return defaultValue;
    }
}

/**
 * Retail `INIClass::ReadInt` 0x5276D0 (c:247957-247967): a value starting with `$` is read with
 * `sscanf("$%x")`, a value ending in `h` or `H` with `sscanf("%xh")` (the two formats at 0x825BB8
 * and 0x825BB4), any other with `atoi`. A hex scan that matches no digit keeps the default. An
 * absent key or an empty value gives the default.
 */
export function iniReadInt(section: IniSection | undefined, key: string, defaultValue: number): number {
    const value = section?.get(key);
    if (typeof value !== "string" || value === "") {
        return defaultValue;
    }
    const hexText = value[0] === "$" ? value.slice(1) : value[value.length - 1].toLowerCase() === "h" ? value : undefined;
    if (hexText === undefined) {
        return atoi(value);
    }
    // `%x`: leading whitespace, an optional sign and `0x`, then hex digits, wrapped to 32 bits.
    const match = /^[ \t\n\v\f\r]*([+-]?)(?:0[xX])?([0-9a-fA-F]+)/.exec(hexText);
    if (!match) {
        return defaultValue;
    }
    let total = 0;
    for (const digit of match[2]) {
        total = (Math.imul(total, 16) + parseInt(digit, 16)) | 0;
    }
    return match[1] === "-" ? -total | 0 : total;
}

export class IniSection {
    public entries: Map<string, string | string[]>;
    public sections: Map<string, IniSection>;
    public name: string;
    constructor(name: string) {
        this.entries = new Map();
        this.sections = new Map();
        this.name = name;
    }
    public fromJson(json: Record<string, any>): this {
        for (const key in json) {
            if (json.hasOwnProperty(key)) {
                const value = json[key];
                if (Array.isArray(value) || typeof value !== 'object') {
                    this.set(key, value);
                }
                else {
                    this.sections.set(key, new IniSection(key).fromJson(value));
                }
            }
        }
        return this;
    }
    public clone(): IniSection {
        const newSection = new IniSection(this.name);
        this.entries.forEach((value, key) => {
            newSection.set(key, Array.isArray(value) ? [...value] : value);
        });
        this.sections.forEach((section, key) => {
            newSection.sections.set(key, section.clone());
        });
        return newSection;
    }
    public set(key: string, value: string | string[]): void {
        this.entries.set(key, value);
    }
    public get(key: string): string | string[] | undefined {
        return this.entries.get(key);
    }
    public has(key: string): boolean {
        return this.entries.has(key);
    }
    public getString(key: string, defaultValue: string = ""): string {
        const value = this.get(key);
        return typeof value === 'string' ? value : defaultValue;
    }
    private parseNumber(valueStr: string): number | undefined {
        let num;
        if (valueStr.endsWith('%')) {
            num = Number(valueStr.replace('%', '')) / 100;
        }
        else {
            num = Number(valueStr);
        }
        return isNaN(num) ? undefined : num;
    }
    public getNumber(key: string, defaultValue: number = 0): number {
        const value = this.getString(key);
        if (value === "") {
            return defaultValue;
        }
        const parsedNum = this.parseNumber(value);
        if (parsedNum === undefined) {
            console.warn(`[IniSection: ${this.name}] Invalid value for key "${key}". "${value}" is not a valid number or percentage string.`);
            return defaultValue;
        }
        return parsedNum;
    }
    /**
     * Retail `INIClass::ReadDouble` 0x5283D0 (ReSource `INIClass__ReadDouble_Overwrite`). The parse
     * block 0x528540 reads the text with `sscanf("%f")` into a dword and loads it with `fld dword`,
     * so a value is the nearest float32 of its text, held as a double. A text containing `%` is then
     * multiplied by the double at 0x7E3808 (0.01) under the game's round-toward-zero x87 mode. An
     * absent key returns the caller's default as it is, without the float32 step.
     */
    public getDouble(key: string, defaultValue: number = 0): number {
        const value = this.getString(key);
        if (value === "") {
            return defaultValue;
        }
        const percent = value.includes('%');
        const num = Number(percent ? value.replace('%', '') : value);
        if (isNaN(num)) {
            console.warn(`[IniSection: ${this.name}] Invalid value for key "${key}". "${value}" is not a valid number or percentage string.`);
            return defaultValue;
        }
        const single = Math.fround(num);
        return percent ? X87Chop.mul(single, READ_DOUBLE_PERCENT) : single;
    }
    public getBool(key: string, defaultValue: boolean = false): boolean {
        let valueStr = this.getString(key).trim().toLowerCase();
        if (!valueStr) {
            return defaultValue;
        }
        if (["yes", "1", "true", "on"].includes(valueStr)) {
            return true;
        }
        if (["no", "0", "false", "off"].includes(valueStr)) {
            return false;
        }
        return defaultValue;
    }
    public getKeyArray(key: string, defaultValue: string[] = []): string[] {
        const value = this.get(key);
        return Array.isArray(value) ? value : defaultValue;
    }
    public getArray(key: string, separator: RegExp = /,\s*/, defaultValue: string[] = []): string[] {
        let valueStr = this.getString(key).trim();
        valueStr = valueStr.replace(/,$/, "").replace(/,+/g, ",");
        return valueStr ? valueStr.split(separator) : defaultValue;
    }
    public getNumberArray(key: string, separator: RegExp = /,\s*/, defaultValue: number[] = []): number[] {
        const valueStr = this.getString(key).trim();
        if (!valueStr)
            return defaultValue;
        const parts = valueStr.replace(/,$/, "").replace(/,+/g, ",").split(separator);
        const numbers: number[] = [];
        for (const part of parts) {
            if (!part && parts.length > 1) {
                console.warn(`[IniSection: ${this.name}] Invalid empty value in array for key "${key}". Original string: "${valueStr}"`);
                return defaultValue;
            }
            if (!part && parts.length === 1) {
                return defaultValue;
            }
            const num = this.parseNumber(part);
            if (num === undefined) {
                console.warn(`[IniSection: ${this.name}] Invalid value in array for key "${key}". "${part}" is not a valid number. Original string: "${valueStr}"`);
                return defaultValue;
            }
            numbers.push(num);
        }
        return numbers;
    }
    /**
     * Retail `Verses` read in WarheadTypeClass::LoadFromINI 0x75D3A0 (asm:1481161-1481210).
     * GetString with eleven `100%` as the default, then strtok(",") -- runs of commas yield no
     * empty token. A token with '%' is atoi(token), fild, times the double 0.01 under chop (so
     * `50.5%` is 0.5); any other token is atof(token). Each value is stored as a double.
     * Retail crashes on fewer than `count` tokens (strchr on a null token); here the armours
     * past the last token keep the default 1.0. Tokens past `count` are not read.
     */
    public getRetailVerses(key: string, count: number = 11): number[] {
        const tokens = strtok(this.getString(key) || RETAIL_VERSES_DEFAULT, ",");
        const values: number[] = [];
        for (let i = 0; i < count; i++) {
            const token = tokens[i];
            values.push(token === undefined
                ? 1
                : token.includes("%") ? X87Chop.mul(atoi(token), READ_DOUBLE_PERCENT) : atof(token));
        }
        return values;
    }
    public getEnum<T extends object>(key: string, enumObject: T, defaultValue: T[keyof T], caseInsensitive: boolean = false): T[keyof T] {
        let valueStr = this.getString(key).trim();
        if (!valueStr)
            return defaultValue;
        let foundValue: T[keyof T] | undefined = undefined;
        if (caseInsensitive) {
            const lowerValueStr = valueStr.toLowerCase();
            for (const enumKey in enumObject) {
                if (enumObject.hasOwnProperty(enumKey) && String(enumKey).toLowerCase() === lowerValueStr) {
                    foundValue = enumObject[enumKey as keyof T];
                    break;
                }
            }
        }
        else {
            if (enumObject.hasOwnProperty(valueStr)) {
                foundValue = enumObject[valueStr as keyof T];
            }
        }
        if (foundValue === undefined) {
            console.warn(`[IniSection: ${this.name}] Invalid value for key "${key}". "${valueStr}" is not an accepted enum value.`);
            return defaultValue;
        }
        return foundValue;
    }
    public getEnumNumeric<T extends object>(key: string, enumObject: T, defaultValue: number): number {
        const valueStr = this.getString(key).trim();
        if (!valueStr)
            return defaultValue;
        if (enumObject.hasOwnProperty(valueStr)) {
            const enumVal = (enumObject as any)[valueStr];
            if (typeof enumVal === 'number') {
                return enumVal;
            }
            const parsedKey = parseInt(valueStr, 10);
            if (Number.isInteger(parsedKey) && String(parsedKey) === valueStr) {
                return parsedKey;
            }
        }
        console.warn(`[IniSection: ${this.name}] Invalid value for key "${key}". "${valueStr}" is not an accepted numeric enum value.`);
        return defaultValue;
    }
    public getEnumArray<T extends object>(key: string, enumObject: T, separator: RegExp = /,\s*/, defaultValue: Array<T[keyof T]> = [], caseInsensitive: boolean = false): Array<T[keyof T]> {
        const valueStr = this.getString(key).trim();
        if (!valueStr)
            return defaultValue;
        const parts = valueStr.replace(/,$/, "").replace(/,+/g, ",").split(separator);
        const results: Array<T[keyof T]> = [];
        for (const part of parts) {
            if (!part && parts.length > 1) {
                console.warn(`[IniSection: ${this.name}] Invalid empty value in enum array for key "${key}". Original string: "${valueStr}"`);
                return defaultValue;
            }
            if (!part && parts.length === 1)
                return defaultValue;
            let found = false;
            let foundValue: T[keyof T] | undefined = undefined;
            if (caseInsensitive) {
                const lowerPart = part.toLowerCase();
                for (const enumKey in enumObject) {
                    if (enumObject.hasOwnProperty(enumKey) && String(enumKey).toLowerCase() === lowerPart) {
                        foundValue = enumObject[enumKey as keyof T];
                        found = true;
                        break;
                    }
                }
            }
            else {
                if (enumObject.hasOwnProperty(part)) {
                    foundValue = enumObject[part as keyof T];
                    found = true;
                }
            }
            if (found && foundValue !== undefined) {
                results.push(foundValue);
            }
            else {
                console.warn(`[IniSection: ${this.name}] Invalid value "${part}" in enum array for key "${key}". Original: "${valueStr}"`);
                return defaultValue;
            }
        }
        return results;
    }
    public getHighestNumericIndex(): number {
        let maxIndex = -1;
        this.entries.forEach((value, key) => {
            const numKey = parseInt(key, 10);
            if (!isNaN(numKey) && String(numKey) === key && numKey > maxIndex) {
                maxIndex = numKey;
            }
        });
        return maxIndex;
    }
    public isNumericIndexArray(): boolean {
        for (const key of this.entries.keys()) {
            if (/^\d+$/.test(key)) {
                return true;
            }
        }
        return false;
    }
    public getConcatenatedValues(): string {
        let result = "";
        for (const value of this.entries.values()) {
            if (typeof value === 'string') {
                result += value;
            }
            else if (Array.isArray(value)) {
                result += value.join('');
            }
        }
        return result;
    }
    public toString(parentPrefix?: string): string {
        const lines: string[] = [];
        const currentPrefix = (parentPrefix ? `${parentPrefix}.` : "") + this.name;
        lines.push(`[${currentPrefix}]`);
        this.entries.forEach((value, key) => {
            if (Array.isArray(value)) {
                value.forEach(v => lines.push(`${key}[]=${v}`));
            }
            else {
                lines.push(`${key}=${value}`);
            }
        });
        lines.push("");
        const sectionStrings: string[] = [];
        this.sections.forEach(section => {
            sectionStrings.push(section.toString(currentPrefix));
        });
        return lines.join("\r\n") + (sectionStrings.length > 0 ? "\r\n" + sectionStrings.join("\r\n") : "");
    }
    public mergeWith(otherSection: IniSection): void {
        if (this.isNumericIndexArray() && otherSection.isNumericIndexArray()) {
            let nextIndex = this.getHighestNumericIndex() + 1;
            otherSection.entries.forEach((value, key) => {
                if (/^\d+$/.test(key) && !Array.isArray(value)) {
                    this.set(String(nextIndex++), value as string);
                }
                else {
                    this.set(key, Array.isArray(value) ? [...value] : value);
                }
            });
        }
        else {
            otherSection.entries.forEach((value, key) => {
                this.set(key, Array.isArray(value) ? [...value] : value);
            });
        }
        otherSection.sections.forEach((sectionToMerge, sectionName) => {
            const existingSection = this.getOrCreateSection(sectionName);
            existingSection.mergeWith(sectionToMerge);
        });
    }
    public getOrCreateSection(sectionName: string): IniSection {
        let section = this.sections.get(sectionName);
        if (!section) {
            section = new IniSection(sectionName);
            this.sections.set(sectionName, section);
        }
        return section;
    }
    public getSection(sectionName: string): IniSection | undefined {
        return this.sections.get(sectionName);
    }
    public getOrderedSections(): IniSection[] {
        return [...this.sections.values()];
    }
}
