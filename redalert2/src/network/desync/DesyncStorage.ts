import { Engine } from '@/engine/Engine';

/** Writes one report file into the app storage folder `desync/`; throws where there is no storage. */
export async function writeDesyncReport(fileName: string, text: string): Promise<void> {
    const dir = await Engine.getDesyncDir();
    if (!dir) {
        throw new Error('app storage is not available');
    }
    const handle = await dir.getFileHandle(fileName, { create: true });
    const writable = await handle.createWritable();
    try {
        await writable.write(text);
    } finally {
        await writable.close();
    }
}
