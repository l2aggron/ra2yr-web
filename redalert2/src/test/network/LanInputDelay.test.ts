import { describe, expect, test } from 'bun:test';
import { GameStatus } from '@/game/Game';
import { ActionQueue } from '@/game/action/ActionQueue';
import { ActionType } from '@/game/action/ActionType';
import { Parser } from '@/network/gameopt/Parser';
import { Serializer } from '@/network/gameopt/Serializer';
import { LanLockstepTurnManager } from '@/network/lan/LanLockstepTurnManager';
import type { LanTurnSchedule } from '@/network/lan/LanTurnSchedule';
import { LoopbackGame, LoopbackOrder, LoopbackPeer, loopbackActionFactory, makeLoopbackPeers, runLoopback } from '@/test/support/lanLoopback';

// Task input-delay (yr-port 8.3b): turns of `turnTicks` ticks, and the actions
// a peer dequeues on boundary tick T run on tick T + inputDelayTicks on every
// peer (retail protocol 2: c:485443-485446, c:486851-486855 of the 1.001
// decompile). Plan and criteria: kflow/tasks/ACTIVE/input-delay/input-delay.md.

const SHIPPED: LanTurnSchedule = { turnTicks: 5, inputDelayTicks: 15 };

/** A match session that records what the manager submits and consumes, and resolves every turn at once. */
function recordingSession(failConsumeOnce: number[] = []) {
    const parser = new Parser();
    const submitted: Array<{ tick: number; records: Array<{ id: number; params: Uint8Array }> }> = [];
    const consumed: number[] = [];
    const failing = new Set(failConsumeOnce);
    const session: any = {
        onActionsReceived: { subscribe() {}, unsubscribe() {} },
        onLocalDropped: { subscribe() {}, unsubscribe() {} },
        getWaitState: () => undefined,
        submitLocalTurn: (tick: number, actionData: Uint8Array) => {
            submitted.push({ tick, records: parser.parsePlayerActions(actionData) });
            return `t${tick}`;
        },
        tryConsumeTurn: (tick: number) => {
            consumed.push(tick);
            if (failing.delete(tick)) {
                return undefined;
            }
            return { tick, controlPeerId: 'pa', batches: [], dropPeerIds: [] };
        },
        getHumanAssignment: () => undefined,
        dispose() {},
    };
    return { session, submitted, consumed };
}

function singlePeer(schedule: LanTurnSchedule, failConsumeOnce: number[] = []) {
    const game = new LoopbackGame(['alice']);
    const queue = new ActionQueue();
    let dequeues = 0;
    const inputActions = {
        dequeueAll: () => { dequeues++; return queue.dequeueAll(); },
        dequeueWhile: (take: any) => { dequeues++; return (queue as any).dequeueWhile(take); },
    };
    const recording = recordingSession(failConsumeOnce);
    const mgr = new LanLockstepTurnManager(game, game.getPlayerByName('alice'), inputActions, loopbackActionFactory(game), recording.session, schedule);
    return { game, queue, mgr, ...recording, dequeues: () => dequeues };
}

const submittedTicks = (submitted: Array<{ tick: number }>) => submitted.map((turn) => turn.tick);
const orderValues = (turn: { records: Array<{ id: number; params: Uint8Array }> }) =>
    turn.records.filter((record) => record.id === ActionType.OrderUnits).map((record) => record.params[0]);
const firstBoundaryAtOrAfter = (tick: number, turnTicks: number) => turnTicks * Math.ceil(tick / turnTicks);

describe('input delay: the turn schedule of one peer', () => {
    test.each([
        [5, 15, 5],
        [5, 30, 10],
        [5, 250, 20],
    ])('AC-3: turns of %d ticks, delay %d: an action dequeued on boundary tick %d is submitted as the turn of T + k', (turnTicks, inputDelayTicks, boundary) => {
        const peer = singlePeer({ turnTicks, inputDelayTicks });
        peer.mgr.init();
        while (peer.game.currentTick < boundary) {
            expect(peer.mgr.doGameTurn(0)).toBe(true);
        }
        peer.queue.push(new LoopbackOrder(peer.game, 7));
        peer.mgr.doGameTurn(0);

        const last = peer.submitted[peer.submitted.length - 1];
        expect(last.tick).toBe(boundary + inputDelayTicks);
        expect(orderValues(last)).toEqual([7]);
        // No other turn carries the order.
        expect(peer.submitted.filter((turn) => orderValues(turn).length).map((turn) => turn.tick)).toEqual([boundary + inputDelayTicks]);
    });

    test('AC-4: between boundary ticks the manager updates the game and neither submits nor consumes a turn', () => {
        const peer = singlePeer(SHIPPED);
        peer.mgr.init();
        for (let tick = 0; tick < 20; tick++) {
            if (tick === 7) {
                // Typed on a tick between boundaries: it waits in the queue for boundary tick 10.
                peer.queue.push(new LoopbackOrder(peer.game, 9));
            }
            expect(peer.mgr.doGameTurn(0)).toBe(true);
            expect(peer.game.currentTick).toBe(tick + 1);
        }
        expect(peer.consumed).toEqual([0, 5, 10, 15]);
        // The opening turns 0, 5 and 10 go out with the first boundary tick, then one turn per boundary.
        expect(submittedTicks(peer.submitted)).toEqual([0, 5, 10, 15, 20, 25, 30]);
        expect(peer.dequeues()).toBe(4);
        expect(peer.submitted.find((turn) => turn.tick === 25)!.records.map((r) => r.params[0])).toEqual([9]);
        expect(peer.game.log.filter((entry) => entry.startsWith('update@'))).toHaveLength(20);
    });

    test('AC-4: a peer that waits on a boundary tick submits that tick\'s turn once and runs no update', () => {
        const peer = singlePeer(SHIPPED, [10]);
        peer.mgr.init();
        for (let tick = 0; tick < 10; tick++) {
            peer.mgr.doGameTurn(0);
        }
        peer.queue.push(new LoopbackOrder(peer.game, 3));
        expect(peer.mgr.doGameTurn(0)).toBe(false);
        expect(peer.game.currentTick).toBe(10);
        expect(peer.mgr.doGameTurn(0)).toBe(true);
        expect(peer.game.currentTick).toBe(11);
        expect(submittedTicks(peer.submitted).filter((tick) => tick === 25)).toHaveLength(1);
        expect(orderValues(peer.submitted.find((turn) => turn.tick === 25)!)).toEqual([3]);
        expect(peer.consumed.filter((tick) => tick === 10)).toHaveLength(2);
    });

    test.each([
        [5, 15, [0, 5, 10]],
        [5, 30, [0, 5, 10, 15, 20, 25]],
        [1, 0, []],
    ])('AC-5: turns of %d ticks, delay %d: the first doGameTurn at tick 0 opens the match with empty turns for boundary ticks %p', (turnTicks, inputDelayTicks, expected) => {
        const peer = singlePeer({ turnTicks, inputDelayTicks });
        peer.queue.push(new LoopbackOrder(peer.game, 1));
        peer.mgr.init();
        // init() runs before the load barrier: it sends nothing (review round 1, finding 6).
        expect(peer.submitted).toEqual([]);
        peer.mgr.doGameTurn(0);
        // The opening turns go out first, then the turn of tick k with what was typed.
        expect(submittedTicks(peer.submitted)).toEqual([...expected, inputDelayTicks]);
        peer.submitted.slice(0, expected.length).forEach((turn) => expect(turn.records.map((record) => record.id)).toEqual([ActionType.NoAction]));
        expect(orderValues(peer.submitted[expected.length])).toEqual([1]);
        expect(peer.dequeues()).toBe(1);
        expect(peer.consumed).toEqual([0]);
        // The next boundary does not send them again.
        while (peer.game.currentTick <= turnTicks) {
            peer.mgr.doGameTurn(0);
        }
        expect(submittedTicks(peer.submitted)).toEqual([...expected, inputDelayTicks, inputDelayTicks + turnTicks]);
    });

    test('a schedule that is not whole turns is refused when the manager is built', () => {
        expect(() => singlePeer({ turnTicks: 5, inputDelayTicks: 12 })).toThrow('Invalid LAN turn schedule');
        expect(() => singlePeer({ turnTicks: 0, inputDelayTicks: 0 })).toThrow('Invalid LAN turn schedule');
        expect(() => singlePeer({ turnTicks: 10, inputDelayTicks: 30 })).toThrow('Invalid LAN turn schedule');
    });
});

/** Pushes each scripted order once, on the first doGameTurn call of its tick. */
function scriptedInput(script: Record<string, Array<[tick: number, value: number]>>) {
    const pushed = new Set<string>();
    return (peer: LoopbackPeer) => {
        const tick = peer.game.currentTick;
        for (const [at, value] of script[peer.peerId] ?? []) {
            const key = `${peer.peerId}:${at}:${value}`;
            if (at === tick && !pushed.has(key)) {
                pushed.add(key);
                peer.queue.push(new LoopbackOrder(peer.game, value));
            }
        }
    };
}

/**
 * The opening turns go out on the first doGameTurn, after the load barrier, so tick 0 waits one
 * link delay for the other peers' opening turns; nothing waits after it.
 */
const OPENING_WAIT = [{ tick: 0, lag: true }, { tick: 0, lag: false }];

describe('input delay: peers over a loopback link', () => {
    const SCRIPT: Record<string, Array<[number, number]>> = {
        pa: [[0, 11], [3, 12], [7, 13], [12, 14], [31, 15], [50, 16], [77, 17], [140, 18]],
        pb: [[2, 21], [5, 22], [40, 23], [41, 24], [99, 25], [161, 26]],
    };
    const NAMES = { pa: 'alice', pb: 'bob' };

    test('AC-6: two peers hash equal on every tick, and an action dequeued on boundary T runs before update() of T + k on both', () => {
        const { hub, peers } = makeLoopbackPeers(NAMES, SHIPPED, true);
        const ticks = 200;
        runLoopback(peers, hub, ticks, scriptedInput(SCRIPT));

        peers.forEach((peer) => {
            expect(peer.game.currentTick).toBe(ticks);
            expect(peer.desyncs).toEqual([]);
        });
        const [a, b] = peers.map((peer) => peer.game);
        expect(a.hashByTick).toHaveLength(ticks);
        expect(b.hashByTick).toEqual(a.hashByTick);
        expect(b.log).toEqual(a.log);

        for (const [peerId, orders] of Object.entries(SCRIPT)) {
            const name = NAMES[peerId as keyof typeof NAMES];
            for (const [typedAt, value] of orders) {
                const runsAt = firstBoundaryAtOrAfter(typedAt, SHIPPED.turnTicks) + SHIPPED.inputDelayTicks;
                for (const game of [a, b]) {
                    const at = game.log.indexOf(`order ${name}:${value}@${runsAt}`);
                    expect(at).toBeGreaterThan(game.log.indexOf(`update@${runsAt - 1}`));
                    expect(at).toBeLessThan(game.log.indexOf(`update@${runsAt}`));
                }
            }
        }
        expect(a.log.filter((entry) => entry.startsWith('order '))).toHaveLength(SCRIPT.pa.length + SCRIPT.pb.length);
    });

    test('AC-6: with a turn of slack, a one-tick message delay stalls neither peer past the opening', () => {
        const { hub, peers } = makeLoopbackPeers(NAMES, SHIPPED, true);
        runLoopback(peers, hub, 200, scriptedInput(SCRIPT));
        peers.forEach((peer) => expect(peer.lagChanges).toEqual(OPENING_WAIT));
        // One turn message per peer per 5 ticks, plus the three opening turns.
        const turnsFromA = hub.sent.filter((m) => m.from === 'pa' && m.payload.type === 'lan-game-turn');
        expect(turnsFromA).toHaveLength(200 / 5 + 3);
    });

    test('AC-8: a defeated peer that stays connected keeps submitting, so nobody stalls on its turns', () => {
        const names = { pa: 'alice', pb: 'bob', pc: 'carol' };
        const { hub, peers } = makeLoopbackPeers(names, SHIPPED, true);
        // carol is defeated at tick 40 on every peer; with two players left the match is not
        // decided, so the game status stays Started and her manager runs on as an observer.
        // Limit of this test: the stand-in game reads no `defeated` flag, so the flag itself
        // changes nothing here. What it pins is the manager's only gate: the manager stops its
        // turns on `GameStatus.Ended` alone, never on a player's defeat, and `Game` sets that
        // status in the update of one tick, the same tick on every peer (K-2 of
        // kflow/wiki/input-delay-research.md); the next test drives that end.
        const defeat = (peer: LoopbackPeer) => {
            if (peer.game.currentTick === 40) {
                peer.game.getPlayerByName('carol').defeated = true;
            }
        };
        const script = scriptedInput({ pa: [[60, 1], [90, 2]], pb: [[75, 3]], pc: [[10, 4]] });
        runLoopback(peers, hub, 300, (peer) => { defeat(peer); script(peer); });

        peers.forEach((peer) => {
            expect(peer.game.currentTick).toBe(300);
            expect(peer.game.status).toBe(GameStatus.Started);
            expect(peer.lagChanges).toEqual(OPENING_WAIT);
            expect(peer.game.hashByTick).toEqual(peers[0].game.hashByTick);
        });
        const lastTurnFromC = Math.max(...hub.sent.filter((m) => m.from === 'pc' && m.payload.type === 'lan-game-turn').map((m) => m.payload.tick));
        expect(lastTurnFromC).toBe(295 + SHIPPED.inputDelayTicks);
    });

    test('AC-8: when the match ends, every peer stops its turns on the same tick and none waits for another', () => {
        const { hub, peers } = makeLoopbackPeers(NAMES, SHIPPED, true);
        peers.forEach((peer) => { peer.game.endAtTick = 100; });
        runLoopback(peers, hub, 200, scriptedInput(SCRIPT));

        peers.forEach((peer) => {
            expect(peer.game.currentTick).toBe(200);
            expect(peer.game.status).toBe(GameStatus.Ended);
            expect(peer.lagChanges).toEqual(OPENING_WAIT);
            expect(peer.game.hashByTick).toEqual(peers[0].game.hashByTick);
        });
        // The last boundary before the end is 100 itself; its turn ran tick 115, already sent.
        const lastTurn = Math.max(...hub.sent.filter((m) => m.payload.type === 'lan-game-turn').map((m) => m.payload.tick));
        expect(lastTurn).toBe(100 + SHIPPED.inputDelayTicks);
    });
});

/** An order whose payload is `size` bytes, to fill a turn up to the serializer's limit. */
class BulkyOrder {
    readonly actionType = ActionType.OrderUnits;
    player: any;
    constructor(private readonly size: number) {}
    serialize(): Uint8Array {
        return new Uint8Array(this.size);
    }
}

describe('input delay: a turn stays inside the wire format (review round 1, finding 3)', () => {
    test('300 queued actions go out as 255 on one boundary and 45 on the next, and run in order on both peers', () => {
        const { hub, peers } = makeLoopbackPeers({ pa: 'alice', pb: 'bob' }, SHIPPED, true);
        const [a, b] = peers;
        runLoopback(peers, hub, 5);
        for (let i = 0; i < 300; i++) {
            a.queue.push(new LoopbackOrder(a.game, i % 256) as any);
        }
        runLoopback(peers, hub, 60);

        const turnsFromA = hub.sent.filter((m) => m.from === 'pa' && m.payload.type === 'lan-game-turn');
        const parser = new Parser();
        const countOf = (tick: number) => {
            const turn = turnsFromA.find((m) => m.payload.tick === tick)!;
            return parser.parsePlayerActions(Uint8Array.from(atob(turn.payload.actionData), (c) => c.charCodeAt(0))).length;
        };
        expect(countOf(5 + SHIPPED.inputDelayTicks)).toBe(255);
        expect(countOf(10 + SHIPPED.inputDelayTicks)).toBe(45);
        const expected = Array.from({ length: 300 }, (_, i) => i % 256);
        for (const game of [a.game, b.game]) {
            const orders = game.log.filter((entry) => entry.startsWith('order alice:'));
            expect(orders.map((entry) => Number(entry.split(':')[1].split('@')[0]))).toEqual(expected);
        }
        expect(b.game.hashByTick).toEqual(a.game.hashByTick);
        peers.forEach((peer) => expect(peer.desyncs).toEqual([]));
    });

    test('actions that would pass MAX_ACTION_PAYLOAD_SIZE wait for the next boundary, in order', () => {
        const peer = singlePeer(SHIPPED);
        peer.mgr.init();
        // 3 + 30000 bytes each: two fit under 65536 with the count byte, the third does not.
        peer.queue.push(new BulkyOrder(30000), new BulkyOrder(30000), new BulkyOrder(30001));
        peer.mgr.doGameTurn(0);
        const sizes = (tick: number) => peer.submitted.find((turn) => turn.tick === tick)!.records.map((r) => r.params.byteLength);
        expect(sizes(15)).toEqual([30000, 30000]);
        for (let tick = 1; tick <= 5; tick++) {
            peer.mgr.doGameTurn(0);
        }
        expect(sizes(20)).toEqual([30001]);
    });

    test('serializePlayerActions refuses more than 255 actions instead of wrapping the count', () => {
        const serializer = new Serializer();
        const actions = (n: number) => Array.from({ length: n }, () => ({ id: ActionType.NoAction, params: new Uint8Array() }));
        expect(new Parser().parsePlayerActions(serializer.serializePlayerActions(actions(255)))).toHaveLength(255);
        expect(() => serializer.serializePlayerActions(actions(256))).toThrow(RangeError);
    });
});

describe('input delay: the quit path (review round 1, finding 2)', () => {
    test('the wait resolves only after this peer executed the turn that holds its last action, and its own turn k ticks later', async () => {
        const { hub, peers } = makeLoopbackPeers({ pa: 'alice', pb: 'bob' }, SHIPPED, true);
        const [a] = peers;
        runLoopback(peers, hub, 7);
        let executed: boolean | undefined;
        a.mgr.waitForNextLocalTurnExecuted(5000).then((value) => { executed = value; });
        a.queue.push(new LoopbackOrder(a.game, 99) as any);
        // Dequeued on boundary 10, the order runs on tick 25; the wait ends with the turn of 25 + k.
        runLoopback(peers, hub, 26);
        await Promise.resolve();
        expect(a.game.log).toContain('order alice:99@25');
        expect(executed).toBeUndefined();
        runLoopback(peers, hub, 25 + SHIPPED.inputDelayTicks);
        await Promise.resolve();
        expect(executed).toBeUndefined();
        runLoopback(peers, hub, 26 + SHIPPED.inputDelayTicks);
        await Promise.resolve();
        expect(executed).toBe(true);
    });

    test('review 2, finding 1: the other peer runs the resign at R and drops nobody before it, though it is a boundary behind', async () => {
        const { hub, peers } = makeLoopbackPeers({ pa: 'alice', pb: 'bob' }, SHIPPED, true);
        const [a, b] = peers;
        runLoopback(peers, hub, 20);
        // A runs one boundary ahead of B: A at 25, B at 20.
        runLoopback([a], hub, 25);
        expect([a.game.currentTick, b.game.currentTick]).toEqual([25, 20]);

        // The quit path: the resign is pushed, then the wait starts (GameScreen order).
        a.queue.push(new LoopbackOrder(a.game, 200) as any);
        let executed: boolean | undefined;
        a.mgr.waitForNextLocalTurnExecuted(5000).then((value) => { executed = value; });
        // Dequeued on A's boundary 25, the resign runs on tick R = 40.
        const R = 25 + SHIPPED.inputDelayTicks;
        for (let round = 0; round < 200 && executed === undefined; round++) {
            a.mgr.doGameTurn(0);
            await Promise.resolve();
            if (executed !== undefined) {
                break;
            }
            b.mgr.doGameTurn(0);
            hub.flush();
            await Promise.resolve();
        }
        expect(executed).toBe(true);
        expect(a.game.log).toContain(`order alice:200@${R}`);
        // A leaves the moment its wait resolves; B runs on alone.
        hub.disconnect('pa');
        runLoopback([b], hub, 120);

        expect(b.game.currentTick).toBe(120);
        expect(b.game.log).toContain(`order alice:200@${R}`);
        const dropAt = b.game.log.find((entry) => entry.startsWith('drop alice@'));
        expect(dropAt).toBeDefined();
        // B alone decides the drop tick, one turn above the last turn of A it holds, so the
        // resign ran first (AC-14 of task peer-timeout: the survivor of two continues).
        expect(Number(dropAt!.split('@')[1])).toBeGreaterThan(R);
    });

    test('review 2, finding 2: a resign behind 300 queued actions ends the wait only after the turn that carries it', async () => {
        const { hub, peers } = makeLoopbackPeers({ pa: 'alice', pb: 'bob' }, SHIPPED, true);
        const [a] = peers;
        runLoopback(peers, hub, 5);
        for (let i = 0; i < 300; i++) {
            a.queue.push(new LoopbackOrder(a.game, i % 200) as any);
        }
        a.queue.push(new LoopbackOrder(a.game, 250) as any);
        let executed: boolean | undefined;
        a.mgr.waitForNextLocalTurnExecuted(5000).then((value) => { executed = value; });
        // 255 go on boundary 5 (tick 20), the other 45 and the resign on boundary 10 (tick 25).
        const R = 10 + SHIPPED.inputDelayTicks;
        for (let tick = 6; tick <= R + SHIPPED.inputDelayTicks + 1; tick++) {
            runLoopback(peers, hub, tick);
            await Promise.resolve();
            // A latch on the turn of 20 would end the wait at 20 + k = 35, before R + k.
            if (a.game.currentTick <= R + SHIPPED.inputDelayTicks) {
                expect(executed).toBeUndefined();
            }
        }
        expect(executed).toBe(true);
        expect(a.game.log).toContain(`order alice:250@${R}`);
    });

    test('with no delay (k = 0) the wait resolves on the turn that runs the resign', async () => {
        const { hub, peers } = makeLoopbackPeers({ pa: 'alice', pb: 'bob' }, { turnTicks: 1, inputDelayTicks: 0 }, true);
        const [a] = peers;
        runLoopback(peers, hub, 10);
        a.queue.push(new LoopbackOrder(a.game, 99) as any);
        let executed: boolean | undefined;
        a.mgr.waitForNextLocalTurnExecuted(5000).then((value) => { executed = value; });
        // Dequeued on tick 10, the order runs on tick 10 itself; the wait ends with that turn.
        runLoopback(peers, hub, 10);
        await Promise.resolve();
        expect(executed).toBeUndefined();
        runLoopback(peers, hub, 11);
        await Promise.resolve();
        expect(a.game.log).toContain('order alice:99@10');
        expect(executed).toBe(true);
    });

    test('a stalled match ends the wait at its bound, and the bound is logged', async () => {
        const game = new LoopbackGame(['alice']);
        const warnings: string[] = [];
        const session: any = {
            onActionsReceived: { subscribe() {}, unsubscribe() {} },
            onLocalDropped: { subscribe() {}, unsubscribe() {} },
            getWaitState: () => undefined,
            submitLocalTurn: (tick: number) => `t${tick}`,
            tryConsumeTurn: () => undefined,
            getHumanAssignment: () => undefined,
            dispose() {},
        };
        const mgr = new LanLockstepTurnManager(game, game.players[1], new ActionQueue(), loopbackActionFactory(game), session, SHIPPED, undefined, { warn: (m: string) => warnings.push(m) });
        mgr.init();
        const wait = mgr.waitForNextLocalTurnExecuted(20);
        mgr.doGameTurn(0);
        expect(await wait).toBe(false);
        expect(warnings.some((m) => m.includes('not executed'))).toBe(true);
    });
});

describe('a match of three peers (delay-3plus)', () => {
    test('AC-2: three peers on (5, 15) hold equal hashes and run every order on the same tick', () => {
        const { hub, peers } = makeLoopbackPeers({ pa: 'alice', pb: 'bob', pc: 'carol' }, SHIPPED, true);
        runLoopback(peers, hub, 200, scriptedInput({ pa: [[3, 1], [70, 2]], pb: [[20, 3], [91, 4]], pc: [[15, 5], [122, 6]] }));
        for (const { game, desyncs } of peers) {
            expect(desyncs).toEqual([]);
            expect(game.hashByTick).toHaveLength(200);
            expect(game.hashByTick).toEqual(peers[0].game.hashByTick);
            expect(game.log).toEqual(peers[0].game.log);
        }
        expect(peers[0].game.log.filter((entry) => entry.startsWith('order '))).toEqual([
            'order alice:1@20', 'order carol:5@30', 'order bob:3@35', 'order alice:2@85', 'order bob:4@110', 'order carol:6@140',
        ]);
    });

    test.each([{ turnTicks: 1, inputDelayTicks: 0 }, SHIPPED])('AC-3: a peer that drops out on %j is dropped on the same tick by both others, in sync', (schedule) => {
        const names = { pa: 'alice', pb: 'bob', pc: 'carol' };
        const { hub, peers } = makeLoopbackPeers(names, schedule, true);
        const script = scriptedInput({ pa: [[10, 1], [70, 2]], pb: [[20, 3], [90, 4]], pc: [[15, 5]] });
        runLoopback(peers, hub, 50, script);
        hub.disconnect('pc');
        const [a, b] = peers;
        runLoopback([a, b], hub, 150, script);

        for (const peer of [a, b]) {
            expect(peer.game.currentTick).toBe(150);
            expect(peer.desyncs).toEqual([]);
            expect(peer.session.getSnapshot().activePeerIds).toEqual(['pa', 'pb']);
        }
        const drops = (game: LoopbackGame) => game.log.filter((entry) => entry.startsWith('drop '));
        expect(drops(a.game)).toHaveLength(1);
        expect(drops(b.game)).toEqual(drops(a.game));
        expect(b.game.log).toEqual(a.game.log);
        expect(b.game.hashByTick).toEqual(a.game.hashByTick);
    });
});
