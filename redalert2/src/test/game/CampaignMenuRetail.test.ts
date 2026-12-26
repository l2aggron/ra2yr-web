import { describe, expect, test } from 'bun:test';
import { Engine } from '@/engine/Engine';
import { campaignEntry } from '@/game/gameopts/CampaignGameOpts';
import { loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';

const res = locateGameRes();
describe.skipIf(!res.dir)('retail campaign menu', () => {
    for (const [id, scenario, ac] of [['ALL1', 'ALL01UMD.MAP', 'AC-5'], ['SOV1', 'SOV01UMD.MAP', 'AC-6']]) {
        test(`${ac} AC-7 AC-8 ${id} opens its first map on Hard at speed 6`, async () => {
            const engine = await loadHeadlessEngine(res.dir!);
            const entry = campaignEntry(Engine.getIni('battlemd.ini'), id, 2);
            expect(entry).toEqual({ campaignId: id, scenario, difficulty: 2, speed: 6 });
            expect(loadMapFile(engine, entry!.scenario.toLowerCase()).basic.player).toBeTruthy();
        });
    }
});
