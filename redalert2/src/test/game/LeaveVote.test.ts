import { expect, test } from 'bun:test';
import { fixedTeam, realTeam, dir } from './leaveHarness';
import { ActionFactory } from '@/game/action/ActionFactory';
import { ActionFactoryReg } from '@/game/action/ActionFactoryReg';
import { ActionType } from '@/game/action/ActionType';
import { DropPlayerAction } from '@/game/action/DropPlayerAction';
import { AllianceStatus } from '@/game/Alliances';
import { GameTurnManager } from '@/game/GameTurnManager';
import { encode, restore } from '@/game/snapshot';
import { Parser } from '@/network/gameopt/Parser';
import { Serializer } from '@/network/gameopt/Serializer';
import { Replay } from '@/network/gamestate/Replay';
import { ReplayRecorder } from '@/network/gamestate/ReplayRecorder';
import { ReplayTurnManager } from '@/network/gamestate/ReplayTurnManager';
import { LanLockstepTurnManager } from '@/network/lan/LanLockstepTurnManager';
import type { Player } from '@/game/Player';
import type { Game } from '@/game/Game';

function vote(game: Game, lost: Player, voter: Player, target: Player) {
    const factory = new ActionFactory();
    new ActionFactoryReg().register(factory, game, '');
    const action = factory.create(ActionType.LeaveVote);
    const data = Uint8Array.of(game.getPlayerNumber(lost), game.getPlayerNumber(target));
    action.unserialize(data);
    expect(action.serialize()).toEqual(data);
    action.player = voter;
    action.process();
}

function match(rule: Parameters<typeof fixedTeam>[0] = 'classic') {
    const setup = fixedTeam(rule, true);
    const { game, first, best, lost, spawn } = setup;
    game.alliances.setAlliance(first, best, AllianceStatus.Formed);
    const prize = spawn('E1', lost);
    const choose = (voter: Player, target: Player) => vote(game, lost, voter, target);
    return { ...setup, prize, choose };
}

test('AC-8 unanimous choice overrides classic only at update', () => {
    const { game, first, best, lost, prize, drop, choose } = match();
    drop();
    expect(lost.dropped).toBe(true);
    choose(first, first);
    choose(best, first);
    expect(prize.owner.name).toBe(lost.name);
    game.update();
    expect([prize.owner.name, first.credits, best.credits]).toEqual([first.name, 51, 50]);
});

test('AC-9 disagreement applies fallback once', () => {
    const { game, first, best, prize, drop, choose } = match('strongest');
    drop();
    expect(best.credits).toBe(0);
    choose(first, best);
    choose(best, first);
    game.update();
    game.update();
    expect([prize.owner.name, best.credits, game.pendingDepartures.length]).toEqual([best.name, 50, 0]);
});

test('AC-10 abstention expires at tick 1200', () => {
    const { game, first, prize, drop, choose } = match();
    drop();
    choose(first, first);
    game.currentTick = 1199;
    game.update();
    expect(prize.isDestroyed).toBe(false);
    game.update();
    expect(prize.isDestroyed).toBe(true);
    expect(game.pendingDepartures).toHaveLength(0);
});

test('AC-13 a vote at the deadline is late', () => {
    const { game, first, best, prize, drop, choose } = match();
    drop();
    choose(first, first);
    game.currentTick = 1200;
    choose(best, first);
    game.update();
    expect(prize.isDestroyed).toBe(true);
});

test('AC-12 no eligible allies destroys the army on the departure tick', () => {
    const { game, first, best, prize, drop } = match('strongest');
    first.defeated = best.defeated = true;
    drop();
    expect(prize.isDestroyed).toBe(false);
    game.update();
    expect(prize.isDestroyed).toBe(true);
    expect(game.pendingDepartures).toHaveLength(0);
});

test('AC-11 invalidated choice takes precedence over sole survivor', () => {
    const { game, first, best, prize, drop, choose } = match();
    drop();
    choose(first, best);
    best.resigned = true;
    game.update();
    expect(prize.isDestroyed).toBe(true);
    expect(first.credits).toBe(0);
});

test('AC-12 one ally receives at update', () => {
    const { game, first, best, prize, drop } = match();
    best.defeated = true;
    drop();
    expect(first.credits).toBe(0);
    game.update();
    expect([prize.owner.name, first.credits]).toEqual([first.name, 101]);
});

test('AC-13 only the first valid vote counts', () => {
    const { game, first, best, prize, drop, choose } = match();
    const enemy = game.getPlayerByName('Enemy');
    choose(first, best);
    drop();
    choose(first, enemy);
    choose(enemy, best);
    choose(first, first);
    choose(first, best);
    choose(best, first);
    game.update();
    choose(first, best);
    expect(prize.owner.name).toBe(first.name);
    expect(game.pendingDepartures).toHaveLength(0);
});

test('AC-14 suppress commands only for the waiting player', () => {
    const { game, first, lost, drop } = match();
    drop();
    const ran: string[] = [];
    const actions = [first, lost].map(player => ({ player, process: () => ran.push(player.name) }));
    new GameTurnManager(game, { dequeueAll: () => actions }).doGameTurn(0);
    expect(ran).toEqual([first.name]);
});

test('AC-14 the network turn and its replay ignore a leaver who gives orders and then disconnects', () => {
    const live = match();
    const { game, first, best, lost } = live;
    const factoryFor = (of: Game) => {
        const factory = new ActionFactory();
        new ActionFactoryReg().register(factory, of, 'nobody');
        return factory;
    };
    const ballot = Uint8Array.of(game.getPlayerNumber(lost), game.getPlayerNumber(first));
    const turn = (peers: [Player, { id: ActionType; params: Uint8Array }[]][], dropPeerIds: string[] = []) => ({
        batches: peers.map(([player, actions]) => ({ peerId: player.name, actionData: new Serializer().serializePlayerActions(actions) })),
        dropPeerIds,
    });
    const none = new Uint8Array();
    const turns = [
        // ObserveGame destroys the army of its player when it runs.
        turn([[lost, [{ id: ActionType.ResignGame, params: none }, { id: ActionType.ObserveGame, params: none }]]]),
        turn([], [lost.name]),
        turn([first, best].map(player => [player, [{ id: ActionType.LeaveVote, params: ballot }]])),
    ];
    const replay = new Replay();
    const recorder = new ReplayRecorder(game, replay);
    const manager = Object.assign(Object.create(LanLockstepTurnManager.prototype), {
        game, actionFactory: factoryFor(game), parser: new Parser(),
        matchSession: { getHumanAssignment: (name: string) => ({ name }) },
    });
    turns.forEach((resolved, tick) => {
        recorder.recordActions(tick, manager.processResolvedTurn(tick, resolved));
        game.update();
    });
    const outcome = ({ game, prize, first, best, lost }: typeof live) => [prize.isDestroyed, prize.owner.name, first.credits,
        best.credits, lost.resigned, !!lost.dropped, game.pendingDepartures.length];
    expect(outcome(live)).toEqual([false, first.name, 51, 50, true, false, 0]);

    replay.finish(turns.length);
    const copy = match();
    const playback = new ReplayTurnManager(copy.game, replay, factoryFor(copy.game));
    for (let i = 0; i < turns.length; i++) playback.doGameTurn(0);
    expect(outcome(copy)).toEqual(outcome(live));
});

test('AC-15 simultaneous departures settle once each', () => {
    const { game, first, best, prize, spawn, drop } = match();
    const other = spawn('E1', best);
    best.credits = 50;
    drop();
    const action = new DropPlayerAction(game, first.name);
    action.player = best;
    action.process();
    expect(game.pendingDepartures).toHaveLength(2);
    game.update();
    expect([prize.owner.name, other.owner.name, first.credits]).toEqual([first.name, first.name, 151]);
    expect(game.pendingDepartures).toHaveLength(0);
});

test('AC-10 defeat cancels the transfer', () => {
    const { game, first, best, lost, drop } = match();
    drop();
    lost.defeated = true;
    game.update();
    expect(game.pendingDepartures).toHaveLength(0);
    expect(first.credits + best.credits).toBe(0);
});

test.skipIf(!dir)('AC-17 restore and complete a pending vote', async () => {
    const game = await realTeam();
    Object.assign(game.gameOpts, { leaveRule: 'classic', leaveVote: true });
    const action = new DropPlayerAction(game, 'Builder');
    action.player = game.getPlayerByName('Lost');
    action.process();
    const builder = game.getPlayerByName('Builder');
    vote(game, action.player, builder, builder);
    game.update();
    const snapshot = encode(game);
    game.pendingDepartures.length = 0;
    restore(game, snapshot);
    const lost = game.getPlayerByName('Lost');
    const prize = lost.getOwnedObjects()[0];
    vote(game, lost, game.getPlayerByName('Rich'), game.getPlayerByName('Builder'));
    game.update();
    expect(prize.owner.name).toBe('Builder');
}, 60000);
