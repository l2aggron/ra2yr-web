import { expect, test } from 'bun:test';
import { loadHeadlessEngine, locateGameRes } from '../support/headlessGame';
import { Engine } from '@/engine/Engine';
import { EngineType } from '@/engine/EngineType';
import { openMission } from '../support/missionRun';
import { SoloPlayTurnManager } from '@/network/gamestate/SoloPlayTurnManager';
import { ActionQueue } from '@/game/action/ActionQueue';
import { readCampaigns } from '@/game/campaign/CampaignList';
import { campaignMaps } from '@/game/campaign/MissionProgression';
import { neededMovies, readMovieList } from '@/game/campaign/Movies';
import { missionLoadColor, readMissionInfo } from '@/game/campaign/MissionInfo';
import { IniFile } from '@/data/IniFile';

const { dir } = locateGameRes();
const classic = EngineType.RedAlert2;

// A chunk can already hold a YR engine. Keep all classic statics in a child.
if (!dir || !process.env.RA2_BOOT_TEST_CHILD) {
    test.skipIf(!dir)('classic boot and missions in isolation', () => {
        const child = Bun.spawnSync([process.execPath, 'test', import.meta.path], {
            env: { ...process.env, RA2_BOOT_TEST_CHILD: '1' },
            stderr: 'pipe', stdout: 'pipe', timeout: 110000,
        });
        // The chunk runner counts the summary lines of its log, so the child speaks only on failure.
        if (child.exitCode !== 0) console.error(child.stderr.toString().slice(-8000));
        expect(child.exitCode).toBe(0);
    }, 120000);
} else {
    test('AC-1 classic rules, art, AI and hash', async () => {
        await loadHeadlessEngine(dir!, classic);
        expect(Engine.getActiveEngine()).toBe(classic);
        for (const ini of [Engine.getRules(), Engine.getArt(), Engine.getAi()]) {
            expect(ini.getOrderedSections().length).toBeGreaterThan(0);
        }
        expect(Engine.getModHash()).toBe(Engine.computeModHash());
        expect(() => loadHeadlessEngine(dir!)).toThrow(/edition/);
    }, 30000);

    test('AC-2 every classic override exists', async () => {
        const { vfs } = await loadHeadlessEngine(dir!, classic);
        const modes = Engine.getMpModes().getAll();
        const expected = Engine.getIni(Engine.customMpModesFileName).getOrderedSections()
            .flatMap(section => Array.from(section.entries.keys(), key =>
                section.getArray(key)[2].toLowerCase().replace(/md[.]ini$/, '.ini')))
            .filter(file => vfs.fileExists(file));
        expect(modes.map(mode => mode.rulesOverride)).toEqual(expected);
        expect(modes.length).toBeGreaterThan(0);
        for (const mode of modes) {
            expect(mode.rulesOverride).not.toMatch(/md[.]ini$/i);
            expect(vfs.fileExists(mode.rulesOverride)).toBe(true);
        }
    });

    test('AC-14 classic loading palettes and text colours', async () => {
        const { vfs } = await loadHeadlessEngine(dir!, classic);
        const colors = new IniFile(vfs.openFile('rules.ini')).getSection('Colors')!;
        const entries = readCampaigns(Engine.getIni('battle.ini')).filter(c => ['ALL1', 'SOV1', 'TUT1'].includes(c.id));
        expect(entries).toHaveLength(3);
        for (const entry of entries) {
            const info = readMissionInfo(Engine.getIni('mission.ini'), entry.scenario, entry)!;
            expect(info.palette).toBe(entry.cd === 1 ? 'ldscrns.pal' : 'ldscrna.pal');
            expect(vfs.fileExists(info.palette)).toBe(true);
            expect(colors.entries.has(missionLoadColor(entry))).toBe(true);
        }
        const explicit = new IniFile('[A]\nLS800BkgdPal=custom.pal');
        expect(readMissionInfo(explicit, 'A', { cd: 1 })?.palette).toBe('custom.pal');
        expect(readMissionInfo(new IniFile('[A]\nx=1'), 'A', { cd: 2 })?.palette).toBe('ldscrna.pal');
    }, 30000);

    test('AC-15 AC-16 both complete classic chains supply the movie list', async () => {
        const { vfs } = await loadHeadlessEngine(dir!, classic);
        const local = vfs.getArchive('local.mix')!;
        const ini = (name: string) => new IniFile(local.openFile(name));
        const campaigns = readCampaigns(ini('battle.ini'));
        const archives = ['maps01.mix', 'maps02.mix'].map(file => vfs.getArchive(file)!);
        const maps = new Map<string, IniFile>();
        for (const [id, side, last] of [['ALL1', 'GDI', 'all12s.map'], ['SOV1', 'Nod', 'sov12s.map']]) {
            const first = campaigns.find(c => c.id === id)!.scenario;
            const chain = campaignMaps(ini('mapsel.ini'), side, first, name => {
                expect(vfs.fileExists(name)).toBe(true);
                const source = archives.find(archive => archive.containsFile(name))!;
                const map = new IniFile(source.openFile(name));
                maps.set(name, map);
                return map;
            });
            expect(chain).toHaveLength(12);
            expect(chain.at(-1)).toBe(maps.get(last)!);
            expect(chain.at(-1)?.getSection('Basic')?.getBool('EndOfGame')).toBe(true);
        }
        expect(maps.size).toBe(24);
        expect(neededMovies(readMovieList(ini('art.ini')), maps.values())).toHaveLength(76);
    });

    for (const map of ['all01t', 'sov01t']) {
        test('AC-4 1500 ticks on ' + map, async () => {
            const game = await openMission(map, 'seed1', classic);
            expect(game.rules.colorAdd).toEqual([]);
            const turns = new SoloPlayTurnManager(game, game.localPlayer, new ActionQueue());
            turns.init();
            try {
                const start = game.currentTick;
                for (let i = 0; i < 1500; i++) turns.doGameTurn(0);
                expect(game.currentTick - start).toBe(1500);
            } finally {
                turns.dispose();
            }
        }, 40000);
    }
}
