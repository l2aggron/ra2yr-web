// scenario-load AC-10: the file system mounts the scenario archives
// (mapsmdNN.mix, then mapsNN.mix) from the resource root, after the expansion
// mixes, as retail MixFile::LoadAll does (gamemd.exe.c c:255377, c:255411).
import { describe, expect, test } from 'bun:test';
import { VirtualFileSystem } from '@/data/vfs/VirtualFileSystem';
import { EngineType } from '@/engine/EngineType';

const quietLogger = { info: () => {}, warn: () => {}, error: () => {} };

/** The archive names loadExtraMixFiles mounts, in mount order, for a root holding `entries`. */
async function mountedArchives(entries: string[], engineType: EngineType): Promise<string[]> {
    const rfs = {
        async *getEntries() {
            yield* entries;
        },
    };
    const vfs = new VirtualFileSystem(rfs as any, quietLogger);
    const mounted: string[] = [];
    // Records the name instead of opening the archive: the order is what is under test.
    vfs.addMixFile = async (filename: string) => {
        mounted.push(filename);
    };
    await vfs.loadExtraMixFiles(engineType);
    return mounted;
}

describe('scenario archives (AC-10)', () => {
    const root = ['ra2.mix', 'MAPS02.MIX', 'maps01.mix', 'mapsmd03.mix', 'expandmd01.mix', 'expand01.mix', 'multimd.mix'];

    test('Yuri\'s Revenge mounts mapsmdNN.mix, then mapsNN.mix, after the expansion mixes', async () => {
        expect(await mountedArchives(root, EngineType.YurisRevenge))
            .toEqual(['expandmd01.mix', 'expand01.mix', 'mapsmd03.mix', 'maps01.mix', 'maps02.mix']);
    });

    test('Red Alert 2 mounts only mapsNN.mix', async () => {
        expect(await mountedArchives(root, EngineType.RedAlert2))
            .toEqual(['expand01.mix', 'maps01.mix', 'maps02.mix']);
    });
});
