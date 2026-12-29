import { describe, expect, spyOn, test } from 'bun:test';
import { LanDropAgreement } from '@/network/lan/LanDropAgreement';
import type { LanTurnSchedule } from '@/network/lan/LanTurnSchedule';
import { LoopbackGame, LoopbackHub, LoopbackOrder, LoopbackPeer, makeLoopbackPeers, runLoopback } from '@/test/support/lanLoopback';

// Task peer-timeout (yr-port 8.3f): the lag dialog, the drop of a silent peer after a timeout,
// and a drop applied from a tick every survivor agreed on (K-1 of
// kflow/wiki/input-delay-research.md; retail REMOVEPLAYER as an event on an agreed frame).
// Plan and criteria: kflow/tasks/ACTIVE/peer-timeout/peer-timeout.md, AC-1..17 and plan-round3.md AC-20..37.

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
function k1Scene(dropped: string, behind: string, loseRelay = false) {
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
    if (loseRelay) hub.lose(m => m.payload.type === 'lan-game-relay');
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

    test('the decision tick is the highest held tick plus one turn, even without relay', () => {
        const { hub, survivors, stalled } = k1Scene('pc', 'pb', true);
        expect(stalled).toEqual({ ahead: 85, behind: 65, dropped: 65 });
        for (const [id, held] of [['pa', 80], ['pb', 60]] as const) {
            const own = sentOfType(hub, id, 'lan-game-vote').filter(m => m.originId === id);
            expect(own.map(m => m.excluded[0].held)).toEqual([held]);
            expect(sentOfType(hub, id, 'lan-game-drop').map(m => m.drops[0].fromTick)).toEqual([85]);
        }
        inSync(survivors, 150, ['drop carol@85']);
        expect(survivors[1].game.log).toContain('order carol:10@80');
    });

    test('the lowest slot drops; the others decide', () => {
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
        for (const id of ['pb','pc']) {
            expect(sentOfType(hub, id, 'lan-game-drop').map(m => m.drops[0].fromTick)).toEqual([85]);
        }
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
        expect(sentOfType(hub, 'pa', 'lan-game-vote')).toEqual([]);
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

    test('timeout sends a vote', () => {
        const { clock, hub, a } = sleepingPeerScene();
        clock.t += PEER_TIMEOUT_MILLIS;
        a.mgr.doGameTurn(0);
        a.mgr.doGameTurn(0);
        const votes = sentOfType(hub, 'pa', 'lan-game-vote');
        expect(votes).toHaveLength(1);
        expect(votes[0]).toMatchObject({ kept: ['pa'], excluded: [{ peerId: 'pb', held: 30 }] });
    });

    test('a vote spreads', () => {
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
        expect(sentOfType(hub, 'pb', 'lan-game-vote')).toEqual([]);
        hub.flush();
        const fromB = sentOfType(hub, 'pb', 'lan-game-vote').filter(m => m.originId === 'pb');
        expect(fromB).toHaveLength(1);
        expect(fromB[0]).toMatchObject({ kept: ['pa','pb'], fromPeerId: 'pb' });
        expect(b.session.getSnapshot().agreedDropTicks).toEqual({ pc: 35 });
        // A decides once B's vote is in; both drop C on the same tick and run on.
        hub.flush();
        runLoopback([a, b], hub, 120);
        expect(a.game.currentTick).toBe(120);
        expect(b.game.hashByTick).toEqual(a.game.hashByTick);
        expect(drops(b.game)).toEqual(drops(a.game));
        expect(drops(a.game)).toHaveLength(1);
    });

    test('a frozen peer\'s late batch is ignored', () => {
        const { hub, peers } = makeLoopbackPeers(NAMES4, SHIPPED, true, { now: () => 0 });
        runLoopback(peers, hub, 20);
        const [a, , c] = peers;
        hub.transport('pb').sendAppMessage!('pa', { ...vote, kept: ['pa','pb','pd'], excluded: [{ peerId: 'pc', held: 30, batches: [] }] });
        hub.deliverLink('pb', 'pa');
        expect(sentOfType(hub, 'pa', 'lan-game-vote').find(m => m.originId === 'pa').excluded[0].held).toBe(30);
        expect(c.mgr.doGameTurn(0)).toBe(true);
        hub.flush();
        expect(sentOfType(hub, 'pc', 'lan-game-turn').some((turn) => turn.tick === 35)).toBe(true);
        const snapshot = a.session.getSnapshot();
        expect(snapshot.batchPeerIdsByTick[35] ?? []).not.toContain('pc');
        // D has not voted yet.
        expect(sentOfType(hub, 'pa', 'lan-game-drop')).toEqual([]);
        // A never resolves a tick past 30 while C is frozen without a decision.
        expect(a.session.tryConsumeTurn(35)).toBeUndefined();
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
        expect(sentOfType(hub, 'pa', 'lan-game-drop').map((decision) => [decision.drops[0].peerId, decision.drops[0].fromTick])).toEqual([['pb', 35]]);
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

describe('peer timeout: leaving the match', () => {
    test('leaving the room raises nothing and disposes', () => {
        const clock = manualClock();
        const { hub, peers } = makeLoopbackPeers(NAMES3, SHIPPED, true, { now: clock.now });
        runLoopback(peers, hub, 20);
        const [a] = peers;
        const dropped = recordLocalDropped(a);
        const before = hub.sent.filter(m => m.from === 'pa').length;
        a.session.leaveRoom();
        a.mgr.dispose();
        expect(hub.listenerCount('pa')).toBe(0);
        a.session.dispose();
        expect(hub.listenerCount('pa')).toBe(0);
        expect(dropped).toEqual([]);
        expect(a.session.submitLocalTurn(100, new Uint8Array([1]))).toBe('');
        expect(hub.sent.filter(m => m.from === 'pa')).toHaveLength(before);
    });

    test('an external leave disposes the session', () => {
        const { hub, peers } = makeLoopbackPeers(NAMES3, SHIPPED, true, { now: () => 0 });
        hub.leave('pa');
        expect(hub.listenerCount('pa')).toBe(0);
        expect(peers[0].session.submitLocalTurn(0, new Uint8Array())).toBe('');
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
        // The dialog draws a missing ping as the worst bar, so a measured one has to arrive.
        const rows: any[] = [];
        const source = new peerTimeout.LanConInfoSource(peers, () => ({ snapshot, waitState, roundTrips: { pa: 0, pb: 80, pc: 30 } }));
        source.onLoadInfo.subscribe((data) => rows.push(...data));
        source.requestLoadInfo();
        expect(rows.map(({ ping }) => ping)).toEqual([0, 80, undefined, undefined]);
        // The session adds this machine to what the transport measured.
        const { LanMatchSession } = await import('@/network/lan/LanMatchSession');
        const transport = { getSelf: () => ({ id: 'pa' }), getRoundTripMillisByPeer: () => ({ pb: 80 }) };
        expect(LanMatchSession.prototype.getRoundTripMillisByPeer.call({ transport } as any)).toEqual({ pb: 80, pa: 0 });
        // Past the timeout the allowance does not go negative.
        expect(peerTimeout.buildLanConInfos(peers.slice(0, 2), snapshot, { ...waitState, waitedMillis: 70000 })[1].lagAllowanceMillis).toBe(0);
    });
});

function inSync(peers: LoopbackPeer[], tick: number, expected: string[] = []) {
    for (const peer of peers) {
        expect(peer.game.currentTick).toBe(tick);
        expect(peer.game.hashByTick).toEqual(peers[0].game.hashByTick);
        expect(peer.desyncs).toEqual([]);
        expect(drops(peer.game)).toEqual(expected);
    }
}

test('a closed link is bridged: 3 peers reach tick 300 with equal hashes', () => {
    const { peers, hub } = makeLoopbackPeers(NAMES3, SHIPPED, true, { now: () => 0 });
    hub.closeLink('pa', 'pb');
    runLoopback(peers, hub, 300, scriptedInput({ pa: [[10, 7]], pb: [[15, 8]] }));
    inSync(peers, 300);
});

test('a vote at 59,999 ms gives a blocked survivor time to send its next turn', () => {
    const clock = manualClock();
    const { peers, hub } = makeLoopbackPeers({ ...NAMES2, po: 'olive', pd: 'dave' }, SHIPPED, true, { now: clock.now });
    const [a, b] = peers;
    runLoopback(peers, hub, 46);
    hub.cutLink('pd', 'pb');
    runLoopback(peers, hub, 100);
    expect([a.game.currentTick, b.game.currentTick]).toEqual([85, 65]);
    for (const id of ['po', 'pa', 'pb']) hub.closeLink('pd', id);
    hub.deliverLink('po', 'pa');
    hub.deliverLink('po', 'pb');
    // O's channels stay open. Leave its incoming votes queued until it wakes.
    for (let i = 0; i < 4; i++) {
        a.mgr.doGameTurn(0);
        b.mgr.doGameTurn(0);
        hub.deliverLink('pa', 'pb');
        hub.deliverLink('pb', 'pa');
    }
    for (const id of ['pa', 'pb']) {
        expect(sentOfType(hub, id, 'lan-game-vote').some(v => v.originId === id)).toBe(true);
    }
    clock.t += PEER_TIMEOUT_MILLIS - 1;
    hub.flush();
    hub.flush();
    expect(sentOfType(hub, 'po', 'lan-game-vote').some(v => v.originId === 'po')).toBe(true);
    clock.t++;
    const survivors = peers.slice(0, 3);
    runLoopback(survivors, hub, 150);
    inSync(survivors, 150, ['drop dave@85']);
});

for (const schedule of [SHIPPED, { turnTicks: 1, inputDelayTicks: 0 }]) {
    test('a matching vote keeps the blocked peer, turn ' + schedule.turnTicks, () => {
        const ids = ['A', 'B', 'O', 'D'];
        const [a, b] = ids.map(id => new LanDropAgreement(id, ids, schedule.turnTicks));
        const freeze = (held: number) => (peerId: string) => ({ peerId, held, batches: [] });
        b.link('D', ids.slice(0, 3));
        const [first] = b.wait(['D'], false, freeze(60));
        if (first.type !== 'lan-game-vote') throw new Error('expected B to vote');
        a.vote(first, freeze(80));
        const [own] = a.wait(['B', 'O', 'D'], true, freeze(80));
        expect(own.kept).toEqual(['A', 'B']);
        if (own.type !== 'lan-game-vote') throw new Error('expected A to vote');
        const [, response] = b.vote(own, freeze(60));
        if (response.type !== 'lan-game-vote') throw new Error('expected B to vote');
        a.vote(response, freeze(80));
        expect(a.dropTicks.get('D')).toBe(80 + schedule.turnTicks);
        expect(b.dropTicks).toEqual(a.dropTicks);
    });

    test('a closed D and sleeping O leave both survivors playing, turn ' + schedule.turnTicks, () => {
        const clock = manualClock();
        const { peers, hub } = makeLoopbackPeers({ ...NAMES2, po: 'olive', pd: 'dave' }, schedule, true, { now: clock.now });
        const survivors = peers.slice(0, 2);
        runLoopback(peers, hub, 60 - schedule.inputDelayTicks + 1);
        hub.cutLink('pd', 'pb');
        runLoopback(peers, hub, 100);
        // At (1, 0) B cannot send beyond 61 while waiting for D's turn 61.
        const behind = 60 + schedule.turnTicks;
        const ahead = behind + schedule.inputDelayTicks + schedule.turnTicks;
        expect(survivors.map(p => p.game.currentTick)).toEqual([ahead, behind]);
        for (const id of ['po', 'pa', 'pb']) hub.closeLink('pd', id);
        hub.silence('po');
        hub.flush();
        runLoopback(survivors, hub, 150);
        for (let i = 0; i < 2; i++) {
            clock.t += PEER_TIMEOUT_MILLIS;
            runLoopback(survivors, hub, 150);
        }
        expect(sentOfType(hub, 'pa', 'lan-game-vote').filter(v => v.originId === 'pa').map(v => v.kept))
            .toEqual([['pa', 'pb', 'po'], ['pa', 'pb']]);
        const oliveDrop = ahead + schedule.inputDelayTicks + schedule.turnTicks;
        inSync(survivors, 150, ['drop dave@' + ahead, 'drop olive@' + oliveDrop]);
    });

    test('a silent link is bridged past two timeouts, turn ' + schedule.turnTicks, () => {
        const clock = manualClock();
        const { peers, hub } = makeLoopbackPeers(NAMES3, schedule, true, { now: clock.now });
        hub.cutLink('pa', 'pb');
        for (let tick = 1; tick <= 300; tick++) {
            runLoopback(peers, hub, tick);
            clock.t += 1000;
        }
        for (const p of peers) expect(sentOfType(hub, p.peerId, 'lan-game-vote')).toEqual([]);
        inSync(peers, 300);
    });
}

for (const first of [0, 1, 2]) {
    test('4 peers, one silent link, one dead peer, first ' + first, () => {
        const clock = manualClock();
        const { peers, hub } = makeLoopbackPeers(NAMES4, SHIPPED, true, { now: clock.now });
        runLoopback(peers, hub, 20);
        peers.pop();
        hub.cutLink('pa', 'pb');
        runLoopback(peers, hub, 150);
        clock.t += 1000;
        runLoopback(peers, hub, 150);
        clock.t += 59000;
        peers[first].mgr.doGameTurn(0);
        hub.flush();
        runLoopback(peers, hub, 150);
        inSync(peers, 150, ['drop dave@35']);
    });
}

test('a leaver after the end tick drops nobody', () => {
    const { hub, peers } = makeLoopbackPeers(NAMES3, SHIPPED, true, { now: () => 0 });
    runLoopback(peers, hub, 20);
    for (const peer of peers) peer.game.endAtTick = 30;
    runLoopback([peers[2]], hub, 31);
    expect(peers[2].game.currentTick).toBe(31);
    hub.disconnect('pc');
    runLoopback(peers.slice(0, 2), hub, 31);
    inSync(peers.slice(0, 2), 31);
    expect(hub.sent.filter(m => m.payload.type.includes('drop') || m.payload.type === 'lan-game-vote')).toEqual([]);
});

test('a wait of 1000 ms asks for a relay, 999 ms does not', () => {
    const clock = manualClock();
    const { hub, peers } = makeLoopbackPeers(NAMES2, SHIPPED, true, { now: clock.now });
    runLoopback([peers[0]], hub, 30);
    clock.t += 999;
    peers[0].mgr.doGameTurn(0);
    expect(sentOfType(hub, 'pa', 'lan-game-links')).toEqual([]);
    clock.t++;
    peers[0].mgr.doGameTurn(0);
    expect(sentOfType(hub, 'pa', 'lan-game-links')[0].unheard).toEqual(['pb']);
    runLoopback(peers, hub, 30);
    expect(sentOfType(hub, 'pa', 'lan-game-links').map(m => m.unheard)).toEqual([['pb'], []]);
});

test('a relay sends the retained batches, then the new ones', () => {
    const { hub, peers } = makeLoopbackPeers(NAMES3, SHIPPED, true, { now: () => 0 });
    runLoopback(peers, hub, 30);
    hub.closeLink('pa', 'pb');
    hub.flush();
    runLoopback(peers, hub, 40);
    const sent = sentOfType(hub, 'pc', 'lan-game-relay').filter(m => m.peerId === 'pa');
    expect(sent.map(m => m.batches.map((b: any) => b.tick))).toEqual([[5,10,15,20,25,30,35,40],[45],[50]]);
});

test('a 4-peer chain A-B-C-D stays in sync', () => {
    const { hub, peers } = makeLoopbackPeers(NAMES4, SHIPPED, true, { now: () => 0 });
    hub.closeLink('pa', 'pc');
    hub.closeLink('pa', 'pd');
    hub.closeLink('pb', 'pd');
    runLoopback(peers, hub, 150, scriptedInput({ pa: [[5, 3]], pd: [[20, 4]] }));
    inSync(peers, 150);
});

test('a closed peer is voted out at the first missing turn', () => {
    const { hub, peers } = makeLoopbackPeers(NAMES2, SHIPPED, true, { now: () => 0 });
    runLoopback(peers, hub, 20);
    hub.disconnect('pb');
    runLoopback([peers[0]], hub, 35);
    expect(sentOfType(hub, 'pa', 'lan-game-vote')).toEqual([]);
    expect(peers[0].mgr.doGameTurn(0)).toBe(true);
    expect(sentOfType(hub, 'pa', 'lan-game-vote')[0].kept).toEqual(['pa']);
    expect(drops(peers[0].game)).toEqual(['drop bob@35']);
});

for (const closed of [false, true]) {
    test('a 2-2 split: each half agrees, closed ' + closed, () => {
        const clock = manualClock();
        const { peers, hub } = makeLoopbackPeers(NAMES4, SHIPPED, true, { now: clock.now });
        runLoopback(peers, hub, 20);
        for (const a of ['pa','pb']) for (const b of ['pc','pd']) {
            if (closed) hub.closeLink(a, b);
            else hub.cutLink(a, b);
        }
        runLoopback(peers, hub, 150);
        if (!closed) clock.t += 60000;
        runLoopback(peers, hub, 150);
        inSync(peers.slice(0,2), 150, ['drop carol@35', 'drop dave@35']);
        inSync(peers.slice(2), 150, ['drop alice@35', 'drop bob@35']);
        expect(sentOfType(hub, 'pa', 'lan-game-vote')[0].kept).toEqual(['pa','pb']);
    });
}

const base = { gameId: 'game-test', fromPeerId: 'pb' };
const vote = { ...base, type: 'lan-game-vote', originId: 'pb', round: 0, kept: ['pa','pb'],
    excluded: [{ peerId: 'pc', held: -5, batches: [] }] };
const decision = { ...base, type: 'lan-game-drop', round: 0, kept: ['pa','pb'],
    drops: [{ peerId: 'pc', fromTick: 0, batches: [] }] };
const links = { ...base, type: 'lan-game-links', originId: 'pb', seq: 1, closed: ['pc'], unheard: [] };
const relay = { ...base, type: 'lan-game-relay', peerId: 'pc', batches: [] };

test('a vote against me is not a decision', () => {
    const { hub, peers } = makeLoopbackPeers(NAMES3, SHIPPED, true, { now: () => 0 });
    hub.transport('pb').sendAppMessage!('pa', { ...vote, kept: ['pb','pc'], excluded: [{ peerId: 'pa', held: -5, batches: [] }] });
    hub.flush();
    expect(sentOfType(hub, 'pa', 'lan-game-vote')).toHaveLength(1);
    expect(peers[0].session.getSnapshot().suspectedDropPeerIds).toEqual([]);
    expect(peers[0].session.isLocalDropped()).toBe(false);
});

test('a peer that decided the larger set learns it is out', () => {
    const { hub, peers } = makeLoopbackPeers(NAMES4, SHIPPED, true, { now: () => 0 });
    const events = recordLocalDropped(peers[0]);
    const b = hub.transport('pb');
    b.sendAppMessage!('pa', { ...decision, kept: ['pa','pb','pd'] });
    b.sendAppMessage!('pa', { ...decision, kept: ['pb','pd'], drops: [...decision.drops, { peerId: 'pa', fromTick: 0, batches: [] }] });
    hub.flush();
    expect(events).toHaveLength(1);
});

test('a stale vote after a decision changes nothing', () => {
    const { hub, peers } = makeLoopbackPeers(NAMES4, SHIPPED, true, { now: () => 0 });
    const b = hub.transport('pb');
    b.sendAppMessage!('pa', { ...decision, kept: ['pa','pb','pd'] });
    hub.flush();
    const before = peers[0].session.getSnapshot();
    expect(before.agreedDropTicks).toEqual({ pc: 0 });
    const extra = { peerId: 'pd', batches: [] };
    b.sendAppMessage!('pa', { ...vote, excluded: [...vote.excluded, { ...extra, held: -5 }] });
    b.sendAppMessage!('pa', { ...decision, drops: [...decision.drops, { ...extra, fromTick: 0 }] });
    hub.flush();
    expect(peers[0].session.getSnapshot()).toEqual(before);
});

for (const [rule, message] of Object.entries({
    sender: { ...vote, fromPeerId: 'pc' },
    origin: { ...links, originId: 'px' },
    author: { ...relay, peerId: 'px' },
    closed: { ...links, closed: ['px'] },
    unheard: { ...links, unheard: ['px'] },
    duplicate: { ...links, unheard: ['pa','pa'] },
    oversized: { ...links, closed: ['pa','pb','pc','px'] },
    negative: { ...links, seq: -1 },
    fractional: { ...links, seq: 0.1 },
    shape: { ...links, closed: null },
    batches: { ...relay, batches: {} },
    voteOrigin: { ...vote, originId: 'px' },
    negativeRound: { ...vote, round: -1 },
    fractionalRound: { ...decision, round: 1.1 },
    future: { ...vote, round: 4 },
    absentOrigin: { ...vote, originId: 'pc' },
    absentSender: { ...decision, kept: ['pa','pc'], drops: [{ peerId: 'pb', fromTick: 5, batches: [] }] },
    empty: { ...vote, excluded: [] },
    emptyDrops: { ...decision, drops: [] },
    nullEntry: { ...vote, excluded: [null] },
    overlap: { ...decision, kept: ['pb','pc'] },
    unknown: { ...vote, kept: ['px','pb'] },
    repeated: { ...vote, kept: ['pb','pb'] },
    repeatedDrop: { ...decision, kept: ['pb'], drops: [...decision.drops, ...decision.drops] },
    partial: { ...vote, kept: ['pb'] },
    partialDrop: { ...decision, kept: ['pb'] },
    badBatches: { ...vote, excluded: [{peerId:'pc',held:0,batches:null}] },
    ...Object.fromEntries([-10, 1.5, 7, 40].map(held => ['held' + held, { ...vote, excluded: [{peerId:'pc', held, batches:[]}] }])),
    ...Object.fromEntries([-5, 1.5, 7, 45].map(fromTick => ['tick' + fromTick, { ...decision, drops: [{peerId:'pc', fromTick, batches:[]}] }])),
})) {
    test('a malformed drop message is ignored: ' + rule, () => {
        const { hub, peers } = makeLoopbackPeers(NAMES3, SHIPPED, true, { now: () => 0 });
        const before = peers[0].session.getSnapshot();
        const warn = spyOn(console, 'warn').mockImplementation(() => {});
        try {
            hub.transport('pb').sendAppMessage!('pa', message);
            hub.flush();
            expect(warn).toHaveBeenCalledTimes(1);
            expect(peers[0].session.getSnapshot()).toEqual(before);
            expect(hub.sent.filter(m => m.from === 'pa')).toEqual([]);
        } finally { warn.mockRestore(); }
    });
}

test('a future vote is checked when its round starts', () => {
    const { hub, peers } = makeLoopbackPeers(NAMES4, SHIPPED, true, { now: () => 0 });
    const b = hub.transport('pb');
    b.sendAppMessage!('pa', { ...vote, round: 1, excluded: [{peerId:'pd', held: 40, batches:[]}] });
    hub.flush();
    expect(sentOfType(hub, 'pa', 'lan-game-vote')).toHaveLength(1);
    b.sendAppMessage!('pa', { ...decision, kept: ['pa','pb','pd'] });
    hub.flush();
    expect(peers[0].session.getSnapshot().agreedDropTicks).toEqual({pc:0});
    b.sendAppMessage!('pa', { ...vote, round: 1, excluded: [{ peerId: 'pd', held: 0, batches: [] }] });
    hub.flush();
    expect(peers[0].session.getSnapshot().agreedDropTicks).toEqual({pc:0, pd:5});
});

test('one bad batch does not discard the good one', () => {
    const { hub, peers } = makeLoopbackPeers(NAMES3, SHIPPED, true, { now: () => 0 });
    const batch = { tick: 0, actionData: 'AA==', turnId: 'test' };
    hub.transport('pb').sendAppMessage!('pa', { ...relay, batches: [null, {...batch, actionData:'!'}, batch] });
    hub.flush();
    expect(peers[0].session.getSnapshot().batchPeerIdsByTick[0]).toEqual(['pc']);
});

for (const scene of ['i', 'ii', 'iii']) {
    test('the first decider dies ' + scene + (scene === 'iii' ? ': a second silent peer shrinks the vote, a peer that shrank further takes the decision of a kept peer' : ''), () => {
        const clock = manualClock();
        const { hub, peers } = makeLoopbackPeers(NAMES4, SHIPPED, true, { now: clock.now });
        runLoopback(peers, hub, 20);
        const [a,b,c] = peers;
        runLoopback([a,b,c], hub, 100);
        clock.t += 60000;
        b.mgr.doGameTurn(0);
        hub.deliverLink('pb','pc');
        hub.deliverLink('pb','pa');
        hub.deliverLink('pc','pa');
        expect(sentOfType(hub,'pa','lan-game-drop')[0].kept).toEqual(['pa','pb','pc']);
        if (scene !== 'ii') hub.deliverLink('pa','pb');
        if (scene === 'iii') {
            clock.t += 59999;
            c.mgr.doGameTurn(0);
            expect(c.session.getSnapshot().suspectedDropPeerIds).toEqual(['pd']);
            clock.t++;
            c.mgr.doGameTurn(0);
            expect(c.session.getSnapshot().suspectedDropPeerIds).toEqual(['pa','pd']);
            while (a.game.currentTick <= 40 && a.mgr.doGameTurn(0)) { /* A sends 55 */ }
            hub.deliverLink('pa','pc');
            hub.deliverLink('pa','pb');
            expect(c.session.getSnapshot().batchPeerIdsByTick[55] ?? []).not.toContain('pa');
            expect(b.session.getSnapshot().batchPeerIdsByTick[55]).toContain('pa');
            hub.deliverLink('pb','pc');
            expect(sentOfType(hub,'pc','lan-game-links').some(m => m.unheard.includes('pa'))).toBe(true);
            hub.deliverLink('pc','pb');
            hub.deliverLink('pb','pc');
            expect(c.session.getSnapshot().batchPeerIdsByTick[55]).toContain('pa');
        }
        hub.disconnect('pa');
        runLoopback([b,c], hub, 150);
        inSync([b,c], 150, ['drop dave@35', 'drop alice@' + (scene === 'iii' ? 60 : 55)]);
    });
}

test('own origin, stale links and dropped senders cannot restart a flood', () => {
    const { peers, hub } = makeLoopbackPeers(NAMES3, SHIPPED, true, { now: () => 0 });
    const b = hub.transport('pb');
    const c = hub.transport('pc');
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
        b.sendAppMessage!('pa', { ...links, originId: 'pa' });
        b.sendAppMessage!('pa', { ...vote, originId: 'pa' });
        b.sendAppMessage!('pa', links);
        b.sendAppMessage!('pa', { ...links, seq: 0 });
        b.sendAppMessage!('pa', decision);
        hub.deliverLink('pb','pa');
        expect(sentOfType(hub,'pa','lan-game-links')).toHaveLength(1);
        expect(sentOfType(hub,'pa','lan-game-vote')).toEqual([]);
        const before = hub.sent.length;
        for (const m of [links, relay, vote, decision]) {
            c.sendAppMessage!('pa', { ...m, fromPeerId: 'pc', seq: 2, round: 1 });
        }
        hub.deliverLink('pc','pa');
        expect(hub.sent.length).toBe(before + 4);
        expect(warn).not.toHaveBeenCalled();
        expect(peers[0].session.getSnapshot().agreedDropTicks).toEqual({ pc: 0 });
    } finally { warn.mockRestore(); }
});

test('a decision from an excluded peer cannot put me out', () => {
    const { hub, peers } = makeLoopbackPeers(NAMES4, SHIPPED, true, { now: () => 0 });
    hub.transport('pb').sendAppMessage!('pa', { ...vote, kept: ['pa','pb','pd'] });
    hub.deliverLink('pb','pa');
    expect(peers[0].session.getSnapshot().suspectedDropPeerIds).toEqual(['pc']);
    hub.transport('pc').sendAppMessage!('pa', { ...decision, fromPeerId: 'pc', kept: ['pb','pc','pd'],
        drops: [{ peerId: 'pa', fromTick: 0, batches: [] }] });
    hub.deliverLink('pc','pa');
    expect(peers[0].session.isLocalDropped()).toBe(false);
});

test('a failed unicast logs the link and does not escape the handler', () => {
    const { hub, peers } = makeLoopbackPeers(NAMES3, SHIPPED, true, { now: () => 0 });
    runLoopback(peers, hub, 20);
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    const send = spyOn((peers[0].session as any).transport, 'sendAppMessage').mockImplementation(() => { throw Error('closed'); });
    try {
        hub.transport('pb').sendAppMessage!('pa', links);
        hub.deliverLink('pb','pa');
        expect(warn).toHaveBeenCalledWith('[lan-match] relay-failed', expect.objectContaining({ to: 'pb', peerId: 'pc' }));
    } finally { send.mockRestore(); warn.mockRestore(); }
});

test('restoring a frozen author requests retained batches even on a closed link', () => {
    const { hub, peers } = makeLoopbackPeers(NAMES4, SHIPPED, true, { now: () => 0 });
    runLoopback(peers, hub, 20);
    hub.closeLink('pa', 'pc');
    hub.deliverLink('pa', 'pb');
    hub.deliverLink('pb', 'pa');
    hub.deliverLink('pa','pd');
    // Exercise R8 directly with a frozen C and a decision that restores C.
    hub.transport('pd').sendAppMessage!('pa', { ...vote, fromPeerId: 'pd', originId: 'pd', kept: ['pa','pb','pd'],
        excluded: [{ peerId: 'pc', held: 30, batches: [] }] });
    hub.deliverLink('pd','pa');
    peers[2].mgr.doGameTurn(0);
    hub.deliverLink('pc','pd');
    hub.deliverLink('pc','pb');
    hub.deliverLink('pb','pa');
    expect(peers[0].session.getSnapshot().batchPeerIdsByTick[35] ?? []).not.toContain('pc');
    hub.transport('pc').sendAppMessage!('pd', { ...decision, fromPeerId:'pc', kept: ['pa','pc','pd'],
        drops: [{ peerId:'pb', fromTick:35, batches:[] }] });
    hub.deliverLink('pc','pd');
    hub.deliverLink('pd','pa');
    hub.deliverLink('pa','pd');
    hub.deliverLink('pd','pa');
    expect(peers[0].session.getSnapshot().batchPeerIdsByTick[35]).toContain('pc');
});

for (const delayed of [false, true]) {
    test('one decision restores two authors, delayed relay ' + delayed, () => {
        const clock = manualClock();
        const { peers, hub } = makeLoopbackPeers({ ...NAMES4, pe: 'eve' }, SHIPPED, true, { now: clock.now });
        runLoopback(peers, hub, 20);
        const [a, b, c, d] = peers;
        hub.closeLink('pa', 'pd');
        runLoopback([a, b], hub, 50);
        clock.t += 1000;
        a.mgr.doGameTurn(0);
        hub.deliverLink('pa', 'pb');
        expect(sentOfType(hub, 'pa', 'lan-game-links').at(-1).unheard).toEqual(['pc', 'pe']);
        const kept = ['pa', 'pb', 'pc', 'pd'];
        hub.transport('pb').sendAppMessage!('pa', { ...vote, kept, excluded: [{ peerId: 'pe', held: 30, batches: [] }] });
        hub.deliverLink('pb', 'pa');
        clock.t += PEER_TIMEOUT_MILLIS;
        a.mgr.doGameTurn(0);
        expect(a.session.getSnapshot().suspectedDropPeerIds).toEqual(['pc', 'pd', 'pe']);
        for (const p of [c, d]) {
            p.mgr.doGameTurn(0);
            hub.deliverLink(p.peerId, 'pb');
        }
        hub.deliverLink('pb', 'pa');
        if (delayed) clock.t += PEER_TIMEOUT_MILLIS;
        hub.transport('pc').sendAppMessage!('pb', { ...decision, fromPeerId: 'pc', kept,
            drops: [{ peerId: 'pe', fromTick: 35, batches: [] }] });
        hub.deliverLink('pc', 'pb');
        hub.deliverLink('pb', 'pa');
        if (delayed) {
            a.mgr.doGameTurn(0);
            expect(a.session.getSnapshot().suspectedDropPeerIds).toEqual([]);
        }
        hub.deliverLink('pa', 'pb');
        hub.deliverLink('pb', 'pa');
        expect(a.session.getSnapshot().batchPeerIdsByTick[35]).toEqual(expect.arrayContaining(['pc', 'pd']));
        runLoopback([a, b, c, d], hub, 150);
        inSync([a, b, c, d], 150, ['drop eve@35']);
    });
}

test('a restored author already unheard gets a fresh relay request', () => {
    const clock = manualClock();
    const { hub, peers } = makeLoopbackPeers(NAMES4, SHIPPED, true, { now: clock.now });
    runLoopback(peers, hub, 20);
    const [a,b,c] = peers;
    runLoopback([a,b], hub, 50);
    clock.t += 1000;
    a.mgr.doGameTurn(0);
    hub.deliverLink('pa','pb');
    expect(sentOfType(hub,'pa','lan-game-links')[0].unheard).toEqual(['pc','pd']);
    // B voted to keep A, B and C. A adopts, then times out waiting for C.
    const fromB = hub.transport('pb');
    fromB.sendAppMessage!('pa', { ...vote, kept: ['pa','pb','pc'], excluded: [{ peerId: 'pd', held: 30, batches: [] }] });
    hub.deliverLink('pb','pa');
    clock.t += 60000;
    a.mgr.doGameTurn(0);
    expect(a.session.getSnapshot().suspectedDropPeerIds).toEqual(['pc','pd']);
    c.mgr.doGameTurn(0);
    hub.deliverLink('pc','pb');
    hub.deliverLink('pb','pa');
    expect(a.session.getSnapshot().batchPeerIdsByTick[35]).not.toContain('pc');
    hub.transport('pc').sendAppMessage!('pb', { ...decision, fromPeerId: 'pc', kept: ['pa','pb','pc'],
        drops: [{ peerId: 'pd', fromTick: 35, batches: [] }] });
    hub.deliverLink('pc','pb');
    hub.deliverLink('pb','pa');
    hub.deliverLink('pa','pb');
    hub.deliverLink('pb','pa');
    expect(a.session.getSnapshot().batchPeerIdsByTick[35]).toContain('pc');
});
