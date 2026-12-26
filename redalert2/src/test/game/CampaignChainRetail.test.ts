import { describe, expect, test } from 'bun:test';
import { Engine } from '@/engine/Engine';
import { readCampaigns } from '@/game/campaign/CampaignList';
import { nextScenario } from '@/game/campaign/MissionProgression';
import { campaignOutcome } from '@/game/campaign/CampaignOutcome';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';

const res = locateGameRes();
if (!res.dir) {
    console.warn('[CampaignChain] gameres-export absent, skipping retail tests', res.searched);
}

describe.skipIf(!res.dir)('retail campaign chain', () => {
    test('AC-1 campaign entries in battle order', async () => {
        await loadHeadlessEngine(res.dir!);
        const list = readCampaigns(Engine.getIni('battlemd.ini'));
        expect(list).toHaveLength(14);
        expect(list.slice(0, 2)).toEqual(['ALL', 'SOV'].map(side => ({
            id: side + '1', cd: 2, scenario: side + '01UMD.MAP', finalMovie: -1,
            description: 'DESC:' + side + '1', debugOnly: false,
        })));
        expect(list.slice(2).every(entry => entry.debugOnly)).toBe(true);
    });

    test('AC-3 both seven-mission chains', async () => {
        await loadHeadlessEngine(res.dir!);
        const ini = Engine.getIni('mapselmd.ini');
        for (const [side, ...names] of [
            ['GDI', 'all01umd', 'all02umd', 'all03umd', 'all04dmd', 'all05umd', 'all06umd', 'all07smd'],
            ['Nod', 'sov01umd', 'sov02smd', 'sov03umd', 'sov04dmd', 'sov05umd', 'sov06lmd', 'sov07tmd'],
        ]) {
            for (let i = 1; i < names.length; i++) {
                expect(nextScenario(ini, side, names[i - 1] + '.map').toLowerCase()).toBe(names[i] + '.map');
            }
        }
    });

    for (const name of ['all07smd.map', 'sov07tmd.map']) {
        test('AC-9 final win returns home on ' + name, async () => {
            const map = loadMapFile(await loadHeadlessEngine(res.dir!), name);
            expect(map.basic.endOfGame).toBe(true);
            expect(campaignOutcome(true, map.basic, name).kind).toBe('menu');
        });
    }

    test('AC-14 incoming globals before the first tick', async () => {
        const name = 'all02umd.map';
        const mapFile = loadMapFile(await loadHeadlessEngine(res.dir!), name);
        const gameOpts = createCampaignGameOpts(name);
        gameOpts.campaign!.carryOver = { globals: [0, 49] };
        const game = await createHeadlessGame({
            mapFile, gameOpts, gameId: '0', timestamp: 1000, localPlayerName: mapFile.basic.player,
        });
        try {
            expect(game.triggers.getGlobalVariable('0')).toBe(true);
            expect(game.triggers.getGlobalVariable('1')).toBe(false);
            expect(game.triggers.getGlobalVariable('49')).toBe(true);
        } finally {
            game.dispose();
        }
    });
});
