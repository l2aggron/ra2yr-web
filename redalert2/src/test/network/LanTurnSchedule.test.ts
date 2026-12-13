import { describe, expect, test } from 'bun:test';
import { LanMeshSession } from '@/network/lan/LanMeshSession';
import { LanRoomSession } from '@/network/lan/LanRoomSession';
import { computeInputDelayTicks, decideLanTurnSchedule, isValidTurnSchedule, LAN_TURN_TICKS } from '@/network/lan/LanTurnSchedule';
import { createNetIdentity } from '@/network/lan/NetIdentity';
import { OBS_COUNTRY_ID } from '@/game/gameopts/constants';

// Task input-delay (yr-port 8.3b): the host measures the round trip of its own
// links (AC-2) and decides the turn schedule of the match from the worst one
// (AC-1). Plan and criteria: kflow/tasks/ACTIVE/input-delay/input-delay.md.

const LOCAL = createNetIdentity(0x12345678);

function peer(id: string) {
    return { id, name: `Player-${id}` };
}

/** A mesh with a controllable clock, in a room of its own. */
function setupMesh() {
    const clock = { now: 1000 };
    const mesh = new LanMeshSession([], LOCAL, () => clock.now);
    mesh.ensureLocalRoom();
    const feed = (context: any, envelope: unknown) => (mesh as any).handleEnvelopeText(context, JSON.stringify(envelope));
    const roomId = mesh.getSnapshot().roomId;
    return { mesh, clock, feed, roomId };
}

/** A direct link whose channel records what it sends; its hello verifies it, as in production. */
function addLink(setup: ReturnType<typeof setupMesh>, id: string) {
    const sent: any[] = [];
    const context: any = {
        key: `key-${id}`,
        peer: peer(id),
        pc: { close() {} },
        channel: { readyState: 'open', send: (text: string) => sent.push(JSON.parse(text)), close() {} },
        role: 'inviter',
        status: 'connected',
        verified: false,
    };
    const m = setup.mesh as any;
    m.linksByKey.set(context.key, context);
    m.directLinks.set(id, context);
    setup.feed(context, { type: 'hello', roomId: setup.roomId, self: peer(id), members: [peer(id)], identity: LOCAL });
    return { context, sent };
}

/** One ping on `link` at the current clock, answered `roundTripMillis` later. */
function measure(setup: ReturnType<typeof setupMesh>, link: ReturnType<typeof addLink>, roundTripMillis: number): void {
    (setup.mesh as any).sendPing(link.context);
    const ping = link.sent[link.sent.length - 1];
    expect(ping).toEqual({ type: 'ping', t: setup.clock.now });
    setup.clock.now += roundTripMillis;
    setup.feed(link.context, { type: 'pong', t: ping.t });
    setup.clock.now += 1000;
}

describe('round trip per direct link (input-delay AC-2)', () => {
    test('AC-2: a ping on a direct link is answered with a pong of the same t on that link only', () => {
        const setup = setupMesh();
        const a = addLink(setup, 'a');
        const b = addLink(setup, 'b');
        a.sent.length = 0;
        b.sent.length = 0;
        setup.feed(a.context, { type: 'ping', t: 4242.5 });
        expect(a.sent).toEqual([{ type: 'pong', t: 4242.5 }]);
        expect(b.sent).toEqual([]);
        setup.mesh.reset();
    });

    test('AC-2: a verified link pings at once, and the sender keeps the average round trip per link', () => {
        const setup = setupMesh();
        const a = addLink(setup, 'a');
        const b = addLink(setup, 'b');
        // The hello that verified the link sent the first ping.
        expect(a.sent.filter((e) => e.type === 'ping')).toEqual([{ type: 'ping', t: 1000 }]);
        expect(setup.mesh.getRoundTripMillisByPeer()).toEqual({});
        expect(setup.mesh.getWorstRoundTripMillis()).toBe(0);

        measure(setup, a, 80);
        measure(setup, a, 120);
        measure(setup, b, 300);
        expect(setup.mesh.getRoundTripMillisByPeer()).toEqual({ a: 100, b: 300 });
        expect(setup.mesh.getWorstRoundTripMillis()).toBe(300);
        setup.mesh.reset();
    });

    test('AC-2: a pong that echoes no outstanding ping of that link is ignored', () => {
        const setup = setupMesh();
        const a = addLink(setup, 'a');
        const b = addLink(setup, 'b');
        measure(setup, a, 50);
        const before = setup.mesh.getRoundTripMillisByPeer();
        setup.feed(a.context, { type: 'pong', t: 1000 });          // answered already
        setup.feed(a.context, { type: 'pong', t: 5 });             // never sent
        setup.feed(a.context, { type: 'pong', t: 'x' });           // malformed
        (setup.mesh as any).sendPing(b.context);
        const pingToB = b.sent[b.sent.length - 1];
        setup.feed(a.context, { type: 'pong', t: pingToB.t });     // another link's ping
        expect(setup.mesh.getRoundTripMillisByPeer()).toEqual(before);
        setup.mesh.reset();
    });

    test('review round 1, finding 5: a pong whose ping is older than 2000 ms is discarded, and said so at debug level', () => {
        const setup = setupMesh();
        const a = addLink(setup, 'a');
        const debug: string[] = [];
        const original = console.debug;
        console.debug = (...args: unknown[]) => { debug.push(args.map(String).join(' ')); };
        try {
            measure(setup, a, 2500);
            expect(setup.mesh.getRoundTripMillisByPeer()).toEqual({});
            expect(debug.some((line) => line.includes('2500'))).toBe(true);
            measure(setup, a, 2000);
            expect(setup.mesh.getRoundTripMillisByPeer()).toEqual({ a: 2000 });
        }
        finally {
            console.debug = original;
        }
        setup.mesh.reset();
    });

    test('AC-2: closing a link stops its pings and drops its round trip', () => {
        const setup = setupMesh();
        const a = addLink(setup, 'a');
        measure(setup, a, 70);
        expect(a.context.pingTimer).toBeDefined();
        (setup.mesh as any).handleLinkClosed(a.context, 'disconnect');
        expect(a.context.pingTimer).toBeUndefined();
        expect(setup.mesh.getRoundTripMillisByPeer()).toEqual({});
        setup.mesh.reset();
    });
});

describe('input delay formula (input-delay AC-1)', () => {
    test.each([
        // [ticks per second, round trip ms, delay ticks]
        [60, 0, 15],            // no sample: retail floor 3 x FSR
        [60, 80, 15],           // a LAN link: one-way 2.4 ticks, the floor holds
        [60, 500, 15],          // one-way exactly 15 ticks
        [60, 520, 20],          // one-way 15.6 ticks, rounded up to a turn
        [60, 1000, 30],
        [30, 1000, 15],         // half the speed, half the ticks
        [60, 10_000_000, 250],  // retail ceiling FSR x ((FSR + 249) / FSR)
        [60, NaN, 15],
        [NaN, 1000, 15],        // a game speed that is not a number
    ])('AC-1: %d ticks/s with a %d ms round trip gives a delay of %d ticks', (tps, roundTrip, expected) => {
        expect(computeInputDelayTicks(tps, roundTrip)).toBe(expected);
        expect(expected % LAN_TURN_TICKS).toBe(0);
    });

    test('a schedule from the network is accepted only as whole turns', () => {
        expect(isValidTurnSchedule({ turnTicks: 5, inputDelayTicks: 15 })).toBe(true);
        expect(isValidTurnSchedule({ turnTicks: 1, inputDelayTicks: 0 })).toBe(true);
        expect(isValidTurnSchedule({ turnTicks: 5, inputDelayTicks: 12 })).toBe(false);
        expect(isValidTurnSchedule({ turnTicks: 0, inputDelayTicks: 0 })).toBe(false);
        expect(isValidTurnSchedule({ turnTicks: 5, inputDelayTicks: -5 })).toBe(false);
        expect(isValidTurnSchedule({ turnTicks: 5, inputDelayTicks: 1e9 })).toBe(false);
        expect(isValidTurnSchedule({ turnTicks: 5, inputDelayTicks: 250 })).toBe(true);
    });

    test('a schedule from the network is accepted only as (1, 0) or turns of 5 with a delay of 15..250 (review round 1, finding 4)', () => {
        expect(isValidTurnSchedule({ turnTicks: 1e9, inputDelayTicks: 0 })).toBe(false);
        expect(isValidTurnSchedule({ turnTicks: 1e9, inputDelayTicks: 1e9 })).toBe(false);
        expect(isValidTurnSchedule({ turnTicks: 10, inputDelayTicks: 30 })).toBe(false);   // turn length not retail's 5
        expect(isValidTurnSchedule({ turnTicks: 3, inputDelayTicks: 15 })).toBe(false);
        expect(isValidTurnSchedule({ turnTicks: 5, inputDelayTicks: 17 })).toBe(false);    // not a multiple of 5
        expect(isValidTurnSchedule({ turnTicks: 5, inputDelayTicks: 0 })).toBe(false);     // below the floor 15
        expect(isValidTurnSchedule({ turnTicks: 5, inputDelayTicks: 10 })).toBe(false);
        expect(isValidTurnSchedule({ turnTicks: 5, inputDelayTicks: 255 })).toBe(false);   // above the cap 250
        expect(isValidTurnSchedule({ turnTicks: 1, inputDelayTicks: 5 })).toBe(false);
        expect(isValidTurnSchedule({ turnTicks: 1, inputDelayTicks: 0 })).toBe(true);
        expect(isValidTurnSchedule({ turnTicks: 5, inputDelayTicks: 15 })).toBe(true);
        expect(isValidTurnSchedule({ turnTicks: '5', inputDelayTicks: 15 })).toBe(false);
        expect(isValidTurnSchedule({})).toBe(false);
        expect(isValidTurnSchedule(undefined)).toBe(false);
    });
});

describe('the host decides the schedule (input-delay AC-1)', () => {
    /** A host room with two joined peers whose links answered pings with the given round trips. */
    function hostRoom(gameSpeed: number, roundTrips: Record<string, number>, seats: { observers?: string[]; ai?: number } = {}) {
        const setup = setupMesh();
        const links = Object.fromEntries(Object.keys(roundTrips).map((id) => [id, addLink(setup, id)]));
        Object.entries(roundTrips).forEach(([id, roundTrip]) => measure(setup, links[id], roundTrip));
        const room = new LanRoomSession(setup.mesh, {} as any, {} as any) as any;
        const self = setup.mesh.getSelf();
        const ids = Object.keys(roundTrips);
        room.roomState = {
            version: 1,
            hostPeerId: self.id,
            memberOrder: [self.id, ...ids],
            humanAssignments: [{ peerId: self.id, slotIndex: 0, name: self.name }, ...ids.map((id, i) => ({ peerId: id, slotIndex: i + 1, name: peer(id).name }))],
            gameOpts: {
                mapOfficial: true,
                gameSpeed,
                maxSlots: ids.length + 1,
                humanPlayers: [self.name, ...ids.map((id) => peer(id).name)].map((name, i) => ({
                    name,
                    countryId: seats.observers?.includes(ids[i - 1]) ? OBS_COUNTRY_ID : 0,
                    colorId: 0,
                    startPos: 0,
                    teamId: 0,
                })),
                aiPlayers: [undefined, ...Array.from({ length: seats.ai ?? 0 }, () => ({ difficulty: 0, countryId: 0, colorId: 0, startPos: 0, teamId: 0 }))],
            },
            slotsInfo: [],
            readyStateByPeerId: {},
            mapTransferStateByPeerId: {},
        };
        room.lastMeshSnapshot = setup.mesh.getSnapshot();
        return { setup, room, links };
    }

    test('AC-1: the delay comes from the worst round trip over the host links', () => {
        const { setup, links } = hostRoom(6, { b: 600, c: 1000 });
        expect(Object.keys(links)).toEqual(['b', 'c']);
        expect(setup.mesh.getWorstRoundTripMillis()).toBe(1000);
        // Worst link c: 60 ticks/s x 1000 ms / 2000 = 30 ticks (link b alone would give 18 -> 20).
        expect(decideLanTurnSchedule(6, setup.mesh.getWorstRoundTripMillis(), { combatantSeats: 2, peerCount: 2 })).toEqual({ turnTicks: 5, inputDelayTicks: 30 });
        setup.mesh.reset();
    });

    test('AC-1: a match of two players gets turnTicks 5 and the delay in the launch descriptor, and every joiner receives it', () => {
        const { setup, room, links } = hostRoom(6, { c: 1000 });
        const descriptor = room.startGame({ screenType: 0 });
        expect(descriptor.turnTicks).toBe(5);
        expect(descriptor.inputDelayTicks).toBe(30);
        // Both joiners receive the same values in start-game.
        for (const link of Object.values(links)) {
            const start = (link as any).sent.find((e: any) => e.type === 'app-message' && e.payload.type === 'start-game');
            expect(start.payload.descriptor.turnTicks).toBe(5);
            expect(start.payload.descriptor.inputDelayTicks).toBe(30);
        }
        setup.mesh.reset();
    });

    test('AC-1: the game speed sets the ticks per second of the formula; a fast link sits on the floor', () => {
        const slow = hostRoom(4, { b: 1000 });       // speed 4: 30 ticks/s -> 15
        expect(slow.room.startGame({ screenType: 0 }).inputDelayTicks).toBe(15);
        slow.setup.mesh.reset();
        const lan = hostRoom(6, { b: 40 });          // a LAN link at speed 6
        expect(lan.room.startGame({ screenType: 0 }).inputDelayTicks).toBe(15);
        lan.setup.mesh.reset();
    });

    test.each([
        ['three human players', { b: 40, c: 40 }, {}],
        ['two human players and an AI', { b: 40 }, { ai: 1 }],
        ['two human players and an observer peer', { b: 40, c: 40 }, { observers: ['c'] }],
    ])('review round 1, finding 1: %s keep one-tick turns and no delay', (_label, roundTrips, seats) => {
        const { setup, room } = hostRoom(6, roundTrips, seats);
        const descriptor = room.startGame({ screenType: 0 });
        expect([descriptor.turnTicks, descriptor.inputDelayTicks]).toEqual([1, 0]);
        setup.mesh.reset();
    });

    test('review round 1, finding 1: decideLanTurnSchedule gives (5, k) to two seats and (1, 0) to three', () => {
        expect(decideLanTurnSchedule(6, 1000, { combatantSeats: 2, peerCount: 2 })).toEqual({ turnTicks: 5, inputDelayTicks: 30 });
        expect(decideLanTurnSchedule(6, 1000, { combatantSeats: 3, peerCount: 3 })).toEqual({ turnTicks: 1, inputDelayTicks: 0 });
        expect(decideLanTurnSchedule(6, 1000, { combatantSeats: 3, peerCount: 2 })).toEqual({ turnTicks: 1, inputDelayTicks: 0 });
        expect(decideLanTurnSchedule(6, 1000, { combatantSeats: 2, peerCount: 3 })).toEqual({ turnTicks: 1, inputDelayTicks: 0 });
    });

    test('a joiner refuses a start-game whose schedule is not whole turns', () => {
        const setup = setupMesh();
        const room = new LanRoomSession(setup.mesh, {} as any, {} as any) as any;
        const launches: any[] = [];
        const errors: string[] = [];
        room.onLaunch.subscribe((d: any) => launches.push(d));
        room.onLog.subscribe((entry: any) => entry.level === 'error' && errors.push(entry.text));
        const base = { kind: 'lan', gameId: 'g', humanAssignments: [], mapTransferStateByPeerId: {}, returnRoute: { screenType: 0 } };
        room.handleStartGame(peer('host'), { type: 'start-game', descriptor: { ...base, turnTicks: 5, inputDelayTicks: 7 } });
        expect(launches).toHaveLength(0);
        expect(errors[0]).toContain('invalid turn schedule');
        room.handleStartGame(peer('host'), { type: 'start-game', descriptor: { ...base, turnTicks: 5, inputDelayTicks: 15 } });
        expect(launches).toHaveLength(1);
        expect(launches[0].inputDelayTicks).toBe(15);
    });
});
