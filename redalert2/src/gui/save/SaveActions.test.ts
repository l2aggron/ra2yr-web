import { expect, test } from 'bun:test';
import * as actions from './SaveActions';
import { SaveStorage } from './SaveStorage';
import { StorageQuotaError } from '@/data/vfs/StorageQuotaError';

const entry = { scenario: 'test.map', difficulty: 1 as const, speed: 6, carryOver: { globals: [7] } };
const input = { entry, timestamp: 1000, gameId: '1', engineVersion: '', dataDigest: '01234567', name: 'Mission' };

test('save menu AC-38,39,43,44 validates, confirms and preserves a full disk', async () => {
    const store = new SaveStorage();
    const id = SaveStorage.newName();
    const calls: string[] = [];
    let yes = false;
    const confirm = async (key: string) => { calls.push(key); return yes; };
    const capture = async () => new Uint8Array([1]);
    expect(await actions.saveSlot(store, ' ', capture, confirm)).toBe('TXT_MUSTENTER_DESCRIPTION');
    expect(await actions.saveSlot(store, 'a', capture, confirm, id)).toBeUndefined();
    expect(calls).toEqual(['TXT_CONFIRM_SAVE']);
    await expect(store.read(id)).rejects.toThrow('Missing');
    yes = true;
    await actions.autoSave(store, input, false);
    const slot = (await store.list())[0].name;
    store.write = async () => { throw new StorageQuotaError(); };
    expect(await actions.saveSlot(store, 'b', capture, confirm, slot)).toBe('TXT_DISKFULL');
    yes = false;
    await actions.deleteSlot(confirm, () => store.delete(slot));
    expect((await store.list()).length).toBe(1);
    yes = true;
    await actions.deleteSlot(confirm, () => store.delete(slot));
    expect(await store.list()).toEqual([]);
});

test('save menu AC-41,42 result, chrono and teardown block capture', () => {
    expect(actions.canSave(undefined, false, false, true)).toBeTrue();
    expect(actions.canSave(false, false, false, true)).toBeFalse();
    expect(actions.canSave(undefined, false, true, true)).toBeFalse();
    expect(actions.canSave(undefined, true, false, true)).toBeFalse();
    expect(actions.canSave(undefined, false, false, false)).toBeFalse();
});

test('save menu AC-40,45,57 merges by time and flags legacy campaigns', async () => {
    const rows = await actions.listSlots({
        list: async () => [{ name: 'old', header: { name: 'manual', kind: 'snapshot', savedAt: 2 }, status: 'obsolete' }],
    } as any, {
        loadList: async () => ['normal', '[SAVE] skirmish', '[SAVE] old'].map((name, i) =>
            ({ id: name, name, timestamp: i === 1 ? 3 : 1 })),
        loadReplay: async ({ timestamp }: any) => ({ gameOpts: { campaign: timestamp === 1, humanPlayers: [{ name: 'Player' }] } }),
    } as any);
    expect(rows.map(row => [row.name, row.obsolete, row.time])).toEqual([
        ['[SAVE] skirmish', false, new Date(3).toLocaleString()],
        ['manual', true, new Date(2).toLocaleString()],
        ['[SAVE] old', true, new Date(1).toLocaleString()],
    ]);
});

test('save menu AC-54,55,56 replaces start, keeps entry, skips loaded games', async () => {
    const store = new SaveStorage();
    expect(actions.recordGame(true, false)).toBeFalse();
    expect(actions.recordGame(false, false)).toBeTrue();
    await actions.autoSave(store, input, false);
    await actions.autoSave(store, { ...input, name: 'Next' }, false);
    await actions.autoSave(store, input, true);
    expect((await store.list()).map(row => row.name)).toEqual(['auto-test.map.ra2save']);
    expect(await store.read('auto-test.map.ra2save')).toMatchObject({
        status: 'ok', header: { kind: 'start', entry, name: 'Next' },
    });
});

test('one mission keeps one start file when the scenario name changes case', async () => {
    const store = new SaveStorage();
    for (const scenario of ['ALL01T.MAP', 'ALL01t.MAP']) {
        await actions.autoSave(store, { ...input, entry: { ...input.entry, scenario } }, false);
    }
    expect((await store.list()).map(row => row.name)).toEqual(['auto-ALL01T.MAP.ra2save']);
});

test('save menu AC-27 damaged body refuses load without deleting the file', async () => {
    const store = new SaveStorage();
    await actions.autoSave(store, input, false);
    const row = (await actions.listSlots(store))[0];
    store.read = async () => ({ status: 'ok', header: { ...input, kind: 'snapshot' },
        readBody: async () => { throw Error('damaged'); } } as any);
    let deleted = false;
    store.delete = async () => { deleted = true; };
    expect(await actions.loadSlot(store, row, null!)).toEqual({ error: 'TXT_ERROR_LOADING_GAME' });
    expect(deleted).toBeFalse();
});

test('save menu AC-57 skips malformed legacy rows and resumes a skirmish', async () => {
    const store = new SaveStorage();
    const replay = { gameOpts: { humanPlayers: [{ name: 'Player' }] } };
    const manager = {
        loadList: async () => ['broken', 'good'].map(id => ({ id, name: '[SAVE] ' + id, timestamp: 1 })),
        loadReplay: async ({ id }: any) => id === 'good' ? replay : { gameOpts: {} },
    } as any;
    const rows = await actions.listSlots(store, manager);
    expect(rows.map(row => row.id)).toEqual(['good']);
    expect(await actions.loadSlot(store, rows[0], manager)).toEqual({ replay, playerName: 'Player' });
});

test('save menu AC-55 logs a failed start write and lets the mission continue', async () => {
    const store = new SaveStorage();
    const failure = new StorageQuotaError();
    store.write = async () => { throw failure; };
    const warnings: unknown[] = [];
    await actions.tryAutoSave(async () => store, input, false, error => warnings.push(error));
    expect(warnings).toEqual([failure]);
    expect(await store.list()).toEqual([]);
});
