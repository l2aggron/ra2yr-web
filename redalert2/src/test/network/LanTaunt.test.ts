import { expect, mock, spyOn, test } from 'bun:test';
import { TauntHandler } from '@/gui/screen/game/TauntHandler';
import { TauntPlayback } from '@/gui/screen/game/TauntPlayback';
import { makeLoopbackPeers } from '@/test/support/lanLoopback';

function pair() {
    const { peers, hub } = makeLoopbackPeers({ a: 'Alice', b: 'Bob' }, { turnTicks: 5, inputDelayTicks: 15 });
    const players = ['Americans', 'British'].map((name, i) => ({
        name: ['Alice', 'Bob'][i], country: { name }, defeated: false, isObserver: false,
    }));
    const game = { currentTick: 42, getPlayerByName: (name: string) => players.find(p => p.name === name)! };
    const [a, b] = peers.map(({ session }, i) => {
        const enabled = { value: true };
        const muted = new Set<string>();
        const recordTaunt = mock(() => {});
        const files: string[] = [];
        const playback = new TauntPlayback({
            playWavFile(file: string) { files.push(file); return { stop() {} }; },
        }, { get: async (name: string) => name });
        const handler = new TauntHandler(session, players[i], game, { recordTaunt }, enabled, playback, muted);
        handler.init();
        return { handler, player: players[i], session, enabled, muted, recordTaunt, files };
    });
    return { a, b, hub };
}

test('AC-1, AC-2: play and record the sender country once on both sides', async () => {
    const { a, b } = pair();
    a.handler.sendTaunt(1);
    await Promise.resolve();
    for (const side of [a, b]) {
        expect(side.files).toEqual(['tauam01.wav']);
        expect(side.recordTaunt.mock.calls).toEqual([[42, 'Alice', 1]]);
    }
});

test('AC-3: only the sender waits, up to and including 5000 ms', async () => {
    const { a, b } = pair();
    const clock = spyOn(Date, 'now').mockReturnValue(0);
    try {
        a.handler.sendTaunt(1);
        await Promise.resolve();
        clock.mockReturnValue(5000);
        a.handler.sendTaunt(2);
        clock.mockReturnValue(5001);
        a.handler.sendTaunt(3);
        await Promise.resolve();
        expect(a.files).toEqual(['tauam01.wav', 'tauam03.wav']);
        expect(b.files).toEqual(a.files);
    } finally { clock.mockRestore(); }
});

for (const reason of ['AC-4 defeated', 'AC-5 disabled', 'observer']) {
    test(reason + ' cannot send or play locally', async () => {
        const { a, b, hub } = pair();
        if (reason === 'AC-4 defeated') a.player.defeated = true;
        else if (reason === 'observer') a.player.isObserver = true;
        else a.enabled.value = false;
        a.handler.sendTaunt(1);
        await Promise.resolve();
        expect(hub.sent).toHaveLength(0);
        expect(a.files).toEqual([]);
        expect(b.files).toEqual([]);
        expect(a.recordTaunt).not.toHaveBeenCalled();
    });
}

test('AC-6, AC-7: disabled and muted recipients ignore messages, defeat does not throttle reception', async () => {
    const { a, b } = pair();
    b.enabled.value = false;
    a.session.sendTaunt(1, a.muted);
    await Promise.resolve();
    expect(b.files).toEqual([]);
    b.enabled.value = true;
    b.muted.add('Alice');
    a.session.sendTaunt(2, a.muted);
    await Promise.resolve();
    expect(b.files).toEqual([]);
    b.muted.clear();
    b.player.defeated = true;
    a.session.sendTaunt(3, a.muted);
    a.session.sendTaunt(4, a.muted);
    await Promise.resolve();
    expect(b.files).toEqual(['tauam04.wav']);
    b.handler.dispose();
    a.session.sendTaunt(5, a.muted);
    await Promise.resolve();
    expect(b.recordTaunt.mock.calls).toEqual([[42, 'Alice', 3], [42, 'Alice', 4]]);
});

test('AC-7: a muted peer gets no packet', async () => {
    const { a, b, hub } = pair();
    a.muted.add('Bob');
    a.handler.sendTaunt(8);
    await Promise.resolve();
    expect(a.files).toEqual(['tauam08.wav']);
    expect(hub.sent).toHaveLength(0);
    expect(b.files).toEqual([]);
});

test('AC-8: validate number, game and link before publishing the assigned name', () => {
    const { b, hub } = pair();
    const received: unknown[] = [];
    b.session.onTaunt.subscribe(message => received.push(message));
    const send = (tauntNo: unknown, fromPeerId = 'a', gameId = 'game-test') =>
        hub.transport('a').sendAppMessage!('b', { type: 'lan-game-taunt', gameId, fromPeerId, tauntNo, from: 'Bob' });
    for (const n of [0, 9, 1.5, '2', null, 1, 8]) send(n);
    send(2, 'b');
    send(3, 'a', 'other');
    expect(received).toEqual([{ from: 'Alice', tauntNo: 1 }, { from: 'Alice', tauntNo: 8 }]);
});

function bridged() {
    const { peers: [a, b, c], hub } = makeLoopbackPeers(
        { pa: 'Alice', pb: 'Bob', pc: 'Carol' }, { turnTicks: 5, inputDelayTicks: 15 });
    hub.closeLink('pa', 'pb');
    const bob: unknown[] = [];
    const carol: unknown[] = [];
    b.session.onTaunt.subscribe(message => bob.push(message));
    c.session.onTaunt.subscribe(message => carol.push(message));
    return { a, hub, bob, carol };
}

test('AC-2: one relay delivers Alice once to Bob and hears her once itself', () => {
    const { a, bob, carol } = bridged();
    a.session.sendTaunt(2, new Set());
    expect(bob).toEqual([{ from: 'Alice', tauntNo: 2 }]);
    expect(carol).toEqual(bob);
});

test('AC-7: no forwarding request for muted Bob', () => {
    const { a, hub, bob, carol } = bridged();
    a.session.sendTaunt(2, new Set(['Bob']));
    expect(bob).toEqual([]);
    expect(carol).toEqual([{ from: 'Alice', tauntNo: 2 }]);
    expect(hub.sent.filter(({ payload }) => payload.type === 'lan-game-taunt' && payload.to)).toEqual([]);
});

test('AC-8: discard unknown authors and requests for a second relay', () => {
    const { hub, bob, carol } = bridged();
    const body = { type: 'lan-game-taunt', gameId: 'game-test', tauntNo: 2, to: 'pb' };
    hub.transport('pc').sendAppMessage!('pb', { ...body, fromPeerId: 'pc', originId: 'unknown' });
    hub.transport('pa').sendAppMessage!('pc', { ...body, fromPeerId: 'pa', originId: 'pb' });
    expect(bob).toEqual([]);
    expect(carol).toEqual([]);
    expect(hub.sent.filter(({ payload }) => payload.type === 'lan-game-taunt')).toHaveLength(2);
});

const yuri = { name: 'Alice', country: { name: 'YuriCountry' } };

test('AC-9: replace the playing stream and discard a late load', async () => {
    const stop = mock(() => {});
    const played: string[] = [];
    let finish!: (file: string) => void;
    const pending = new Promise<string>(resolve => { finish = resolve; });
    const playback = new TauntPlayback({
        playWavFile(file: string) { played.push(file); return { stop }; },
    }, { get: (name: string) => name.endsWith('02.wav') ? pending : name });
    await playback.playTaunt(yuri, 1);
    const late = playback.playTaunt(yuri, 2);
    await playback.playTaunt(yuri, 3);
    finish('late');
    await late;
    expect(stop).toHaveBeenCalledTimes(1);
    expect(played).toEqual(['tauyu01.wav', 'tauyu03.wav']);
});

test('AC-11: missing and failed loads each warn once and allow the next taunt', async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    const playWavFile = mock(() => ({ stop() {} }));
    const playback = new TauntPlayback({ playWavFile }, { async get(name: string) {
        if (name === 'tauyu02.wav') throw Error('read failed');
        if (name === 'tauyu03.wav') return name;
    } });
    try {
        for (const n of [1, 2, 3]) await playback.playTaunt(yuri, n);
        expect(warn).toHaveBeenCalledTimes(2);
        expect(playWavFile).toHaveBeenCalledTimes(1);
    } finally { warn.mockRestore(); }
});

test('AC-9, AC-11: a missing file leaves playing and pending audio alone, stop cancels pending audio', async () => {
    const stop = mock(() => {});
    const played: string[] = [];
    let finish!: (file: string) => void;
    const playback = new TauntPlayback({
        playWavFile(file: string) { played.push(file); return { stop }; },
    }, { get: (name: string) => {
        if (name.endsWith('01.wav')) return name;
        if (name.endsWith('02.wav')) return new Promise<string>(resolve => { finish = resolve; });
    } });
    await playback.playTaunt(yuri, 1);
    const pending = playback.playTaunt(yuri, 2);
    await playback.playTaunt(yuri, 3);
    expect(stop).not.toHaveBeenCalled();
    finish('second');
    await pending;
    expect(played).toEqual(['tauyu01.wav', 'second']);
    const cancelled = playback.playTaunt(yuri, 2);
    playback.stop();
    finish('cancelled');
    await cancelled;
    expect(played).toEqual(['tauyu01.wav', 'second']);
});
