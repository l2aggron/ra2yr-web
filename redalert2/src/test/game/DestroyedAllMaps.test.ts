// Task destroyed-buildings-ownerless AC-3: the real campaign maps run headless past the tick where
// DestroyedAllBuildings met an ownerless destroyed object (all02umd: debris DBRIS6SM at tick 39).
import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, test } from 'bun:test';
import { EventType } from '@/game/event/EventType';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import {
    createHeadlessGame,
    loadHeadlessEngine,
    loadMapFile,
    locateGameRes,
    type HeadlessEngine,
} from '@/test/support/headlessGame';

const TIMEOUT_MS = 300_000;
const gameRes = locateGameRes();
if (!gameRes.dir) {
    console.warn(`[DestroyedAllMaps] gameres-export not found; tests skipped. Searched: ${gameRes.searched.join(', ')}`);
}
let engine: Promise<HeadlessEngine> | undefined;
const getEngine = () => (engine ??= loadHeadlessEngine(gameRes.dir!));

/** Runs the map; `ownerlessDestroys` counts destroy events whose target has no owner (the fixed path). */
async function run(mapName: string, ticks: number): Promise<{ game: any; ownerlessDestroys: number }> {
    const eng = await getEngine();
    // gameres is present (the describe skips otherwise), so a missing map is a broken setup.
    expect(eng.vfs.fileExists(mapName)).toBe(true);
    const mapFile = loadMapFile(eng, mapName);
    const game = await createHeadlessGame({
        mapFile,
        gameOpts: createCampaignGameOpts(mapName, 6),
        gameId: 'destroyed-all-maps',
        timestamp: 1_765_670_400_000,
        localPlayerName: mapFile.basic.player,
    });
    let ownerlessDestroys = 0;
    game.events.subscribe((event: any) => {
        if (event.type === EventType.ObjectDestroy && !event.target?.owner) {
            ownerlessDestroys++;
        }
    });
    game.start?.();
    for (let i = 0; i < ticks; i++) {
        game.update();
    }
    return { game, ownerlessDestroys };
}

describe.skipIf(!gameRes.dir)('AC-3 real campaign maps run past the ownerless-destroy tick', () => {
    test('all02umd runs 200 ticks without a throw (it threw at tick 39)', async () => {
        const { game, ownerlessDestroys } = await run('all02umd.map', 200);
        expect(game.currentTick).toBe(200);
        // The run must reach the ownerless destroy the fix is about, or it proves nothing.
        expect(ownerlessDestroys).toBeGreaterThan(0);
    }, TIMEOUT_MS);
});
