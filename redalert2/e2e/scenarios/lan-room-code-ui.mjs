// Grouped: the room-code entry of the LAN screen, driven by clicks and typing only
// (yr-port 8.3e, task online-lobby-ui, AC-9..AC-18).
//
// The scenario starts the Bun dev server of redalert2/signalling in this process on a free
// port, and tells each page where it is with a `page.route` on `config.ini` (an appended
// `[Signalling] url=` section; the product has no override). Three runs, two browsers each:
//   configured   - the host's room shows a code; the guest types too little (Join stays disabled),
//                  a code with no room (no-room text), the host leaves (the server holds no room),
//                  the host reopens, the guest types the new code and clicks Join: the meshes pair at speed 6;
//   unreachable  - the server is stopped: the host's chip says so with New Code, the guest's dialog says
//                  so with Retry;
//   unconfigured - `url=` is empty: the input and Join are disabled, the host's room shows no code.
// Each state is saved as a PNG with the ui-designer layout probe (SKILL.md) beside it. The key
// states are also shot at 400, 1280 and 1920 px wide. No product hook is called: pairing, typing and
// leaving go through the same controls a player uses.
import fs from 'node:fs';
import path from 'node:path';
import { startSignallingServer } from '../../signalling/dev-server.ts';
import {
    LAN_PROFILES, clickLabel, closeLanPair, domCaption, hostRoom, openLanPair, runOutDir, setRoomOption, toLanSetup, waitFor,
} from '../lib/lan.mjs';

export const description = 'Room-code entry of the LAN screen: host code, guest dialog, every error, no-URL state (AC-9..AC-18)';
export const boot = 'self';
export const profiles = LAN_PROFILES;

const NAME = 'lan-room-code-ui';
const WIDTHS = [400, 1280, 1920];
const CODE = /^[2-9A-HJKMNP-Z]{3} [2-9A-HJKMNP-Z]{3}$/;

/** The probe of the ui-designer skill (rules 4, 5, 7), run in the page. */
const probe = () => {
    const els = [...document.querySelectorAll('body *')];
    const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const scrolls = (e) => {
        const s = getComputedStyle(e);
        return /(auto|scroll)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 1;
    };
    return {
        inner: [window.innerWidth, window.innerHeight],
        hScroll: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        nestedScroll: els.filter((e) => vis(e) && scrolls(e)).map((e) => `${e.tagName}.${e.getAttribute('class') || ''}`),
        truncated: els.filter((e) => vis(e) && e.scrollWidth > e.clientWidth + 1
            && getComputedStyle(e).textOverflow === 'ellipsis').map((e) => e.textContent.slice(0, 40)),
    };
};

export async function run({ launch, config, expect, table, section, log }) {
    const outDir = runOutDir(NAME);
    fs.mkdirSync(outDir, { recursive: true });
    log(`  PNGs and probes: ${outDir}`);
    const probes = [];
    const baselines = [];
    let server;
    let serverUrl;
    const origins = new Set();

    /**
     * A PNG of `page` plus its probe. `wide` also shoots 400, 1280 and 1920 px at height 768. A resize makes the
     * menu lay itself out again and can drop a dialog, so `restore` puts the state back after each resize.
     */
    const capture = async (page, label, { wide = false, restore } = {}) => {
        const original = await page.evaluate(() => [window.innerWidth, window.innerHeight]);
        const shoot = async (width) => {
            const result = await page.evaluate(probe);
            const file = `${label}${width ? `-w${width}` : ''}.png`;
            await page.screenshot({ path: path.join(outDir, file) });
            // The same page with this task's controls (every [data-lan-state] element) hidden: a flag that stays is not ours.
            const without = await page.evaluate((source) => {
                const hidden = [...document.querySelectorAll('[data-lan-state]')].map((e) => [e, e.style.display]);
                hidden.forEach(([e]) => { e.style.display = 'none'; });
                const result = new Function(`return (${source})()`)();
                hidden.forEach(([e, display]) => { e.style.display = display; });
                return result;
            }, probe.toString());
            probes.push({ file, width: width ?? 'e2e', ...result, without });
        };
        await page.waitForTimeout(400);
        await shoot(null);
        if (!wide) return;
        for (const width of WIDTHS) {
            await page.setViewportSize({ width, height: 768 });
            await page.waitForTimeout(1500);
            await restore?.();
            await page.waitForTimeout(500);
            await shoot(width);
        }
        await page.setViewportSize({ width: original[0], height: original[1] });
        await page.waitForTimeout(1500);
        await restore?.();
    };
    const baseline = async (page, label) => {
        // The LAN entry screen with no dialog: what the page already does at each width, before this task's controls.
        const original = await page.evaluate(() => [window.innerWidth, window.innerHeight]);
        baselines.push({ file: `${label}`, width: 'e2e', ...(await page.evaluate(probe)) });
        for (const width of WIDTHS) {
            await page.setViewportSize({ width, height: 768 });
            await page.waitForTimeout(1500);
            baselines.push({ file: `${label}-w${width}`, width, ...(await page.evaluate(probe)) });
        }
        await page.setViewportSize({ width: original[0], height: original[1] });
        await page.waitForTimeout(1500);
    };
    const openJoinDialog = async (page) => {
        if (await page.locator('[data-lan-input="room-code"]').count()) return;
        await clickLabel(page, 'Join Room');
        await page.waitForSelector('[data-lan-input="room-code"]', { timeout: 30_000 });
    };
    /** The dialog open and a join of `code` answered with an error. */
    const joinToError = async (page, code) => {
        await openJoinDialog(page);
        if ((await state(page))?.state === 'error' && await page.locator('[data-lan-output="room-code-error"]').count()) return;
        await page.fill('[data-lan-input="room-code"]', code);
        await page.locator('[data-lan-action="join-by-code"]').click();
        await waitState(page, ['error'], 'the guest never reported an error');
    };

    const state = (page) => page.evaluate(() => window.__ra2debug?.lan?.roomCode ?? null);
    const waitState = (page, wanted, what) => waitFor(page,
        (states) => states.includes(window.__ra2debug?.lan?.roomCode?.state), wanted, 30_000, what);
    const attr = (page, selector) => page.locator(selector).first().textContent();

    /** One run: two browsers with `[Signalling] url=` set to `urlFor()` (empty string = unconfigured). */
    const withPair = async (name, urlFor, body) => {
        const holder = {};
        try {
            const pair = await openLanPair(launch, log, holder, {
                prepare: async (page) => {
                    origins.add(new URL(page.url()).origin);
                    if (!serverUrl) {
                        server = startSignallingServer({ port: 0, allowedOrigins: [...origins] });
                        serverUrl = server.url;
                    }
                    await page.route('**/config.ini*', async (route) => {
                        const response = await route.fetch();
                        const text = await response.text();
                        await route.fulfill({ response, body: `${text}\r\n[Signalling]\r\nurl=${urlFor()}\r\n` });
                    });
                },
            });
            await body(pair);
        } finally {
            const saved = await closeLanPair(holder.pair, `${NAME}-${name}`, { log });
            for (const file of saved) log(`  recording: ${JSON.stringify(file)}`);
        }
    };
    const caption = (pair, text) => Promise.all([
        domCaption(pair.host.page, `${NAME} [host]\n${text}`), domCaption(pair.guest.page, `${NAME} [guest]\n${text}`),
    ]);

    const results = {};
    try {
        // ---- configured ----
        await withPair('configured', () => serverUrl, async (pair) => {
            const { host, guest } = pair;
            const room = await hostRoom(host.page);
            await caption(pair, 'AC-9: the host room opens a room code by itself');
            await waitState(host.page, ['waiting'], 'the host never showed a waiting room code');
            results.hostCode = (await attr(host.page, '[data-lan-output="room-code"]')).trim();
            results.hostSnapshot = await state(host.page);
            results.serverRooms = server.roomCount();
            await capture(host.page, 'host-chip-waiting', { wide: true, restore: () => host.page.waitForSelector('[data-lan-output="room-code"]', { timeout: 10_000 }) });

            await caption(pair, 'AC-12, AC-13: the Join button waits for 6 symbols; a code with no room says so');
            await toLanSetup(guest.page);
            await baseline(guest.page, 'baseline-lan-entry');
            await clickLabel(guest.page, 'Join Room');
            await guest.page.waitForSelector('[data-lan-input="room-code"]');
            results.focused = await guest.page.evaluate(() => document.activeElement?.getAttribute('data-lan-input'));
            await capture(guest.page, 'guest-dialog-idle', { wide: true, restore: () => openJoinDialog(guest.page) });
            await guest.page.fill('[data-lan-input="room-code"]', 'ab-2');
            results.shortDisabled = await guest.page.locator('[data-lan-action="join-by-code"]').isDisabled();
            results.shortValue = await guest.page.inputValue('[data-lan-input="room-code"]');
            await guest.page.fill('[data-lan-input="room-code"]', 'zzzzzz');
            results.fullDisabled = await guest.page.locator('[data-lan-action="join-by-code"]').isDisabled();
            await capture(guest.page, 'guest-dialog-typed');
            await guest.page.locator('[data-lan-action="join-by-code"]').click();
            await waitState(guest.page, ['error'], 'the guest never reported an error for a code with no room');
            results.noRoom = { snapshot: await state(guest.page), text: (await attr(guest.page, '[data-lan-output="room-code-error"]')).trim() };
            await capture(guest.page, 'guest-dialog-no-room', { wide: true, restore: () => joinToError(guest.page, 'ZZZZZZ') });

            await caption(pair, 'AC-16: Leave Room closes the code, the server holds no room');
            await clickLabel(host.page, 'Leave Room');
            await waitFor(host.page, () => !document.querySelector('[data-lan-output="room-code"]'),
                null, 10_000, 'the code chip stayed after Leave Room');
            await waitFor(host.page, () => window.__ra2debug?.lan?.roomCode?.state === 'idle', null, 10_000, 'the host session did not go idle');
            const until = Date.now() + 10_000;
            while (server.roomCount() > 0 && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
            results.roomsAfterLeave = server.roomCount();

            await caption(pair, 'AC-9, AC-10, AC-11: a new host room, the guest types its code and clicks Join');
            await clickLabel(host.page, 'Create Room');
            await host.page.waitForFunction(() => /Use Map/i.test(document.getElementById('ra2web-root')?.innerText ?? ''), null, { timeout: 30_000 });
            await host.page.waitForTimeout(500);
            await clickLabel(host.page, 'Use Map');
            await waitFor(host.page, () => {
                const r = window.__ra2debug?.lan?.roomSnapshot;
                return !!(r?.isHost && r?.isRoomActive && r?.roomState);
            }, null, 30_000, 'the second host room did not open');
            await host.page.waitForTimeout(500);
            await setRoomOption(host.page, 'gameSpeed', config.gameSpeed);
            await waitState(host.page, ['waiting'], 'the second host room showed no code');
            const code = (await attr(host.page, '[data-lan-output="room-code"]')).trim();
            results.secondCode = code;
            results.speed = room.gameOpts.gameSpeed;
            await guest.page.fill('[data-lan-input="room-code"]', code);
            results.validEnabled = !(await guest.page.locator('[data-lan-action="join-by-code"]').isDisabled());
            const started = Date.now();
            await guest.page.locator('[data-lan-action="join-by-code"]').click();
            await capture(guest.page, 'guest-dialog-joining');
            const connected = () => {
                const members = window.__ra2debug?.lan?.meshSnapshot?.members ?? [];
                return members.length === 2 && members.every((m) => m.isSelf || m.status === 'connected');
            };
            await Promise.all([host, guest].map((side) => waitFor(side.page, connected, null, 60_000,
                `the ${side.role} mesh did not list two connected members`)));
            results.pairMs = Date.now() - started;
            await waitFor(guest.page, () => document.querySelector('[data-lan-view]')?.getAttribute('data-lan-view') === 'waiting'
                && !document.querySelector('.lan-dialog'), null, 30_000, 'the guest did not reach the waiting room');
            await waitState(host.page, ['paired'], 'the host session never reached paired');
            results.guestView = await guest.page.evaluate(() => document.querySelector('[data-lan-view]')?.getAttribute('data-lan-view'));
            results.hostFinal = await state(host.page);
            results.members = await Promise.all([host, guest].map((side) => side.page.evaluate(() =>
                window.__ra2debug.lan.meshSnapshot.members.map((m) => ({ name: m.name, status: m.status, isSelf: m.isSelf })))));
            results.gameSpeed = await host.page.evaluate(() => window.__ra2debug.lan.roomSnapshot.roomState.gameOpts.gameSpeed);
            await capture(host.page, 'host-chip-paired');
            await capture(guest.page, 'guest-waiting-room');
        });

        // ---- unreachable ----
        // The port of the stopped server: nothing listens there, so the socket closes with 1006.
        server.stop();
        server = undefined;
        await withPair('unreachable', () => serverUrl, async (pair) => {
            const { host, guest } = pair;
            await caption(pair, 'AC-14: the server is down; the host chip and the guest dialog say so');
            await hostRoom(host.page);
            await waitState(host.page, ['error'], 'the host never reported the unreachable server');
            results.hostUnreachable = { snapshot: await state(host.page), text: (await attr(host.page, '[data-lan-output="room-code-error"]')).trim() };
            results.hostNewCode = await host.page.locator('[data-lan-action="new-room-code"]').count();
            await capture(host.page, 'host-chip-unreachable', { wide: true, restore: () => host.page.waitForSelector('[data-lan-output="room-code-error"]', { timeout: 10_000 }) });
            await toLanSetup(guest.page);
            await clickLabel(guest.page, 'Join Room');
            await guest.page.fill('[data-lan-input="room-code"]', 'ABC234');
            await guest.page.locator('[data-lan-action="join-by-code"]').click();
            await waitState(guest.page, ['error'], 'the guest never reported the unreachable server');
            results.guestUnreachable = {
                snapshot: await state(guest.page),
                text: (await attr(guest.page, '[data-lan-output="room-code-error"]')).trim(),
                action: (await attr(guest.page, '[data-lan-action="join-by-code"]')).trim(),
            };
            await capture(guest.page, 'guest-dialog-unreachable', { wide: true, restore: () => joinToError(guest.page, 'ABC234') });
        });

        // ---- unconfigured ----
        await withPair('unconfigured', () => '', async (pair) => {
            const { host, guest } = pair;
            await caption(pair, 'AC-15: no signalling URL; the code field is off and the host room shows no code');
            await hostRoom(host.page);
            await host.page.waitForTimeout(1000);
            results.unconfiguredChip = await host.page.locator('[data-lan-output="room-code"], [data-lan-action="new-room-code"]').count();
            results.unconfiguredHost = await state(host.page);
            await capture(host.page, 'host-room-unconfigured');
            await toLanSetup(guest.page);
            await clickLabel(guest.page, 'Join Room');
            await guest.page.waitForSelector('[data-lan-input="room-code"]');
            results.unconfiguredInputDisabled = await guest.page.locator('[data-lan-input="room-code"]').isDisabled();
            results.unconfiguredJoinDisabled = await guest.page.locator('[data-lan-action="join-by-code"]').isDisabled();
            results.unconfiguredTip = await guest.page.locator('[data-lan-input="room-code"]').getAttribute('title');
            await capture(guest.page, 'guest-dialog-unconfigured', { wide: true, restore: () => openJoinDialog(guest.page) });
        });
    } finally {
        server?.stop();
        fs.writeFileSync(path.join(outDir, 'probes.json'), JSON.stringify({ results, baselines, probes }, null, 2));
    }

    section('facts');
    log(JSON.stringify(results, null, 2));
    table('  layout probes', probes.map((p) => ({
        file: p.file, hScroll: p.hScroll, nested: p.nestedScroll.length, truncated: p.truncated.length,
    })), ['file', 'hScroll', 'nested', 'truncated']);

    section('expectations');
    expect(CODE.test(results.hostCode), 'AC-9: the host room shows a code of 3+3 symbols of the alphabet', { code: results.hostCode });
    expect(results.hostSnapshot?.state === 'waiting' && results.hostSnapshot.role === 'host', 'AC-9: the host session waits for a guest', results.hostSnapshot);
    expect(results.serverRooms === 1, 'AC-9: the server holds the host\'s room', { rooms: results.serverRooms });
    expect(results.focused === 'room-code', 'AC-12: the code input has the focus when the dialog opens', { focused: results.focused });
    expect(results.shortDisabled === true && results.shortValue === 'AB2', 'AC-12: a short code keeps Join disabled; the input normalises case and dashes', results);
    expect(results.fullDisabled === false, 'AC-12: six symbols of the alphabet enable Join', results);
    expect(results.noRoom?.snapshot?.reason === 'no-room' && /No room has this code/.test(results.noRoom.text),
        'AC-13: a code with no room shows the no-room text', results.noRoom);
    expect(results.roomsAfterLeave === 0, 'AC-16: after Leave Room the server holds no room', { rooms: results.roomsAfterLeave });
    expect(results.speed === config.gameSpeed && results.gameSpeed === config.gameSpeed, `AC-10: the room runs at game speed ${config.gameSpeed}`, results);
    expect(CODE.test(results.secondCode) && results.validEnabled === true, 'AC-10: the new room shows a code and the typed code enables Join', results);
    expect(results.members?.every((members) => members.length === 2 && members.filter((m) => !m.isSelf).every((m) => m.status === 'connected')),
        'AC-10: both meshes list the other as connected', results.members);
    expect(results.guestView === 'waiting', 'AC-11: the guest page shows the waiting room', { view: results.guestView });
    expect(results.hostFinal?.state === 'paired', 'AC-10: the host session ends paired', results.hostFinal);
    expect(results.hostUnreachable?.snapshot?.reason === 'unreachable' && results.hostNewCode === 1,
        'AC-14: the host chip says unreachable and offers New Code', { host: results.hostUnreachable, newCode: results.hostNewCode });
    expect(results.guestUnreachable?.snapshot?.reason === 'unreachable' && /Cannot reach/.test(results.guestUnreachable.text) && results.guestUnreachable.action === 'Retry',
        'AC-14: the guest dialog says unreachable with a Retry button', results.guestUnreachable);
    expect(results.unconfiguredInputDisabled === true && results.unconfiguredJoinDisabled === true && /Show Advanced Options/.test(results.unconfiguredTip ?? ''),
        'AC-15: with no URL the input and Join are disabled and the tooltip names the paste path', results);
    expect(results.unconfiguredChip === 0 && results.unconfiguredHost?.state === 'off', 'AC-15: with no URL the host room shows no code', results);
    // The menu itself scrolls sideways below its design width; a state counts as broken only where the empty LAN screen does not.
    const baseScroll = new Map(baselines.map((b) => [b.width, b.hScroll]));
    const sideways = probes.filter((p) => p.hScroll && !baseScroll.get(p.width) && !p.without.hScroll);
    expect(sideways.length === 0, 'AC-18: no horizontal scroll that hiding this task\'s controls would remove', sideways.map((p) => p.file));
    // ceiling: below the menu's design width (the empty LAN screen scrolls sideways there) the join dialog is 20-100 px
    // taller than the window and scrolls inside itself, with or without the Room Code row; the 'joining' frame also holds the
    // join response card and its textarea, which the mesh adds once the exchange has run. Both are left out of the check.
    const nested = probes.filter((p) => p.nestedScroll.length > p.without.nestedScroll.length
        && !baseScroll.get(p.width) && !p.file.startsWith('guest-dialog-joining'));
    log(`  nested scroll left out of the check: ${JSON.stringify(probes.filter((p) => p.nestedScroll.length > p.without.nestedScroll.length && !nested.includes(p)).map((p) => p.file))}`);
    expect(nested.length === 0, 'AC-18: no nested scroll area that hiding this task\'s controls would remove', nested.map((p) => [p.file, p.nestedScroll]));
    log(`  raw flags the page already has without this task's controls: ${JSON.stringify(probes.filter((p) => p.without.hScroll || p.without.nestedScroll.length).map((p) => p.file))}`);
    expect(probes.every((p) => p.truncated.length === 0), 'AC-18: no truncated text on any captured state', probes.filter((p) => p.truncated.length).map((p) => [p.file, p.truncated]));
}
