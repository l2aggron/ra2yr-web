import { expect, test } from 'bun:test';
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
    const peers: LanDropAgreement[] = ids.map((id, i) => new LanDropAgreement(id, ids, 5, vote => {
        const all = [...vote.kept, ...vote.excluded.map(e => e.peerId)];
        return all.length === peers[i].members.length && peers[i].members.every(member => all.includes(member));
    }));
    type Links = { type: 'links'; origin: string; closed: string[] };
    const seen = ids.map(() => new Map<string, number>());
    function link(i: number, m: Links, via?: string) {
        if (!live(i) || (seen[i].get(m.origin) ?? 0) >= m.closed.length) return;
        seen[i].set(m.origin, m.closed.length);
        peers[i].link(m.origin, m.closed);
        transports[i].broadcastAppMessage(m, via);
    }
    const history = peers.map(() => [] as string[]);
    const transports = ids.map(id => hub.transport(id));
    const live = (i: number) => !dead.has(ids[i]) && !peers[i].out;
    const held = ids.map(() => ids.map(() => pick(5) * 5));
    const freeze = (i: number) => (peerId: string) => ({ peerId, held: held[i][ids.indexOf(peerId)], batches: [] });
    let now = 0;
    const timeoutMillis = 60000;
    // Links never recover. The first loss of a path starts a continuous interval.
    const isolatedSince = ids.map(() => ids.map(() => Infinity));
    const justDecided = new Set<number>();
    const outAt = ids.map(() => Infinity);
    function send(i: number, messages: AgreementMessage[], via?: string) {
        if (peers[i].out) outAt[i] = Math.min(now, outAt[i]);
        for (const m of messages) {
            if (m.type === 'lan-game-drop') {
                justDecided.add(i);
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
            const m = payload as AgreementMessage | Links;
            trace.push(from.id + '>' + ids[i] + ' ' + JSON.stringify(m));
            if (m.type === 'links') link(i, m, from.id);
            else if (m.type === 'lan-game-vote') send(i, p.vote(m, freeze(i)), from.id);
            else send(i, p.decision(from.id, m, freeze(i)));
        });
    });

    function reaches(src: string, dst: string, members: string[], openOnly = false) {
        const reached = new Set([src]);
        for (const from of reached) {
            if (dead.has(from)) continue;
            for (const to of members) {
                const blocked = openOnly ? closed[ids.indexOf(from)].includes(to) || closed[ids.indexOf(to)].includes(from)
                    : cuts.has(from + to);
                if (!dead.has(to) && !blocked) reached.add(to);
            }
        }
        return reached.has(dst);
    }

    function poll(i: number, timeout: boolean) {
        const p = peers[i];
        if (!live(i)) return () => {};
        // Out peers no longer submit batches or forward another author's turns.
        const active = (j: number) => peers[j].members.filter(id => live(ids.indexOf(id)));
        // Before a relay arrives even a bridged author can miss a direct delivery.
        const gap = (j: number, id: string) => peers[j].frozen.has(id) || !live(ids.indexOf(id)) ||
            (!timeout && cuts.has(id + ids[j])) || !reaches(id, ids[j], active(j));
        // The first gap is the turn following the shortest contiguous prefix.
        function tick(j: number) {
            return Math.min(...peers[j].members.filter(id => gap(j, id)).map(id => held[j][ids.indexOf(id)] + 5));
        }
        const at = tick(i);
        const missing = p.members.filter(id => {
            if (id === ids[i]) return false;
            const j = ids.indexOf(id);
            // At (5, 15) a stalled author can submit through its wait tick plus 15.
            if (gap(i, id)) return held[i][j] < at;
            return peers[j].frozen.size > 0 && tick(j) + 15 < at;
        });
        return () => {
            if (!Number.isFinite(at) || !missing.length) return;
            trace.push(ids[i] + '@' + at + (timeout ? ' timeout ' : ' wait ') + missing);
            send(i, p.wait(missing, timeout, freeze(i)));
        };
    }

    const pending: Array<() => void> = [];
    function close(i: number, j: number) {
        hub.closeLink(ids[i], ids[j]);
        for (const [end, other] of [[i, j], [j, i]]) {
            pending.push(() => {
                if (closed[end].includes(ids[other])) return;
                closed[end].push(ids[other]);
                link(end, { type: 'links', origin: ids[end], closed: [...closed[end]] });
            });
        }
    }
    function markIsolated() {
        for (const [src, from] of ids.entries()) {
            for (const [dst, to] of ids.entries()) {
                if (!reaches(from, to, ids)) isolatedSince[src][dst] = Math.min(now, isolatedSince[src][dst]);
            }
        }
    }
    for (let step = 0; step < count; step++) {
        now++;
        const i = pick(count);
        const j = (i + 1 + pick(count - 1)) % count;
        const a = ids[i], b = ids[j];
        const fault = pick(4);
        trace.push(['dead ' + a, 'close ' + a + b, 'silent ' + a + b, 'silent ' + a + '>' + b][fault]);
        if (fault === 0) {
            dead.add(a);
            hub.disconnect(a);
        } else {
            cuts.add(a + b);
            if (fault !== 3) cuts.add(b + a);
            if (fault === 1) {
                close(i, j);
            } else if (fault === 2) hub.cutLink(a, b);
            else hub.silenceDirection(a, b);
        }
        markIsolated();
        for (let k = pick(20) + 1; k > 0; k--) {
            if (k % 3 === 0) pending.shift()?.();
            if (pick(3) === 0 || !hub.deliverNext(pick)) poll(pick(count), false)();
        }
    }
    // One-way silence cannot last until the timeout: ICE consent expires after 30 s without a reply
    // (RFC 7675, 5.1), the sender stops and LanMeshSession closes the link at both ends (plan K-g).
    now += 30000;
    for (let i = 0; i < count; i++) for (let j = i + 1; j < count; j++) {
        const a = ids[i], b = ids[j];
        if (cuts.has(a + b) === cuts.has(b + a)) continue;
        cuts.add(a + b);
        cuts.add(b + a);
        trace.push('consent ' + a + b);
        close(i, j);
    }
    markIsolated();
    for (const notify of pending) notify();
    for (let cycle = 0; cycle < count * 2; cycle++) {
        while (hub.deliverNext(pick)) { /* drain */ }
        now += timeoutMillis + 1;
        // Sample all waits before one timeout can freeze a peer in another wait.
        // Give blocked survivors one step to submit after a decision. The sweep does
        // not model the session clock. LanPeerTimeout tests the vote at 59,999 ms.
        const polls = peers.map((_, i) => poll(i, !justDecided.has(i)));
        justDecided.clear();
        polls.forEach(run => run());
    }
    let pairs = 0;
    const bridged = !dead.size && ids.every(a => ids.every(b => reaches(a, b, ids)));
    for (let i = 0; i < count; i++) {
        const p = peers[i];
        if (bridged && (p.out || history[i].length || p.frozen.size)) {
            throw new Error(JSON.stringify({ seed, count, i, held, history, trace }));
        }
        if (!dead.has(ids[i]) && p.out) {
            for (let j = 0; j < count; j++) {
                if (!live(j) || !reaches(ids[i], ids[j], ids, true)) continue;
                const since = Math.min(isolatedSince[i][j], isolatedSince[j][i]);
                if (outAt[i] - since <= timeoutMillis) {
                    throw new Error(JSON.stringify({ seed, count, i, j, outAt, isolatedSince, held, history, trace }));
                }
            }
        }
        if (!live(i)) continue;
        for (const id of ids) {
            if (p.kept.includes(id) && (!live(ids.indexOf(id)) ||
                (!reaches(id, ids[i], ids) && !reaches(ids[i], id, ids)))) {
                throw new Error(JSON.stringify({ seed, count, i, id, held, history, trace }));
            }
            if (!dead.has(id) && !p.kept.includes(id) && reaches(id, ids[i], ids) && reaches(ids[i], id, ids)) {
                throw new Error(JSON.stringify({ seed, count, i, id, held, history, trace }));
            }
        }
        for (let j = i + 1; j < count; j++) {
            if (!live(j) || !peers[i].kept.includes(ids[j]) || !peers[j].kept.includes(ids[i])) continue;
            if (history[i].length) pairs++;
            if (history[i].join() !== history[j].join() || peers[i].frozen.size || peers[j].frozen.size) {
                throw new Error(JSON.stringify({ seed, count, i, j, history, trace }));
            }
        }
    }
    return pairs;
}

test('seeded sweep', () => {
    for (let count = 3; count <= 5; count++) {
        let pairs = 0;
        for (let seed = 1; seed <= 2000; seed++) pairs += sweep(seed, count);
        console.info('AC-36', count, 'peers:', pairs, 'pairs');
        expect(pairs).toBeGreaterThan(500);
    }
}, 120000); // 7 s on a free machine, 75 s on the loaded laptop
