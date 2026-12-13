import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import type { LanTurnSchedule } from '@/network/lan/LanTurnSchedule';
import { LoopbackGame, LoopbackHub, LoopbackOrder, LoopbackPeer, makeLoopbackPeers, runLoopback } from '@/test/support/lanLoopback';

// Task peer-timeout (yr-port 8.3f): the lag dialog, the drop of a silent peer after a timeout,
// and a drop applied from a tick every survivor agreed on (K-1 of
// kflow/wiki/input-delay-research.md; retail REMOVEPLAYER as an event on an agreed frame).
// Plan and criteria: kflow/tasks/ACTIVE/peer-timeout/peer-timeout.md, AC-1..AC-17.

const SHIPPED: LanTurnSchedule = { turnTicks: 5, inputDelayTicks: 15 };
const NAMES2 = { pa: 'alice', pb: 'bob' };
const NAMES3 = { pa: 'alice', pb: 'bob', pc: 'carol' };
const NAMES4 = { pa: 'alice', pb: 'bob', pc: 'carol', pd: 'dave' };
const LAG_DIALOG_MILLIS = 8000;
const PEER_TIMEOUT_MILLIS = 60000;

function manualClock(start = 1000) {
    const clock = { t: start, now: () => clock.t };
    return clock;
}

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

const drops = (game: LoopbackGame) => game.log.filter((entry) => entry.startsWith('drop '));
const sentOfType = (hub: LoopbackHub, from: string, type: string) =>
    hub.sent.filter((message) => message.from === from && message.payload?.type === type).map((message) => message.payload);
const peerById = (peers: LoopbackPeer[], peerId: string) => peers.find((peer) => peer.peerId === peerId)!;

function recordLagDialog(peer: LoopbackPeer) {
    const events: Array<{ open: boolean; missing?: string[]; waited?: number }> = [];
    (peer.mgr as any).onLagDialog.subscribe((event: any) => {
        events.push({ open: event.open, missing: event.waitState?.missingPeerIds, waited: event.waitState?.waitedMillis });
    });
    return events;
}

function recordLocalDropped(peer: LoopbackPeer) {
    const events: unknown[] = [];
    (peer.mgr as any).onLocalDropped.subscribe((event: unknown) => events.push(event));
    return events;
}

/**
 * K-1: `dropped` gets its last turns out to one survivor only. Everybody runs to tick 50,
 * then the pair (`dropped`, `behind`) stops delivering. `dropped` runs on to 65 and stalls,
 * having sent its turns up to 80 to `ahead` alone; `ahead` consumes them up to 80; `behind`
 * holds `dropped`'s turns only up to 60 and stalls at 65. Then `dropped`'s links close.
 * `dropped` gives an order on each boundary 50..65, so its last orders run on 65..80.
 */
function k1Scene(dropped: string, behind: string) {
    const { hub, peers } = makeLoopbackPeers(NAMES3, SHIPPED, true, { now: () => 0 });
    const script = scriptedInput({
        pa: [[10, 1], [70, 2]],
        pb: [[20, 3], [90, 4]],
        pc: [[15, 5]],
        [dropped]: [[50, 7], [55, 8], [60, 9], [65, 10]],
    });
    runLoopback(peers, hub, 50, script);
    hub.cutLink(dropped, behind);
    runLoopback(peers, hub, 85, script);
    const ahead = peers.find((peer) => peer.peerId !== dropped && peer.peerId !== behind)!;
    const stalled = { ahead: ahead.game.currentTick, behind: peerById(peers, behind).game.currentTick, dropped: peerById(peers, dropped).game.currentTick };
    hub.disconnect(dropped);
    const survivors = peers.filter((peer) => peer.peerId !== dropped);
    runLoopback(survivors, hub, 150, script);
    return { hub, peers, survivors, ahead, stalled, droppedName: (NAMES3 as Record<string, string>)[dropped] };
}

describe('peer timeout: a drop on an agreed tick (K-1)', () => {
    test('K-1: survivors stay in sync when the last turns reached only one of them', () => {
        const { survivors, stalled, droppedName } = k1Scene('pc', 'pb');
        // The scene is the K-1 one: one survivor consumed turns the other never received.
        expect(stalled).toEqual({ ahead: 85, behind: 65, dropped: 65 });
        const [a, b] = survivors;
        for (const peer of survivors) {
            expect(peer.game.currentTick).toBe(150);
            expect(peer.desyncs).toEqual([]);
            expect(peer.session.getSnapshot().activePeerIds).toEqual(['pa', 'pb']);
        }
        // AC-8: equal hashes on every tick.
        expect(b.game.hashByTick).toEqual(a.game.hashByTick);
        expect(b.game.log).toEqual(a.game.log);
        // The dropped peer's last orders, which only A had received, ran on both.
        for (const [value, tick] of [[7, 65], [8, 70], [9, 75], [10, 80]]) {
            expect(a.game.log).toContain(`order ${droppedName}:${value}@${tick}`);
            expect(b.game.log).toContain(`order ${droppedName}:${value}@${tick}`);
        }
        // AC-9: DropPlayer on the same tick on both, after the last turn A consumed.
        expect(drops(a.game)).toEqual([`drop ${droppedName}@85`]);
        expect(drops(b.game)).toEqual(drops(a.game));
    });

    test('the decision tick is the highest reported tick plus one turn', () => {
        const { hub } = k1Scene('pc', 'pb');
        const reports = [...sentOfType(hub, 'pa', 'lan-game-drop-report'), ...sentOfType(hub, 'pb', 'lan-game-drop-report')]
            .filter((report) => report.dropPeerId === 'pc');
        expect(reports.map((report) => [report.fromPeerId, report.lastTick])).toEqual([['pa', 80], ['pb', 60]]);
        // A (slot 0, suspected by nobody) decides; B never decides, it only forwards A's decision once.
        const decisions = sentOfType(hub, 'pa', 'lan-game-drop');
        expect(decisions.map((decision) => [decision.dropPeerId, decision.fromTick])).toEqual([['pc', 85]]);
        expect(sentOfType(hub, 'pb', 'lan-game-drop').map((decision) => [decision.dropPeerId, decision.fromTick])).toEqual([['pc', 85]]);
        // It relays the dropped peer's turns above the lowest report, up to the highest.
        expect(decisions[0].batches.map((batch: any) => batch.tick)).toEqual([65, 70, 75, 80]);
    });

    test('the authority drops; the next slot decides', () => {
        const { hub, survivors, stalled, droppedName } = k1Scene('pa', 'pc');
        expect(stalled).toEqual({ ahead: 85, behind: 65, dropped: 65 });
        const [b, c] = survivors;
        for (const peer of survivors) {
            expect(peer.game.currentTick).toBe(150);
            expect(peer.desyncs).toEqual([]);
            expect(peer.session.getSnapshot().activePeerIds).toEqual(['pb', 'pc']);
        }
        expect(c.game.hashByTick).toEqual(b.game.hashByTick);
        expect(drops(b.game)).toEqual([`drop ${droppedName}@85`]);
        expect(drops(c.game)).toEqual(drops(b.game));
        expect(sentOfType(hub, 'pb', 'lan-game-drop').map((decision) => decision.fromTick)).toEqual([85]);
        // C never decides; it forwards B's decision once.
        expect(sentOfType(hub, 'pc', 'lan-game-drop').map((decision) => [decision.dropPeerId, decision.fromTick])).toEqual([['pa', 85]]);
    });
});

describe('peer timeout: a silent peer with an open link', () => {
    /** Two peers run to tick 20; then B sleeps (its loop stops) and A runs on until it waits. */
    function sleepingPeerScene(names: Record<string, string> = NAMES2) {
        const clock = manualClock();
        const { hub, peers } = makeLoopbackPeers(names, SHIPPED, true, { now: clock.now });
        runLoopback(peers, hub, 20);
        const [a] = peers;
        runLoopback([a], hub, 60);
        return { clock, hub, peers, a, waitTick: a.game.currentTick };
    }

    test('a silent peer is not suspected at 59 999 ms', () => {
        const { clock, hub, a, waitTick } = sleepingPeerScene();
        // A can run k ticks past B's last boundary, then it waits.
        expect(waitTick).toBe(35);
        clock.t += PEER_TIMEOUT_MILLIS - 1;
        expect(a.mgr.doGameTurn(0)).toBe(false);
        hub.flush();
        expect(a.session.getSnapshot().suspectedDropPeerIds).toEqual([]);
        expect(sentOfType(hub, 'pa', 'lan-game-drop-report')).toEqual([]);
        expect(a.session.getWaitState()).toEqual({ tick: 35, waitedMillis: PEER_TIMEOUT_MILLIS - 1, missingPeerIds: ['pb'] });
    });

    test('the lag dialog opens at 8000 ms naming the silent peer', () => {
        const { clock, a } = sleepingPeerScene();
        const dialog = recordLagDialog(a);
        clock.t += LAG_DIALOG_MILLIS - 1;
        a.mgr.doGameTurn(0);
        expect(dialog).toEqual([]);
        clock.t += 1;
        a.mgr.doGameTurn(0);
        expect(dialog).toEqual([{ open: true, missing: ['pb'], waited: LAG_DIALOG_MILLIS }]);
        clock.t += 1000;
        a.mgr.doGameTurn(0);
        expect(dialog).toHaveLength(1);
    });

    test('the dialog closes when the late batch arrives', () => {
        const { clock, hub, peers, a } = sleepingPeerScene();
        const dialog = recordLagDialog(a);
        clock.t += LAG_DIALOG_MILLIS + 500;
        a.mgr.doGameTurn(0);
        expect(dialog.map((event) => event.open)).toEqual([true]);
        // B wakes: its turn for the awaited tick goes out, and A runs on.
        runLoopback(peers, hub, 45);
        expect(a.game.currentTick).toBe(45);
        expect(dialog.map((event) => event.open)).toEqual([true, false]);
        expect(a.session.getWaitState()).toBeUndefined();
    });

    test('timeout sends a drop report', () => {
        const { clock, hub, a } = sleepingPeerScene();
        clock.t += PEER_TIMEOUT_MILLIS;
        a.mgr.doGameTurn(0);
        expect(a.session.getSnapshot().suspectedDropPeerIds).toEqual(['pb']);
        // The next wait does not report B a second time.
        a.mgr.doGameTurn(0);
        const reports = sentOfType(hub, 'pa', 'lan-game-drop-report');
        expect(reports).toHaveLength(1);
        // B ran to boundary 15, which sent its turn of 15 + k = 30: A holds every turn of B up to 30.
        expect(reports[0]).toMatchObject({ dropPeerId: 'pb', fromPeerId: 'pa', lastTick: 30 });
    });

    test('a report spreads the suspicion', () => {
        const clock = manualClock();
        const { hub, peers } = makeLoopbackPeers(NAMES3, SHIPPED, true, { now: clock.now });
        runLoopback(peers, hub, 20);
        const [a, b, c] = peers;
        hub.silence('pc');
        runLoopback([a, b], hub, 60);
        expect(c.game.currentTick).toBe(20);
        // Only A's wait reaches the timeout: B is not driven past it.
        clock.t += PEER_TIMEOUT_MILLIS;
        a.mgr.doGameTurn(0);
        expect(sentOfType(hub, 'pb', 'lan-game-drop-report')).toEqual([]);
        hub.flush();
        const fromB = sentOfType(hub, 'pb', 'lan-game-drop-report');
        expect(fromB).toHaveLength(1);
        expect(fromB[0]).toMatchObject({ dropPeerId: 'pc', fromPeerId: 'pb' });
        expect(b.session.getSnapshot().suspectedDropPeerIds).toEqual(['pc']);
        // A decides once B's report is in; both drop C on the same tick and run on.
        hub.flush();
        runLoopback([a, b], hub, 120);
        expect(a.game.currentTick).toBe(120);
        expect(b.game.hashByTick).toEqual(a.game.hashByTick);
        expect(drops(b.game)).toEqual(drops(a.game));
        expect(drops(a.game)).toHaveLength(1);
    });

    test('a frozen peer\'s late batch is ignored', () => {
        const { hub, peers } = makeLoopbackPeers(NAMES3, SHIPPED, true, { now: () => 0 });
        runLoopback(peers, hub, 20);
        const [a, , c] = peers;
        // A holds C's turns up to 30 (C ran boundary 15, which sends the turn of 30).
        a.session.suspect(['pc']);
        expect(sentOfType(hub, 'pa', 'lan-game-drop-report')[0]).toMatchObject({ dropPeerId: 'pc', lastTick: 30 });
        // C runs boundary 20 and sends its turn of 35; A receives it after the freeze, in the
        // same delivery that hands A's report to B (B's own report is not delivered yet).
        expect(c.mgr.doGameTurn(0)).toBe(true);
        hub.flush();
        expect(sentOfType(hub, 'pc', 'lan-game-turn').some((turn) => turn.tick === 35)).toBe(true);
        const snapshot = a.session.getSnapshot();
        expect(snapshot.batchPeerIdsByTick[35] ?? []).not.toContain('pc');
        // No decision yet: B's report has not reached A.
        expect(sentOfType(hub, 'pa', 'lan-game-drop')).toEqual([]);
        // A never resolves a tick past 30 while C is frozen without a decision.
        expect(a.session.tryConsumeTurn(35)).toBeUndefined();
    });
});

describe('peer timeout: a decision reaches every survivor', () => {
    test('one link down in a 3-peer mesh: the cut-off peer learns its drop through a forward', () => {
        const clock = manualClock();
        const { hub, peers } = makeLoopbackPeers(NAMES3, SHIPPED, true, { now: clock.now });
        const script = scriptedInput({ pa: [[10, 1]], pb: [[15, 3], [60, 4]], pc: [[10, 5], [70, 6]] });
        runLoopback(peers, hub, 20, script);
        const [a, b, c] = peers;
        const dropped = recordLocalDropped(a);
        // A and B lose what they send each other; both still talk to C.
        hub.cutLink('pa', 'pb');
        // Everybody reaches 35; A and B then wait there for each other. C is not driven, so its
        // own wait has not begun when the clock jumps.
        runLoopback(peers, hub, 35, script);
        runLoopback([a, b], hub, 60, script);
        expect(peers.map((peer) => peer.game.currentTick)).toEqual([35, 35, 35]);
        clock.t += PEER_TIMEOUT_MILLIS;
        // B's wait is the first past the timeout: B suspects A, C spreads it, and B, the
        // authority on its side, decides. The decision cannot reach A directly.
        b.mgr.doGameTurn(0);
        while (hub.flush() > 0) {
            // deliver until quiet
        }
        const survivors = [b, c];
        runLoopback(survivors, hub, 150, script);
        for (const peer of survivors) {
            expect(peer.game.currentTick).toBe(150);
            expect(peer.desyncs).toEqual([]);
            expect(peer.session.getSnapshot().activePeerIds).toEqual(['pb', 'pc']);
        }
        expect(c.game.hashByTick).toEqual(b.game.hashByTick);
        const decisions = sentOfType(hub, 'pb', 'lan-game-drop');
        expect(decisions.map((decision) => decision.dropPeerId)).toEqual(['pa']);
        expect(drops(b.game)).toEqual([`drop alice@${decisions[0].fromTick}`]);
        expect(drops(c.game)).toEqual(drops(b.game));
        // A hears the decision only from C, which forwards it once.
        expect(dropped).toHaveLength(1);
        expect(a.session.isLocalDropped()).toBe(true);
        expect(sentOfType(hub, 'pc', 'lan-game-drop').map((decision) => [decision.dropPeerId, decision.fromTick])).toEqual([['pa', decisions[0].fromTick]]);
    });

    test('one cut link, both ends time out in the same round: the third peer stays and one end is dropped', () => {
        const clock = manualClock();
        const { hub, peers } = makeLoopbackPeers(NAMES3, SHIPPED, true, { now: clock.now });
        const script = scriptedInput({ pa: [[10, 1]], pb: [[15, 3]], pc: [[10, 5], [70, 6]] });
        runLoopback(peers, hub, 20, script);
        const [a, b, c] = peers;
        const localDropped = { pa: recordLocalDropped(a), pb: recordLocalDropped(b), pc: recordLocalDropped(c) };
        hub.cutLink('pa', 'pb');
        runLoopback(peers, hub, 35, script);
        runLoopback([a, b], hub, 60, script);
        expect(peers.map((peer) => peer.game.currentTick)).toEqual([35, 35, 35]);
        clock.t += PEER_TIMEOUT_MILLIS;
        // One round, no delivery in between: A suspects B and B suspects A before either report lands.
        expect(a.mgr.doGameTurn(0)).toBe(false);
        expect(b.mgr.doGameTurn(0)).toBe(false);
        expect(sentOfType(hub, 'pa', 'lan-game-drop-report').map((report) => report.dropPeerId)).toEqual(['pb']);
        expect(sentOfType(hub, 'pb', 'lan-game-drop-report').map((report) => report.dropPeerId)).toEqual(['pa']);
        while (hub.flush() > 0) {
            // deliver until quiet
        }
        // C suspects both ends from their reports only: that is no evidence of its own, so it
        // neither ends its own match nor stops taking A (the lowest slot) as the authority.
        expect(localDropped.pc).toEqual([]);
        expect(c.session.isLocalDropped()).toBe(false);
        // A (the authority by slot) and B (the authority in its own view: it suspects A) each
        // decide the other. C takes the decision that reaches it first, A's; B's then comes from a
        // peer C holds a decision against and is ignored. B learns its drop through C's forward.
        expect(sentOfType(hub, 'pa', 'lan-game-drop').map((decision) => decision.dropPeerId)).toEqual(['pb']);
        expect([a, b, c].filter((peer) => peer.session.isLocalDropped()).map((peer) => peer.peerId)).toEqual(['pb']);
        expect(localDropped.pb).toHaveLength(1);
        expect(localDropped.pa).toEqual([]);
        const survivors = [a, c];
        runLoopback(survivors, hub, 150, script);
        for (const peer of survivors) {
            expect(peer.game.currentTick).toBe(150);
            expect(peer.desyncs).toEqual([]);
            expect(peer.session.getSnapshot().activePeerIds).toEqual(['pa', 'pc']);
        }
        expect(c.game.hashByTick).toEqual(a.game.hashByTick);
        const [decision] = sentOfType(hub, 'pa', 'lan-game-drop');
        expect(drops(a.game)).toEqual([`drop bob@${decision.fromTick}`]);
        expect(drops(c.game)).toEqual(drops(a.game));
        // C's orders after the decision ran on both survivors.
        expect(a.game.log).toContain('order carol:6@85');
        expect(c.game.log).toContain('order carol:6@85');
    });

    test('a decision carried in a report is adopted', () => {
        const clock = manualClock();
        const { hub, peers } = makeLoopbackPeers(NAMES4, SHIPPED, true, { now: clock.now });
        runLoopback(peers, hub, 20);
        const [a, b, c] = peers;
        // C never receives a decision about D, direct or forwarded.
        hub.lose((message) => message.to === 'pc' && message.payload?.type === 'lan-game-drop' && message.payload.dropPeerId === 'pd');
        // D's links close: A, B and C each suspect it at 30 and report.
        hub.disconnect('pd');
        hub.flush();
        // A, the authority, decided on those reports; its decision is in flight when A goes silent.
        expect(sentOfType(hub, 'pa', 'lan-game-drop').map((decision) => [decision.dropPeerId, decision.fromTick])).toEqual([['pd', 35]]);
        hub.silence('pa');
        while (hub.flush() > 0) {
            // deliver until quiet
        }
        // The decision reached B only.
        expect(b.session.getSnapshot().agreedDropTicks).toEqual({ pd: 35 });
        expect(c.session.getSnapshot().agreedDropTicks).toEqual({});
        const survivors = [b, c];
        runLoopback(survivors, hub, 60);
        clock.t += PEER_TIMEOUT_MILLIS;
        // B suspects the silent A; its report carries the decision about D, and B, now the
        // authority, sends D again with the tick it holds (after the forward it sent on receipt).
        b.mgr.doGameTurn(0);
        while (hub.flush() > 0) {
            // deliver until quiet
        }
        expect(c.session.getSnapshot().agreedDropTicks).toEqual({ pa: 35, pd: 35 });
        expect(sentOfType(hub, 'pb', 'lan-game-drop').filter((decision) => decision.dropPeerId === 'pd').map((decision) => decision.fromTick)).toEqual([35, 35]);
        runLoopback(survivors, hub, 150);
        for (const peer of survivors) {
            expect(peer.game.currentTick).toBe(150);
            expect(peer.desyncs).toEqual([]);
            expect(peer.session.getSnapshot().activePeerIds).toEqual(['pb', 'pc']);
        }
        expect(c.game.hashByTick).toEqual(b.game.hashByTick);
        expect(drops(b.game)).toEqual(['drop alice@35', 'drop dave@35']);
        expect(drops(c.game)).toEqual(drops(b.game));
        expect(a.session.isLocalDropped()).toBe(true);
    });
});

describe('peer timeout: the dropped peer', () => {
    test('a woken peer learns it was dropped', () => {
        const clock = manualClock();
        const { hub, peers } = makeLoopbackPeers(NAMES2, SHIPPED, true, { now: clock.now });
        runLoopback(peers, hub, 20);
        const [a, b] = peers;
        const dropped = recordLocalDropped(b);
        runLoopback([a], hub, 60);
        clock.t += PEER_TIMEOUT_MILLIS;
        // A (alone in its view) suspects B, decides, and runs on: the survivor of two continues.
        runLoopback([a], hub, 120);
        expect(a.game.currentTick).toBe(120);
        expect(drops(a.game)).toEqual(['drop bob@35']);
        expect(sentOfType(hub, 'pa', 'lan-game-drop').map((decision) => [decision.dropPeerId, decision.fromTick])).toEqual([['pb', 35]]);
        // B's link was open all along: the decision is waiting for it when it wakes.
        expect(dropped).toHaveLength(1);
    });

    test('a dropped peer sends nothing more', () => {
        const clock = manualClock();
        const { hub, peers } = makeLoopbackPeers(NAMES2, SHIPPED, true, { now: clock.now });
        runLoopback(peers, hub, 20);
        const [a, b] = peers;
        runLoopback([a], hub, 60);
        clock.t += PEER_TIMEOUT_MILLIS;
        runLoopback([a], hub, 120);
        const sentBefore = sentOfType(hub, 'pb', 'lan-game-turn').length;
        const tickBefore = b.game.currentTick;
        for (let i = 0; i < 20; i++) {
            expect(b.mgr.doGameTurn(0)).toBe(false);
        }
        hub.flush();
        expect(sentOfType(hub, 'pb', 'lan-game-turn')).toHaveLength(sentBefore);
        expect(b.game.currentTick).toBe(tickBefore);
    });

    test('an isolated peer ends its own match', () => {
        const clock = manualClock();
        const { hub, peers } = makeLoopbackPeers(NAMES3, SHIPPED, true, { now: clock.now });
        runLoopback(peers, hub, 20);
        const [a] = peers;
        const dropped = recordLocalDropped(a);
        hub.silence('pb');
        hub.silence('pc');
        runLoopback([a], hub, 60);
        clock.t += PEER_TIMEOUT_MILLIS;
        a.mgr.doGameTurn(0);
        expect(a.session.getSnapshot().suspectedDropPeerIds).toEqual(['pb', 'pc']);
        expect(dropped).toHaveLength(1);
        const tick = a.game.currentTick;
        expect(a.mgr.doGameTurn(0)).toBe(false);
        expect(a.game.currentTick).toBe(tick);
        expect(drops(a.game)).toEqual([]);
    });
});

describe('peer timeout: untrusted drop messages', () => {
    let warnSpy: ReturnType<typeof spyOn> | undefined;
    afterEach(() => warnSpy?.mockRestore());

    test('a malformed drop message is ignored', () => {
        warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
        const { hub, peers } = makeLoopbackPeers(NAMES3, SHIPPED, false, { now: () => 0 });
        const [a] = peers;
        const fromB = hub.transport('pb');
        const base = { gameId: 'game-test', fromPeerId: 'pb' };
        const malformed = [
            { ...base, type: 'lan-game-drop-report', dropPeerId: 'pc', lastTick: 1.5, batches: [] },
            { ...base, type: 'lan-game-drop-report', dropPeerId: 'pc', lastTick: '10', batches: [] },
            { ...base, type: 'lan-game-drop-report', dropPeerId: 'pz', lastTick: 10, batches: [] },
            { ...base, type: 'lan-game-drop', dropPeerId: 'pc', fromTick: 7.5, batches: [] },
            { ...base, type: 'lan-game-drop', dropPeerId: 'pc', fromTick: null, batches: [] },
            { ...base, type: 'lan-game-drop', dropPeerId: 'pz', fromTick: 10, batches: [] },
            { ...base, type: 'lan-game-drop', dropPeerId: 'pa', fromTick: 10.25, batches: [] },
        ];
        const dropped = recordLocalDropped(a);
        malformed.forEach((message) => fromB.broadcastAppMessage(message));
        expect(a.session.getSnapshot().suspectedDropPeerIds).toEqual([]);
        expect(a.session.getSnapshot().activePeerIds).toEqual(['pa', 'pb', 'pc']);
        expect(sentOfType(hub, 'pa', 'lan-game-drop-report')).toEqual([]);
        expect(dropped).toEqual([]);
        expect(warnSpy.mock.calls.length).toBeGreaterThanOrEqual(malformed.length);
    });

    test('a self-naming report is ignored', () => {
        warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
        const { hub, peers } = makeLoopbackPeers(NAMES3, SHIPPED, false, { now: () => 0 });
        const [a] = peers;
        const dropped = recordLocalDropped(a);
        // B names itself, and carries a decision that drops A.
        hub.transport('pb').broadcastAppMessage({
            type: 'lan-game-drop-report', gameId: 'game-test', fromPeerId: 'pb', dropPeerId: 'pb', lastTick: 0, witnessed: true,
            batches: [], decisions: [{ dropPeerId: 'pa', fromTick: 10 }],
        });
        expect(dropped).toEqual([]);
        expect(a.session.isLocalDropped()).toBe(false);
        expect(a.session.getSnapshot().suspectedDropPeerIds).toEqual([]);
        expect(a.session.getSnapshot().agreedDropTicks).toEqual({});
        expect(sentOfType(hub, 'pa', 'lan-game-drop-report')).toEqual([]);
        expect(warnSpy.mock.calls.some(([event]) => String(event).includes('self-naming'))).toBe(true);
    });

    test('a decision naming me from a peer I suspect is ignored', () => {
        warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
        const { hub, peers } = makeLoopbackPeers(NAMES3, SHIPPED, true, { now: () => 0 });
        runLoopback(peers, hub, 20);
        const [a] = peers;
        const dropped = recordLocalDropped(a);
        // A suspects C; before B's report lets A decide, C answers A alone with decisions that
        // drop A: a direct one, and one carried in a report.
        a.session.suspect(['pc']);
        const fromC = hub.transport('pc');
        fromC.broadcastAppMessage({ type: 'lan-game-drop', gameId: 'game-test', fromPeerId: 'pc', dropPeerId: 'pa', fromTick: 40, batches: [] }, 'pb');
        fromC.broadcastAppMessage({
            type: 'lan-game-drop-report', gameId: 'game-test', fromPeerId: 'pc', dropPeerId: 'pa', lastTick: 30, witnessed: true,
            batches: [], decisions: [{ dropPeerId: 'pa', fromTick: 40 }],
        }, 'pb');
        hub.flush();
        expect(dropped).toEqual([]);
        expect(a.session.isLocalDropped()).toBe(false);
        expect(sentOfType(hub, 'pa', 'lan-game-drop')).toEqual([]);
        // B's report arrives: A, the authority, drops C and runs on.
        while (hub.flush() > 0) {
            // deliver until quiet
        }
        expect(a.session.isLocalDropped()).toBe(false);
        expect(sentOfType(hub, 'pa', 'lan-game-drop').map((decision) => decision.dropPeerId)).toEqual(['pc']);
    });

    test('an off-boundary lastTick is ignored', () => {
        warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
        const { hub, peers } = makeLoopbackPeers(NAMES3, SHIPPED, false, { now: () => 0 });
        const [a] = peers;
        // 33 is not a turn boundary (turnTicks 5): the authority would compute D = 38, which
        // every other peer discards, and the match would stall.
        hub.transport('pb').broadcastAppMessage({
            type: 'lan-game-drop-report', gameId: 'game-test', fromPeerId: 'pb', dropPeerId: 'pc', lastTick: 33, witnessed: true, batches: [], decisions: [],
        });
        expect(a.session.getSnapshot().suspectedDropPeerIds).toEqual([]);
        expect(sentOfType(hub, 'pa', 'lan-game-drop-report')).toEqual([]);
        expect(sentOfType(hub, 'pa', 'lan-game-drop')).toEqual([]);
    });

    test('a far-future drop tick is ignored', () => {
        warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
        const { hub, peers } = makeLoopbackPeers(NAMES3, SHIPPED, false, { now: () => 0 });
        const [a] = peers;
        const fromB = hub.transport('pb');
        // Both are on a boundary, but far past any batch a peer can hold this early.
        fromB.broadcastAppMessage({ type: 'lan-game-drop', gameId: 'game-test', fromPeerId: 'pb', dropPeerId: 'pc', fromTick: 1e9, batches: [] });
        fromB.broadcastAppMessage({
            type: 'lan-game-drop-report', gameId: 'game-test', fromPeerId: 'pb', dropPeerId: 'pc', lastTick: 1e9, witnessed: true, batches: [], decisions: [],
        });
        expect(a.session.getSnapshot().agreedDropTicks).toEqual({});
        expect(a.session.getSnapshot().suspectedDropPeerIds).toEqual([]);
        expect(sentOfType(hub, 'pa', 'lan-game-drop-report')).toEqual([]);
    });
});

describe('peer timeout: leaving the match', () => {
    test('leaving the room raises nothing and disposes', () => {
        const clock = manualClock();
        const { hub, peers } = makeLoopbackPeers(NAMES3, SHIPPED, true, { now: clock.now });
        runLoopback(peers, hub, 20);
        const [a] = peers;
        const dropped = recordLocalDropped(a);
        const dispose = spyOn(a.session, 'dispose');
        const reportsBefore = sentOfType(hub, 'pa', 'lan-game-drop-report').length;
        // The quit path of GameScreen: leave the room, then dispose the turn manager.
        a.session.leaveRoom();
        a.mgr.dispose();
        expect(dispose).toHaveBeenCalledTimes(1);
        expect(dropped).toEqual([]);
        expect(a.session.getSnapshot().suspectedDropPeerIds).toEqual([]);
        expect(sentOfType(hub, 'pa', 'lan-game-drop-report')).toHaveLength(reportsBefore);
        // A turn manager driven once more by a late frame sends nothing either.
        expect(() => a.session.submitLocalTurn(100, new Uint8Array([1]))).not.toThrow();
    });
});

describe('peer timeout: the connection-info dialog', () => {
    test('con infos for the dialog', async () => {
        // Imported here so the rest of the file runs on a tree without the module (the red run).
        const peerTimeout = await import('@/network/lan/LanPeerTimeout');
        const peers = [{ peerId: 'pa', name: 'alice' }, { peerId: 'pb', name: 'bob' }, { peerId: 'pc', name: 'carol' }, { peerId: 'pd', name: 'dave' }];
        const snapshot: any = { localPeerId: 'pa', activePeerIds: ['pa', 'pb', 'pc'], suspectedDropPeerIds: ['pc'] };
        const waitState = { tick: 35, waitedMillis: 12500, missingPeerIds: ['pb'] };
        const infos = peerTimeout.buildLanConInfos(peers, snapshot, waitState);
        expect(infos).toEqual([
            { name: 'alice', status: 'Connected', lagAllowanceMillis: peerTimeout.LAN_PEER_TIMEOUT_MILLIS },
            { name: 'bob', status: 'Lagging', lagAllowanceMillis: peerTimeout.LAN_PEER_TIMEOUT_MILLIS - 12500 },
            { name: 'carol', status: 'Disconnected', lagAllowanceMillis: 0 },
            { name: 'dave', status: 'Disconnected', lagAllowanceMillis: 0 },
        ]);
        expect(peerTimeout.LAN_PEER_TIMEOUT_MILLIS).toBe(PEER_TIMEOUT_MILLIS);
        expect(peerTimeout.LAN_LAG_DIALOG_MILLIS).toBe(LAG_DIALOG_MILLIS);
        // Past the timeout the allowance does not go negative.
        expect(peerTimeout.buildLanConInfos(peers.slice(0, 2), snapshot, { ...waitState, waitedMillis: 70000 })[1].lagAllowanceMillis).toBe(0);
    });
});
