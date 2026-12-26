import { StorageQuotaError } from '@/data/vfs/StorageQuotaError';
import { readHeader, type SaveSummary } from './SaveFile';

const filename = /^(?:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}|auto-[a-z0-9_-]+(?:\.map)?)\.ra2save$/i;

export class SaveStorage {
    private readonly memory = new Map<string, Blob>();

    constructor(private readonly dir?: FileSystemDirectoryHandle) {}

    static async open() {
        const { Engine } = await import('@/engine/Engine');
        try {
            const mod = Engine.getActiveMod();
            if (!mod) return new SaveStorage(await Engine.getOrCreateDir('saves'));
            const root = await Engine.getModDir();
            const dir = await root?.getDirectoryHandle(mod, { create: true });
            return new SaveStorage(await dir?.getDirectoryHandle('saves', { create: true }));
        } catch (error) {
            if (error instanceof Error && error.name === 'QuotaExceededError') throw new StorageQuotaError(undefined, error);
            console.error('[SaveStorage] Cannot open persistent storage', error);
            return new SaveStorage();
        }
    }

    static newName(scenario?: string) {
        const name = (scenario === undefined ? crypto.randomUUID() : 'auto-' + scenario) + '.ra2save';
        if (!filename.test(name)) throw Error('Invalid save filename');
        return name;
    }

    async read(name: string) {
        if (!filename.test(name)) throw Error('Invalid save filename');
        const blob = this.dir ? await (await this.dir.getFileHandle(name)).getFile() : this.memory.get(name);
        if (!blob) throw Error('Missing save');
        return readHeader(blob);
    }

    async list() {
        const rows: { name: string; header: SaveSummary; status: 'ok' | 'obsolete' }[] = [];
        for await (const name of this.dir?.keys() ?? this.memory.keys()) {
            if (!filename.test(name)) continue;
            try {
                const result = await this.read(name);
                if (result.status === 'bad') console.warn('[SaveStorage]', name, result.reason);
                else rows.push({ name, header: result.header, status: result.status });
            } catch (error) {
                console.warn('[SaveStorage]', name, error);
            }
        }
        return rows.sort((a, b) => b.header.savedAt - a.header.savedAt || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    }

    async delete(name: string) {
        if (!filename.test(name)) throw Error('Invalid save filename');
        if (this.dir) await this.dir.removeEntry(name);
        else this.memory.delete(name);
    }

    async write(name: string, bytes: Uint8Array) {
        if (!filename.test(name)) throw Error('Invalid save filename');
        if (!this.dir) {
            this.memory.set(name, new Blob([bytes.slice()]));
            return;
        }
        let created = false;
        let stream: FileSystemWritableFileStream | undefined;
        try {
            let handle: FileSystemFileHandle;
            try {
                handle = await this.dir.getFileHandle(name);
            } catch (error) {
                if (!(error instanceof Error && error.name === 'NotFoundError')) throw error;
                handle = await this.dir.getFileHandle(name, { create: true });
                created = true;
            }
            // OPFS replaces the old bytes only on close. RealFileSystemDir deletes them first.
            stream = await handle.createWritable();
            await stream.write(bytes.slice());
            await stream.close();
        } catch (error) {
            await stream?.abort().catch(reason => console.warn('[SaveStorage] Abort failed', reason));
            if (created) await this.dir.removeEntry(name).catch(reason => console.warn('[SaveStorage] Cleanup failed', reason));
            if (error instanceof Error && error.name === 'QuotaExceededError') throw new StorageQuotaError(undefined, error);
            throw error;
        }
    }
}
