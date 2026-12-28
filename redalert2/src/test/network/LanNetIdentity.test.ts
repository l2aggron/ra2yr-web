import { NO_TEAM_ID, OBS_COUNTRY_ID } from '@/game/gameopts/constants';
import { describe, expect, test } from 'bun:test';
import { LanMeshSession, LanMeshLogEntry } from '@/network/lan/LanMeshSession';
import { LanRoomSession } from '@/network/lan/LanRoomSession';
import {
    buildId,
    compareNetIdentity,
    createNetIdentity,
    describeNetRejection,
    NET_PROTOCOL_VERSION,
} from '@/network/lan/NetIdentity';
import { shouldSurfaceLogEntry } from '@/gui/screen/mainMenu/lan/component/LanSetup';
import { version } from '@/version';

// Task net-determinism-gate: a peer whose hello carries another identity never joins the room.

const LOCAL = createNetIdentity(0xabcdef12);

function peer(id: string) {
    return { id, name: `Player-${id}` };
}

// Does not seed `members`: a link's peer enters the member list only through its hello, as in production.
function makeLink(session: LanMeshSession, id: string, role: string) {
    const sent: any[] = [];
    const state = { closed: false };
    const channel = {
        readyState: 'open',
        send: (text: string) => sent.push(JSON.parse(text)),
        close: () => { state.closed = true; },
    };
    const context: any = {
        key: `key-${id}`,
        peer: peer(id),
        pc: { close() {} },
        channel,
        role,
        status: 'connected',
        verified: false,
    };
    const s = session as any;
    s.linksByKey.set(context.key, context);
    s.directLinks.set(id, context);
    return { context, sent, state };
}

function setup() {
    const session = new LanMeshSession([], LOCAL);
    session.ensureLocalRoom();
    const logs: LanMeshLogEntry[] = [];
    session.onLog.subscribe((entry) => logs.push(entry));
    const feed = (context: any, envelope: unknown) => (session as any).handleEnvelopeText(context, JSON.stringify(envelope));
    const roomId = session.getSnapshot().roomId;
    const hello = (id: string, identity: unknown) => ({
        type: 'hello', roomId, self: peer(id), members: [peer(id), peer('stranger')], identity,
    });
    return { session, logs, feed, hello, roomId };
}

describe('LanMeshSession identity handshake', () => {
    test('AC-1: the hello a link sends on open carries our identity', () => {
        const { session } = setup();
        const link = makeLink(session, 'a', 'inviter');
        (session as any).handleLinkOpened(link.context);
        expect(link.sent).toHaveLength(1);
        expect(link.sent[0].type).toBe('hello');
        expect(link.sent[0].identity).toEqual(LOCAL);
        expect(LOCAL.protocol).toBe(NET_PROTOCOL_VERSION);
    });

    test.each([
        ['protocol', { ...LOCAL, protocol: 99 }],
        ['build', { ...LOCAL, build: '9.9.9+other' }],
        ['data', { ...LOCAL, data: '00000001' }],
        ['missing', undefined],
        ['missing', { protocol: 1 }],
    ])('AC-2: a hello with a bad identity (%s) is rejected, closed and not merged', (reason, identity) => {
        const { session, logs, feed, hello } = setup();
        const link = makeLink(session, 'a', 'inviter');
        feed(link.context, hello('a', identity));
        const reject = link.sent.find((e) => e.type === 'reject');
        expect(reject.reason).toBe(reason);
        expect(reject.identity).toEqual(LOCAL);
        expect(link.state.closed).toBe(true);
        expect(link.context.verified).toBe(false);
        const s = session as any;
        expect(s.linksByKey.size).toBe(0);
        expect(s.directLinks.size).toBe(0);
        expect(s.members.has('a')).toBe(false);
        expect(s.members.has('stranger')).toBe(false);
        const error = logs.find((l) => l.level === 'error');
        expect(error?.text).toContain('refused');
        if (identity && reason !== 'missing') {
            const field = reason as 'protocol' | 'build' | 'data';
            expect(error!.text).toContain(String(LOCAL[field]));
            expect(error!.text).toContain(String((identity as any)[field]));
        }
        else {
            expect(error!.text).toContain('no build identity');
        }
    });

    // Task input-delay AC-7: the ping/pong envelopes and the schedule in the launch descriptor
    // raised the protocol to 2, so a build that speaks protocol 1 is refused at the hello.
    // Task peer-timeout AC-16: the drop report and decision envelopes, and the turn message
    // without its drop list, raised it to 3, so a build that speaks protocol 2 is refused too.
    test('protocol version 3', () => {
        expect(NET_PROTOCOL_VERSION).toBe(3);
        const { session, feed, hello } = setup();
        const link = makeLink(session, 'old', 'inviter');
        feed(link.context, hello('old', { ...LOCAL, protocol: 2 }));
        expect(link.sent.find((e) => e.type === 'reject')?.reason).toBe('protocol');
        expect(link.context.verified).toBe(false);
        expect(link.state.closed).toBe(true);
        expect((session as any).members.has('old')).toBe(false);
    });

    test('input-delay AC-7: a peer of protocol version 1 is refused', () => {
        const { session, feed, hello } = setup();
        const link = makeLink(session, 'old', 'inviter');
        feed(link.context, hello('old', { ...LOCAL, protocol: 1 }));
        expect(link.sent.find((e) => e.type === 'reject')?.reason).toBe('protocol');
        expect(link.context.verified).toBe(false);
        expect(link.state.closed).toBe(true);
        expect((session as any).members.has('old')).toBe(false);
    });

    test('AC-2: a matching hello verifies the link and merges its members', () => {
        const { session, feed, hello } = setup();
        const link = makeLink(session, 'a', 'inviter');
        feed(link.context, hello('a', LOCAL));
        expect(link.context.verified).toBe(true);
        expect((session as any).members.has('stranger')).toBe(true);
        expect(link.sent.some((e) => e.type === 'reject')).toBe(false);
    });

    test('AC-3: until the hello matches, every other message is dropped', () => {
        const { session, feed, hello } = setup();
        const received: unknown[] = [];
        session.onAppMessage.subscribe((msg) => received.push(msg));
        const link = makeLink(session, 'a', 'inviter');
        const appMessage = { type: 'app-message', roomId: 'x', from: peer('a'), payload: { n: 1 } };
        feed(link.context, appMessage);
        feed(link.context, { type: 'room-sync', roomId: 'x', members: [peer('ghost')] });
        expect(received).toHaveLength(0);
        expect((session as any).members.has('ghost')).toBe(false);
        feed(link.context, hello('a', LOCAL));
        feed(link.context, appMessage);
        expect(received).toHaveLength(1);
    });

    test('AC-4: the inviter announces a new member only after its hello matched', () => {
        const { session, feed, hello } = setup();
        const old = makeLink(session, 'old', 'inviter');
        feed(old.context, hello('old', LOCAL));
        old.sent.length = 0;

        const bad = makeLink(session, 'bad', 'inviter');
        feed(bad.context, hello('bad', { ...LOCAL, data: 'ffffffff' }));
        expect(old.sent.some((e) => e.type === 'member-join' || e.type === 'mesh-connect-request')).toBe(false);

        const good = makeLink(session, 'good', 'inviter');
        (session as any).handleLinkOpened(good.context);
        expect(old.sent.some((e) => e.type === 'member-join')).toBe(false);
        feed(good.context, hello('good', LOCAL));
        expect(old.sent.filter((e) => e.type === 'member-join').map((e) => e.member.id)).toEqual(['good']);
        expect(old.sent.filter((e) => e.type === 'mesh-connect-request').map((e) => e.target.id)).toEqual(['good']);
        expect(old.sent.some((e) => e.type === 'member-join' && e.member.id === 'bad')).toBe(false);
    });

    test('AC-5: a reject is logged, the link closed, and the joiner leaves the room', () => {
        const { session, logs, feed, roomId } = setup();
        const link = makeLink(session, 'host', 'joiner');
        feed(link.context, { type: 'reject', roomId, reason: 'build', identity: { ...LOCAL, build: '9.9.9+other' } });
        const error = logs.find((l) => l.level === 'error');
        expect(error?.text).toContain('refused the connection');
        expect(error?.text).toContain('different game build');
        expect(error?.text).toContain('9.9.9+other');
        expect(link.state.closed).toBe(true);
        expect((session as any).linksByKey.size).toBe(0);
        expect(session.getSnapshot().isInRoom).toBe(false);
    });

    test('AC-2/AC-5: a joiner whose own check refuses the inviter leaves the room', () => {
        const { session, logs, feed, hello } = setup();
        const link = makeLink(session, 'host', 'joiner');
        feed(link.context, hello('host', { ...LOCAL, build: '9.9.9+other' }));
        expect(link.sent.find((e) => e.type === 'reject')?.reason).toBe('build');
        expect(logs.some((l) => l.level === 'error' && l.text.includes('refused'))).toBe(true);
        expect(link.state.closed).toBe(true);
        expect(session.getSnapshot().isInRoom).toBe(false);
    });

    test('AC-5: a reject on a mesh link closes it but keeps the room', () => {
        const { session, feed, roomId } = setup();
        const link = makeLink(session, 'mate', 'mesh-offerer');
        feed(link.context, { type: 'reject', roomId, reason: 'data', identity: { ...LOCAL, data: '00000001' } });
        expect(link.state.closed).toBe(true);
        expect((session as any).directLinks.has('mate')).toBe(false);
        expect(session.getSnapshot().isInRoom).toBe(true);
    });
});

describe('a peer is listed only after its hello matched', () => {
    // Drives the real inviter path: acceptJoinResponse registers the link for the joiner.
    async function joinThroughResponse() {
        const { session, feed, hello, roomId } = setup();
        const sent: any[] = [];
        const state = { closed: false };
        const context: any = {
            key: 'key-joiner',
            peer: undefined,
            pc: { setRemoteDescription: async () => {}, close() {} },
            channel: { readyState: 'open', send: (text: string) => sent.push(JSON.parse(text)), close: () => { state.closed = true; } },
            role: 'inviter',
            status: 'connected',
            verified: false,
        };
        const s = session as any;
        s.linksByKey.set(context.key, context);
        s.pendingInvite = { inviteId: 'inv', context };
        await s.acceptJoinResponse({ inviterPeerId: s.self.id, inviteId: 'inv', joiner: peer('joiner'), description: {} });
        const ids = () => session.getSnapshot().members.map((m) => m.id);
        return { session, feed, hello, context, sent, state, ids, s };
    }

    test('before the hello the joiner is not a member, after a matching hello it is', async () => {
        const { s, feed, hello, context, ids } = await joinThroughResponse();
        expect(s.directLinks.get('joiner')).toBe(context);
        expect(ids()).not.toContain('joiner');
        s.handleLinkOpened(context);
        expect(ids()).not.toContain('joiner');
        feed(context, hello('joiner', LOCAL));
        expect(ids()).toContain('joiner');
    });

    test('the snapshot counts a link still in the handshake as pending', async () => {
        const { session, feed, hello, context } = await joinThroughResponse();
        expect(session.getSnapshot().pendingPeerCount).toBe(1);
        feed(context, hello('joiner', LOCAL));
        expect(session.getSnapshot().pendingPeerCount).toBe(0);
    });

    test('the host cannot start while a joiner is still in the handshake', () => {
        const session = new LanMeshSession([], LOCAL);
        const room = new LanRoomSession(session, {} as any, {} as any) as any;
        const self = session.getSelf();
        room.roomState = {
            hostPeerId: self.id,
            humanAssignments: [{ peerId: self.id, slotIndex: 0, name: self.name }, { peerId: 'b', slotIndex: 1, name: 'B' }],
            gameOpts: { mapOfficial: true, humanPlayers: [{ countryId: 0, teamId: NO_TEAM_ID }, { countryId: 1, teamId: NO_TEAM_ID }], aiPlayers: [{ countryId: 2, teamId: 3 }] },
            mapTransferStateByPeerId: {},
        };
        const members = [{ ...self, isSelf: true, isDirect: true, status: 'self' }, { ...peer('b'), isSelf: false, isDirect: true, status: 'connected' }];
        room.lastMeshSnapshot = { ...session.getSnapshot(), members, pendingPeerCount: 1 };
        expect(room.canStart()).toBe(false);
        room.lastMeshSnapshot = { ...session.getSnapshot(), members, pendingPeerCount: 0 };
        expect(room.canStart()).toBe(true);
        // Both players join the computer's team D: no hostile pair is left. An observer is no side.
        const { humanPlayers } = room.roomState.gameOpts;
        for (const player of humanPlayers) player.teamId = 3;
        expect(room.canStart()).toBe(false);
        expect(() => room.startGame(undefined)).toThrow('not ready');
        humanPlayers[1].teamId = 0;
        expect(room.canStart()).toBe(true);
        humanPlayers[1].countryId = OBS_COUNTRY_ID;
        expect(room.canStart()).toBe(false);
    });

    test('a mismatching hello never lists the joiner', async () => {
        const { feed, hello, context, ids, state } = await joinThroughResponse();
        feed(context, hello('joiner', { ...LOCAL, data: '00000001' }));
        expect(ids()).not.toContain('joiner');
        expect(ids()).not.toContain('stranger');
        expect(state.closed).toBe(true);
    });
});

describe('NetIdentity', () => {
    test('compareNetIdentity: undefined on a match, first differing field otherwise', () => {
        expect(compareNetIdentity(LOCAL, { ...LOCAL })).toBeUndefined();
        expect(compareNetIdentity(LOCAL, { ...LOCAL, protocol: NET_PROTOCOL_VERSION + 1, build: 'x' })?.reason).toBe('protocol');
        expect(compareNetIdentity(LOCAL, null)?.reason).toBe('missing');
        expect(compareNetIdentity(LOCAL, { protocol: '1', build: 'a', data: 'b' })?.reason).toBe('missing');
    });

    test('createNetIdentity: data is the mod hash as unsigned 8-digit hex', () => {
        expect(createNetIdentity(255).data).toBe('000000ff');
        expect(createNetIdentity(-1).data).toBe('ffffffff');
    });

    test('describeNetRejection names the reason and both values', () => {
        expect(describeNetRejection('build', 'A', 'B')).toBe('different game build (ours A, theirs B)');
        expect(describeNetRejection('data', 'A', 'B')).toContain('different game data (rules, art or AI files)');
        expect(describeNetRejection('missing')).toBe('no build identity');
    });

    test('AC-7: without the vite define the build id is <version>+dev', () => {
        expect(buildId()).toBe(`${version}+dev`);
        expect(createNetIdentity(1).build).toBe(`${version}+dev`);
    });
});

describe('LAN screen log filter', () => {
    test('AC-6: every error entry is surfaced, even with no keyword in its text', () => {
        expect(shouldSurfaceLogEntry({ level: 'error', text: 'Connection to Bob refused: different game build.' })).toBe(true);
        expect(shouldSurfaceLogEntry({ level: 'info', text: 'Bob joined the room.' })).toBe(false);
        expect(shouldSurfaceLogEntry({ level: 'warn', text: 'Data channel closed.' })).toBe(true);
    });
});
