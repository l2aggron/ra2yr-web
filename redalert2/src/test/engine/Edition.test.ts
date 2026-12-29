import { expect, spyOn, test } from 'bun:test';
import { EvaSpecs } from '@/engine/sound/EvaSpecs';
import { loadHeadlessEngine, locateGameRes } from '../support/headlessGame';
import { Engine } from '@/engine/Engine';
import { Strings } from '@/data/Strings';
import { yurisRevengeOnlyStrings } from '@/data/yurisRevengeOnlyStrings';
import { EngineType, resolveEdition } from '@/engine/EngineType';

const { dir } = locateGameRes();

test('a label of the loaded table wins over the classic fallback', () => {
    const strings = new Strings({ 'GUI:Team': 'Команда' });
    strings.fillMissing(yurisRevengeOnlyStrings);
    expect(strings.get('GUI:Team')).toBe('Команда');
    expect(strings.get('GUI:StartPosition')).toBe('Start');
});

test('AC-9 URL overrides config only for known editions', () => {
    expect(resolveEdition('?edition=ra2', 'yr')).toBe(EngineType.RedAlert2);
    expect(resolveEdition('?edition=yr', 'ra2')).toBe(EngineType.YurisRevenge);
    expect(resolveEdition('?edition=bad', 'yr')).toBe(EngineType.YurisRevenge);
    expect(resolveEdition('?edition=bad', 'ra2')).toBe(EngineType.RedAlert2);
    expect(resolveEdition('', 'yr')).toBe(EngineType.YurisRevenge);
});

test.skipIf(!dir)('AC-3 YR keeps every mode and override in file order', async () => {
    await loadHeadlessEngine(dir!);
    const expected = Engine.getIni(Engine.customMpModesFileName).getOrderedSections()
        .flatMap(section => Array.from(section.entries.keys(), key =>
            [Number(key), section.getArray(key)[2].toLowerCase()]));
    expect(Engine.getMpModes().getAll().map(m => [m.id, m.rulesOverride])).toEqual(expected);
}, 30000);

test.skipIf(!dir)('AC-10 replay reads the YR EVA dialog list', async () => {
    await loadHeadlessEngine(dir!);
    // The screen loads shader-particle-engine, which expects browser globals.
    const globals = globalThis as any;
    const { window: previousWindow, THREE: previousThree } = globals;
    globals.window ??= {};
    globals.THREE = await import('three');
    const { ReplayScreen } = await import('@/gui/screen/replay/ReplayScreen').finally(() => {
        if (previousWindow === undefined) delete globals.window;
        if (previousThree === undefined) delete globals.THREE;
        else globals.THREE = previousThree;
    });
    const read = spyOn(EvaSpecs.prototype, 'readIni').mockImplementation(() => { throw Error('stop after the ini'); });
    try {
        expect(() => (ReplayScreen.prototype as any).onGameStart.call({})).toThrow('stop after the ini');
        expect(read.mock.calls[0][0]).toBe(Engine.getIni('evamd.ini'));
    } finally {
        read.mockRestore();
    }
});
