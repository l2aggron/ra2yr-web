import { expect, test } from 'bun:test';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { createCampaignGameOpts } from '../gameopts/CampaignGameOpts';
import { compress, decompress, encode, restore } from './index';

const maps = [
    'all01umd', 'all02umd', 'all03umd', 'all04dmd', 'all05umd', 'all06umd', 'all07smd',
    'sov01umd', 'sov02smd', 'sov03umd', 'sov04dmd', 'sov05umd', 'sov06lmd', 'sov07tmd',
];
const filter = process.env.SNAPSHOT_MAP?.toLowerCase().replace(/\.map$/, '');
if (filter && !maps.includes(filter)) throw Error('Unknown SNAPSHOT_MAP ' + filter);
const step = process.env.SNAPSHOT_SWEEP === undefined ? undefined : Number(process.env.SNAPSHOT_SWEEP);
if (step !== undefined && (!Number.isSafeInteger(step) || step < 1 || step > 3000)) {
    throw Error('SNAPSHOT_SWEEP must be an integer from 1 through 3000');
}
const { dir } = locateGameRes();
if (!dir && (filter || step)) throw Error('Campaign snapshot checks need gameres-export');

async function fresh(name: string) {
    Bun.gc(true);
    const engine = await loadHeadlessEngine(dir!);
    const mapFile = loadMapFile(engine, name);
    const game = await createHeadlessGame({
        mapFile, gameOpts: createCampaignGameOpts(name), gameId: '0', timestamp: 1000,
        localPlayerName: (mapFile as any).basic.player,
    });
    game.start();
    return game;
}

function advance(game: any, tick: number) {
    for (let i = game.currentTick; i < tick; i++) {
        game.update();
        if (i % 200 === 199) Bun.gc(true);
    }
    expect(game.currentTick).toBe(tick);
}

async function uninterrupted(name: string) {
    const game = await fresh(name);
    advance(game, 1500);
    const hash = game.getHash();
    const bytes = await compress(encode(game));
    expect(game.getHash()).toBe(hash);
    const hashes = [hash];
    for (let i = 0; i < 1500; i++) {
        game.update();
        if (i % 200 === 199) Bun.gc(true);
        hashes.push(game.getHash());
    }
    expect(game.currentTick).toBe(3000);
    if (name !== 'all01umd.map') {
        game.dispose();
        return { bytes, hashes };
    }
    const start = performance.now();
    const late = await compress(encode(game));
    const saveMs = performance.now() - start;
    game.dispose();
    return { bytes, hashes, late, saveMs };
}

async function compare(name: string, hashes: number[], bytes?: Uint8Array) {
    const game = await fresh(name);
    if (bytes) {
        restore(game, await decompress(bytes));
    } else advance(game, 1500);
    for (const [i, hash] of hashes.entries()) {
        if (i) game.update();
        if (i % 200 === 0) Bun.gc(true);

        if (game.getHash() !== hash) {
            throw Error(name + ' diverged at tick ' + (1500 + i));
        }
    }
    expect(game.currentTick).toBe(3000);
    game.dispose();
}

async function collectCheckpoints(name: string, interval: number) {
    const checkpoints: { tick: number; bytes: Uint8Array }[] = [];
    const hashes: number[] = [];
    let failures = 0;
    const game = await fresh(name);
    try {
        const lastRestore = Math.floor(3000 / (10 * interval)) * 10 * interval;
        for (let tick = 1; tick <= Math.max(3000, lastRestore + 200); tick++) {
            game.update();
            hashes[tick] = game.getHash();
            if (tick % 200 === 0) Bun.gc(true);
            if (tick > 3000 || tick % interval) continue;
            try {
                const snapshot = encode(game);
                expect(game.getHash()).toBe(hashes[tick]);
                if (tick % (10 * interval) === 0) {
                    checkpoints.push({ tick, bytes: await compress(snapshot) });
                }
            } catch (error) {
                console.error(name, 'save refused at tick', tick, error);
                failures++;
            }
        }
    } finally {
        game.dispose();
    }
    return { checkpoints, hashes, failures };
}

async function sweep(name: string, interval: number) {
    // Drop the original game before building any restored campaigns.
    const result = await collectCheckpoints(name, interval);
    const { checkpoints, hashes } = result;
    let failures = result.failures;
    for (const { tick, bytes } of checkpoints) {
        const resumed = await fresh(name);
        try {
            restore(resumed, await decompress(bytes));
            for (let i = 1; i <= 200; i++) {
                resumed.update();
                expect(resumed.getHash()).toBe(hashes[tick + i]);
            }
        } catch (error) {
            console.error(name, 'restore from tick', tick, 'failed at', resumed.currentTick, error);
            failures++;
        } finally {
            resumed.dispose();
        }
    }
    expect(failures).toBe(0);
}

// Each game keeps its own call frame. The suite runs one map per side; SNAPSHOT_MAP=<map> runs any
// of the 14, one map per process, because each one takes about half a minute and up to 3 GB.
for (const map of filter ? [filter] : ['all01umd', 'sov01umd']) {
    test.skipIf(!dir)(map + ' AC-1..3/6/9 campaign snapshot', async () => {
        const name = map + '.map';
        if (step) return sweep(name, step);
        const result = await uninterrupted(name);
        await compare(name, result.hashes, result.bytes);
        await compare(name, result.hashes);
        if (result.late) {
            const game = await fresh(name);
            const start = performance.now();
            restore(game, await decompress(result.late));
            const restoreMs = performance.now() - start;
            console.info(map, { saveMs: result.saveMs, restoreMs, bytes: result.late.length });
            expect(game.getHash()).toBe(result.hashes[1500]);
            game.dispose();
            if (filter) {
                expect(result.saveMs).toBeLessThan(1000);
                expect(restoreMs).toBeLessThan(3000);
            }
        }
    }, step ? 600000 + Math.floor(3000 / step) * 10000 : 600000);
}
