import type { IniFile } from '@/data/IniFile';

export interface Campaign {
    id: string;
    scenario: string;
    description: string;
    finalMovie: string | -1;
    cd: number;
    debugOnly: boolean;
}

export function readCampaigns(ini: IniFile): Campaign[] {
    const entries = new Map<string, Campaign>();
    const battles = ini.getSection('Battles');
    if (!battles) return [];
    for (const key of battles.entries.keys()) {
        const name = battles.getString(key);
        const id = name.toUpperCase();
        const previous = entries.get(id);
        const section = ini.getSection(name) ?? ini.getSection(previous?.id ?? id);
        entries.set(id, {
            id: previous?.id ?? name,
            scenario: section?.getString('Scenario').toUpperCase() ?? '',
            description: section?.getString('Description') ?? '',
            finalMovie: section?.getString('FinalMovie') || -1,
            cd: section?.getNumber('CD', -1) ?? -1,
            debugOnly: section?.getBool('DebugOnly') ?? false,
        });
    }
    return [...entries.values()];
}
