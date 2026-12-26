import { expect, test } from 'bun:test';
import { CsfFile } from '@/data/CsfFile';
import { Strings } from '@/data/Strings';
import { Engine } from '@/engine/Engine';
import { readCampaigns } from '@/game/campaign/CampaignList';
import * as mission from '@/game/campaign/MissionInfo';
import { loadHeadlessEngine, locateGameRes } from '@/test/support/headlessGame';

const res = locateGameRes();
test.skipIf(!res.dir)('AC-1 AC-2 all fourteen mission sections, files and labels', async () => {
    await loadHeadlessEngine(res.dir!);
    const ini = Engine.getIni('missionmd.ini');
    const strings = new Strings(new CsfFile(Engine.vfs!.openFile('ra2md.csf')));
    const maps = new Set(readCampaigns(Engine.getIni('battlemd.ini')).map(c => c.scenario));
    expect(maps.size).toBe(14);
    for (const map of maps) {
        const section = ini.getSection(map)!;
        const info = mission.readMissionInfo(ini, map.toLowerCase())!;
        expect(info).toEqual({
            briefing: section.getString('Briefing'), uiName: section.getString('UIName'),
            message: section.getString('LSLoadMessage'), objectives: section.getString('LSLoadBriefing'),
            x: 20, y: 20, background: section.getString('LS800BkgdName'),
            palette: section.getString('LS800BkgdPal'),
        });
        expect(mission.readMissionInfo(ini, map)).toEqual(info);
        for (const key of [info.briefing, info.uiName, info.message, info.objectives]) {
            expect(strings.has(key), map + ' ' + key).toBe(true);
        }
        for (const file of [info.background, info.palette]) {
            expect(Engine.vfs!.fileExists(file), file).toBe(true);
        }
    }
});
