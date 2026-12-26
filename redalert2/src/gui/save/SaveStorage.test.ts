import { expect, test } from 'bun:test';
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

test('storage keeps the previous file on a mid-write quota error', async () => {
    const files = new Map<string, Blob>();
    let full = false;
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
                        if (full) throw new DOMException('', 'QuotaExceededError');
                        staged = new Blob([bytes.slice()]);
                    },
                    async close() { files.set(name, staged); },
                    async abort() {},
                }),
            };
        },
        async removeEntry(name: string) { files.delete(name); },
        async *keys() { yield* files.keys(); },
    };
    const store = new storage.SaveStorage(dir as unknown as FileSystemDirectoryHandle);
    await store.write(a, await save(1));
    full = true;
    for (const key of [a, b]) await expect(store.write(key, await save(2))).rejects.toBeInstanceOf(StorageQuotaError);
    expect([...files.keys()]).toEqual([a]);
    expect((await store.list()).map(row => row.header.savedAt)).toEqual([1]);
});
