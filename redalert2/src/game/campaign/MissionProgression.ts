import type { IniFile } from '@/data/IniFile';

// 0x5ADD10 -> 0x5AE100. YR takes the first link without a map selection screen.
export function nextScenario(ini: IniFile, side: string, current: string): string {
    const stages = ini.getSection(side);
    for (let i = 1; i <= 100; i++) {
        const name = stages?.getString(String(i));
        if (!name) break;
        const stage = ini.getSection(name);
        if (!stage || stage.getString('Scenario').toUpperCase() !== current.toUpperCase()) continue;
        for (const key of stage.entries.keys()) {
            if (/^\d+$/.test(key)) {
                return ini.getSection(stage.getString(key))?.getString('Scenario') || current;
            }
        }
        break;
    }
    return current;
}

export function campaignMaps(selection: IniFile, side: string, first: string, read: (name: string) => IniFile) {
    const maps = new Map<string, IniFile>();
    let name = first.toLowerCase();
    while (!maps.has(name)) {
        const map = read(name);
        maps.set(name, map);
        if (map.getSection('Basic')?.getBool('EndOfGame')) return [...maps.values()];
        name = nextScenario(selection, side, name).toLowerCase();
    }
    throw Error('Campaign has no exit at ' + name);
}
