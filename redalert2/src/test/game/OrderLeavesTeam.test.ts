import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { ObjectType } from '@/engine/type/ObjectType';
import { ActionFactory } from '@/game/action/ActionFactory';
import { ActionFactoryReg } from '@/game/action/ActionFactoryReg';
import { ActionQueue } from '@/game/action/ActionQueue';
import { ActionsApi } from '@/game/api/ActionsApi';
import { OrderType } from '@/game/order/OrderType';
import { findTeamType, reinforce } from '@/game/team/reinforcements';
import { SoloPlayTurnManager } from '@/network/gamestate/SoloPlayTurnManager';
import { openMission } from '@/test/support/missionRun';

// SPEC-TEAM-163. The team of Tanya in all01umd ends on "do mission 11", which holds its member for ever.
async function arrival() {
    const game: any = await openMission('all01umd');
    const player = game.localPlayer;
    const factory = new ActionFactory();
    new ActionFactoryReg().register(factory, game, player.name);
    const queue = new ActionQueue();
    const turns = new SoloPlayTurnManager(game, player, queue);
    turns.init();
    expect(reinforce(game, findTeamType(game, '088C1A4C')!)).toBe(true);
    const run = (ticks: number) => { for (let i = 0; i < ticks; i++) turns.doGameTurn(0); };
    const tanya = player.getOwnedObjects().find((o: any) => o.name === 'TANY');
    run(300);
    expect(!!tanya.team).toBe(true);
    return { game, tanya, run, actions: new ActionsApi(game, factory, queue, { name: player.name, getDebugMode: () => false } as any) as any };
}

test('an ordered member leaves its script team and carries the order out', async () => {
    const { tanya, run, actions } = await arrival();
    const { rx, ry } = tanya.tile;
    actions.orderUnits([tanya.id], OrderType.Move, rx - 5, ry - 2);
    run(3);
    expect(!!tanya.team).toBe(false);
    run(200);
    expect([tanya.tile.rx, tanya.tile.ry]).toEqual([rx - 5, ry - 2]);
}, 120000);

test('a scatter keeps the member in its team', async () => {
    const { tanya, run, actions } = await arrival();
    const { team } = tanya;
    actions.orderUnits([tanya.id], OrderType.Scatter);
    run(3);
    expect(tanya.team === team).toBe(true);
}, 120000);
