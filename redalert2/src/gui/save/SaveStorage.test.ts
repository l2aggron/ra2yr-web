import { expect, spyOn, test } from 'bun:test';
import { EngineType } from '@/engine/EngineType';
import { STATE_VERSION } from '@/game/snapshot/stateVersion';
import { StorageQuotaError } from '@/data/vfs/StorageQuotaError';
import { writeSave } from './SaveFile';
import * as storage from './SaveStorage';

const save = (savedAt: number) => writeSave({ kind: 'start', savedAt, tick: 0, gameId: '1',
    timestamp: 0, engineVersion: '', stateVersion: STATE_VERSION, name: 'test', dataDigest: '00000000',
    entry: { scenario: 'test.map', difficulty: 0, speed: 6 } });
const a = 'auto-a.map.ra2save', b = 'auto-b.map.ra2save', c = 'auto-c.map.ra2save';

test('storage sorts, skips damage, retains obsolete files and deletes', async () => {
    const store = new storage.SaveStorage();
    const old = await save(1);
    old[4]++;
    await store.write(b, old);
    await store.write(a, await save(1));
    await store.write(c, await save(2));
    await store.write('auto-bad.map.ra2save', new Uint8Array());
    expect((await store.list()).map(row => [row.name, row.status])).toEqual([[c, 'ok'], [a, 'ok'], [b, 'obsolete']]);
    await store.delete(a);
    expect((await store.list()).map(row => row.name)).toEqual([c, b]);
});

test('storage keeps the previous file on a write or close failure and deletes from OPFS', async () => {
    const files = new Map<string, Blob>();
    let failure = '';
    const dir = {
        async getFileHandle(name: string, options?: FileSystemGetFileOptions) {
            if (!files.has(name)) {
                if (!options?.create) throw new DOMException('', 'NotFoundError');
                files.set(name, new Blob());
            }
            let staged: Blob;
            return {
                getFile: async () => files.get(name),
                createWritable: async () => ({
                    async write(bytes: Uint8Array) {
                        staged = new Blob([bytes.slice(0, bytes.length / 2)]);
                        if (failure === 'write') throw new DOMException('', 'QuotaExceededError');
                        staged = new Blob([bytes.slice()]);
                    },
                    async close() {
                        if (failure === 'close') throw new DOMException('', 'QuotaExceededError');
                        files.set(name, staged);
                    },
                    async abort() {},
                }),
            };
        },
        async removeEntry(name: string) { files.delete(name); },
        async *keys() { yield* files.keys(); },
    };
    const store = new storage.SaveStorage(dir as unknown as FileSystemDirectoryHandle);
    await store.write(a, await save(1));
    for (failure of ['write', 'close']) {
        for (const key of [a, b]) await expect(store.write(key, await save(2))).rejects.toBeInstanceOf(StorageQuotaError);
        expect([...files.keys()]).toEqual([a]);
        expect((await store.list()).map(row => row.header.savedAt)).toEqual([1]);
    }
    await store.delete(a);
    expect(files.size).toBe(0);
});

test('storage filenames', () => {
    expect(storage.SaveStorage.newName('a.map')).toBe(a);
    expect(storage.SaveStorage.newName()).toMatch(/^[a-f0-9-]{36}\.ra2save$/);
    expect(() => storage.SaveStorage.newName('../a.map')).toThrow('filename');
});

for (const [edition, folder] of [[EngineType.RedAlert2, 'saves-ra2'], [EngineType.YurisRevenge, 'saves']] as const)
test('AC-18 root and mod storage use ' + folder, async () => {
    const { Engine } = await import('@/engine/Engine');
    const calls: string[] = [];
    const dir = {
        async getDirectoryHandle(name: string, options: FileSystemGetDirectoryOptions) {
            if (options.create) calls.push(name);
            return dir;
        },
        async removeEntry(name: string) { calls.push(name); },
    } as unknown as FileSystemDirectoryHandle;
    const engine = spyOn(Engine, 'getActiveEngine').mockReturnValue(edition);
    const active = spyOn(Engine, 'getActiveMod').mockReturnValue('test-mod');
    const mods = spyOn(Engine, 'getModDir').mockResolvedValue(dir);
    const root = spyOn(Engine, 'getOrCreateDir').mockResolvedValue(dir);
    try {
        await (await storage.SaveStorage.open()).delete(a);
        expect(calls).toEqual(['test-mod', folder, a]);
        active.mockReturnValue(undefined);
        await storage.SaveStorage.open();
        expect(root.mock.calls).toEqual([[folder]]);
        // [SAVE] replays join the load list, so their folder splits too.
        const replays = folder.replace('saves', 'replays');
        await Engine.getReplayDir();
        expect(root.mock.calls.at(-1)).toEqual([replays]);
        active.mockReturnValue('test-mod');
        await Engine.getReplayDir();
        expect(calls.slice(-2)).toEqual(['test-mod', replays]);
    } finally {
        for (const spy of [engine, active, mods, root]) spy.mockRestore();
    }
});
