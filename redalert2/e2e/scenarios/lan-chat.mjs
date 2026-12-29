import {
    LAN_PROFILES, captionBoth, closeLanPair, hashVerdict, lanMatchFacts, lanTap,
    pairedRoom, startLanGame, waitBothTick,
} from '../lib/lan.mjs';
import { frameGame } from '../lib/browser.mjs';

export const description = 'LAN chat on both pages and 120 ticks of equal hashes at speed 6 (AC-1, AC-2, AC-9, AC-10)';
export const boot = 'self';
export const profiles = LAN_PROFILES;
const NAME = 'lan-chat';

export async function run({ launch, log, expect }) {
    const holder = {};
    let markAt = null;
    try {
        const opened = await pairedRoom({ launch, log }, NAME, holder, { room: { speed: 6 } });
        markAt = opened.markAt;
        const { pair } = opened;
        const { host, guest } = pair;
        await startLanGame(host, guest);
        const pages = [host.page, guest.page];
        for (const page of pages) {
            await frameGame(page);
            const facts = await lanMatchFacts(page);
            expect(facts.gameSpeed === 6, 'AC-10: speed 6', facts);
        }
        const name = await host.page.evaluate(() => {
            const { gameScreen, keyBinds } = window.__ra2debug;
            const ui = gameScreen.playerUi;
            keyBinds.changeHotKey('DeployObject', 68);
            const deploy = ui.handleDeploy.bind(ui);
            window.__chatDeploys = 0;
            ui.handleDeploy = () => {
                window.__chatDeploys++;
                return deploy();
            };
            return gameScreen.chatNetHandler.localPlayer.name;
        });
        await captionBoth(pair, NAME, 'AC-9: typing d must not deploy a unit');
        const line = 'ready to deploy';
        const { keyboard } = host.page;
        await keyboard.press('Enter');
        await host.page.waitForSelector('.game-chat-input input:focus');
        await keyboard.type(line, { delay: 65 });
        const deploys = await host.page.evaluate(() => window.__chatDeploys);
        expect(deploys === 0, 'AC-9: DeployObject did not run during typing', { deploys });
        await keyboard.press('Enter');
        const start = await host.page.evaluate(() => window.__ra2debug.game.currentTick);
        await captionBoth(pair, NAME, 'AC-1, AC-2: both players see the host name and message');
        for (const [i, page] of pages.entries()) {
            await page.waitForFunction(line => window.__ra2debug.gameScreen.chatNetHandler.messageList
                .getAll().some(m => m.text.includes(line)), line, { timeout: 5000 });
            const lines = await page.evaluate(() =>
                window.__ra2debug.gameScreen.chatNetHandler.messageList.getAll().map(m => m.text));
            expect(lines.filter(text => text.includes(name) && text.includes(line)).length === 1,
                `AC-${i + 1}: ${i ? 'guest' : 'host'} sees the named message once`, { name, lines });
        }
        // The control: without it a tap that never counts would pass AC-9.
        await keyboard.press('d');
        await host.page.waitForFunction(() => window.__chatDeploys > 0, null, { timeout: 3000 }).catch(() => {});
        const after = await host.page.evaluate(() => window.__chatDeploys);
        expect(after === 1, 'AC-9: the same key works again once the line is closed', { after });
        await captionBoth(pair, NAME, 'AC-10: compare four hashes over 120 ticks (2 game seconds)');
        await waitBothTick(host, guest, start + 120 + 30);
        const taps = await Promise.all(pages.map(page => lanTap(page)));
        const verdict = hashVerdict(...taps);
        log(`  Chat at tick ${start}, checking 120 ticks (2 game seconds at speed 6)`);
        for (const i of pages.keys()) {
            const side = i ? 'guest' : 'host';
            const ticks = new Set(taps[i].compares.filter(row => row.tick > start && row.tick <= start + 120)
                .map(row => row.tick));
            expect(ticks.size === 4 && !verdict[side].mismatches.length,
                `AC-10: ${side} agrees on all four checkpoints`, { ticks: [...ticks], ...verdict[side] });
        }
        expect(!verdict.crossMismatches.length, 'AC-10: both pages computed equal hashes', verdict.crossMismatches);
        await host.page.waitForTimeout(2000);
    } finally {
        const saved = await closeLanPair(holder.pair, NAME, { markAt, endAt: Date.now(), log });
        for (const file of saved) log(`  recording: ${file}`);
    }
}
