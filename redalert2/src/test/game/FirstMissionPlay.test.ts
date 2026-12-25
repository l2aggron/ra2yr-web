import { missionPlayer } from '@/test/support/missionPlayer';
import '@/game/gameobject/trait/HarvesterTrait';
import { test, expect } from 'bun:test';
import { GameStatus } from '@/game/Game';
import { ActionFactory } from '@/game/action/ActionFactory';
import { ActionFactoryReg } from '@/game/action/ActionFactoryReg';
import { ActionQueue } from '@/game/action/ActionQueue';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { SoloPlayTurnManager } from '@/network/gamestate/SoloPlayTurnManager';
import { Replay } from '@/network/gamestate/Replay';
import { ReplayRecorder } from '@/network/gamestate/ReplayRecorder';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';

const houses = ['Americans', 'Alliance', 'YuriCountry'];
const limit = 60000;
// The seed sweep of AC-11: MISSION_SEED=seed2 bun test src/test/game/FirstMissionPlay.test.ts -t AC-1

async function run(goal: 'win' | 'lose', source?: Replay, gameId = process.env.MISSION_SEED ?? 'seed1') {
    const { dir, searched } = locateGameRes();
    if (!dir) throw new Error('Missing gameres-export in ' + searched.join(', '));
    const name = 'sov06lmd.map';
    const mapFile = loadMapFile(await loadHeadlessEngine(dir), name);
    const local = mapFile.basic.player;
    const game = await createHeadlessGame({ mapFile, gameOpts: createCampaignGameOpts(name, 6, 1),
        gameId, timestamp: 1765670400000, localPlayerName: local });
    console.log('Moon mission', { goal, gameId: game.id, timestamp: game.startTimestamp });
    const player = game.getPlayerByName(local);
    const factory = new ActionFactory();
    new ActionFactoryReg().register(factory, game, local);
    const input = new ActionQueue();
    const replay = new Replay();
    const turns = new SoloPlayTurnManager(game, player, input, undefined, new ReplayRecorder(game, replay),
        source && { records: source.actionRecords, untilTick: limit, actionFactory: factory });
    const attacks = new Set<string>();
    const hashes: number[] = [];
    let cleared = -1;
    let peakUnits = 0;
    let peakBuildings = 0;
    let finalUnits = 0;
    const sampleOwnership = () => {
        const owned = player.getOwnedObjects(true);
        finalUnits = owned.filter((o: any) => !o.isBuilding()).length;
        peakUnits = Math.max(peakUnits, finalUnits);
        peakBuildings = Math.max(peakBuildings, owned.length - finalUnits);
    };
    const raidsBase = (member: any) => member.isSpawned && !member.isDestroyed && !member.limboData &&
        player.hasOwnedObject((o: any) => o.isBuilding() &&
            Math.hypot(member.tile.rx - o.tile.rx, member.tile.ry - o.tile.ry) <= 12);
    try {
        turns.init();
        game.start();
        if (goal === 'lose') sampleOwnership();
        const play = source ? undefined : missionPlayer(game, local, factory, input, goal);
        while (game.currentTick < limit && game.status !== GameStatus.Ended) {
            const tick = game.currentTick;
            play?.();
            turns.doGameTurn(0);
            if (game.currentTick !== tick + 1) throw new Error('Stopped at ' + tick);
            if (goal === 'lose') sampleOwnership();
            const flags = [1, 2, 3].map(id => +game.triggers.getLocalVariable(id)).join('');
            if (flags === '111' && cleared < 0) cleared = tick;
            for (const team of game.teams) {
                if (!attacks.has(team.owner.name) && team.missionTarget?.owner === player &&
                    team.members.some(raidsBase)) attacks.add(team.owner.name);
            }
            if (tick % 1000 === 0 || game.status === GameStatus.Ended) {
                hashes.push(game.getHash());
            }
        }
        const buildingsLeft = houses.map(name => game.getPlayerByName(name).buildings.size);
        return { peakUnits, peakBuildings, finalUnits, buildingsLeft, tick: game.currentTick, replay, hashes, attacks, cleared, flag: game.resultFlagTick, result: game.localResult, ended: game.status === GameStatus.Ended };
    } finally {
        turns.dispose();
        game.dispose();
    }
}

let victory: ReturnType<typeof run>;
test('1.11 AC-1 win on the Moon', async () => {
    const game = await (victory ??= run('win'));
    expect(game.result).toBe('win');
    expect(game.ended).toBe(true);
}, 400000);

test('1.11 AC-2 lose without deploying', async () => {
    const game = await run('lose');
    expect(game.peakUnits).toBeGreaterThan(0);
    expect(game.finalUnits).toBe(0);
    expect(game.peakBuildings).toBe(0);
    expect(game.result).toBe('lose');
    expect(game.ended).toBe(true);
}, 400000);

test('1.11 AC-3 recorded orders reproduce the campaign hashes', async () => {
    const game = await (victory ??= run('win'));
    expect(game.replay.actionRecords.length).toBeGreaterThan(0);
    const replay = await run('win', game.replay);
    expect(replay.hashes).toEqual(game.hashes);
    expect(replay.result).toBe('win');
}, 400000);

test('1.11 AC-4 fire sale and countdown precede victory', async () => {
    const game = await (victory ??= run('win'));
    expect(game.cleared).toBeGreaterThan(0);
    const elapsed = game.flag - game.cleared;
    const countdown = (60 + 8) * 15;
    console.log('AC-4 ticks from flags to victory', { cleared: game.cleared, flag: game.flag, elapsed });
    // Each logic tag runs once per tick. Allow one walk for 0907E1DC to see the
    // last flag and one for the zero-delay 0B1EE03C to start the 8-second timer.
    expect(elapsed).toBeGreaterThanOrEqual(countdown);
    expect(elapsed).toBeLessThanOrEqual(countdown + 2);
    // Action 9 targets HouseTypes 0, 1 and 9 on sov06lmd.
    expect(game.buildingsLeft).toEqual([0, 0, 0]);
    expect(game.result).toBe('win');
}, 400000);

test('1.11 AC-5 all three houses send teams against Russians', async () => {
    const game = await (victory ??= run('win'));
    expect([...game.attacks].sort()).toEqual([...houses].sort());
}, 400000);
