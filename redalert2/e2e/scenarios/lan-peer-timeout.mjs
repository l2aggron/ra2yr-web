// Atomic: a tab that stops running leaves the match after the timeout (yr-port 8.3f, task peer-timeout,
// AC-1, AC-2, AC-11, AC-18, AC-19).
//
// Two humans, no bot, speed 6. The guest's page is halted with the debugger: its script stops, as in a sleeping
// tab, while the browser's network thread keeps the data channel open. The host's turn then waits for a batch.
// Asserted on the host: the connection dialog opens after 8 s with the time the guest has left, nobody is dropped
// before 60 s, then the guest's army is gone, the dialog closes and the simulation moves again. Then the guest's
// page runs again: it learns that it is out and shows "Connection lost".
import {
    LAN_NAMES, LAN_PROFILES, captionBoth, closeLanPair, domCaption, expectedMultiplier, lanLive, lanMatchFacts, lanTap,
    pairedRoom, runOutDir, startLanGame, waitBothTick,
} from '../lib/lan.mjs';
import { frameGame } from '../lib/browser.mjs';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

export const description = 'A halted tab: the lag dialog after 8 s, the drop after 60 s, "Connection lost" when it wakes (AC-18, AC-19)';
export const boot = 'self';
export const profiles = LAN_PROFILES;

const NAME = 'lan-peer-timeout';
/** LAN_LAG_DIALOG_MILLIS and LAN_PEER_TIMEOUT_MILLIS (LanPeerTimeout.ts). */
const DIALOG_MS = 8000;
const TIMEOUT_MS = 60000;
/** The input delay, a poll and a rendered frame. */
const SLACK_MS = 4000;
const settle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** What the host sees: its tick, the dialog and the guest's objects. */
const hostView = (page, guestName) => page.evaluate((name) => {
    const { game } = window.__ra2debug ?? {};
    const guest = game?.getAllPlayers().find((p) => p.name === name);
    const form = document.querySelector('.con-info-form');
    return {
        tick: game?.currentTick ?? null,
        dialog: form ? form.innerText.replace(/\s+/g, ' ').trim() : null,
        // The seconds the guest has left, from its own row.
        left: Number([...(form?.querySelectorAll('tbody tr') ?? [])].find((row) => row.innerText.includes(name))
            ?.querySelector('td.player-time')?.innerText ?? NaN),
        guestObjects: guest ? guest.getOwnedObjects().length : null,
        ended: window.__e2eLan?.ended ?? false,
    };
}, guestName);

async function until(read, done, ms, what) {
    const from = Date.now();
    for (;;) {
        const view = await read();
        if (done(view)) return { view, at: Date.now() };
        if (Date.now() - from > ms) throw new Error(`${what}: not within ${ms} ms, last ${JSON.stringify(view)}`);
        await settle(100);
    }
}

export async function run({ launch, config, expect, section, log }) {
    const holder = {};
    let markAt = null;
    let endAt = null;
    try {
        const opened = await pairedRoom({ launch, log }, NAME, holder);
        markAt = opened.markAt;
        const { pair } = opened;
        const { host, guest } = pair;
        await startLanGame(host, guest);
        await captionBoth(pair, NAME, 'two humans, speed 6: both tabs run');
        await Promise.all([host, guest].map((side) => frameGame(side.page)));
        const facts = await lanMatchFacts(host.page);
        await waitBothTick(host, guest, 300);
        const read = () => hostView(host.page, LAN_NAMES.guest);
        const before = await read();
        const dir = runOutDir(NAME);
        mkdirSync(dir, { recursive: true });
        const shot = (side, name) => side.page.screenshot({ path: path.join(dir, `${name}.png`) });

        await captionBoth(pair, NAME, `AC-18: the tab of ${LAN_NAMES.guest} stops now, its channel stays open`);
        const cdp = await guest.page.context().newCDPSession(guest.page);
        await cdp.send('Debugger.enable');
        const paused = new Promise((resolve) => cdp.once('Debugger.paused', resolve));
        await cdp.send('Debugger.pause');
        await paused;
        const haltedAt = Date.now();

        const opens = await until(read, (v) => v.dialog, DIALOG_MS + SLACK_MS, 'the dialog opens');
        await domCaption(host.page, `${NAME} [host]\nAC-18: the dialog is open, ${LAN_NAMES.guest} may be silent for 60 s`);
        await shot(host, 'host-dialog');
        const drop = await until(read, (v) => v.guestObjects === 0 || v.ended, TIMEOUT_MS + SLACK_MS, 'the guest is dropped');
        await domCaption(host.page, `${NAME} [host]\nAC-4: ${LAN_NAMES.guest} is out, its army is gone`);
        await settle(1500);
        const after = await read();
        const live = await lanLive(host.page);
        const tap = await lanTap(host.page);
        await shot(host, 'host-after-drop');

        await cdp.send('Debugger.resume');
        await cdp.send('Debugger.disable');
        const resumedAt = Date.now();
        const text = () => guest.page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
        const lost = await until(text, (t) => t.includes('Connection lost'), 20000, 'the guest reads "Connection lost"');
        await domCaption(guest.page, `${NAME} [guest]\nAC-19: the tab runs again and learns that it is out`);
        await shot(guest, 'guest-connection-lost');
        await settle(2000);
        endAt = Date.now();

        const opensMs = opens.at - haltedAt;
        const dropMs = drop.at - haltedAt;
        section('measured');
        log(`  halted at host tick ${before.tick} with ${before.guestObjects} guest objects`);
        log(`  dialog after ${opensMs} ms at tick ${opens.view.tick}: ${opens.view.dialog}`);
        log(`  dropped after ${dropMs} ms at tick ${drop.view.tick}; 1.5 s later ${JSON.stringify(after)}`);
        log(`  defeats on the host ${JSON.stringify(tap.defeats)}, result ${tap.localResult}, error ${live.errorState}`);
        log(`  the guest read "Connection lost" ${lost.at - resumedAt} ms after it ran again`);
        log(`  frames: ${dir}`);

        section('expectations');
        expect(facts.gameSpeed === config.gameSpeed && facts.speed === expectedMultiplier(), `the match runs at speed ${config.gameSpeed}`, facts);
        expect(before.guestObjects > 0, 'the guest had an army before the halt', before);
        expect(opensMs >= DIALOG_MS - 500 && opensMs <= DIALOG_MS + SLACK_MS, 'AC-2, AC-18: the dialog opens about 8 s after the halt', { opensMs });
        const { left } = opens.view;
        expect(left >= 45 && left <= 52, 'AC-18: the dialog gives the guest the rest of the 60 s',
            opens.view);
        expect(dropMs >= TIMEOUT_MS - 500 && dropMs <= TIMEOUT_MS + SLACK_MS, 'AC-1, AC-4: the guest is out after 60 s, not before', { dropMs });
        expect(!after.dialog, 'AC-3: the dialog closed', after);
        expect(after.ended || after.tick > opens.view.tick, 'AC-14: the host plays on', { opens: opens.view, after });
        expect(tap.defeats.some((d) => d.player === LAN_NAMES.guest), 'the guest is defeated on the host page', tap.defeats);
        expect(lost.view.includes('Connection lost'), 'AC-11, AC-19: the woken page ends its match with "Connection lost"');
    } finally {
        endAt = endAt ?? Date.now();
        const saved = await closeLanPair(holder.pair, NAME, { markAt, endAt, log });
        for (const file of saved) log(`  recording: ${file}`);
    }
}
