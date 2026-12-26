import { expect, test } from 'bun:test';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { encode, restore } from '@/game/snapshot';
import { TriggerExecutorFactory } from '@/game/trigger/TriggerExecutorFactory';

const { dir } = locateGameRes();
const name = 'sov01umd.map';

async function fresh() {
    const mapFile = loadMapFile(await loadHeadlessEngine(dir!), name);
    const game = await createHeadlessGame({
        mapFile, gameOpts: createCampaignGameOpts(name), gameId: '0', timestamp: 1000,
        localPlayerName: (mapFile as any).basic.player,
    });
    game.start();
    return game;
}

test.skipIf(!dir)('sov01 AC-6 AC-9 AC-10 clear map smudges and restore the radar deadline', async () => {
    const game = await fresh();
    const factory = new TriggerExecutorFactory();
    const smudges = () => game.world.getAllObjects().filter((obj: any) => obj.isSmudge());
    expect(smudges().length).toBeGreaterThan(0);
    factory.create({ type: 118, params: [] }, {}).execute(game, [], {} as any);
    expect(smudges()).toHaveLength(0);
    const human = (g: any) => g.getCombatants().find((p: any) => !p.isAi);
    const outage = (ticks: number) => factory.create({ type: 139, params: [0, String(ticks)] }, {})
        .execute(game, [], { house: human(game) } as any);
    outage(20);
    const hash = game.getHash();
    outage(5);
    expect(game.getHash()).not.toBe(hash);
    const expiry = game.currentTick + 4;
    game.update();
    const saved = encode(game);
    function trace(g: any) {
        const ticks = [];
        while (g.currentTick <= expiry) {
            const tick = g.currentTick;
            g.update();
            if (human(g).radarTrait.outageEndTick) ticks.push(tick);
        }
        return ticks;
    }
    const expected = trace(game);
    expect(expected).toEqual([expiry - 3, expiry - 2, expiry - 1]);
    game.dispose();
    const resumed = await fresh();
    try {
        restore(resumed, saved);
        expect(trace(resumed)).toEqual(expected);
    } finally {
        resumed.dispose();
    }
}, 60000);

for (const [mapName, counts] of [
    ['all01umd.map', { 18: 2, 118: 2, 139: 1 }],
    ['sov01umd.map', { 131: 7, 118: 1, 139: 1 }],
    ['sov03umd.map', { 20: 1 }],
] as const) {
    test.skipIf(!dir)(mapName + ' retains screen actions and their parameters', async () => {
        const map: any = loadMapFile(await loadHeadlessEngine(dir!), mapName);
        const actions = map.triggers.flatMap((trigger: any) => trigger.actions);
        for (const [type, count] of Object.entries(counts)) {
            expect(actions.filter((a: any) => a.type === Number(type))).toHaveLength(count);
        }
        for (const action of actions) {
            if (action.type === 20) expect(action.params[1]).toBe('DefendTheBase');
            if (action.type === 139) expect(Number(action.params[1])).toBe(mapName === 'all01umd.map' ? 40 : 60);
            if (action.type === 112) expect(map.waypoints.some((p: any) => p.number === action.params[6])).toBe(true);
        }
    }, 30000);
}

test.skipIf(!dir)('AC-11 a mission with FreeRadar=yes starts with radar, one without it does not', async () => {
    const seen = new Set<boolean>();
    for (const map of ['sov01umd.map', 'all01umd.map', 'sov03umd.map', 'all02umd.map']) {
        const mapFile = loadMapFile(await loadHeadlessEngine(dir!), map) as any;
        const game = await createHeadlessGame({
            mapFile, gameOpts: createCampaignGameOpts(map), gameId: '0', timestamp: 1000, localPlayerName: mapFile.basic.player,
        });
        try {
            game.start();
            const human = game.getCombatants().find((p: any) => !p.isAi) as any;
            const powered = [...human.buildings].some((b: any) => b.rules.radar);
            if (powered) continue;
            seen.add(mapFile.basic.freeRadar);
            expect([map, !human.radarTrait.isDisabled()]).toEqual([map, mapFile.basic.freeRadar]);
        } finally {
            game.dispose();
        }
    }
    expect(seen.size).toBe(2);
}, 120000);
