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
        { ...schedules.all03umd, rally: [120, 100], minimum: 2, departure: 0, buildings: [], vehicles: [] });
    lock({ locked: true });
    play();
    expect(queue.dequeueAll()).toHaveLength(0);
    lock({ locked: false });
    play();
    expect(queue.dequeueAll()).toMatchObject([{ player: localPlayer, unitIds: [1, 2] }, { player: localPlayer, orderType: OrderType.Move }]);
    hidden = false;
    game.currentTick = 1620;
    play();
    expect(queue.dequeueAll()).toMatchObject([{ unitIds: [4] }, { orderType: OrderType.Capture },
        { superWeaponType: 2, tile: { x: 121, y: 101 } }, { unitIds: [1, 2] }, { orderType: OrderType.Attack, target: silo }]);
});

function report(game: any, schedule = schedules.all03umd) {
    const describe = (o: any) => o.name + '@' + o.tile.rx + ',' + o.tile.ry + (o.healthTrait ? '/' + Math.round(o.healthTrait.health) : '');
    const owned = (house: string) => game.getPlayerByName(house).getOwnedObjects();
    const objectives = schedule.targets.flatMap(({ house, type }) =>
        owned(house).filter((o: any) => o.name === type).map(describe));
    const enemies = [...new Set(schedule.targets.map(t => t.house))].map(house => owned(house).map(describe).join(' '));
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
    const tick = await run(true, 8500);
    Bun.gc(true);
    await run(false, tick);
}, 900000);
