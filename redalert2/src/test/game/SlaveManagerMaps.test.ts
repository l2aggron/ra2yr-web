import { expect, test } from 'bun:test';
import { EventType } from '@/game/event/EventType';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { UndeployIntoTask } from '@/game/gameobject/task/morph/UndeployIntoTask';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';

const resources = locateGameRes();
test.skipIf(!resources.dir)('all04dmd AC-1/3/4/5/6/8 factory crew boards the vehicle and survivors join the killer', async () => {
    const name = 'all04dmd.map';
    const mapFile = loadMapFile(await loadHeadlessEngine(resources.dir!), name);
    const game = await createHeadlessGame({ mapFile, gameOpts: createCampaignGameOpts(name, 6),
        gameId: 'slave-manager', timestamp: 1765670400000, localPlayerName: mapFile.basic.player });
    game.start();
    const house = game.getPlayerByName('YuriCountry');
    house.productionBegun = true;
    let miner: any;
    game.events.subscribe((event: any) => {
        if (!miner && event.type === EventType.FactoryProduceUnit && event.target.owner === house && event.target.name === 'SMIN') {
            miner = event.target;
            expect(miner.slaveMinerTrait.debugGetState().aboard).toBe(miner.rules.slavesNumber);
        }
        if (miner && event.type === EventType.ObjectMorph && event.from === miner) miner = event.to;
    });
    let packed = false;
    for (let i = 0; i < 6000; i++) {
        game.update();
        if (!miner || miner.isDestroyed) continue;
        const state = miner.slaveMinerTrait.debugGetState();
        const live = house.getOwnedObjects().filter((s: any) => s.slaveOwnerMiner === miner);
        expect(live.length + state.aboard + state.respawnTimers.length).toBeLessThanOrEqual(miner.rules.slavesNumber);
        if (!packed && miner.isBuilding() && live.some((s: any) => !s.harvesterTrait.isEmpty())) {
            miner.unitOrderTrait.addTask(new UndeployIntoTask(game));
            packed = true;
        }
        if (!packed || !miner.isVehicle()) continue;
        miner.moveTrait.setDisabled(true);
        if (!state.aboard || !live.length) continue;
        const enemy = game.getPlayerByName(mapFile.basic.player);
        game.destroyObject(miner, { player: enemy });
        expect(live.every((s: any) => s.owner === enemy && !s.slaveOwnerMiner)).toBe(true);
        console.log('all04dmd boarding and liberation tick', game.currentTick);
        return;
    }
    throw new Error('No factory crew boarded within 6000 ticks');
}, 120000);
