// Two or three browsers, one LAN match (yr-port 8.4a, task two-browser-e2e).
//
// Pairing goes through the same text the QR codes carry: the host's invite is read
// from its page and pasted into the guest's join dialog, the guest's join response
// is pasted back into the host's invite dialog (`data-lan-*` controls in
// src/gui/screen/mainMenu/lan/component/LanSetup.tsx). No signalling server, no
// clipboard, no camera.
//
// Two taps watch the match from inside each page, armed in the lobby so they are in
// place before tick 0 (`armLanTap`):
//   * the hash tap wraps `findDesync` and `recordCheckpoint` on the page's
//     `LanLockstepTurnManager` instance and logs every remote checkpoint it judges as
//     `{ tick, peer, local, remote }`, and every local checkpoint hash it records.
//     The engine itself records only a mismatch, so this is the only way to count
//     the comparisons that passed;
//   * the match tap copies the end-of-match facts (`onEnd`, the result popup, the
//     defeats) into `window.__e2eLan`, which survives the game screen.
// The tap reads; it writes the simulation in exactly two places, both opt-in and
// both named in the record: `revealAt` (every player's shroud, on every page at the
// same tick) and `perturbAt` (1 credit to this page's own player: the forced desync
// of lan-forced-desync).
import path from 'node:path';
import { startSignallingServer } from '../../signalling/dev-server.ts';
import { click, closeContext, KEEP_RUNNING_ARGS, NO_WEBGL, saveVideo, screenArea, setLobbyMap, toMenu, uiText } from './browser.mjs';
import { config } from './config.mjs';
import { EventType, GameSpeed } from './game.mjs';
import { StorageKey } from '../../src/LocalPrefs.ts';

/** The two persistent profiles of a LAN run: one OPFS seed each, never shared. */
export const LAN_PROFILES = ['lan-host', 'lan-guest'];
export const LAN_PROFILES_3 = [...LAN_PROFILES, 'lan-third'];
const sidesOf = (pair) => [pair?.host, pair?.guest, pair?.third].filter(Boolean);
/** LAN player names: `assignment.name` maps every turn to its player, so they must differ. */
export const LAN_NAMES = { host: 'LanHost', guest: 'LanGuest', third: 'LanThird' };
/** River Rampage: 2 slots, 48x49 cells of play (the official 2-player map skirmish-full-match runs on). */
export const LAN_MAP = 'riverram.map';

const now = () => Date.now();
const settle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Open the host's and the guest's browsers side by side on the run's screen, each
 * in its own persistent profile, with the flags that keep a covered window running
 * (`KEEP_RUNNING_ARGS`). Both reach the main menu in parallel. `holder.pair` is set
 * before the first launch and filled side by side as each browser opens.
 */
export async function openLanPair(launch, log, holder = {}, { prepare, third = false } = {}) {
    const area = screenArea(config.windowPos, log);
    const [envWidth, envHeight] = config.window.split(',').map(Number);
    const width = area ? Math.floor(area.width / (third ? 3 : 2)) : envWidth;
    const height = area ? Math.min(area.height, envHeight) : envHeight;
    const window = `${width},${height}`;
    const open = async (role, profile, offset) => {
        const opened = await launch({
            profile, window, windowOffset: offset, extraArgs: KEEP_RUNNING_ARGS,
            log: /\[lan\]|[Dd]esync|onGameEnd|[Ss]core|Uncaught|TypeError|failed/,
        });
        return { role, profile, name: LAN_NAMES[role], ...opened };
    };
    // Each side goes into `holder` the moment it launches, so the caller's `finally`
    // (`closeLanPair(holder.pair)`) closes it and frees its profile lock even when the
    // other launch or a `toMenu` throws.
    const pair = (holder.pair = {});
    pair.host = await open('host', LAN_PROFILES[0], [0, 0]);
    pair.guest = await open('guest', LAN_PROFILES[1], [width, 0]);
    if (third) pair.third = await open('third', LAN_PROFILES_3[2], [2 * width, 0]);
    log(`  windows ${window} side by side${area ? ` on ${area.width}x${area.height} at ${area.x},${area.y}` : ''}`);
    const boot = async (side) => {
        // Before the app loads: the LAN screen reads the saved name when the menu builds it.
        // `launch` left the page on a same-origin page with a fresh localStorage.
        await side.page.evaluate(([key, name]) => localStorage.setItem(key, name), [StorageKey.LanPlayerName, side.name]);
        // `prepare(page, role)`: a hook for what must be in place before the app loads, e.g. a `page.route` on config.ini.
        await prepare?.(side.page, side.role);
        await toMenu(side.page);
    };
    const roles = Object.keys(pair);
    const boots = await Promise.allSettled(roles.map((role) => boot(pair[role])));
    // One at a time, unlike the first boots: two starting at once is when Chromium gives no WebGL.
    for (const [index, role] of roles.entries()) {
        let error = boots[index].reason;
        for (let attempt = 1; error && attempt <= 3 && NO_WEBGL.test(String(error)); attempt++) {
            log(`  (the ${role}'s browser has no WebGL; booting it once more, ${attempt} of 3)`);
            await closeContext(pair[role].context, { log });
            pair[role] = await open(role, pair[role].profile, [index * width, 0]);
            error = await boot(pair[role]).then(() => undefined, (reason) => reason);
        }
        if (error) throw error;
    }
    return pair;
}

/**
 * Close the open browsers and save each recording as `<name>-<role>`. A side
 * closed and saved early is skipped by the final cleanup.
 */
export async function closeLanPair(pair, name, { markAt = null, endAt = null, log = console.log } = {}) {
    const sides = sidesOf(pair).filter((side) => !side.page.isClosed());
    // Both at once: the cut counts back from each recording's end, which is its close.
    const closed = await Promise.all(sides.map(async (side) => {
        const inner = await side.page.evaluate(() => [window.innerWidth, window.innerHeight, window.devicePixelRatio]).catch(() => null);
        await closeContext(side.context, { log });
        return { side, inner, closedAt: now() };
    }));
    const saved = [];
    for (const { side, inner, closedAt } of closed) {
        const recording = await saveVideo(side.video, `${name}-${side.role}`, {
            log, inner, size: side.windowSize,
            actionAt: markAt, endAt: endAt ?? closedAt, closedAt,
        });
        if (recording) saved.push(recording);
    }
    return saved;
}

/**
 * A caption over the page, in menus and in the game alike (the HUD line `caption`
 * writes needs a running renderer). English, like every caption. A
 * clock under it counts the wall seconds since the first caption, and the game
 * tick once a game runs (ticks next to seconds, as the Verify gate asks): it also keeps
 * the page repainting, because Chromium's screencast writes no frame for a page
 * that does not repaint, and an idle lobby then ends its recording early, which
 * throws off the cut (counted back from the close).
 */
export const domCaption = (page, text) => page.evaluate((line) => {
    let box = document.getElementById('e2e-caption');
    if (!box) {
        box = document.createElement('div');
        box.id = 'e2e-caption';
        box.style.cssText = 'position:fixed;left:8px;top:8px;z-index:2147483647;pointer-events:none;'
            + 'background:rgba(0,0,0,.72);color:#fff;font:bold 13px/1.35 monospace;padding:6px 9px;'
            + 'white-space:pre;max-width:96vw;';
        const text = document.createElement('div');
        const clock = document.createElement('div');
        clock.style.cssText = 'color:#9cf;font-weight:normal;';
        box.append(text, clock);
        document.body.appendChild(box);
        const started = Date.now();
        setInterval(() => {
            const tick = window.__ra2debug?.game?.currentTick;
            clock.textContent = `wall +${((Date.now() - started) / 1000).toFixed(1)} s`
                + (tick === undefined ? '' : `, game tick ${tick}`);
        }, 100);
    }
    box.firstChild.textContent = line;
    return line;
}, text);

const lanSnapshot = (page) => page.evaluate(() => {
    const lan = window.__ra2debug?.lan;
    if (!lan) return null;
    const mesh = lan.meshSnapshot;
    const room = lan.roomSnapshot;
    return {
        self: mesh?.self?.name ?? null,
        members: (mesh?.members ?? []).map((member) => ({ name: member.name, status: member.status, isSelf: member.isSelf })),
        pending: mesh?.pendingPeerCount ?? null,
        payloadKind: mesh?.activeQrPayloadKind ?? null,
        payloadLength: mesh?.activeQrPayloadText?.length ?? 0,
        isHost: room?.isHost ?? null,
        isRoomActive: room?.isRoomActive ?? null,
        canStart: room?.canStart ?? null,
        gameOpts: room?.roomState?.gameOpts ? {
            mapName: room.roomState.gameOpts.mapName,
            gameSpeed: room.roomState.gameOpts.gameSpeed,
            unitCount: room.roomState.gameOpts.unitCount,
            shortGame: room.roomState.gameOpts.shortGame,
            credits: room.roomState.gameOpts.credits,
            humanPlayers: (room.roomState.gameOpts.humanPlayers ?? []).map((player) => player?.name ?? null),
            aiPlayers: (room.roomState.gameOpts.aiPlayers ?? []).filter(Boolean).length,
        } : null,
    };
});
export { lanSnapshot };

export async function waitFor(page, fn, arg, timeout, what) {
    try {
        await page.waitForFunction(fn, arg, { timeout, polling: 100 });
    } catch (error) {
        const state = await lanSnapshot(page).catch(() => null);
        const ui = await uiText(page).catch(() => '');
        throw new Error(`${what} within ${timeout} ms: ${String(error).split('\n')[0]}`
            + ` | lan ${JSON.stringify(state)} | ui ${ui.slice(0, 300)}`);
    }
}

/** The menu sidebar slides its buttons in after the screen opens, so a label is retried for a while. */
export async function clickLabel(page, label, timeout = 10_000) {
    const until = now() + timeout;
    while (!(await click(page, label))) {
        if (now() > until) {
            throw new Error(`no "${label}" control on the page within ${timeout} ms: ${(await uiText(page)).slice(0, 300)}`);
        }
        await settle(250);
    }
}

/** From the main menu into the LAN screen (the label HomeScreen.ts gives the entry). Exported for the room-code UI scenario. */
export async function toLanSetup(page) {
    await clickLabel(page, 'Network');
    await waitFor(page, () => !!document.querySelector('[data-lan-view]') && !!window.__ra2debug?.lan,
        null, 30_000, 'the LAN screen did not open');
}

/**
 * Set a host lobby control the way a drag or a click delivers it (the prototype
 * setter plus an `input` event for a range, a click for a checkbox: React ignores a
 * plain `.value =`), then read the room state back: the LAN room has no
 * `__ra2debug.skirmishLobby`, its read-back is `roomSnapshot.roomState.gameOpts`.
 */
export async function setRoomOption(page, name, value) {
    const result = await page.evaluate(([field, wanted]) => {
        const input = document.querySelector(`input[name=${field}]`);
        if (!input) return { error: `no ${field} control in the LAN lobby form` };
        if (input.disabled) return { error: `the ${field} control is disabled (this side is not the host)` };
        if (input.type === 'checkbox') {
            if (input.checked !== wanted) input.click();
        } else {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, String(wanted));
            input.dispatchEvent(new Event('input', { bubbles: true }));
        }
        return { ok: true };
    }, [name, value]);
    if (result.error) throw new Error(result.error);
    await waitFor(page, ([field, wanted]) => window.__ra2debug?.lan?.roomSnapshot?.roomState?.gameOpts?.[field] === wanted,
        [name, value], 5000, `the room did not take ${name}=${value}`);
}

/**
 * Host side: LAN screen, Create Room on `map`, then speed, start units and short
 * game set and read back from the room state. Returns the room's game options.
 */
export async function hostRoom(page, { map = LAN_MAP, fixedTeams = false, speed = config.gameSpeed, unitCount = 10, shortGame = true } = {}) {
    await setLobbyMap(page, map);
    await toLanSetup(page);
    await clickLabel(page, 'Create Room');
    // The map selection screen; its submit button is GUI:UseMap.
    await page.waitForFunction(() => /Use Map/i.test(document.getElementById('ra2web-root')?.innerText ?? ''),
        null, { timeout: 30_000 });
    await page.waitForTimeout(500);
    if (fixedTeams) {
        // The mode list is loaded from this installation's multiplayer INIs.
        await page.locator('.game-mode-list [data-fixed-teams="true"]').first().click();
        await page.locator('.game-mode-list .selected[data-fixed-teams="true"]').waitFor();
        const mapRow = page.locator('.map-sel-map [data-map-slots="4"]').first();
        await mapRow.click();
        await page.locator('.map-sel-map .selected[data-map-slots="4"]').waitFor();
    }
    await clickLabel(page, 'Use Map');
    await waitFor(page, () => {
        const room = window.__ra2debug?.lan?.roomSnapshot;
        return !!(room?.isHost && room?.isRoomActive && room?.roomState);
    }, null, 30_000, 'the host room did not open');
    await page.waitForTimeout(500);
    await setRoomOption(page, 'gameSpeed', speed);
    await setRoomOption(page, 'unitCount', unitCount);
    await setRoomOption(page, 'shortGame', shortGame);
    if (fixedTeams) {
        // Humans default to team A and a new computer to D. A room with one side may not start.
        const enemy = page.locator('.player-slot:not(.player-slot-header)').nth(3).locator('.player-name');
        await enemy.locator('.select-value').click();
        await enemy.locator('.option', { hasText: 'Training Dummy' }).click();
    }
    const state = await lanSnapshot(page);
    if (!fixedTeams && (state.gameOpts?.mapName ?? '').toLowerCase() !== map.toLowerCase()) {
        throw new Error(`the room opened on map "${state.gameOpts?.mapName}", not the requested "${map}"`);
    }
    return state;
}

/**
 * Pair the guest into the host's open room by the pasted invite and join response,
 * and wait for every mesh, including earlier guests in `previous`, and the host's
 * start button. The new guest is on the main menu when this starts.
 */
export async function pairPages(host, guest, log, count = 2, previous = []) {
    const started = now();
    const regenerate = host.page.locator('[data-lan-action="create-or-invite"]');
    if (count > 2 && await regenerate.isVisible()) await regenerate.click();
    else await clickLabel(host.page, 'Invite Player');
    await waitFor(host.page, () => {
        const mesh = window.__ra2debug?.lan?.meshSnapshot;
        return mesh?.activeQrPayloadKind === 'invite' && !!mesh.activeQrPayloadText;
    }, null, 30_000, 'the host invite was not generated');
    const inviteMs = now() - started;
    const invite = await host.page.evaluate(() => window.__ra2debug.lan.meshSnapshot.activeQrPayloadText);
    // AC-1 is about the UI path: the text pasted into the guest must be the text the host's dialog shows.
    const shown = await host.page.inputValue('textarea[data-lan-output="active-payload"]', { timeout: 5000 });
    if (shown !== invite) {
        throw new Error(`the host's invite dialog shows ${shown.length} chars that differ from the invite payload`
            + ` (${invite.length} chars): dialog "${shown.slice(0, 80)}", payload "${invite.slice(0, 80)}"`);
    }
    log(`  invite: ${invite.length} chars in ${inviteMs} ms (the dialog textarea shows the same text)`);

    const joinStarted = now();
    await toLanSetup(guest.page);
    await clickLabel(guest.page, 'Join Room');
    await guest.page.locator('[data-lan-action="toggle-manual"]').dispatchEvent('click');
    await guest.page.fill('textarea[data-lan-input="manual-payload"]', invite);
    await guest.page.locator('[data-lan-action="import-payload"]').dispatchEvent('click');
    await waitFor(guest.page, () => {
        const mesh = window.__ra2debug?.lan?.meshSnapshot;
        return mesh?.activeQrPayloadKind === 'join-response' && !!mesh.activeQrPayloadText;
    }, null, 30_000, 'the guest join response was not generated');
    const joinMs = now() - joinStarted;
    const response = await guest.page.inputValue('textarea[data-lan-output="active-payload"]');
    log(`  join response: ${response.length} chars in ${joinMs} ms`);

    const connectStarted = now();
    if (!await host.page.locator('textarea[data-lan-input="invite-response-payload"]').isVisible()) {
        await host.page.locator('[data-lan-action="toggle-invite-manual"]').dispatchEvent('click');
    }
    await host.page.fill('textarea[data-lan-input="invite-response-payload"]', response);
    await host.page.locator('[data-lan-action="import-invite-response"]').dispatchEvent('click');
    const connected = (expected) => {
        const lan = window.__ra2debug?.lan;
        const members = lan?.meshSnapshot?.members ?? [];
        return members.length === expected && members.every((member) => member.isSelf || member.status === 'connected');
    };
    const sides = [host, ...previous, guest];
    await Promise.all(sides.map((side) => waitFor(side.page, connected, count, 30_000,
        `the ${side.role} mesh did not list ${count} connected members`)));
    await waitFor(host.page, () => window.__ra2debug?.lan?.roomSnapshot?.canStart === true,
        null, 30_000, 'the host room never allowed the start');
    const connectMs = now() - connectStarted;
    return {
        inviteMs, joinMs, connectMs, totalMs: now() - started,
        ...Object.fromEntries(await Promise.all(sides.map(async (side) => [side.role, await lanSnapshot(side.page)]))),
    };
}

/**
 * Pair the guest into the host's open room by a room code on the signalling server at
 * `url` (ws://...), with no pasted text (task signalling-room). Both pages record the
 * size of each signal frame they send, so the packets that crossed the server can be
 * checked after the mesh has dropped its own copies. Returns the code, the packet
 * sizes, the times (ms) and both pages' member lists. The guest is on the main menu
 * when this starts.
 */
export async function pairByCode(host, guest, url, log) {
    const started = now();
    const tap = (page) => page.evaluate(() => {
        window.__e2eSignalSizes = [];
        const send = WebSocket.prototype.send;
        WebSocket.prototype.send = function (frame) {
            try {
                const message = JSON.parse(frame);
                if (message?.t === 'signal') window.__e2eSignalSizes.push(message.data.length);
            } catch { /* not a signal frame: vite's own socket */ }
            return send.call(this, frame);
        };
    });
    await Promise.all([tap(host.page), tap(guest.page)]);
    await toLanSetup(guest.page);
    const code = await host.page.evaluate((target) => window.__ra2debug.lanApi.hostByCode(target), url);
    log(`  room code ${code}`);
    const joinStarted = now();
    await guest.page.evaluate(([target, room]) => window.__ra2debug.lanApi.joinByCode(target, room), [url, code]);
    const connected = () => {
        const members = window.__ra2debug?.lan?.meshSnapshot?.members ?? [];
        return members.length === 2 && members.every((member) => member.isSelf || member.status === 'connected');
    };
    await waitFor(host.page, () => window.__ra2debug?.lan?.roomSnapshot?.canStart === true,
        null, 30_000, 'the host room never allowed the start');
    await Promise.all([host, guest].map((side) => waitFor(side.page, connected, null, 30_000,
        `the ${side.role} mesh did not list two connected members`)));
    const connectMs = now() - joinStarted;
    const sizes = async (page) => page.evaluate(() => window.__e2eSignalSizes);
    const hostPackets = await sizes(host.page);
    const guestPackets = await sizes(guest.page);
    log(`  invite ${hostPackets} chars, join response ${guestPackets} chars, paired in ${connectMs} ms`);
    return {
        code, hostPackets, guestPackets, connectMs, totalMs: now() - started,
        host: await lanSnapshot(host.page), guest: await lanSnapshot(guest.page),
    };
}

/**
 * Before the start, each page puts its own player on start location `index`
 * (0-based; the lobby's Start column shows `index + 1`) through the lobby's own
 * Start select. The host's click calls `PregameController.handleStartPosSelect`;
 * the guest's click calls `LanRoomSession.requestSlotConfig`, which the host applies
 * and broadcasts. Both pages must then read the same `startPos` for both players
 * from the room state. Returns `{ [playerName]: startPos }` as read on the host.
 */
export async function pinStartLocations(host, guest, wanted) {
    const slotOf = (page) => page.evaluate(() => {
        const room = window.__ra2debug.lan.roomSnapshot.roomState;
        const self = window.__ra2debug.lan.meshSnapshot.self;
        const mine = room.humanAssignments.find((a) => a.peerId === self.id);
        return mine ? { slot: mine.slotIndex, name: mine.name } : null;
    });
    const names = {};
    for (const side of [host, guest]) {
        const own = await slotOf(side.page);
        if (!own) throw new Error(`the ${side.role} page has no slot assignment before the start`);
        names[side.role] = own.name;
        const index = wanted[side.role];
        await side.page.locator('.player-start-pos-select .select-value').nth(own.slot).click();
        const option = side.page.locator('.player-start-pos-select .select-layer .option', { hasText: new RegExp(`^${index + 1}$`) });
        if (await option.count() === 0) throw new Error(`the ${side.role} lobby offers no start location ${index + 1}`);
        await option.first().click();
    }
    const reads = {};
    for (const side of [host, guest]) {
        await waitFor(side.page, ([a, b]) => {
            const players = window.__ra2debug?.lan?.roomSnapshot?.roomState?.gameOpts?.humanPlayers ?? [];
            const pos = (name) => players.find((p) => p?.name === name)?.startPos;
            return pos(a[0]) === a[1] && pos(b[0]) === b[1];
        }, [[names.host, wanted.host], [names.guest, wanted.guest]], 10_000,
        `the ${side.role} room state did not take the start locations ${JSON.stringify(wanted)}`);
        reads[side.role] = await side.page.evaluate(() => Object.fromEntries(
            window.__ra2debug.lan.roomSnapshot.roomState.gameOpts.humanPlayers.map((p) => [p.name, p.startPos])));
    }
    return reads;
}

/**
 * Arm the hash tap and the match tap on a page that is not in a game yet. The
 * installer runs synchronously when GameScreen.onGameStart publishes
 * `__ra2debug.game` (after the turn manager exists and before tick 0 runs), so no
 * checkpoint is missed. `revealAt`: the tick after whose update every player's
 * shroud is lifted (set it to the same tick on both pages). `perturbAt`: the
 * checkpoint tick after whose update this page adds 1 credit to its own player.
 */
export const armLanTap = (page, { revealAt = null, perturbAt = null, watchEvery = 30 } = {}) => page.evaluate(
    ([opts, defeatedType]) => {
        const debug = (window.__ra2debug ??= {});
        const rec = {
            armedAtMs: Date.now(), installed: false, installTick: null, firstTickAtMs: null, lastTick: null,
            localPeerId: null, localPlayer: null, gameId: null, schedule: null, options: opts,
            compares: [], unjudged: [], checkpoints: [], drops: [], watch: [], watchLog: [],
            revealed: null, perturbed: null, errors: [],
            ended: false, endTick: null, endAtMs: null, flagTick: null, popupTick: null, popupType: null,
            localResult: null, scoreAtMs: null, defeats: [], defeatedAtEnd: null,
        };
        window.__e2eLan = rec;
        const install = (game) => {
            try {
                const screen = debug.gameScreen;
                const manager = screen?.gameTurnMgr;
                const session = screen?.lanMatchSession;
                const me = debug.localPlayer;
                if (!manager || typeof manager.findDesync !== 'function' || typeof manager.recordCheckpoint !== 'function') {
                    throw new Error('the game screen has no LAN lockstep turn manager');
                }
                const descriptor = session.getLaunchDescriptor();
                rec.localPeerId = session.getSnapshot().localPeerId;
                rec.localPlayer = me.name;
                rec.gameId = descriptor.gameId;
                rec.schedule = { turnTicks: descriptor.turnTicks, inputDelayTicks: descriptor.inputDelayTicks };
                rec.installTick = game.currentTick;

                const findDesync = manager.findDesync;
                manager.findDesync = function tappedFindDesync(turn) {
                    if (turn.dropPeerIds?.length) rec.drops.push({ tick: turn.tick, peers: [...turn.dropPeerIds], at: game.currentTick });
                    for (const batch of turn.batches) {
                        if (!batch.checkpoint || batch.peerId === rec.localPeerId) continue;
                        const local = this.localHashByTick.get(batch.checkpoint.tick);
                        const row = {
                            tick: batch.checkpoint.tick, peer: batch.peerId, local: local ?? null,
                            remote: batch.checkpoint.hash, at: game.currentTick,
                        };
                        (local === undefined ? rec.unjudged : rec.compares).push(row);
                    }
                    return findDesync.call(this, turn);
                };
                const recordCheckpoint = manager.recordCheckpoint;
                manager.recordCheckpoint = function tappedRecordCheckpoint(tick) {
                    const had = this.localHashByTick.has(tick);
                    recordCheckpoint.call(this, tick);
                    if (!had && this.localHashByTick.has(tick)) {
                        rec.checkpoints.push({ tick, hash: this.localHashByTick.get(tick) });
                    }
                };

                const update = game.update;
                game.update = function tappedUpdate() {
                    update.call(game);
                    const tick = game.currentTick - 1; // the tick this update ran
                    rec.lastTick = game.currentTick;
                    rec.observeTick?.(tick);
                    if (rec.firstTickAtMs === null) rec.firstTickAtMs = Date.now();
                    if (opts.revealAt !== null && tick === opts.revealAt && !rec.revealed) {
                        // Every player in the simulation's own player order, the whole map: both
                        // pages run the same writes. The shroud is in `game.getHash()`
                        // (SPEC-NET-HASHCOV-6), so each player's shroud hash after the lift is kept
                        // for the cross-page check.
                        const players = [];
                        const hashes = [];
                        for (const player of game.playerList.getAll()) {
                            const shroud = game.mapShroudTrait.getPlayerShroud(player);
                            if (!shroud) continue;
                            shroud.revealAll();
                            players.push(player.name);
                            hashes.push(shroud.getHash());
                        }
                        rec.revealed = { tick, players, hashes };
                    }
                    if (opts.perturbAt !== null && tick === opts.perturbAt && !rec.perturbed) {
                        const before = me.credits;
                        me.credits = before + 1;
                        rec.perturbed = { tick, player: me.name, before, after: me.credits };
                    }
                    if (rec.watch.length && tick % opts.watchEvery === 0) {
                        const world = game.getWorld();
                        rec.watchLog.push({
                            tick,
                            objects: rec.watch.map((id) => {
                                const object = world.hasObjectId(id) ? game.getObjectById(id) : null;
                                if (!object || !object.isSpawned || !object.tile) return { id, gone: true };
                                return {
                                    id, rx: object.tile.rx, ry: object.tile.ry,
                                    hp: object.healthTrait?.getHitPoints?.() ?? null,
                                };
                            }),
                        });
                    }
                };

                game.events.subscribe(defeatedType, (event) => {
                    rec.defeats.push({ player: event.target?.name ?? null, tick: game.currentTick });
                });
                game.onResultFlagged?.subscribe(() => {
                    rec.flagTick = game.currentTick;
                });
                game.onEnd.subscribe(() => {
                    rec.ended = true;
                    rec.endTick = game.currentTick;
                    rec.endAtMs = Date.now();
                    rec.popupTick = debug.resultPopupTick ?? null;
                    rec.popupType = debug.resultPopupType ?? null;
                    rec.localResult = game.localResult ?? null;
                    rec.defeatedAtEnd = game.getNonNeutralPlayers().map((player) => ({
                        name: player.name, local: player === me, defeated: Boolean(player.defeated),
                    }));
                    const watch = setInterval(() => {
                        if (document.querySelectorAll('table.score-table tbody tr').length >= 2) {
                            rec.scoreAtMs = Date.now();
                            clearInterval(watch);
                        } else if (Date.now() - rec.endAtMs > 15_000) {
                            clearInterval(watch);
                        }
                    }, 50);
                });
                rec.installed = true;
            } catch (error) {
                rec.errors.push(String(error?.stack ?? error).slice(0, 600));
            }
        };
        // `__ra2debug.game` is published twice: by WorldView.init while the screen loads
        // (no turn manager yet), then by GameScreen.onGameStart (turn manager built,
        // gameScreen published, no tick run yet). Only the second one installs.
        const ready = (game) => debug.gameScreen?.gameTurnMgr?.game === game;
        if (debug.game && ready(debug.game)) {
            install(debug.game);
        } else {
            let current;
            Object.defineProperty(debug, 'game', {
                configurable: true,
                enumerable: true,
                get: () => current,
                set: (value) => {
                    current = value;
                    if (value && !rec.installed && ready(value)) install(value);
                },
            });
        }
        return { armed: true, late: rec.installed };
    },
    [{ revealAt, perturbAt, watchEvery }, EventType.PlayerDefeated],
);

/** A copy of the page's tap record (it survives the game screen). */
export const lanTap = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__e2eLan ?? null)));

/** Where a page is right now, in one small object for a poll. */
export const lanLive = (page) => page.evaluate(() => {
    const debug = window.__ra2debug;
    const rec = window.__e2eLan;
    const manager = debug?.gameScreen?.gameTurnMgr;
    return {
        tick: debug?.game?.currentTick ?? rec?.lastTick ?? null,
        inGame: !!debug?.game,
        errorState: manager?.getErrorState?.() ?? null,
        compares: rec?.compares.length ?? 0,
        mismatches: rec?.compares.filter((row) => row.local !== row.remote).length ?? 0,
        checkpoints: rec?.checkpoints.length ?? 0,
        ended: rec?.ended ?? false,
        // Read from the whole body: the message box a desync opens is not inside the game root.
        desync: (document.body?.innerText ?? '').match(/Desync at tick[^\n]*/)?.[0] ?? null,
        ui: (document.body?.innerText ?? '').replace(/\n+/g, ' | ').slice(0, 300),
    };
});

/**
 * Host clicks Start Game; both pages reach a running game with the tap installed
 * and their first tick run. Returns the wall clock of the click.
 */
export async function startLanGame(host, guest, third) {
    const sides = sidesOf({ host, guest, third });
    const clickedAt = now();
    await clickLabel(host.page, 'Start Game');
    await Promise.all(sides.map((side) => waitFor(side.page, () => {
        const debug = window.__ra2debug;
        return !!(debug?.worldScene && debug?.game && window.__e2eLan?.installed && debug.game.currentTick > 0);
    }, null, config.bootTimeoutMs, `the ${side.role} page did not start the LAN game`)));
    for (const side of sides) {
        const errors = await side.page.evaluate(() => window.__e2eLan?.errors ?? []);
        if (errors.length) throw new Error(`the ${side.role} tap failed to install: ${errors.join(' | ')}`);
    }
    return clickedAt;
}

/** The launch facts one page holds: game id, turn schedule, speed, players. */
export const lanMatchFacts = (page) => page.evaluate(() => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const descriptor = debug.gameScreen.lanMatchSession.getLaunchDescriptor();
    return {
        gameId: descriptor.gameId,
        lanMatchGameId: debug.lanMatch?.gameId ?? null,
        turnTicks: descriptor.turnTicks,
        inputDelayTicks: descriptor.inputDelayTicks,
        gameSpeed: game.gameOpts?.gameSpeed ?? null,
        speed: game.speed.value,
        ticksPerSecond: game.speed.value * 15,
        map: game.gameOpts?.mapName ?? null,
        mapOfficial: game.gameOpts?.mapOfficial,
        shortGame: game.gameOpts?.shortGame ?? null,
        unitCount: game.gameOpts?.unitCount ?? null,
        aiPlayers: (game.gameOpts?.aiPlayers ?? []).filter(Boolean).length,
        localPlayer: debug.localPlayer.name,
        players: game.getNonNeutralPlayers().map((player) => {
            const location = game.map.startingLocations[player.startLocation];
            return {
                name: player.name, country: player.country?.name ?? null, startLocation: player.startLocation,
                at: location ? { rx: location.x, ry: location.y } : null,
            };
        }),
    };
});

/** `GameSpeed.computeGameSpeed` of the speed the run asks for: the tick multiplier both pages must run at. */
export const expectedMultiplier = (speed = config.gameSpeed) => GameSpeed.computeGameSpeed(speed);

/** Both pages' `lanLive`, read at once. */
export async function lanLiveBoth(host, guest, third) {
    const sides = sidesOf({ host, guest, third });
    return Object.fromEntries(await Promise.all(sides.map(async (side) => [side.role, await lanLive(side.page)])));
}

/**
 * A guard for a poll over a running LAN match, called with each `lanLiveBoth`
 * reading. It throws, with both pages' state, when either page's turn manager is in
 * its error state (a desync or a lost peer stops the match for good), when neither
 * page's tick moved for `stallMs` (a frozen or starved match), or when `timeoutMs`
 * of wall time ran out. `what` names the wait in the error. A page whose game ended
 * is skipped: `GameScreen.onGameEnd` sets the error state on a normal end (GameScreen.ts
 * ~:1462) in the same `onEnd` dispatch that sets `ended`, and the screen stays published
 * for about 2 s after it. A desync never sets `ended`, so it still trips the guard.
 */
export function lanGuard(what, { stallMs = 15_000, timeoutMs = 600_000 } = {}) {
    const started = now();
    let last = null;
    let movedAt = now();
    return (live) => {
        const state = () => JSON.stringify(live);
        for (const role of Object.keys(live)) {
            if (live[role].errorState && !live[role].ended) throw new Error(`${what}: the ${role} turn manager is in its error state: ${state()}`);
        }
        const key = Object.values(live).map((side) => side.tick).join('/');
        if (key !== last) {
            last = key;
            movedAt = now();
        } else if (now() - movedAt > stallMs) {
            throw new Error(`${what}: the LAN game stalled at ticks ${key} for ${stallMs} ms: ${state()}`);
        }
        if (now() - started > timeoutMs) throw new Error(`${what}: not done within ${timeoutMs} ms (ticks ${key}): ${state()}`);
    };
}

/** Wait until both pages have run at least `tick`; returns their ticks. Fails by `lanGuard`. */
export async function waitBothTick(host, guest, tick, { third, stallMs = 15_000, timeoutMs = 600_000 } = {}) {
    const guard = lanGuard(`waiting for tick ${tick}`, { stallMs, timeoutMs });
    for (;;) {
        const live = await lanLiveBoth(host, guest, third);
        if (Object.values(live).every((side) => (side.tick ?? 0) >= tick)) return live;
        guard(live);
        await settle(250);
    }
}

/**
 * The hash evidence of one page's tap: comparisons, mismatches, and the local
 * checkpoint trail, plus the cross-page check of the trail (AC-4): every tick both
 * pages hashed must carry the same local hash on both.
 */
export function hashVerdict(hostTap, guestTap) {
    const side = (tap) => ({
        compares: tap.compares.length,
        uniqueTicks: new Set(tap.compares.map((row) => row.tick)).size,
        mismatches: tap.compares.filter((row) => row.local !== row.remote),
        unjudged: tap.unjudged.length,
        firstTick: tap.compares[0]?.tick ?? null,
        lastTick: tap.compares.at(-1)?.tick ?? null,
        checkpoints: tap.checkpoints.length,
    });
    const guestByTick = new Map(guestTap.checkpoints.map((row) => [row.tick, row.hash]));
    const shared = hostTap.checkpoints.filter((row) => guestByTick.has(row.tick));
    const crossMismatches = shared.filter((row) => guestByTick.get(row.tick) !== row.hash)
        .map((row) => ({ tick: row.tick, host: row.hash, guest: guestByTick.get(row.tick) }));
    return { host: side(hostTap), guest: side(guestTap), sharedTicks: shared.length, crossMismatches };
}

/**
 * Read a file of the page's app storage. The rfs root is the OPFS root itself:
 * GameRes picks the "native" adapter (`fsAccessLib.getOriginPrivateDirectory()`,
 * i.e. `navigator.storage.getDirectory()`) and `Engine.initRfs` takes that handle
 * as the root, so the path a desync message prints is a path from the OPFS root.
 */
export const readAppFile = (page, filePath, { remove = false } = {}) => page.evaluate(async ([target, drop]) => {
    const segments = target.split('/').filter(Boolean);
    const fileName = segments.pop();
    let dir = await navigator.storage.getDirectory();
    for (const segment of segments) dir = await dir.getDirectoryHandle(segment);
    const text = await (await (await dir.getFileHandle(fileName)).getFile()).text();
    if (drop) await dir.removeEntry(fileName);
    return text;
}, [filePath, remove]);

/** `out/<name>-<stamp>/` for the files a run produces besides its recordings. */
export function runOutDir(name) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    return path.join(config.outDir, `${name}-${stamp}`);
}

/**
 * The opening every LAN scenario shares: both browsers at the menu, the host's room
 * on `room` options, both taps armed (`taps.host` / `taps.guest` are `armLanTap`
 * options), the recording's action mark, and the pairing. Captions (DOM, no game
 * yet) say `<name> [host|guest]: <AC in play>`. Returns `{ pair, room, pairing, markAt }`;
 * `holder.pair` gets each browser as soon as it launches, so the caller's
 * `finally` closes whatever opened, whatever fails after.
 */
export async function pairedRoom({ launch, log }, name, holder, { room = {}, taps = {}, third = false, pairingAc } = {}) {
    const pair = await openLanPair(launch, log, holder, { third });
    const roomState = await hostRoom(pair.host.page, room);
    log(`  room: ${JSON.stringify(roomState.gameOpts)}`);
    for (const side of sidesOf(pair)) await armLanTap(side.page, taps[side.role]);
    await captionBoth(pair, name, `${pairingAc ?? (third ? 'AC-4' : 'AC-1')}: pairing by the pasted invite and join response`);
    const markAt = now();
    await settle(1500);
    let pairing = await pairPages(pair.host, pair.guest, log);
    if (third) {
        await captionBoth(pair, name, `${pairingAc ?? 'AC-4'}: second invite, connecting all three players`);
        pairing = await pairPages(pair.host, pair.third, log, 3, [pair.guest]);
        if (await pair.host.page.locator('[data-lan-action="create-or-invite"]').isVisible()) {
            await pair.host.page.locator('.lan-dialog-close').click();
        }
    }
    return { pair, room: roomState, pairing, markAt };
}

/**
 * Both pages: `<name> [host|guest]` and the line in play. The DOM caption, not the
 * HUD one, for the whole run: the HUD line is drawn by the game renderer, which
 * stops with a desync and is gone on the score screen, and the DOM clock keeps
 * every page repainting (see `domCaption`).
 */
export async function captionBoth(pair, name, line) {
    await Promise.all(sidesOf(pair).map((side) => domCaption(side.page, `${name} [${side.role}]\n${line}`)));
}

/** Keep the last URL after stop so a scenario can exercise an unreachable endpoint. */
export function lanSignalling() {
    let server, url;
    const allowedOrigins = [];
    return {
        get url() { return url; },
        roomCount: () => server.roomCount(),
        stop() {
            server?.stop();
            server = undefined;
        },
        prepare: (urlFor = () => url) => async (page) => {
            allowedOrigins.push(new URL(page.url()).origin);
            if (!url) {
                server = startSignallingServer({ port: 0, allowedOrigins });
                url = server.url;
            }
            await page.route('**/config.ini*', async (route) => {
                const response = await route.fetch();
                // The shipped file names the public server: its section goes, or its url wins.
                const text = (await response.text()).replace(/\[Signalling\][^[]*/, '');
                await route.fulfill({ response, body: `${text}\r\n[Signalling]\r\nurl=${urlFor()}\r\n` });
            });
        },
    };
}

export async function reopenHostRoom(page, speed) {
    await clickLabel(page, 'Create Room');
    await page.waitForFunction(() => /Use Map/i.test(document.getElementById('ra2web-root')?.innerText ?? ''),
        null, { timeout: 30_000 });
    await clickLabel(page, 'Use Map');
    await waitFor(page, () => {
        const room = window.__ra2debug?.lan?.roomSnapshot;
        return room?.isHost && room.isRoomActive && room.roomState && document.querySelector('input[name=gameSpeed]:enabled');
    }, null, 30_000, 'the second host room did not open');
    await setRoomOption(page, 'gameSpeed', speed);
}

export async function waitForLanGuests({ host, guest }) {
    await Promise.all([host, guest].map((side) => waitFor(side.page, () => {
        const members = window.__ra2debug?.lan?.meshSnapshot?.members ?? [];
        return members.length === 2 && members.some((m) => !m.isSelf && m.status === 'connected');
    }, null, 60_000, side.role + ' did not connect to its peer')));
    await waitFor(guest.page, () => document.querySelector('[data-lan-view="waiting"]') && !document.querySelector('.lan-dialog'),
        null, 30_000, 'the guest did not reach the waiting room');
}
