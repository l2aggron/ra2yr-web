// Atomic lobby scenario at game speed 6. No simulation ticks elapse before launch.
import fs from 'node:fs';
import path from 'node:path';
import {
    LAN_PROFILES, captionBoth, clickLabel, closeLanPair, hostRoom, lanSignalling, openLanPair,
    reopenHostRoom, runOutDir, toLanSetup, waitFor, waitForLanGuests,
} from '../lib/lan.mjs';

export const description = 'Join a room advertised on the same network at speed 6 (AC-31, AC-33..35)';
export const boot = 'self';
export const profiles = LAN_PROFILES;
const name = 'lan-room-list';

export async function run({ launch, log, expect }) {
    const dir = runOutDir(name);
    fs.mkdirSync(dir, { recursive: true });
    const server = lanSignalling();
    const holder = {};
    try {
        let failing = false;
        const configure = server.prepare();
        const prepare = async (page, role) => {
            await configure(page);
            if (role !== 'guest') return;
            // Playwright routes a WebSocket only when the route is there before the page loads.
            await page.routeWebSocket(/\/v1\/join\//, (socket) => {
                if (failing) {
                    socket.close({ code: 1011 });
                }
                else {
                    socket.connectToServer();
                }
            });
        };
        const pair = await openLanPair(launch, log, holder, { prepare });
        const host = pair.host.page;
        const guest = pair.guest.page;
        const capture = async (label, caption) => {
            await captionBoth(pair, name, caption);
            await guest.screenshot({ path: path.join(dir, label + '.png') });
        };
        await toLanSetup(guest);
        await clickLabel(guest, 'Join Room');
        const list = guest.locator('[data-lan-list="network-rooms"][data-lan-state="open"]');
        const empty = list.getByText('No open rooms yet. Rooms that share your internet address show up here.', { exact: true });
        await empty.waitFor({ state: 'visible' });
        await capture('empty', 'AC-31: Join Room is listening for rooms');
        const listed = async () => {
            await waitFor(host, () => window.__ra2debug?.lan?.roomCode?.state === 'waiting',
                null, 30_000, 'host code did not open');
            const code = await host.evaluate(() => window.__ra2debug.lan.roomCode.code);
            const row = list.locator('[data-lan-room="' + code + '"]');
            await row.getByText(pair.host.name, { exact: true }).waitFor({ state: 'visible' });
            const join = row.locator('[data-lan-action="join-listed-room"]');
            await join.waitFor({ state: 'visible' });
            expect(await join.isEnabled(), 'AC-33: Join is available for the named host', { code });
            return join;
        };
        await hostRoom(host, { speed: 6 });
        await listed();
        await capture('listed', 'AC-33: the host name and Join appear');
        await clickLabel(host, 'Leave Room');
        await empty.waitFor({ state: 'visible' });
        expect(await list.locator('[data-lan-room]').count() === 0, 'AC-35: the row disappears');
        await capture('removed', 'AC-35: the host left and the list is empty');
        await reopenHostRoom(host, 6);
        const join = await listed();
        await capture('reopened', 'AC-34: join the new room at speed 6');
        // The first two joins fail on the wire; the field holds another code before each of them.
        failing = true;
        const input = guest.locator('[data-lan-input="room-code"]');
        const retry = guest.locator('[data-lan-action="join-by-code"]');
        const code = await host.evaluate(() => window.__ra2debug.lan.roomCode.code);
        for (const typed of ['ZZZZZZ', 'YYYYYY']) {
            await input.fill(typed);
            await join.click();
            await waitFor(guest, () => window.__ra2debug?.lan?.roomCode?.state === 'error',
                null, 15_000, 'the failed join was not reported');
            const field = { typed, value: await input.inputValue(), action: (await retry.innerText()).trim() };
            expect(field.value === code && field.action === 'Retry' && await retry.isEnabled(),
                'AC-34: after a failed Join the field holds the listed code and offers Retry', { ...field, code });
        }
        await capture('retry', 'AC-34: Join failed; Retry repeats the listed room');
        failing = false;
        await retry.click();
        await waitForLanGuests(pair);
        await waitFor(guest, () => window.__ra2debug?.lan?.roomList?.state === 'idle',
            null, 10_000, 'AC-31: the list socket did not stop');
        await capture('connected', 'AC-31, AC-34: both peers connected, guest in the waiting room');
        await host.screenshot({ path: path.join(dir, 'host-connected.png') });
    } finally {
        server.stop();
        await closeLanPair(holder.pair, name, { log });
    }
}
