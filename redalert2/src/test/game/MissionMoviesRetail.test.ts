import '@/game/gameobject/trait/HarvesterTrait';
import { describe, expect, test } from 'bun:test';
import { Engine } from '@/engine/Engine';
import { IniFile } from '@/data/IniFile';
import { readCampaigns } from '@/game/campaign/CampaignList';
import { importMovieArchives, neededMovies, readMovieList } from '@/game/campaign/Movies';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { ScreenActionExecutor } from '@/game/trigger/executor/ScreenActionExecutor';
import { TriggerExecutorFactory } from '@/game/trigger/TriggerExecutorFactory';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';

const res = locateGameRes();
describe.skipIf(!res.dir)('retail mission movies', () => {
    test('AC-1 artmd order and the 49 movies of the 14 missions', async () => {
        const engine = await loadHeadlessEngine(res.dir!);
        const movies = readMovieList(Engine.getIni('artmd.ini'));
        expect(movies.names).toHaveLength(59);
        expect(movies.movieAt(5)).toBe('A01_F04e');
        expect(movies.movieAt(17)).toBe('A04_F02e');
        const campaigns = readCampaigns(Engine.getIni('battlemd.ini'));
        expect(campaigns).toHaveLength(14);
        const names = neededMovies(movies, campaigns.map(entry =>
            new IniFile(engine.vfs.openFile(entry.scenario.toLowerCase()))));
        expect(names).toHaveLength(49);
        expect(names.filter(name => name.includes('_f'))).toHaveLength(18);
        expect(names).not.toContain('a00_f00e');
        const archives = new Map<string, string[]>();
        importMovieArchives(true, () => names, (archive, clips) => archives.set(archive, clips));
        expect(archives.get('langmd.mix')).toEqual(['ea_wwlogo']);
        expect(archives.get('movmd03.mix')).toEqual(['a00_f00e', ...names]);
    });

    for (const type of [10, 100, 117]) {
        const id = type === 10 ? 'AC-15' : 'radar AC-3';
        test(id + ' action ' + type + ' leaves the world hash unchanged', async () => {
            const name = 'all01umd.map';
            const mapFile = loadMapFile(await loadHeadlessEngine(res.dir!), name);
            const game = await createHeadlessGame({
                mapFile, gameOpts: createCampaignGameOpts(name), gameId: '0', timestamp: 1000,
                localPlayerName: mapFile.basic.player,
            });
            try {
                const before = game.getHash();
                const action = new TriggerExecutorFactory().create({ type, params: [0, type === 10 ? '5' : '3'] }, {});
                if (!(action instanceof ScreenActionExecutor)) throw Error('Missing movie executor');
                action.execute(game);
                expect(game.getHash()).toBe(before);
                game.nextObjectId.value++;
                expect(game.getHash()).not.toBe(before);
            } finally {
                game.dispose();
            }
        });
    }
});
