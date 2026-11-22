import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { GameStatus } from '@/game/Game';
import { ActionType } from '@/game/action/ActionType';
import { Replay } from '@/network/gamestate/Replay';
import { ReplayRecorder } from '@/network/gamestate/ReplayRecorder';
import { ReplayTurnManager } from '@/network/gamestate/ReplayTurnManager';
import { SoloPlayTurnManager } from '@/network/gamestate/SoloPlayTurnManager';

// Task upstream-take, zone G2, independent pass: AC-8 / AC-11 negative cases.
// The game double's hash folds in processed actions, their player AND the tick,
// so each fault below (wrong player, wrong tick, pre-update checkpoint) must
// show up as a playback desync.

class Game {
    currentTick = 0;
    status: GameStatus = GameStatus.Started;
    state = 1;
    advances = true;
    readonly players: any[];
    readonly speed = { value: 6 };
    readonly desiredSpeed = { value: 6, onChange: { subscribe() {}, unsubscribe() {} } };
    constructor() {
        this.players = [{ name: 'neutral' }, { name: 'alice' }];
    }
    update(): void {
        if (!this.advances) return;
        this.state = (Math.imul(this.state, 31) + this.currentTick + 7) >>> 0;
        this.currentTick++;
    }
    getHash(): number { return this.state; }
    getPlayer(i: number): any {
        if (i >= this.players.length) throw new RangeError('out of bounds');
        return this.players[i];
    }
    getPlayerByName(n: string): any { return this.players.find((p) => p.name === n); }
    getPlayerNumber(p: any): number {
        const i = this.players.indexOf(p);
        if (i < 0) throw new Error('not found');
        return i;
    }
}

class Order {
    player: any;
    payload = new Uint8Array([0]);
    constructor(private readonly game: Game, public readonly actionType = ActionType.OrderUnits) {}
    serialize() { return this.payload; }
    unserialize(d: Uint8Array) { this.payload = d; }
    process() {
        const who = this.game.getPlayerNumber(this.player);
        this.game.state = (Math.imul(this.game.state, 17) + this.payload[0] * 101 + who * 13 + this.game.currentTick) >>> 0;
    }
}
const factory = (g: Game) => ({ create: (t: number) => new Order(g, t) });

function solo(game: Game, replay: Replay, input: Map<number, number[]>, turns: number) {
    const queue = {
        dequeueAll: () => (input.get(game.currentTick) ?? []).map((b) => {
            const o = new Order(game);
            o.payload = new Uint8Array([b]);
            return o;
        }),
    };
    const mgr = new SoloPlayTurnManager(game, game.players[1], queue, undefined, new ReplayRecorder(game, replay));
    mgr.init();
    for (let i = 0; i < turns; i++) mgr.doGameTurn(0);
}

let warn: ReturnType<typeof spyOn>;
afterEach(() => warn?.mockRestore());

function desyncs(r: Replay): number {
    warn = spyOn(console, 'warn').mockImplementation(() => {});
    const g = new Game();
    const mgr = new ReplayTurnManager(g, r, factory(g));
    mgr.init();
    while (mgr.doGameTurn(0)) { /* to the end */ }
    expect(g.currentTick).toBeGreaterThan(r.finishedTick - 1);
    return warn.mock.calls.filter((a) => String(a[0]).includes('Desync')).length;
}

function recorded(): Replay {
    const g = new Game();
    const r = new Replay();
    solo(g, r, new Map([[0, [3]], [150, [5, 6]], [300, [7]], [450, [4]]]), 601);
    r.finishedTick = g.currentTick;
    return r;
}

describe('replay round trip, negative cases', () => {
    test('AC-11 baseline: clean replay has checkpoints 300 and 600 and no desync', () => {
        const r = recorded();
        expect(r.hashCheckpoints.map((c) => c.tick)).toEqual([300, 600]);
        expect(desyncs(r)).toBe(0);
    });

    test('AC-11: a wrong player on a record is detected', () => {
        const r = recorded();
        r.actionRecords = r.actionRecords.map((a) => (a.tick === 150 ? { ...a, playerId: 0 } : a));
        expect(desyncs(r)).toBe(2);
    });

    test('AC-11: an off-by-one action tick is detected', () => {
        const r = recorded();
        r.actionRecords = r.actionRecords.map((a) => (a.tick === 450 ? { ...a, tick: 449 } : a));
        expect(desyncs(r)).toBe(1);
    });

    test('AC-11: a checkpoint taken before update() (hash of the previous tick) is detected', () => {
        const r = recorded();
        const g = new Game();
        // Pre-update hash for tick 300 is the state at the start of that turn: rebuild it by re-recording.
        const pre = new Replay();
        const rec = new ReplayRecorder(g, pre);
        const q = { dequeueAll: () => (new Map([[0, [3]], [150, [5, 6]]]).get(g.currentTick) ?? []).map((b) => { const o = new Order(g); o.payload = new Uint8Array([b]); return o; }) };
        const mgr = new SoloPlayTurnManager(g, g.players[1], q, undefined, undefined);
        mgr.init();
        for (let i = 0; i < 300; i++) mgr.doGameTurn(0);
        rec.recordTick(300); // hash with currentTick 300 not yet updated
        const wrong = pre.hashCheckpoints[0];
        expect(wrong.hash).not.toBe(r.hashCheckpoints[0].hash);
        r.hashCheckpoints = [wrong, r.hashCheckpoints[1]];
        expect(desyncs(r)).toBeGreaterThanOrEqual(1);
    });
});

describe('checkpoint rules', () => {
    test('AC-8: a tick that carries an action also gets its checkpoint, once', () => {
        const g = new Game();
        const r = new Replay();
        const post = new Map<number, number>();
        const upd = g.update.bind(g);
        g.update = () => { const t = g.currentTick; upd(); post.set(t, g.getHash()); };
        solo(g, r, new Map([[300, [9]]]), 301);
        expect(r.hashCheckpoints).toEqual([{ tick: 300, hash: post.get(300)! }]);
    });

    test('AC-8: recording the same tick twice keeps exactly one checkpoint', () => {
        const g = new Game();
        const r = new Replay();
        const rec = new ReplayRecorder(g, r);
        rec.recordTick(300);
        rec.recordTick(300);
        rec.recordTick(299);
        rec.recordTick(0);
        expect(r.hashCheckpoints.map((c) => c.tick)).toEqual([300]);
    });

    test('NotStarted game (update does not advance) yields no checkpoint in solo play', () => {
        const g = new Game();
        g.status = GameStatus.NotStarted;
        g.advances = false;
        // 301, not 300: upstream's recordTick(currentTick - 1) would then file
        // a checkpoint for tick 300 that never ran, so this test pins deviation (a).
        g.currentTick = 301;
        const r = new Replay();
        solo(g, r, new Map(), 5);
        expect(r.hashCheckpoints).toHaveLength(0);
    });
});
