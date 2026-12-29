// AC-37..44. Game speed 6, zero simulation ticks before launch.
import fs from 'node:fs';
import path from 'node:path';
import { setLobbyMap } from '../lib/browser.mjs';
import {
    LAN_MAP, LAN_PROFILES, captionBoth, clickLabel, closeLanPair, lanSignalling,
    openLanPair, reopenHostRoom, runOutDir, toLanSetup,
} from '../lib/lan.mjs';

export const description = 'LAN lobby layout after live resizes at speed 6 (AC-37..44)';
export const boot = 'self';
export const profiles = LAN_PROFILES;
const name = 'lan-lobby-layout';
const sizes = [[400, 800], [640, 480], [1350, 669], [1920, 1080]];
const wideName = 'W'.repeat(24);

function probe({ hostName, baseline }) {
    const dialog = document.querySelector('.lan-dialog');
    const root = dialog ?? document.querySelector('.lan-setup-form');
    const all = (selector) => [...root.querySelectorAll(selector)].filter(visible);
    function visible(el) {
        return el.getClientRects().length && getComputedStyle(el).visibility === 'visible';
    }
    const issues = [];
    const rect = (el) => el.getBoundingClientRect().toJSON();
    const describe = (el, box = rect(el)) => ({
        selector: el.tagName + [...el.classList].map(c => '.' + c).join('')
            + [...el.attributes].filter(a => a.name.startsWith('data-lan-')).map(a => '[' + a.name + '="' + a.value + '"]').join(''),
        text: el.textContent.trim().slice(0, 70), box,
    });
    const outside = (a, b) => a.left < b.left - 0.5 || a.right > b.right + 0.5
        || a.top < b.top - 0.5 || a.bottom > b.bottom + 0.5;
    const range = document.createRange();
    for (const button of all('.dialog-button')) {
        range.selectNodeContents(button);
        const label = rect(range);
        if (outside(label, rect(button))) issues.push({ ac: 37, button: describe(button), label });
    }
    for (const row of all('.lan-actions, [data-lan-room], .lan-status-chip')) {
        for (const button of row.querySelectorAll(':scope > button')) {
            if (!visible(button)) continue;
            const a = rect(button);
            for (const sibling of [...row.children].filter(visible)) {
                const b = rect(sibling);
                if (Math.min(a.bottom, b.bottom) <= Math.max(a.top, b.top)) continue;
                if (Math.abs(a.top + a.bottom - b.top - b.bottom) > 4) {
                    issues.push({ ac: 38, button: describe(button), sibling: describe(sibling) });
                }
            }
        }
    }
    const viewport = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    if (dialog && outside(rect(dialog), viewport)) issues.push({ ac: 39, dialog: describe(dialog), viewport });
    // One dialog width for join and invite: 760 menu px, so a row stays short at any window size.
    if (dialog && dialog.offsetWidth > 762) issues.push({ ac: 39, menuWidth: dialog.offsetWidth });
    // The closed Join Room dialog needs no scroll of its own.
    if (dialog?.querySelector('[data-lan-list]') && !dialog.querySelector('.lan-sdp-textarea') && dialog.scrollHeight > dialog.clientHeight + 1) {
        issues.push({ ac: 39, height: dialog.scrollHeight, client: dialog.clientHeight });
    }
    const doc = document.scrollingElement;
    if (doc.scrollWidth > doc.clientWidth) issues.push({ ac: 39, width: doc.scrollWidth, viewport });
    for (const el of [root, ...all('*')]) {
        if (el.matches('input, textarea, select')) continue;
        if (['auto', 'scroll'].includes(getComputedStyle(el).overflowX) && el.scrollWidth > el.clientWidth) {
            issues.push({ ac: 39, element: describe(el), width: el.scrollWidth, client: el.clientWidth });
        }
    }

    // Compare individual lines, clipping text at its own ellipsis or scroll boundary.
    const controls = 'button, input, textarea, select, img, video';
    const leaves = all(controls).map(el => describe(el));
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const el = node.parentElement;
        if (!node.data.trim() || !visible(el) || el.closest(controls)) continue;
        range.selectNodeContents(node);
        for (const line of range.getClientRects()) {
            const box = line.toJSON();
            for (let p = el; p && p !== root; p = p.parentElement) {
                if (getComputedStyle(p).overflowX === 'visible') continue;
                const clip = rect(p);
                box.left = Math.max(box.left, clip.left);
                box.right = Math.min(box.right, clip.right);
                box.top = Math.max(box.top, clip.top);
                box.bottom = Math.min(box.bottom, clip.bottom);
            }
            leaves.push({ ...describe(el, box), text: node.data.trim() });
        }
    }
    for (const [i, first] of leaves.entries()) {
        for (const second of leaves.slice(i + 1)) {
            const a = first.box, b = second.box;
            if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1
                && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) {
                issues.push({ ac: 40, first, second });
            }
        }
    }
    const positions = all('[data-lan-input="room-code"], [data-lan-action="join-by-code"], .lan-dialog-grid, .lan-dialog-grid > .lan-panel').map(el => describe(el));
    if (baseline && JSON.stringify(positions.map(p => p.box)) !== JSON.stringify(baseline.map(p => p.box))) {
        issues.push({ ac: 41, baseline, positions });
    }
    for (const el of all('[data-lan-room] > span')) {
        const join = el.parentElement.querySelector('button');
        if (el.textContent !== hostName || el.title !== hostName || el.scrollWidth > el.clientWidth
            || outside(rect(join), rect(el.closest('.lan-panel')))) {
            issues.push({ ac: 42, host: describe(el), join: describe(join), width: el.scrollWidth });
        }
    }
    for (const el of all('input.player-name')) {
        if (el.scrollWidth > el.clientWidth && el.title !== el.value) issues.push({ ac: 42, slot: el.value, title: el.title });
    }
    if (root.querySelector('[data-lan-input="room-code"]')) {
        const headings = all('h2,h3,h4').map(h => h.textContent.trim());
        if (!headings.includes('Online (needs internet)') || !headings.includes('Without internet: QR code or text')) {
            issues.push({ ac: 43, headings });
        }
        // Each heading stands above its own part.
        const top = (el) => el.getBoundingClientRect().top;
        const [online, offline] = ['Online', 'Without'].map(t => all('h3').find(h => h.textContent.trim().startsWith(t)));
        const order = [online, root.querySelector('[data-lan-list]'), root.querySelector('[data-lan-input="room-code"]'),
            offline, all('.lan-dialog-grid').at(-1)].map(el => el ? top(el) : NaN);
        if (order.some((y, i) => !(y >= (order[i - 1] ?? -Infinity)))) issues.push({ ac: 43, order });
    }
    return { issues, positions };
}

export async function run({ launch, log, expect }) {
    const dir = runOutDir(name);
    fs.mkdirSync(dir, { recursive: true });
    const server = lanSignalling();
    const holder = {};
    try {
        let unavailable = false, resolveJoin;
        const configure = server.prepare();
        const prepare = async (page, role) => {
            await configure(page);
            if (role !== 'guest') return;
            await page.routeWebSocket(/\/v1\/rooms$/, socket => {
                if (unavailable) socket.close({ code: 1011 });
                else socket.connectToServer();
            });
            await page.routeWebSocket(/\/v1\/join\//, socket => resolveJoin(socket));
        };
        const pair = await openLanPair(opts => launch({ ...opts, freshOptions: true }), log, holder, { prepare });
        const host = pair.host.page, guest = pair.guest.page;
        const resize = async (page, width, height) => {
            await page.setViewportSize({ width, height });
            await page.waitForTimeout(1500); // Menu rebuild after the debounced resize.
            await page.locator('.lan-setup-form').waitFor();
        };
        const capture = async (page, state, baseline) => {
            const { width, height } = page.viewportSize();
            const label = width + 'x' + height + '-' + state;
            await captionBoth(pair, name, 'AC-37..44: ' + label + ' at speed 6');
            const { issues, positions } = await page.evaluate(probe, { hostName: wideName, baseline });
            await page.screenshot({ path: path.join(dir, label + '.png') });
            expect(!issues.length, 'AC-37..44: ' + label, issues);
            return positions;
        };
        const open = async (page, label) => {
            if (!await page.locator('.lan-dialog').count()) await clickLabel(page, label);
            await page.locator('.lan-dialog').waitFor();
        };
        const close = async page => {
            await page.locator('.lan-dialog-close').dispatchEvent('click');
            await page.locator('.lan-dialog').waitFor({ state: 'detached' });
        };
        const field = guest.locator('[data-lan-input="room-code"]');
        const join = guest.locator('[data-lan-action="join-by-code"]');
        const start = async () => {
            const socket = new Promise(resolve => { resolveJoin = resolve; });
            await join.dispatchEvent('click');
            await guest.locator('[data-lan-state="joining"]').waitFor();
            return socket;
        };
        await toLanSetup(guest);
        for (const size of sizes) {
            await resize(guest, ...size);
            await capture(guest, 'entry');
            for (const failList of [false, true]) {
                unavailable = failList;
                await open(guest, 'Join Room');
                const state = unavailable ? 'unavailable' : 'open';
                await guest.locator('[data-lan-list][data-lan-state="' + state + '"]').waitFor();
                await capture(guest, unavailable ? 'unavailable' : 'empty');
                await close(guest);
            }
        }
        unavailable = false;
        await toLanSetup(host);
        const input = host.locator('[data-lan-input="self-name"]');
        await input.fill(wideName);
        await input.blur();
        await host.getByText(wideName, { exact: true }).first().waitFor();
        for (const [map, slots] of [[LAN_MAP, 2], ['xmp27t8.map', 8]]) {
            await setLobbyMap(host, map);
            await reopenHostRoom(host, 6);
            for (const size of sizes) {
                await resize(host, ...size);
                await host.locator('[data-lan-output="room-code"]').waitFor();
                const rows = host.locator('.player-slots .player-slot:not(.player-slot-header):visible');
                expect(await rows.count() === slots, 'AC-44: waiting room has ' + slots + ' slots', await rows.count());
                await capture(host, 'waiting-' + slots);
                if (slots !== 2) continue;
                await resize(guest, ...size);
                await open(guest, 'Join Room');
                const row = guest.locator('[data-lan-room]').first();
                await row.waitFor();
                const manual = guest.locator('[data-lan-input="manual-payload"]');
                if (await manual.count()) await guest.locator('[data-lan-action="toggle-manual"]').dispatchEvent('click');
                await manual.waitFor({ state: 'detached' });
                await capture(guest, 'listed');
                await guest.locator('[data-lan-action="toggle-manual"]').dispatchEvent('click');
                await manual.waitFor();
                await field.fill(await row.getAttribute('data-lan-room'));
                const idle = await capture(guest, 'paste');
                const socket = await start();
                await capture(guest, 'joining', idle);
                await socket.close({ code: 4404 });
                await guest.locator('[data-lan-output="room-code-error"]').waitFor();
                await capture(guest, 'error', idle);
                await start();
                await guest.locator('[data-lan-action="cancel-join-by-code"]').dispatchEvent('click');
                await guest.locator('.lan-panel[data-lan-state="idle"]').waitFor();
                await capture(guest, 'cancelled', idle);
            }
            if (slots === 2) {
                await close(guest);
                await clickLabel(host, 'Leave Room');
                await input.waitFor();
            }
        }
        await open(host, 'Invite Player');
        for (const size of sizes) {
            await resize(host, ...size);
            await open(host, 'Invite Player');
            const manual = host.locator('[data-lan-input="invite-response-payload"]');
            if (!await manual.count()) await host.locator('[data-lan-action="toggle-invite-manual"]').dispatchEvent('click');
            await manual.waitFor();
            await host.locator('[data-lan-card="qr"] img').waitFor();
            await capture(host, 'invite');
        }
        // The guest answers the invite: the join response panel.
        await resize(guest, 640, 480);
        const invite = await host.locator('.lan-dialog textarea').first().inputValue();
        await open(guest, 'Join Room');
        const payload = guest.locator('[data-lan-input="manual-payload"]');
        if (!await payload.count()) await guest.locator('[data-lan-action="toggle-manual"]').dispatchEvent('click');
        await payload.fill(invite);
        await guest.locator('[data-lan-action="import-payload"]').dispatchEvent('click');
        // One size: after the import the guest is in the room, and a resize closes the dialog.
        await guest.locator('.lan-dialog [data-lan-card="qr"] img').waitFor();
        await capture(guest, 'response');
    } finally {
        server.stop();
        await closeLanPair(holder.pair, name, { log });
    }
}
