import type { IniFile } from '@/data/IniFile';
import type { Campaign } from './CampaignList';

export function readMissionInfo(ini: IniFile, scenario: string, campaign?: Pick<Campaign, 'cd'>) {
    const section = ini.getSection(scenario.toUpperCase());
    if (!section) return;
    return {
        briefing: section.getString('Briefing'),
        uiName: section.getString('UIName'),
        message: section.getString('LSLoadMessage'),
        objectives: section.getString('LSLoadBriefing'),
        x: section.getNumber('LS800BriefLocX'),
        y: section.getNumber('LS800BriefLocY'),
        background: section.getString('LS800BkgdName'),
        palette: section.getString('LS800BkgdPal') || (campaign?.cd === 1 ? 'ldscrns.pal' : 'ldscrna.pal'),
    };
}

export function missionLoadColor(campaign?: Pick<Campaign, 'cd'>) {
    return campaign?.cd ? 'SovietLoad' : 'AlliedLoad';
}

export function diploTooltip(campaign: boolean) {
    return campaign ? 'Tip:BriefingButton' : 'Tip:DiplomacyButton';
}
