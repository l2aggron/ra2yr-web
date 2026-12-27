import { ZoneType } from '@/game/gameobject/unit/ZoneType';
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
    const targets = [...schedule.targets];
    for (let next = schedule.next; next; next = next.phase.next) targets.push(...next.phase.targets);
    const objectives = targets.flatMap(({ house, type }) =>
        owned(house).filter((o: any) => o.name === type).map(describe));
    const enemies = [...new Set(targets.map(t => t.house))].map(house => ({ house, units: owned(house).map(describe).join(' ') }));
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
        if (active && game.localResult !== 'win') console.error(report(game, schedules[map!]));
        return { tick: game.currentTick, result: game.localResult };
    } catch (error) {
        console.error(report(game, schedules[map!]));
        throw error;
    } finally {
        turns.dispose();
        game.dispose();
    }
}

test.skipIf(!map)('AC-3 AC-5 AC-6 honest win and idle control ' + (map ?? '(set MISSION_MAP=all03umd)'), async () => {
    const active = await run(true, schedules[map!].limit);
    Bun.gc(true);
    const idle = await run(false, active.tick);
    expect(idle.result).not.toBe('win');
    expect(active.result).toBe('win');
}, 900000);

test('AC-1 AC-2 assign engineers to separate plants and switch groups after both captures', () => {
    const tile = { rx: 97, ry: 105 };
    const tank = { id: 1, name: 'MTNK', tile, isBuilding: () => false };
    const owned = [tank, { ...tank, id: 2, name: 'JUMPJET' }];
    const localPlayer = { name: 'Allies', getOwnedObjects: () => owned };
    const game = { currentTick: 30, localPlayer, getPlayerByName: () => localPlayer, events: { subscribe() {} },
        map: { tiles: { getByMapCoords: (rx: number, ry: number) => ({ rx, ry }) } }, createTarget: (o: any) => o,
        mapShroudTrait: { getPlayerShroud: () => ({}) } };
    const queue = new ActionQueue();
    const phase = { buildings: [], vehicles: [], army: ['JUMPJET'], rally: [97, 105] as [number, number],
        minimum: 1, departure: 0, route: [[46, 69]] as [number, number][], targets: [] };
    const plants = ['CAPOWR01', 'CAPOWR02'].map((name, i) => ({ name, id: 10 + i, tile }));
    const engineers = plants.map((o, i) => ({ ...tank, name: 'ENGINEER', id: 20 + i }));
    const team = { ...localPlayer, getOwnedObjects: () => engineers };
    honestPlayer({ ...game, currentTick: 180, localPlayer: team,
        getPlayerByName: (name: string) => name === team.name ? team : { getOwnedObjects: () => plants },
        getWorld: () => ({ hasObjectId: () => true }), getObjectById: (id: number) => plants.find(o => o.id === id),
        mapShroudTrait: { getPlayerShroud: () => ({ isShrouded: () => false }) },
    }, { create: () => ({}) } as any, queue, {
        ...phase, limit: 1000, waitForUnlock: false,
        capture: plants.map(o => ({ house: 'PowerHouse', type: o.name })),
    })();
    expect(queue.dequeueAll()).toMatchObject([{ unitIds: [20] }, { target: plants[0] },
        { unitIds: [21] }, { target: plants[1] }]);
    const play = honestPlayer(game, { create: () => ({}) } as any, queue, {
        ...phase, army: ['MTNK'], route: [[130, 129]], waitForUnlock: false, limit: 1000,
        next: { own: ['CAPOWR01', 'CAPOWR02'], count: 2, phase },
    });
    play();
    expect(queue.dequeueAll()).toMatchObject([{ unitIds: [1] }, { orderType: OrderType.Move }]);
    owned.push({ ...tank, id: 3, name: 'CAPOWR02' });
    game.currentTick = 60;
    play();
    expect(queue.dequeueAll()).toHaveLength(0);
    owned.push({ ...tank, id: 4, name: 'CAPOWR01' });
    game.currentTick = 90;
    play();
    expect(queue.dequeueAll()).toMatchObject([{ unitIds: [2] }, { orderType: OrderType.Move }]);
});

test('defend groups tanks against visible threats and reserves IFVs for aircraft', () => {
    const tile = { rx: 90, ry: 100 };
    const base = { id: 1, tile, name: 'GAWEAP', rules: {}, isBuilding: () => true };
    const tank = { id: 2, tile, name: 'MTNK', isBuilding: () => false };
    const localPlayer = { name: 'Allies', getOwnedObjects: () => [base, tank, { ...tank, id: 3 },
        { ...tank, id: 4, name: 'FV' }] };
    const ground = { id: 5, tile, isUnit: () => true, isInfantry: () => false };
    const air = { ...ground, id: 6, zone: ZoneType.Air };
    const hidden = { ...ground, id: 7, tile: { rx: 91, ry: 100 } };
    const enemy = { getOwnedObjects: () => [hidden, ground, air] };
    const game = { currentTick: 30, localPlayer, events: { subscribe() {} },
        playerList: { getAll: () => [localPlayer, enemy] }, alliances: { isAlliedWith: () => false },
        getPlayerByName: () => localPlayer, createTarget: (o: any) => o,
        getWorld: () => ({ hasObjectId: () => true }), getObjectById: (id: number) => id === 5 ? ground : air,
        mapShroudTrait: { getPlayerShroud: () => ({ isShrouded: (cell: any) => cell === hidden.tile }) } };
    const queue = new ActionQueue();
    honestPlayer(game, { create: () => ({}) } as any, queue, {
        ...schedules.all03umd, waitForUnlock: false, buildings: [], vehicles: [], infantry: [], targets: [],
        departure: 9000, army: [], defend: { radius: 15, units: ['MTNK', 'FV'], antiAir: ['FV'] },
    })();
    expect(queue.dequeueAll()).toMatchObject([{ unitIds: [4] }, { orderType: OrderType.Attack, target: air },
        { unitIds: [2, 3] }, { orderType: OrderType.Attack, target: ground }]);
});

test('AC-2 select a specific revealed building among identical towers', () => {
    const tile = { rx: 90, ry: 42 };
    const tank = { id: 1, name: 'SREF', tile, isBuilding: () => false };
    const towers = [tile, { rx: 81, ry: 49 }].map((tile, i) => ({ id: 2 + i, name: 'YAPSYT', tile }));
    const localPlayer = { name: 'Americans', getOwnedObjects: () => [tank] };
    const game = { currentTick: 30, localPlayer, events: { subscribe() {} },
        getPlayerByName: (name: string) => name === localPlayer.name ? localPlayer : { getOwnedObjects: () => towers },
        getWorld: () => ({ hasObjectId: () => true }), getObjectById: (id: number) => towers[id - 2],
        createTarget: (o: any) => o, mapShroudTrait: { getPlayerShroud: () => ({ isShrouded: () => false }) } };
    const queue = new ActionQueue();
    honestPlayer(game, { create: () => ({}) } as any, queue, {
        waitForUnlock: false, limit: 1000, army: ['SREF'], buildings: [], vehicles: [],
        minimum: 1, departure: 0, rally: [90, 42], route: [[81, 49]],
        targets: [{ house: 'YuriCountry', type: 'YAPSYT', cell: [81, 49] }],
    })();
    expect(queue.dequeueAll()).toMatchObject([{ unitIds: [1] }, { target: towers[1] }]);
});

test('AC-1 deploy the construction vehicle after input unlock', () => {
    let lock: any;
    const mcv = { name: 'AMCV', id: 17, tile: { rx: 90, ry: 126 }, isBuilding: () => false };
    const localPlayer = { name: 'Americans', getOwnedObjects: () => [mcv] };
    const game = { currentTick: 30, localPlayer, getPlayerByName: () => localPlayer, events: { subscribe: (_: any, f: any) => lock = f },
        mapShroudTrait: { getPlayerShroud: () => ({}) } };
    const queue = new ActionQueue();
    const play = honestPlayer(game, { create: () => ({}) } as any, queue, {
        ...schedules.all03umd, deploy: 'AMCV', buildings: [], infantry: [], vehicles: [], targets: [],
    });
    play();
    expect(queue.dequeueAll()).toHaveLength(0);
    lock({ locked: false });
    play();
    expect(queue.dequeueAll()).toMatchObject([{ unitIds: [17] }, { orderType: OrderType.DeploySelected }]);
});

test('patrol focuses once on the nearest visible priority threat in range', () => {
    const tile = { rx: 90, ry: 110 };
    const tank = { id: 1, name: 'SREF', tile, isBuilding: () => false };
    const localPlayer = { name: 'Allies', getOwnedObjects: () => [tank, { ...tank, id: 2 }] };
    const threats = [1, 11, 10, 6].map((d, i) => ({ name: 'MIND', id: 3 + i, tile: { rx: 90 + d, ry: 110 } }));
    const enemy = { getOwnedObjects: () => threats };
    const game = { currentTick: 30, localPlayer, events: { subscribe() {} },
        playerList: { getAll: () => [localPlayer, enemy] }, alliances: { isAlliedWith: () => false },
        getPlayerByName: () => localPlayer, createTarget: (o: any) => o,
        getWorld: () => ({ hasObjectId: () => true }), getObjectById: (id: number) => threats.find(o => o.id === id),
        mapShroudTrait: { getPlayerShroud: () => ({ isShrouded: (cell: any) => cell === threats[0].tile }) } };
    const queue = new ActionQueue();
    const play = honestPlayer(game, { create: () => ({}) } as any, queue, {
        ...schedules.all06umd, waitForUnlock: false, buildings: [], vehicles: [], miners: 0, defend: undefined,
        patrol: { types: ['SREF'], station: [90, 110], priority: { types: ['MIND'], radius: 10 } },
    });
    for (const target of [threats[3], threats[2]]) {
        play();
        expect(queue.dequeueAll()).toMatchObject([{ unitIds: [1, 2] }, { orderType: OrderType.Attack, target }]);
        game.currentTick += 30;
        play();
        expect(queue.dequeueAll()).toHaveLength(0);
        threats.pop();
        game.currentTick += 30;
    }
    play();
    expect(queue.dequeueAll()).toHaveLength(0);
});

test('tank detail yields to priority, attacks the closest visible straggler and returns', () => {
    const tile = { rx: 90, ry: 110 };
    const tank = { id: 1, name: 'SREF', tile, isBuilding: () => false };
    const base = { id: 3, name: 'GAPOWR', tile: { rx: 70, ry: 110 }, rules: {}, isBuilding: () => true };
    const localPlayer = { name: 'Allies', getOwnedObjects: () => [tank, { ...tank, id: 2 }, base] };
    const threats = [1, 8, 6, 20].map((d, i) => ({ id: 4 + i, name: i === 3 ? 'MIND' : 'YHVR',
        tile: { rx: 70 + d, ry: 110 }, isUnit: () => true, isInfantry: () => false, rules: {} }));
    const enemy = { getOwnedObjects: () => threats };
    const game = { currentTick: 30, localPlayer, events: { subscribe() {} },
        playerList: { getAll: () => [localPlayer, enemy] }, alliances: { isAlliedWith: () => false },
        getPlayerByName: () => localPlayer, createTarget: (o: any) => o, getWorld: () => ({ hasObjectId: () => true }),
        getObjectById: (id: number) => threats.find(o => o.id === id),
        map: { tiles: { getByMapCoords: (rx: number, ry: number) => ({ rx, ry }) } },
        mapShroudTrait: { getPlayerShroud: () => ({ isShrouded: (cell: any) => cell === threats[0].tile }) } };
    const queue = new ActionQueue();
    const play = honestPlayer(game, { create: () => ({}) } as any, queue, {
        ...schedules.all06umd, waitForUnlock: false, buildings: [], vehicles: [], miners: 0, defend: undefined,
        response: { types: ['SREF'], count: 1, radius: 8, station: [90, 110] },
    });
    play();
    expect(queue.dequeueAll()).toMatchObject([{ unitIds: [1, 2] }, { target: threats[3] }]);
    threats.pop();
    game.currentTick += 30;
    play();
    expect(queue.dequeueAll()).toMatchObject([{ unitIds: [1] }, { orderType: OrderType.Attack, target: threats[2] }]);
    threats.splice(1);
    tank.tile = base.tile;
    game.currentTick += 30;
    play();
    expect(queue.dequeueAll()).toMatchObject([{ unitIds: [1] }, { orderType: OrderType.AttackMove }]);
});
