import { Engine } from '@/engine/Engine';

/**
 * Writes one report file into the app storage folder `desync/` (under `mods/<mod>/` where a mod is
 * active) and returns its path in the app storage; throws where there is no storage. A failed write
 * aborts the stream, so no half file is committed.
 */
export async function writeDesyncReport(fileName: string, text: string): Promise<string> {
    const dir = await Engine.getDesyncDir();
    if (!dir) {
        throw new Error('app storage is not available');
    }
    const handle = await dir.handle.getFileHandle(fileName, { create: true });
    const writable = await handle.createWritable();
    try {
        await writable.write(text);
    } catch (error) {
        try {
            await writable.abort();
        } catch (abortError) {
            console.error('[desync] could not abort the failed report write', abortError);
        }
        throw error;
    }
    await writable.close();
    return `${dir.path}/${fileName}`;
}
