import { test } from 'bun:test';
import { LanDropAgreement, type AgreementMessage } from '@/network/lan/LanDropAgreement';
import { LoopbackHub } from '@/test/support/lanLoopback';

// AC-36. Each channel delivers a prefix. Faults can interrupt any flood, including
// the first decision. Once faults stop, drain the queues between timeout intervals.
function sweep(seed: number, count: number) {
    let state = Math.imul(seed, 0x9e3779b1);
    function pick(size: number) {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        return Math.floor((state >>> 0) * size / 2 ** 32);
    }
    const ids = 'ABCDE'.slice(0, count).split('');
    const hub = new LoopbackHub(ids, Object.fromEntries(ids.map(id => [id, id])), true);
    const trace: string[] = [];
    const dead = new Set<string>();
    const cuts = new Set<string>();
    const closed = ids.map(() => [] as string[]);
    const peers = ids.map(id => new LanDropAgreement(id, ids, 5));
    const history = peers.map(() => [] as string[]);
    const transports = ids.map(id => hub.transport(id));
    const live = (i: number) => !dead.has(ids[i]) && !peers[i].out;
    const held = ids.map(() => ids.map(() => pick(5) * 5));
    const freeze = (i: number) => (peerId: string) => ({ peerId, held: held[i][ids.indexOf(peerId)], batches: [] });
    function send(i: number, messages: AgreementMessage[], via?: string) {
        for (const m of messages) {
            if (m.type === 'lan-game-drop') {
                history[i].push(JSON.stringify([m.kept, m.drops.map(d => [d.peerId, d.fromTick])]));
            }
            trace.push(ids[i] + ' ' + JSON.stringify(m));
            transports[i].broadcastAppMessage(m, m.type === 'lan-game-vote' && m.originId !== ids[i] ? via : undefined);
        }
    }
    transports.forEach((transport, i) => {
        transport.onAppMessage.subscribe(({ from, payload }) => {
            const p = peers[i];
            if (!live(i) || !p.members.includes(from.id)) return;
            const m = payload as AgreementMessage;
            trace.push(from.id + '>' + ids[i] + ' ' + JSON.stringify(m));
            if (m.type === 'lan-game-vote') send(i, p.vote(m, freeze(i)), from.id);
            else send(i, p.decision(from.id, m, freeze(i)));
        });
    });

    function poll(i: number, timeout: boolean) {
        const p = peers[i];
        if (!live(i)) return;
        // Ideal relay delivers every reachable author's turn.
        const reached = new Set([ids[i]]);
        for (const src of reached) {
            for (const dst of p.members) {
                if (!dead.has(dst) && !cuts.has(src + dst)) reached.add(dst);
            }
        }
        const missing = p.members.filter(id => !reached.has(id));
        if (missing.length || p.frozen.size) {
            send(i, p.wait(missing, timeout, freeze(i)));
        }
    }

    for (let step = 0; step < count; step++) {
        const i = pick(count);
        const j = (i + 1 + pick(count - 1)) % count;
        const a = ids[i], b = ids[j];
        const fault = pick(3);
        trace.push(['dead ' + a, 'close ' + a + b, 'silent ' + a + b][fault]);
        if (fault === 0) {
            dead.add(a);
            hub.disconnect(a);
        } else {
            cuts.add(a + b);
            cuts.add(b + a);
            if (fault === 1) {
                hub.closeLink(a, b);
                closed[i].push(b);
                closed[j].push(a);
                for (const peer of peers) {
                    peer.link(a, closed[i]);
                    peer.link(b, closed[j]);
                }
            } else hub.cutLink(a, b);
        }
        for (let k = pick(20) + 1; k > 0; k--) {
            if (pick(3) === 0 || !hub.deliverNext(pick)) poll(pick(count), !!pick(2));
        }
    }
    for (let cycle = 0; cycle < count * 2; cycle++) {
        while (hub.deliverNext(pick)) { /* drain */ }
        for (let i = 0; i < count; i++) poll(i, true);
    }
    for (let i = 0; i < count; i++) {
        if (!live(i)) continue;
        for (let j = i + 1; j < count; j++) {
            if (!live(j) || !peers[i].kept.includes(ids[j]) || !peers[j].kept.includes(ids[i])) continue;
            if (history[i].join() !== history[j].join() || peers[i].frozen.size || peers[j].frozen.size) {
                throw new Error(JSON.stringify({ seed, count, i, j, history, trace }));
            }
        }
    }
}

test('seeded sweep', () => {
    for (let count = 3; count <= 5; count++) {
        for (let seed = 1; seed <= 2000; seed++) sweep(seed, count);
    }
}, 20000);
