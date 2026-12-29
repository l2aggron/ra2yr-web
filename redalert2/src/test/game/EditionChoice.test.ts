import { expect, test } from 'bun:test';
import { decideEdition, switchUrl, editionButton, chooserTitle } from '@/engine/EditionChoice';
import { LocalPrefs, StorageKey } from '@/LocalPrefs';

test('AC-33 migrate the pre-seed profile only', () => {
    expect(decideEdition('', undefined, true, 'yr')).toEqual({ edition: 'yr', save: true });
    expect(decideEdition('', 'junk', true, 'ra2')).toEqual({ edition: 'ra2', save: true });
    expect(decideEdition('', 'junk', false, 'yr')).toEqual({ edition: undefined, save: true });
});

test('AC-34 restore a choice even with an invalid query', () => {
    expect(decideEdition('?edition=oops', 'ra2', true, 'yr')).toEqual({ edition: 'ra2', save: false });
    expect(StorageKey.Edition).toBe('_r_edition');
});

test('AC-38 URL wins without persistence', () => {
    expect(decideEdition('?edition=yr', 'ra2', true, 'ra2')).toEqual({ edition: 'yr', save: false });
    expect(decideEdition('?edition=ra2', undefined, false, 'yr')).toEqual({ edition: 'ra2', save: false });
});

test('AC-32 chooser language and blocked storage', () => {
    expect(chooserTitle('zh-TW')).toBe('选择游戏');
    expect(chooserTitle('en')).toBe('Choose a game');
    const prefs = LocalPrefs.browser({ get localStorage(): Storage { throw Error('blocked'); } });
    expect(prefs.getItem(StorageKey.GameRes)).toBeUndefined();
    expect(prefs.setItem(StorageKey.Edition, 'yr')).toBe(false);
});

test('AC-35 button names the other game and leaves shell parameters intact', () => {
    expect(editionButton(true)).toEqual({ edition: 'yr', label: "Yuri's Revenge", tooltip: "Switch to Yuri's Revenge" });
    expect(editionButton(false)).toEqual({ edition: 'ra2', label: 'Red Alert 2', tooltip: 'Switch to Red Alert 2' });
    expect(switchUrl('https://test/?edition=yr&shell=1&mission=sov06lmd.map&campaign=SOV1#/menu')).toBe('https://test/?shell=1');
});
