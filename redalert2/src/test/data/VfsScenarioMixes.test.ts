// scenario-load AC-10: the file system mounts the scenario archives from the
// resource root after the core (implicit) mixes, as retail's secondary mix
// init does (RA2YR_ReSource gamemd.exe.c, no-CD branch): every MAPSMD*.MIX
// (c:255377-255409); only when none exists, every MAPS*.MIX (c:255411-255440).
import { describe, expect, test } from 'bun:test';
import { VirtualFileSystem } from '@/data/vfs/VirtualFileSystem';
import { EngineType } from '@/engine/EngineType';

const quietLogger = { info: () => {}, warn: () => {}, error: () => {} };

/**
 * The archive names a boot mounts, in mount order, for a root holding
 * `entries`: the same calls in the same order as GameRes (extra mixes,
 * implicit mixes, scenario archives).
 */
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
    vfs.addBagFile = async () => {};
    await vfs.loadExtraMixFiles(engineType);
    await vfs.loadImplicitMixFiles(engineType);
    await (vfs as any).loadScenarioMixFiles?.(engineType);
    return mounted;
}

const scenarioArchives = (mounted: string[]) => mounted.filter((name) => /^maps(md)?\d\d\.mix$/.test(name));

describe('scenario archives (AC-10)', () => {
    const both = ['ra2.mix', 'MAPS02.MIX', 'maps01.mix', 'mapsmd03.mix', 'MAPSMD01.MIX', 'expandmd01.mix', 'expand01.mix', 'multimd.mix'];
    const mapsOnly = ['ra2.mix', 'MAPS02.MIX', 'maps01.mix', 'expandmd01.mix', 'expand01.mix', 'multimd.mix'];

    test('Yuri\'s Revenge with both sets mounts only the mapsmdNN.mix archives', async () => {
        expect(scenarioArchives(await mountedArchives(both, EngineType.YurisRevenge)))
            .toEqual(['mapsmd01.mix', 'mapsmd03.mix']);
    });

    test('Yuri\'s Revenge with no mapsmdNN.mix mounts every mapsNN.mix (port leniency: retail YR aborts)', async () => {
        expect(scenarioArchives(await mountedArchives(mapsOnly, EngineType.YurisRevenge)))
            .toEqual(['maps01.mix', 'maps02.mix']);
    });

    test('Red Alert 2 mounts only mapsNN.mix', async () => {
        expect(scenarioArchives(await mountedArchives(both, EngineType.RedAlert2)))
            .toEqual(['maps01.mix', 'maps02.mix']);
    });

    test('the scenario archives come after every implicit mix, so none shadows a core file', async () => {
        for (const [entries, engineType] of [[both, EngineType.YurisRevenge], [mapsOnly, EngineType.YurisRevenge], [both, EngineType.RedAlert2]] as const) {
            const mounted = await mountedArchives(entries, engineType);
            const lastCore = mounted.lastIndexOf('multi.mix');
            const firstScenario = mounted.findIndex((name) => /^maps(md)?\d\d\.mix$/.test(name));
            expect(lastCore).toBeGreaterThanOrEqual(0);
            expect(firstScenario).toBeGreaterThan(lastCore);
        }
    });

    test('the expansion mixes still mount before the implicit ones', async () => {
        const mounted = await mountedArchives(both, EngineType.YurisRevenge);
        expect(mounted.indexOf('expandmd01.mix')).toBeLessThan(mounted.indexOf('langmd.mix'));
    });
});
