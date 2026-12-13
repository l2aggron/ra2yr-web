import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { GameStatus } from '@/game/Game';
import { ActionType } from '@/game/action/ActionType';
import { NoAction } from '@/game/action/NoAction';
import { Replay, ReplayEventType } from '@/network/gamestate/Replay';
import { ReplayRecorder } from '@/network/gamestate/ReplayRecorder';
import { ReplayTurnManager } from '@/network/gamestate/ReplayTurnManager';
import { SoloPlayTurnManager } from '@/network/gamestate/SoloPlayTurnManager';
import { LanLockstepTurnManager } from '@/network/lan/LanLockstepTurnManager';

// Task upstream-take, zone G2: replay recording/playback order. A replay
// checkpoint for tick T is the hash after game.update() ran tick T, the same
// moment ReplayTurnManager verifies it; records name the player by its
// position in the player list (game.getPlayerNumber), which is what
// game.getPlayer(playerId) resolves on playback.

/** A player object with no `index` field, like the runtime Player. */
const makePlayer = (name: string) => ({ name });

/**
 * Minimal deterministic game: the state is a number every processed action
 * and every update folds into, so a replay that applies an action on the
 * wrong tick or for the wrong player ends up with a different hash.
 */
class FakeGame {
    currentTick = 0;
    status = GameStatus.Started;
    state = 1;
    log: string[] = [];
    readonly players: any[];
    readonly speed = { value: 6 };
    readonly desiredSpeed = { value: 6, onChange: { subscribe() {}, unsubscribe() {} } };

    constructor(names: string[]) {
        this.players = names.map(makePlayer);
    }
    update(): void {
        this.log.push(`update@${this.currentTick}`);
        this.state = (Math.imul(this.state, 31) + this.currentTick + 7) >>> 0;
        this.currentTick++;
    }
    getHash(): number {
        return this.state;
    }
    getPlayer(index: number): any {
        if (index >= this.players.length) {
            throw new RangeError(`Player #${index} out of bounds`);
        }
        return this.players[index];
    }
    getPlayerByName(name: string): any {
        const player = this.players.find((p) => p.name === name);
        if (!player) {
            throw new Error(`Player with name "${name}" not found`);
        }
        return player;
    }
    getPlayerNumber(player: any): number {
        const index = this.players.indexOf(player);
        if (index === -1) {
            throw new Error(`Player ${player.name} not found`);
        }
        return index;
    }
}

/** An order whose effect depends on the payload and on who issued it. */
class FakeOrder {
    player: any;
    payload = new Uint8Array([0]);
    constructor(private readonly game: FakeGame, public readonly actionType = ActionType.OrderUnits) {}
    serialize(): Uint8Array {
        return this.payload;
    }
    unserialize(data: Uint8Array): void {
        this.payload = data;
    }
    process(): void {
        const who = this.game.getPlayerNumber(this.player);
        this.game.log.push(`process@${this.game.currentTick}:${who}`);
        this.game.state = (Math.imul(this.game.state, 17) + (this.payload[0] ?? 0) * 101 + who * 13) >>> 0;
    }
}

const fakeFactory = (game: FakeGame) => ({
    create: (actionType: number) => new FakeOrder(game, actionType),
});

function soloRun(game: FakeGame, replay: Replay, inputByTick: Map<number, number[]>, turns: number): void {
    const recorder = new ReplayRecorder(game, replay);
    const queue = {
        dequeueAll: () => (inputByTick.get(game.currentTick) ?? []).map((b) => {
            const order = new FakeOrder(game);
            order.payload = new Uint8Array([b]);
            return order;
        }),
    };
    const mgr = new SoloPlayTurnManager(game, game.players[1], queue, undefined, recorder);
    mgr.init();
    for (let i = 0; i < turns; i++) {
        mgr.doGameTurn(0);
    }
}

let warnSpy: ReturnType<typeof spyOn> | undefined;
afterEach(() => {
    warnSpy?.mockRestore();
    warnSpy = undefined;
});

describe('ReplayRecorder records', () => {
    test('AC-5: playerId is game.getPlayerNumber(action.player)', () => {
        const game = new FakeGame(['neutral', 'alice', 'bob']);
        const replay = new Replay();
        const action = new FakeOrder(game);
        action.player = game.players[2];
        new ReplayRecorder(game, replay).recordActions(10, [action]);
        expect(replay.actionRecords.map((r) => r.playerId)).toEqual([2]);
    });

    test('AC-6: a non-NoAction action with an empty payload is kept', () => {
        const game = new FakeGame(['neutral', 'alice']);
        const replay = new Replay();
        const drop = new FakeOrder(game, ActionType.DropPlayer);
        drop.payload = new Uint8Array();
        drop.player = game.players[1];
        new ReplayRecorder(game, replay).recordActions(4, [drop]);
        expect(replay.actionRecords).toHaveLength(1);
        expect(replay.actionRecords[0]).toMatchObject({ tick: 4, playerId: 1, actionType: ActionType.DropPlayer });
    });

    test('AC-7: NoAction is not recorded', () => {
        const game = new FakeGame(['neutral', 'alice']);
        const replay = new Replay();
        const noop = new NoAction() as any;
        noop.player = game.players[1];
        new ReplayRecorder(game, replay).recordActions(4, [noop]);
        expect(replay.actionRecords).toHaveLength(0);
    });

    test('AC-12: chat and taunt events carry the sender player number', () => {
        const game = new FakeGame(['neutral', 'alice', 'bob']);
        const replay = new Replay();
        const recorder = new ReplayRecorder(game, replay);
        recorder.recordChatMessage(3, 'bob', 'hi');
        recorder.recordTaunt(5, 'alice', 4);
        expect(replay.eventRecords.map((e) => [e.type, e.playerId])).toEqual([
            [ReplayEventType.Chat, 2],
            [ReplayEventType.Taunt, 1],
        ]);
    });

    test('AC-12: an unknown sender falls back to the gameOpts.humanPlayers position', () => {
        const game = new FakeGame(['neutral']);
        const replay = new Replay();
        replay.gameOpts = { humanPlayers: [{ name: 'alice' }, { name: 'carol' }] };
        new ReplayRecorder(game, replay).recordChatMessage(3, 'carol', 'gg');
        expect(replay.eventRecords[0].playerId).toBe(1);
    });
});

describe('SoloPlayTurnManager recording', () => {
    test('AC-8: exactly one checkpoint per 300 ticks, the hash after that tick ran, also with no actions', () => {
        const game = new FakeGame(['neutral', 'alice']);
        const replay = new Replay();
        const hashAfter = new Map<number, number>();
        const update = game.update.bind(game);
        game.update = () => {
            const tick = game.currentTick;
            update();
            hashAfter.set(tick, game.getHash());
        };
        soloRun(game, replay, new Map(), 601);
        expect(replay.actionRecords).toHaveLength(0);
        expect(replay.hashCheckpoints).toEqual([
            { tick: 300, hash: hashAfter.get(300)! },
            { tick: 600, hash: hashAfter.get(600)! },
        ]);
    });

    test('AC-9: records carry the current player number', () => {
        const game = new FakeGame(['neutral', 'alice']);
        const replay = new Replay();
        soloRun(game, replay, new Map([[5, [9]]]), 10);
        expect(replay.actionRecords.map((r) => [r.tick, r.playerId])).toEqual([[5, 1]]);
    });
});

describe('SoloPlayTurnManager recording, player outside the list', () => {
    test('a player missing from the player list is recorded as 0 with a warning, and the turn still advances', () => {
        warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
        const game = new FakeGame(['neutral', 'alice']);
        const stranger = makePlayer('stranger');
        const replay = new Replay();
        const recorder = new ReplayRecorder(game, replay);
        const queue = {
            dequeueAll: () => (game.currentTick === 2 ? [new FakeOrder(game)] : []),
        };
        const mgr = new SoloPlayTurnManager(game, stranger, queue, undefined, recorder);
        mgr.init();
        for (let i = 0; i < 4; i++) {
            mgr.doGameTurn(0);
        }
        expect(replay.actionRecords.map((r) => [r.tick, r.playerId])).toEqual([[2, 0]]);
        expect(warnSpy.mock.calls.some((c: any[]) => String(c[0]).includes('[ReplayRecorder]'))).toBe(true);
        expect(game.currentTick).toBe(4);
    });
});

describe('ReplayTurnManager playback', () => {
    test('AC-10: chat and taunt events of tick T are dispatched before game.update() runs tick T', () => {
        const game = new FakeGame(['neutral', 'alice']);
        const replay = new Replay();
        replay.finishedTick = 10;
        replay.eventRecords = [
            { tick: 2, type: ReplayEventType.Chat, playerId: 1, payload: 'hi' },
            { tick: 2, type: ReplayEventType.Taunt, playerId: 1, payload: '3' },
        ];
        const mgr = new ReplayTurnManager(game, replay, fakeFactory(game));
        mgr.onReplayEvent.subscribe((event: any) => game.log.push(`event@${game.currentTick}:${event.constructor.name}`));
        mgr.init();
        for (let i = 0; i < 3; i++) {
            mgr.doGameTurn(0);
        }
        const at2 = game.log.slice(game.log.indexOf('update@1') + 1);
        expect(at2).toEqual(['event@2:ChatMessageReplayEvent', 'event@2:TauntReplayEvent', 'update@2']);
    });

    test('AC-11: a solo recording replays with no hash mismatch', () => {
        const recorded = new FakeGame(['neutral', 'alice']);
        const replay = new Replay();
        soloRun(recorded, replay, new Map([[0, [3]], [150, [5, 6]], [300, [7]], [599, [2]]]), 901);
        replay.finishedTick = recorded.currentTick;
        expect(replay.hashCheckpoints.map((c) => c.tick)).toEqual([300, 600, 900]);

        warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
        const play = (r: Replay) => {
            warnSpy!.mockClear();
            const played = new FakeGame(['neutral', 'alice']);
            const mgr = new ReplayTurnManager(played, r, fakeFactory(played));
            mgr.init();
            while (mgr.doGameTurn(0)) { /* run to the end */ }
            expect(played.currentTick).toBeGreaterThan(900);
            return warnSpy!.mock.calls.filter((args) => String(args[0]).includes('Desync')).length;
        };
        expect(play(replay)).toBe(0);

        // The verifier is live: the same replay with one record moved to the
        // wrong player desyncs at every checkpoint after it.
        const tampered = new Replay();
        tampered.finishedTick = replay.finishedTick;
        tampered.hashCheckpoints = replay.hashCheckpoints;
        tampered.actionRecords = replay.actionRecords.map((r) => (r.tick === 150 ? { ...r, playerId: 0 } : r));
        expect(play(tampered)).toBe(3);
    });

    test('AC-13: a throwing action is logged and the tick goes on', () => {
        const game = new FakeGame(['neutral', 'alice']);
        const replay = new Replay();
        replay.finishedTick = 10;
        replay.actionRecords = [{ tick: 0, playerId: 1, actionType: ActionType.OrderUnits, data: new Uint8Array([1]) }];
        const factory = { create: () => ({ unserialize() {}, process() { throw new Error('boom'); } }) };
        warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
        const mgr = new ReplayTurnManager(game, replay, factory);
        mgr.init();
        expect(mgr.doGameTurn(0)).toBe(true);
        expect(warnSpy).toHaveBeenCalled();
        expect(game.currentTick).toBe(1);
    });
});

describe('LanLockstepTurnManager recording', () => {
    test('AC-14: recordTick(T) runs after game.update() of tick T', () => {
        const game = new FakeGame(['neutral', 'alice', 'bob']);
        const calls: string[] = [];
        const recorder = {
            recordActions: (tick: number, actions: any[]) => calls.push(`actions@${tick}:${actions.length}@game${game.currentTick}`),
            recordTick: (tick: number) => calls.push(`tick@${tick}@game${game.currentTick}`),
        };
        const session: any = {
            onActionsReceived: { subscribe() {}, unsubscribe() {} },
            onLocalDropped: { subscribe() {}, unsubscribe() {} },
            getWaitState: () => undefined,
            submitLocalTurn: (tick: number) => `t${tick}`,
            tryConsumeTurn: (tick: number) => ({ tick, batches: [], dropPeerIds: tick === 1 ? ['p2'] : [] }),
            getHumanAssignment: () => ({ name: 'bob' }),
            dispose() {},
        };
        const queue = { dequeueWhile: () => [] };
        // One-tick turns with no delay: this test is about the order of the recording calls, not the schedule.
        const mgr = new LanLockstepTurnManager(game, game.players[1], queue, fakeFactory(game), session, { turnTicks: 1, inputDelayTicks: 0 }, undefined, undefined, recorder);
        mgr.init();
        mgr.doGameTurn(0);
        mgr.doGameTurn(0);
        expect(calls).toEqual(['tick@0@game1', 'actions@1:1@game1', 'tick@1@game2']);
    });
});
