// scenario-load AC-10: the file system mounts the scenario archives from the
// resource root after the core (implicit) mixes, as retail's secondary mix
// init does (RA2YR_ReSource gamemd.exe.c, no-CD branch): every MAPSMD*.MIX
// (c:255377-255409); only when none exists, every MAPS*.MIX (c:255411-255440).
import { describe, expect, test } from 'bun:test';
import { VirtualFileSystem } from '@/data/vfs/VirtualFileSystem';
import { Engine } from '@/engine/Engine';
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

// yr-occupy-pips AC-11: both archives hold pips.shp, and only the YR sheet has the
// purple man at frame 12. Retail mounts CONQMD.MIX first (gamemd.exe.c:255287, then
// CONQUER.MIX at c:255332), and the first archive that holds a file wins.
test('an md archive mounts before the Red Alert 2 archive it extends', async () => {
    const mounted = await mountedArchives([], EngineType.YurisRevenge);
    for (const [md, base] of [['conqmd', 'conquer'], ['genermd', 'generic'], ['isogenmd', 'isogen'], ['cameomd', 'cameo'],
        ['ra2md', 'ra2'], ['cachemd', 'cache'], ['localmd', 'local'], ['ntrlmd', 'neutral'], ['multimd', 'multi']]) {
        expect(mounted).toContain(`${md}.mix`);
        expect(mounted.indexOf(`${md}.mix`), md).toBeLessThan(mounted.indexOf(`${base}.mix`));
    }
});

// Retail mounts ISO<theater>MD.MIX before ISO<theater>.MIX (gamemd.exe.c:258275-258291).
test('a theater mounts its md archive before the Red Alert 2 one', () => {
    for (const { type, mixes } of Engine.theaterSettings.get(EngineType.YurisRevenge)!) {
        const md = mixes.findIndex((name) => /^iso\w+md\.mix$/.test(name));
        const base = mixes.findIndex((name) => /^iso/.test(name) && !name.endsWith('md.mix'));
        expect(md, `theater ${type}`).toBeGreaterThanOrEqual(0);
        expect(md, `theater ${type}`).toBeLessThan(base);
    }
});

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
