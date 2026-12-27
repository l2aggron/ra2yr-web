import { expect, test } from 'bun:test';
import '@/game/gameobject/trait/HarvesterTrait';
import { HuntTask } from '@/game/gameobject/task/HuntTask';
import { openMission } from '@/test/support/missionRun';

// Mission_Selling (0x44A554-0x44A561) and EjectCrew 0x442D90 (c:58313-58314) queue mission 15 (Hunt) for each released
// man unless a human controls the building's house (0x50B730). Mission_Unload 0x44D880 queues no Hunt.
const endings: [string, boolean, boolean, (game: any, reactor: any) => void][] = [
    ['sold', true, true, (game, reactor) => game.sellTrait.sell(reactor)],
    ['destroyed', true, true, (game, reactor) => game.destroyObject(reactor)],
    ['unloaded', true, false, (game, reactor) => reactor.absorbTrait.release(game)],
    ['sold', false, false, (game, reactor) => game.sellTrait.sell(reactor)],
];
for (const [ending, computer, hunts, end] of endings) {
    test(`9.38 men of a reactor ${ending} by a ${computer ? 'computer' : 'human'} ${hunts ? 'hunt' : 'do not hunt'}`, async () => {
        const game: any = await openMission('all06umd');
        const yuri = game.getPlayerByName('YuriCountry');
        const reactor = yuri.getOwnedObjects().find((o: any) => o.absorbTrait)
            ?? game.getWorld().getAllObjects().find((o: any) => o.absorbTrait);
        if (reactor.owner !== yuri) game.changeObjectOwner(reactor, yuri);
        const men = [0, 1].map(() => game.createUnitForPlayer(game.rules.getObject('INIT', 3), yuri));
        for (const man of men) {
            game.spawnObject(man, reactor.tile);
            game.limboObject(man, { selected: false, controlGroup: undefined, inTransport: true });
            reactor.absorbTrait.store(man);
        }
        yuri.isAi = computer;
        end(game, reactor);
        for (let i = 0; i < 200 && !men.every((man: any) => man.isSpawned); i++) game.update();
        expect(men.map((man: any) => man.isSpawned)).toEqual([true, true]);
        const hunting = men.map((man: any) => man.unitOrderTrait.getTasks().some((task: any) => task instanceof HuntTask));
        expect(hunting).toEqual([hunts, hunts]);
    }, 60000);
}
