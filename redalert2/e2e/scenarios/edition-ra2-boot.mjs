// edition-launch AC-6..8. The lobby preferences in toMatch require a second
// navigation. Both loads must keep the edition, including the actual match.
import { toMenu } from '../lib/browser.mjs';
import { frameCast, markAction, revealCast } from '../lib/game.mjs';
import { toMatch } from '../lib/match.mjs';
import { AiDifficulty } from '../../src/game/gameopts/GameOpts.ts';

export const description = 'Classic menu, countries and first computer building at speed 6';
export const boot = 'none';

export async function run({ page, expect, log, config }) {
    const edition = 'ra2';
    const strings = page.waitForEvent('console', {
        predicate: message => message.text().includes('CSF file "general.csf" loaded.'),
        timeout: config.bootTimeoutMs,
    });
    const [menu] = await Promise.all([toMenu(page, { edition }), strings]);
    expect(menu.length > 0, 'AC-6 Red Alert 2 reaches the menu with general.csf', menu);

    const { speed, seat, countries } = await toMatch(page, log, {
        edition, speed: 6, map: config.map ?? 'mp02t2.map', difficulty: AiDifficulty.Easy,
    });
    expect(countries.includes('Americans') && !countries.includes('YuriCountry'),
        'AC-8 the classic lobby offers America and excludes Yuri', countries);
    expect(new URL(page.url()).searchParams.get('edition') === edition &&
        speed.lobbySpeed === 6 && speed.speed === 4 && seat.ai.length === 1 && seat.bot?.isAi,
        'AC-7 classic skirmish against one computer at speed 6', { speed, seat });

    // Count a new structure, not the starting MCV deploying into a yard.
    const result = await page.waitForFunction(() => {
        const { game, localPlayer } = window.__ra2debug;
        const bot = game.playerList.getCombatants().find(p => p !== localPlayer && p.isAi);
        const buildings = bot.getOwnedObjects().filter(o => o.isBuilding() && !o.rules.insignificant);
        const placed = buildings.find(o => !o.rules.constructionYard);
        if (!placed && game.currentTick < 3000) return false;
        window.__e2eCast = { game, buildings };
        return { tick: game.currentTick, building: placed?.name };
    }, null, { timeout: 180000 });
    const { tick, building } = await result.jsonValue();
    expect(!!building && tick <= 3000, 'AC-7 the computer places a building by tick 3000', { tick, building });
    if (!building) return;
    const revealed = await revealCast(page, ['buildings']);
    const framed = await frameCast(page, ['buildings']);
    expect(revealed.clear, 'revealCast.clear for the computer base', revealed.shrouded);
    expect(framed.visible, 'frameCast.visible for the computer base', framed);
    log(`Computer placed ${building} by tick ${tick} (${(tick / speed.ticksPerSecond).toFixed(1)} s)`);
    await markAction(page, {
        caption: `Red Alert 2 boot | AC-6 Classic menu | AC-8 No Yuri in the lobby\nAC-7 Computer built ${building} by tick ${tick} at speed 6`,
    });
    await page.waitForTimeout(3000);
}
