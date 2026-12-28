import { expect, test } from 'bun:test';
import * as setup from '@/gui/screen/mainMenu/lan/component/LanSetup';
import type { LanRoomSnapshot } from '@/network/lan/LanRoomSession';

test('guest status follows links to the host and other guests, while host status follows canStart', () => {
    const host = { isHost: true, isSelf: false, isConnected: true };
    const peer = { isHost: false, isSelf: false, isConnected: true };
    const room = {
        isRoomActive: true, isHost: false, canStart: false, mesh: { isInRoom: true },
        members: [host, { ...peer, isSelf: true }, peer],
        roomState: { gameOpts: { mapOfficial: true, humanPlayers: [{ countryId: 0, teamId: 3 }], aiPlayers: [{ countryId: 1, teamId: 0 }] } },
    } as LanRoomSnapshot;
    const status = () => setup.describeCompactRoomState(room);
    expect(status()).toBe('All connected');
    expect(setup.describeRoomTone(room)).toBe('good');
    for (const member of [host, peer]) {
        member.isConnected = false;
        expect(status()).toBe('Waiting for members to connect');
        expect(setup.describeRoomTone(room)).toBe('warn');
        member.isConnected = true;
    }
    room.isHost = true;
    expect(status()).toBe('Waiting for members to connect');
    room.roomState!.gameOpts.mapOfficial = false;
    expect(status()).toBe('Waiting for map sync');
    room.roomState!.gameOpts.aiPlayers[0]!.teamId = 3;
    expect(status()).toBe(setup.ONE_SIDE);
    expect(setup.describeRoomTone(room)).toBe('warn');
    room.canStart = true;
    expect(status()).toBe('All connected');
    room.isRoomActive = false;
    expect(status()).toBe('Waiting for host sync');
});
