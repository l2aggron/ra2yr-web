import { describe, expect, test } from 'bun:test';
import { GameStatus } from '@/game/Game';
import { ActionType } from '@/game/action/ActionType';
import { Parser } from '@/network/gameopt/Parser';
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
    const queue: any[] = [];
    let dequeues = 0;
    const inputActions = { dequeueAll: () => { dequeues++; return queue.splice(0, queue.length); } };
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
        [10, 30, 20],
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
        const afterInit = peer.submitted.length;
        for (let tick = 0; tick < 20; tick++) {
            if (tick === 7) {
                // Typed on a tick between boundaries: it waits in the queue for boundary tick 10.
                peer.queue.push(new LoopbackOrder(peer.game, 9));
            }
            expect(peer.mgr.doGameTurn(0)).toBe(true);
            expect(peer.game.currentTick).toBe(tick + 1);
        }
        expect(peer.consumed).toEqual([0, 5, 10, 15]);
        expect(submittedTicks(peer.submitted.slice(afterInit))).toEqual([15, 20, 25, 30]);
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
        [5, 0, []],
    ])('AC-5: turns of %d ticks, delay %d: the match opens with empty turns for boundary ticks %p', (turnTicks, inputDelayTicks, expected) => {
        const peer = singlePeer({ turnTicks, inputDelayTicks });
        peer.queue.push(new LoopbackOrder(peer.game, 1));
        peer.mgr.init();
        expect(submittedTicks(peer.submitted)).toEqual(expected);
        peer.submitted.forEach((turn) => expect(turn.records.map((record) => record.id)).toEqual([ActionType.NoAction]));
        // Nothing typed is spent on them, and nothing is consumed before the first doGameTurn.
        expect(peer.dequeues()).toBe(0);
        expect(peer.consumed).toEqual([]);
    });

    test('a schedule that is not whole turns is refused when the manager is built', () => {
        expect(() => singlePeer({ turnTicks: 5, inputDelayTicks: 12 })).toThrow('Invalid LAN turn schedule');
        expect(() => singlePeer({ turnTicks: 0, inputDelayTicks: 0 })).toThrow('Invalid LAN turn schedule');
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

    test('AC-6: with a turn of slack, a one-tick message delay never stalls either peer', () => {
        const { hub, peers } = makeLoopbackPeers(NAMES, SHIPPED, true);
        runLoopback(peers, hub, 200, scriptedInput(SCRIPT));
        peers.forEach((peer) => expect(peer.lagChanges).toEqual([]));
        // One turn message per peer per 5 ticks, plus the three opening turns.
        const turnsFromA = hub.sent.filter((m) => m.from === 'pa' && m.payload.type === 'lan-game-turn');
        expect(turnsFromA).toHaveLength(200 / 5 + 3);
    });

    test('AC-8: a defeated peer that stays connected keeps submitting, so nobody stalls on its turns', () => {
        const names = { pa: 'alice', pb: 'bob', pc: 'carol' };
        const { hub, peers } = makeLoopbackPeers(names, SHIPPED, true);
        // carol is defeated at tick 40 on every peer; with two players left the match is not
        // decided, so the game status stays Started and her manager runs on as an observer.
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
            expect(peer.lagChanges).toEqual([]);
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
            expect(peer.lagChanges).toEqual([]);
            expect(peer.game.hashByTick).toEqual(peers[0].game.hashByTick);
        });
        // The last boundary before the end is 100 itself; its turn ran tick 115, already sent.
        const lastTurn = Math.max(...hub.sent.filter((m) => m.payload.type === 'lan-game-turn').map((m) => m.payload.tick));
        expect(lastTurn).toBe(100 + SHIPPED.inputDelayTicks);
    });
});
