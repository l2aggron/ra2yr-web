import {
    LAN_PROFILES, captionBoth, closeLanPair, hashVerdict, lanMatchFacts, lanTap,
    pairedRoom, startLanGame, waitBothTick,
} from '../lib/lan.mjs';
import { watchAudioErrors } from '../lib/audio.mjs';
import { frameGame } from '../lib/browser.mjs';

export const description = 'LAN taunt audio on both pages and 120 ticks of equal hashes at speed 6 (AC-1, AC-2, AC-10)';
export const boot = 'self';
export const profiles = LAN_PROFILES;
const NAME = 'lan-taunt';

async function tapAudio(page) {
    await page.evaluate(() => {
        const { audioSystem, gameScreen, game } = window.__ra2debug;
        // WavFile has no filename. Keep the collection key on the exact object handed to audio.
        const { taunts } = gameScreen.playerUi.tauntHandler.playback;
        const names = new WeakMap();
        const get = taunts.get.bind(taunts);
        taunts.get = async name => {
            const file = await get(name);
            if (file) names.set(file, name);
            return file;
        };
        const play = audioSystem.playWavFile.bind(audioSystem);
        window.__tauntCalls = [];
        audioSystem.playWavFile = (file, ...args) => {
            const handle = play(file, ...args);
            window.__tauntCalls.push({ tick: game.currentTick, name: names.get(file) ?? null, hasHandle: !!handle });
            return handle;
        };
    });
}

async function firstKey(page) {
    const key = await page.evaluate(() => {
        const { keyBinds } = window.__ra2debug;
        if (!keyBinds.getHotKey('Taunt_1')) keyBinds.changeHotKey('Taunt_1', 112);
        return keyBinds.getHotKey('Taunt_1');
    });
    const code = key.keyCode;
    const base = code >= 112 && code <= 123 ? 'F' + (code - 111)
        : code >= 96 && code <= 105 ? 'Numpad' + (code - 96)
        : String.fromCharCode(code);
    return [key.ctrlKey && 'Control', key.altKey && 'Alt', key.metaKey && 'Meta',
        key.shiftKey && 'Shift', base].filter(Boolean).join('+');
}

export async function run({ launch, log, expect }) {
    const holder = {};
    const watchers = [];
    let markAt = null;
    try {
        const opened = await pairedRoom({ launch, log }, NAME, holder, { room: { speed: 6 } });
        markAt = opened.markAt;
        const { pair } = opened;
        const { host, guest } = pair;
        // Random can pick Yuri, whose taunt files are absent in the retail install.
        await host.page.locator('.player-country-select .select-value').first().click();
        await host.page.locator('.player-country-select .select-layer .option', { hasText: /America|USA/i }).first().click();
        const pages = [host.page, guest.page];
        for (const page of pages) watchers.push(watchAudioErrors(page));
        const matchStart = Date.now();
        await startLanGame(host, guest);
        for (const page of pages) {
            await frameGame(page);
            await tapAudio(page);
            const facts = await lanMatchFacts(page);
            expect(facts.gameSpeed === 6, 'AC-10: speed 6', facts);
        }
        await captionBoth(pair, NAME, 'AC-1, AC-2: host presses Taunt 1, both hear the American voice');
        const key = await firstKey(host.page);
        await host.page.keyboard.press(key);
        const start = await host.page.evaluate(() => window.__ra2debug.game.currentTick);
        await captionBoth(pair, NAME, 'AC-10: compare hashes for 120 more ticks (2 game seconds)');
        await waitBothTick(host, guest, start + 120 + 30);
        const taps = await Promise.all(pages.map(page => lanTap(page)));
        const verdict = hashVerdict(...taps);
        log(`  ${key} at tick ${start}, checking 120 ticks (2 game seconds at speed 6)`);
        for (const [i, page] of pages.entries()) {
            const side = i ? 'guest' : 'host';
            const calls = await page.evaluate(() => window.__tauntCalls.filter(call => call.name));
            const errors = watchers[i].since(matchStart);
            expect(!errors.length, `AC-${i + 1}: ${side} has no audio errors`, errors);
            expect(calls.length === 1 && calls[0].name === 'tauam01.wav' && calls[0].hasHandle,
                `AC-${i + 1}: ${side} plays tauam01.wav exactly once`, calls);
            const ticks = new Set(taps[i].compares.filter(row => row.tick > start && row.tick <= start + 120)
                .map(row => row.tick));
            expect(ticks.size === 4 && !verdict[side].mismatches.length,
                `AC-10: ${side} agrees on all four checkpoints`, { ticks: [...ticks], ...verdict[side] });
        }
        expect(!verdict.crossMismatches.length, 'AC-10: both pages computed equal hashes', verdict.crossMismatches);
    } finally {
        for (const watcher of watchers) watcher.stop();
        const saved = await closeLanPair(holder.pair, NAME, { markAt, endAt: Date.now(), log });
        for (const file of saved) log(`  recording: ${file}`);
    }
}
