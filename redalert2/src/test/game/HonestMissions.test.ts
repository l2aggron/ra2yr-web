import { QueueType } from '@/game/player/production/ProductionQueue';
import { ObjectType } from '@/engine/type/ObjectType';
import { test, expect } from 'bun:test';
import { openMission } from '@/test/support/missionRun';
import { ActionFactory } from '@/game/action/ActionFactory';
import { ActionFactoryReg } from '@/game/action/ActionFactoryReg';
import { ActionQueue } from '@/game/action/ActionQueue';
import { SoloPlayTurnManager } from '@/network/gamestate/SoloPlayTurnManager';
import { GameStatus } from '@/game/Game';
import { OrderType } from '@/game/order/OrderType';
import { honestPlayer } from '@/test/support/honestPlayer';
import { schedules } from '@/test/support/honestSchedules';

const map = process.env.MISSION_MAP;
if (map && !Object.hasOwn(schedules, map)) throw Error('Unknown mission ' + map);
const seed = process.env.MISSION_SEED ?? 'seed1';

function guardedTurn(game: any, play: () => void) {
    // Only the engine turn may change ownership, health or funds.
    const snapshot = () => {
        const values: number[] = [game.localPlayer.credits];
        for (const house of game.playerList.getAll()) {
            const units = house.getOwnedObjects(true);
            values.push(units.length);
            for (const unit of units) values.push(unit.id, unit.healthTrait?.health ?? -1);
        }
        return values;
    };
    const before = snapshot();
    play();
    const after = snapshot();
    if (before.length !== after.length || before.some((value, i) => value !== after[i])) {
        throw Error('Player changed state outside engine');
    }
}

test('AC-4 rejects injected units, damage and credits between engine turns', () => {
    const units = [{ id: 1, healthTrait: { health: 100 } }];
    const localPlayer = { credits: 5, getOwnedObjects: () => units };
    const enemy = { id: 7, healthTrait: { health: 100 } };
    const game = { localPlayer, playerList: { getAll: () => [localPlayer, { getOwnedObjects: () => [enemy] }] } };
    for (const inject of [() => localPlayer.credits++, () => units[0].healthTrait.health--,
        () => enemy.healthTrait.health--, () => units.push({ ...units[0], id: 2 })]) {
        expect(() => guardedTurn(game, inject)).toThrow('outside engine');
    }
});

test('AC-1 AC-2 lock, group movement under shroud and revealed attack on local queue', () => {
    let lock: any;
    let hidden = true;
    const tile = { rx: 120, ry: 100 };
    const tank = { name: 'MTNK', tile, id: 1, isBuilding: () => false };
    const localPlayer = { name: 'Americans', superWeaponsTrait: { getAll: () => [{ rules: { type: 2 }, canFire: () => true }] },
        getOwnedObjects: () => [tank, { ...tank, id: 2 }, { ...tank, id: 4, name: 'ENGINEER' }] };
    const silo = { name: 'NAMISL', tile, id: 3 };
    const game = { currentTick: 1500, localPlayer, events: { subscribe: (_: any, f: any) => lock = f },
        getPlayerByName: (n: string) => n === localPlayer.name ? localPlayer : { getOwnedObjects: () => [silo, { ...silo, id: 5, name: 'CAPOWRTD' }] },
        mapShroudTrait: { getPlayerShroud: () => ({ isShrouded: () => hidden }) },
        map: { tiles: { getByMapCoords: (rx: number, ry: number) => ({ rx, ry }) } }, createTarget: (o: any) => o,
        getWorld: () => ({ hasObjectId: () => true }), getObjectById: () => silo };
    const queue = new ActionQueue();
    const play = honestPlayer(game, { create: () => ({}) } as any, queue,
        { ...schedules.all03umd, infantry: [], rally: [120, 100], minimum: 2, departure: 0, buildings: [], vehicles: [] });
    lock({ locked: true });
    play();
    expect(queue.dequeueAll()).toHaveLength(0);
    lock({ locked: false });
    play();
    expect(queue.dequeueAll()).toMatchObject([{ player: localPlayer, unitIds: [1, 2] }, { player: localPlayer, orderType: OrderType.Move }]);
    hidden = false;
    const destroyer = { ...tank, id: 7, name: 'DEST' };
    const distant = { ...silo, name: 'YAPSYT', tile: { rx: 160, ry: 130 } };
    const allies = { ...localPlayer, getOwnedObjects: () => [...localPlayer.getOwnedObjects(), destroyer] };
    const front = { ...game, localPlayer: allies,
        getPlayerByName: (n: string) => n === allies.name ? allies : { getOwnedObjects: () => [distant] } };
    honestPlayer(front, { create: () => ({}) } as any, queue, {
        ...schedules.all05umd, infantry: [], rally: [120, 100], minimum: 2, departure: 0, buildings: [], vehicles: [], ships: [],
    })();
    expect(queue.dequeueAll()).toMatchObject([{ unitIds: [7] }, { orderType: OrderType.AttackMove },
        { unitIds: [1, 2] }, { orderType: OrderType.AttackMove }]);
    game.currentTick = 1620;
    play();
    expect(queue.dequeueAll()).toMatchObject([{ unitIds: [4] }, { orderType: OrderType.Capture },
        { superWeaponType: 2, tile: { x: 121, y: 101 } }, { unitIds: [1, 2] }, { orderType: OrderType.Attack, target: silo }]);
});

for (const available of [false, true]) {
    test('AC-1 send a smaller force on ' + (available ? 'critical damage' : 'lost production'), () => {
        const tile = { rx: 113, ry: 108 };
        const tank = { name: 'MTNK', tile, id: 1, isBuilding: () => false };
        const silo = { name: 'NAMISL', tile, id: 3, healthTrait: { health: available ? 8 : 100 } };
        const localPlayer = { name: 'Allies', credits: 6500, getOwnedObjects: () => [tank],
            production: { getQueue: () => ({ currentSize: available ? 1 : 0 }), isAvailableForProduction: () => available } };
        const game = { currentTick: available ? 3000 : 12000, localPlayer, events: { subscribe() {} },
            rules: { getObject: () => ({ cost: 700 }) },
            getPlayerByName: (n: string) => n === localPlayer.name ? localPlayer : { getOwnedObjects: () => [silo] },
            mapShroudTrait: { getPlayerShroud: () => ({ isShrouded: () => false }) },
            getWorld: () => ({ hasObjectId: () => true }), getObjectById: () => silo, createTarget: (o: any) => o };
        const queue = new ActionQueue();
        honestPlayer(game, { create: () => ({}) } as any, queue,
            { ...schedules.all03umd, infantry: [], waitForUnlock: false, strike: undefined, buildings: [] })();
        expect(queue.dequeueAll()).toMatchObject([{ unitIds: [1] }, { orderType: OrderType.Attack, target: silo }]);
    });
}
test('AC-1 train infantry and build ships on separate local queues', () => {
    const localPlayer = { name: 'Allies', credits: 5000, getOwnedObjects: () => [],
        production: { getQueue: () => ({ currentSize: 0 }), isAvailableForProduction: () => true } };
    const game = { currentTick: 30, localPlayer, getPlayerByName: () => localPlayer, events: { subscribe() {} },
        rules: { getObject: (name: string, type: number) => ({ name, type, cost: 500 }) },
        mapShroudTrait: { getPlayerShroud: () => ({}) } };
    const queue = new ActionQueue();
    honestPlayer(game, { create: () => ({}) } as any, queue, {
        ...schedules.all03umd, waitForUnlock: false, buildings: [], targets: [], vehicles: [],
        infantry: ['E1'], ships: ['DEST'],
    })();
    expect(queue.dequeueAll()).toMatchObject([
        { queueType: QueueType.Infantry, item: { name: 'E1', type: ObjectType.Infantry } },
        { queueType: QueueType.Ships, item: { name: 'DEST', type: ObjectType.Vehicle } },
    ]);
});
function report(game: any, schedule = schedules.all03umd) {
    const describe = (o: any) => o.name + '@' + o.tile.rx + ',' + o.tile.ry + (o.healthTrait ? '/' + Math.round(o.healthTrait.health) : '');
    const owned = (house: string) => game.getPlayerByName(house).getOwnedObjects();
    const objectives = schedule.targets.flatMap(({ house, type }) =>
        owned(house).filter((o: any) => o.name === type).map(describe));
    const enemies = [...new Set(schedule.targets.map(t => t.house))].map(house => ({ house, units: owned(house).map(describe).join(' ') }));
    return { tick: game.currentTick, credits: game.localPlayer.credits, army: owned(game.localPlayer.name).map(describe).join(' '),
        objectives, enemies };
}

test('AC-6 reports the stopped position and live objective', () => {
    const localPlayer = { name: 'Americans', credits: 25 };
    const game = { currentTick: 90, localPlayer, getPlayerByName: (name: string) => ({
        getOwnedObjects: () => [{ name: name === localPlayer.name ? 'MTNK' : 'NAMISL', tile: { rx: 2, ry: 3 } }],
    }) };
    expect(report(game)).toMatchObject({ tick: 90, credits: 25, army: 'MTNK@2,3', objectives: ['NAMISL@2,3'] });
});

async function run(active: boolean, limit: number) {
    const game = await openMission(map!, seed);
    const factory = new ActionFactory();
    new ActionFactoryReg().register(factory, game, game.localPlayer.name);
    const queue = new ActionQueue();
    const turns = new SoloPlayTurnManager(game, game.localPlayer, queue);
    try {
        turns.init();
        const play = active && honestPlayer(game, factory, queue, schedules[map!]);
        while (game.currentTick < limit && game.status !== GameStatus.Ended) {
            const tick = game.currentTick;
            if (play) guardedTurn(game, play);
            turns.doGameTurn(0);
            if (game.currentTick !== tick + 1) throw Error('Turn stalled');
            if (tick % 500 === 0) Bun.gc(true);
        }
        console.log({ map, seed, active, tick: game.currentTick, result: game.localResult });
        if (active) expect(game.localResult).toBe('win');
        else expect(game.localResult).not.toBe('win');
        return game.currentTick;
    } catch (error) {
        console.error(report(game, schedules[map!]));
        throw error;
    } finally {
        turns.dispose();
        game.dispose();
    }
}

test.skipIf(!map)('AC-3 AC-5 AC-6 honest win and idle control ' + (map ?? '(set MISSION_MAP=all03umd)'), async () => {
    const tick = await run(true, schedules[map!].limit);
    Bun.gc(true);
    await run(false, tick);
}, 900000);
