// Menu boot seeds the profile. The mission boot helper always sends ?mission=.
import { pageUrl } from '../lib/config.mjs';
import { caption, frameCast, markAction, revealCast } from '../lib/game.mjs';

export const description = 'Campaign at speed 6, Hard. Win ALL01, continue to ALL02, lose and replay ALL02';
export const boot = 'menu';

export async function run({ page, config, expect, log }) {
    expect(Number(config.gameSpeed) === 6, 'speed 6');
    const timeout = config.bootTimeoutMs;
    await page.goto(pageUrl('?campaign=ALL1&speed=6&difficulty=hard'), { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__ra2debug?.game ||
        [...document.querySelectorAll('.dialog-button')].some(b => /^OK$/i.test(b.textContent.trim())),
        null, { timeout });
    const ok = page.getByRole('button', { name: /^OK$/i });
    if (await ok.isVisible()) await ok.click();

    async function loaded(name, ac) {
        await page.waitForFunction(() => {
            const debug = window.__ra2debug;
            return debug?.worldScene && debug.helpers && debug.game?.currentTick > 0 &&
                !window.__chainSeen?.has(debug.game);
        }, null, { timeout });
        const probe = await page.evaluate(() => {
            const { game, gameScreen } = window.__ra2debug;
            (window.__chainSeen ??= new WeakSet()).add(game);
            window.__e2eCast = { scene: [] };
            const home = game.map.getStartViewLocation();
            return {
                campaign: game.gameOpts.campaign, speed: game.gameOpts.gameSpeed, tick: game.currentTick,
                home: { rx: home.x, ry: home.y },
                labels: ['GUI:Continue', 'TXT_TO_REPLAY', 'TXT_YES', 'TXT_NO'].map(k => gameScreen.strings.get(k)),
            };
        });
        log(`${ac} ${probe.campaign.scenario} tick ${probe.tick}, speed ${probe.speed}`);
        expect(probe.campaign.scenario.toLowerCase() === name && probe.campaign.campaignId === 'ALL1',
            `${ac} loaded ${name} in ALL1`);
        expect(probe.speed === 6 && probe.campaign.difficulty === 2, `${ac} speed 6 and Hard`);
        // Only HomeCell is in the cast. The trigger actions have no unit target.
        const tiles = { extraTiles: [probe.home] };
        const reveal = await revealCast(page, ['scene'], tiles);
        const framed = await frameCast(page, ['scene'], tiles);
        expect(reveal.clear && framed.visible, `${ac} HomeCell visible and clear`);
        return probe;
    }

    const first = await loaded('all01umd.map', 'AC-8');
    await markAction(page, { caption: 'Campaign chain AC-8 | Win ALL01 at speed 6 on Hard, then press Continue' });
    await page.evaluate(() => window.__ra2debug.game.flagToWin());
    const score = page.locator('.mission-score');
    await score.waitFor({ state: 'visible', timeout });
    expect(await score.isVisible(), 'AC-8 score before Continue');
    await page.getByText(first.labels[0], { exact: true }).last().click({ timeout });

    const second = await loaded('all02umd.map', 'AC-8');
    await caption(page, 'Campaign chain AC-8 | ALL02 loaded at speed 6 on Hard');
    await page.waitForTimeout(1200);
    await caption(page, 'Campaign chain AC-10 AC-11 | Lose ALL02 and expect the replay question without a score');
    await page.evaluate(async () => {
        window.__chainScoreSeen = false;
        window.__chainObserver = new MutationObserver(() => {
            if (document.querySelector('.mission-score, .score-wrapper')) window.__chainScoreSeen = true;
        });
        window.__chainObserver.observe(document.body, { childList: true, subtree: true });
        const { TriggerInputLockEvent } = await import('/src/game/event/TriggerScreenEvents.ts');
        // As trigger action 46: a loss under a scripted lock must still take the answer.
        window.__ra2debug.game.events.dispatch(new TriggerInputLockEvent(true));
        window.__ra2debug.game.flagToLose();
    });
    const [, question, yes, no] = second.labels;
    const box = page.locator('.message-box');
    const content = box.locator('.message-box-content');
    await content.waitFor({ state: 'visible', timeout });
    const normalize = text => text.replace(/\s+/g, ' ').trim();
    expect(normalize(await content.innerText()) === normalize(question), 'AC-11 TXT_TO_REPLAY');
    expect(await page.evaluate(() => {
        window.__chainObserver.disconnect();
        return !window.__chainScoreSeen && window.__chainSeen.has(window.__ra2debug.game);
    }), 'AC-10 the lost game stays open without a score');
    const answers = await box.locator('.dialog-button').allTextContents();
    expect(answers.length === 2 && answers[0] === yes && answers[1] === no, 'AC-11 Yes and No');
    await page.waitForTimeout(1200);
    await box.getByRole('button', { name: yes, exact: true }).click();

    const replay = await loaded('all02umd.map', 'AC-12');
    expect(JSON.stringify(replay.campaign) === JSON.stringify(second.campaign), 'AC-12 identical incoming options');
    await caption(page, 'Campaign chain AC-12 | Yes restarted ALL02 at speed 6 on Hard');
    await page.waitForTimeout(1500);
}
