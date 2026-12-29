// AC-19..21. Real LAN turns at speed 6 (60 ticks/s), including a peer drop.
import {
    LAN_PROFILES_3, captionBoth, closeLanPair, hashVerdict, lanTap, pairedRoom,
    setRoomOption, startLanGame, waitBothTick, waitFor,
} from '../lib/lan.mjs';
import { frameCast } from '../lib/game.mjs';

export const description = 'Three allies vote on a departing army and compare subsequent LAN hashes (AC-19..21)';
export const boot = 'self';
export const profiles = LAN_PROFILES_3;
const NAME = 'lan-leave-vote';

async function configure(host, guest, third, expect) {
    const { page } = host;
    const rule = page.locator('[data-leave-rule]');
    await rule.locator('.select-value').click();
    await rule.locator('.option', { hasText: 'As in retail: destroyed' }).click();
    await setRoomOption(page, 'leaveVote', true);
    const slots = page.locator('.player-slot:not(.player-slot-header)');
    const ownTeam = slots.first().locator('.player-team-select');
    if ((await ownTeam.locator('.select-value').innerText()).trim() !== 'A') {
        await ownTeam.locator('.select-value').click();
        await ownTeam.locator('.option', { hasText: /^A$/ }).click();
    }
    // The two joining humans default to A and a new computer defaults to D.
    const enemy = slots.nth(3).locator('.player-name');
    await enemy.locator('.select-value').click();
    await enemy.locator('.option', { hasText: 'Training Dummy' }).click();
    for (const side of [host, guest, third]) {
        await waitFor(side.page, () => {
            const opts = window.__ra2debug.lan.roomSnapshot.roomState.gameOpts;
            return opts.gameSpeed === 6 && opts.leaveRule === 'classic' && opts.leaveVote
                && opts.humanPlayers.length === 3 && opts.humanPlayers.every(p => p.teamId === 0)
                && opts.aiPlayers.filter(Boolean).length === 1 && opts.aiPlayers[3]?.teamId === 3;
        }, null, 15000, 'AC-19: fixed teams and settings did not propagate to ' + side.role);
        if (side === host) continue;
        const shown = await side.page.evaluate(() => {
            const rule = document.querySelector('[data-leave-rule="classic"] .select.disabled .select-value');
            const vote = document.querySelector('input[name=leaveVote]');
            return { label: rule?.innerText.trim(), checked: vote?.checked, disabled: vote?.disabled };
        });
        expect(shown.label === 'As in retail: destroyed' && shown.checked && shown.disabled,
            'AC-19: ' + side.role + ' sees both host settings locked', shown);
    }
}

export async function run({ launch, expect, log }) {
    const holder = {};
    let markAt = null;
    let thirdRecording;
    try {
        const reveal = { revealAt: 60 };
        const { pair } = await pairedRoom({ launch, log }, NAME, holder, {
            third: true, pairingAc: 'AC-19', room: { fixedTeams: true, speed: 6, unitCount: 0 },
            taps: { host: reveal, guest: reveal, third: reveal },
        });
        const { host, guest, third } = pair;
        await captionBoth(pair, NAME, 'AC-19: classic rule and ally vote locked for both guests');
        await configure(host, guest, third, expect);
        await captionBoth(pair, NAME, 'AC-20: fixed teams at speed 6 (60 ticks/s)');
        await startLanGame(host, guest, third);
        await waitBothTick(host, guest, 90, { third });
        // The LAN tap reveals all shrouds identically at tick 60. A local reveal would alter the hash.
        const cast = await Promise.all([host, guest, third].map(async ({ page, role }) => {
            const state = await page.evaluate(([leaver, target]) => {
                const { game } = window.__ra2debug;
                const player = game.getPlayerByName(leaver);
                const units = player.getOwnedObjects(true);
                window.__e2eCast = { game, units };
                const settings = game.rules.mpDialogSettings;
                return {
                    fixed: settings.mustAlly && settings.allyChangeAllowed === false,
                    rate: game.speed.value * 15, ids: units.map(o => o.id),
                    departed: game.getPlayerNumber(player), recipient: game.getPlayerNumber(game.getPlayerByName(target)),
                };
            }, [third.name, guest.name]);
            const frame = await frameCast(page, null, { padding: 0.55, maxZoom: 2 });
            expect(state.fixed && state.rate === 60 && state.ids.length && frame.visible
                && !frame.shrouded.length && frame.cast === state.ids.length,
            'AC-20: ' + role + ' sees the departing army at speed 6', { state, frame });
            return state;
        }));
        markAt = Date.now();
        await captionBoth(pair, NAME, 'AC-20: ' + third.name + ' leaves. Both allies choose ' + guest.name);
        // Saving the recording must not spend the allies' 20-second voting window.
        thirdRecording = Promise.allSettled([closeLanPair({ third }, NAME, { markAt, log })]);
        await waitFor(host.page, () => window.__e2eLan.drops.length > 0, null, 90000, 'AC-20: no peer drop');
        const survivors = [host, guest];
        const buttons = await Promise.all(survivors.map(async ({ page, role }, index) => {
            const { departed, recipient } = cast[index];
            const row = page.locator('[data-departed="' + departed + '"]');
            await row.waitFor({ timeout: 90000 });
            const button = row.locator('[data-recipient="' + recipient + '"]');
            expect((await row.innerText()).includes(third.name) && await row.locator('button').count() === 2
                && (await button.innerText()).includes(guest.name) && await button.isEnabled(),
            'AC-20: ' + role + ' can choose either surviving ally');
            return button;
        }));
        await buttons[0].click();
        await host.page.locator('[data-recipient][disabled][aria-pressed=true]').waitFor({ timeout: 5000 });
        await buttons[1].click();
        await captionBoth({ host, guest }, NAME, 'AC-21: transferred army and matching hashes for 300 ticks (5 s)');
        const settled = await Promise.all(survivors.map(async ({ page, role }, index) => {
            await page.locator('[data-leave-panel]').waitFor({ state: 'detached', timeout: 10000 });
            const result = await page.evaluate(({ departed, recipient, ids }) => {
                const { game } = window.__ra2debug;
                const owned = game.getPlayer(recipient).getOwnedObjects(true).map(o => o.id);
                return { tick: game.currentTick, remaining: game.getPlayer(departed).getOwnedObjects(true).length,
                    pending: game.pendingDepartures.length, missing: ids.filter(id => !owned.includes(id)) };
            }, cast[index]);
            expect(!result.pending && !result.remaining && !result.missing.length,
                'AC-21: ' + role + ' sees every original object with ' + guest.name, result);
            return result.tick;
        }));
        const since = Math.max(...settled);
        const live = await waitBothTick(host, guest, since + 421);
        const taps = await Promise.all(survivors.map(side => lanTap(side.page)));
        const verdict = hashVerdict(...taps);
        expect(!verdict.crossMismatches.length, 'AC-21: shared checkpoint hashes agree', verdict);
        for (const [i, tap] of taps.entries()) {
            const role = survivors[i].role;
            const ticks = [...new Set(tap.compares.filter(row => row.peer === taps[1 - i].localPeerId
                && row.tick > since).map(row => row.tick))].sort((a, b) => a - b);
            expect(!live[role].desync && !live[role].errorState && !tap.ended && !verdict[role].mismatches.length
                && ticks.length >= 11 && ticks.at(-1) - ticks[0] >= 300,
            'AC-21: ' + role + ' judged matching hashes for at least 300 ticks (5 s)', { ticks, state: live[role] });
            log(role + ' settled at tick ' + settled[i] + ', matching through tick ' + ticks.at(-1));
        }
    } finally {
        const remaining = thirdRecording ? { host: holder.pair.host, guest: holder.pair.guest } : holder.pair;
        const saved = await closeLanPair(remaining, NAME, { markAt, endAt: Date.now(), log });
        if (thirdRecording) {
            const [result] = await thirdRecording;
            if (result.status === 'rejected') throw result.reason;
            saved.push(...result.value);
        }
        for (const file of saved) log('  recording: ' + file);
    }
}
