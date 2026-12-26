import { expect, test } from 'bun:test';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { autoSave, listSlots, loadSlot } from '@/gui/save/SaveActions';
import { SaveStorage } from '@/gui/save/SaveStorage';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';

const res = locateGameRes();
test.skipIf(!res.dir)('ALL02 AC-50 AC-52 AC-55 start file restores globals before tick one', async () => {
    const store = new SaveStorage();
    const entry = { scenario: 'all02umd.map', difficulty: 2 as const, campaignId: 'ALL1',
        speed: 6, carryOver: { globals: [0, 49] } };
    await autoSave(store, { entry, timestamp: 1000, gameId: '0', engineVersion: 'test',
        dataDigest: '01234567', name: 'Test ALL02' }, false);
    const { start } = await loadSlot(store, (await listSlots(store))[0], null!);
    if (!start) throw Error('Missing mission entry');
    const { speed, ...campaign } = start.entry;
    const gameOpts = createCampaignGameOpts(campaign.scenario, speed, campaign.difficulty);
    gameOpts.campaign = campaign;
    const mapFile = loadMapFile(await loadHeadlessEngine(res.dir!), campaign.scenario);
    const game = await createHeadlessGame({ gameOpts, mapFile, gameId: start.gameId,
        timestamp: start.timestamp, localPlayerName: mapFile.basic.player });
    try {
        expect(game.currentTick).toBe(0);
        expect(game.triggers.getGlobalVariable('0')).toBeTrue();
        expect(game.triggers.getGlobalVariable('1')).toBeFalse();
        expect(game.triggers.getGlobalVariable('49')).toBeTrue();
    } finally {
        game.dispose();
    }
});
