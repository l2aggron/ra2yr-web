import { expect, test } from 'bun:test';
import { loadHeadlessEngine, locateGameRes } from '../support/headlessGame';
import { Engine } from '@/engine/Engine';
import { EngineType } from '@/engine/EngineType';
import { openMission } from '../support/missionRun';
import { SoloPlayTurnManager } from '@/network/gamestate/SoloPlayTurnManager';
import { ActionQueue } from '@/game/action/ActionQueue';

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
