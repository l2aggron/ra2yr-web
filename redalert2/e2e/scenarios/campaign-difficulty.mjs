// The campaign slider reaches the game: `?mission=sov06lmd.map&difficulty=hard`
// (yr-port 1.10 difficulty, spec difficulty SPEC-DIFF-14, houses-scenario
// SPEC-HSCN-38..40). Atomic: one probe of the options and the house indices.
//
// sov06lmd: `Player=Russians` (PlayerControl=yes in its section), the other
// houses are computer houses. At the Hard slider (2) the Russians take
// section index 2 and a house without PlayerControl=yes takes 2 - 2 = 0.
//
// Framing: the player owns nothing, so the scene is the [Basic] HomeCell tile
// (as scenario-load); no asserted number depends on what stands there.
import { markAction, caption, revealCast, frameCast } from '../lib/game.mjs';

export const description =
    'the ?difficulty=hard entry holds campaign.difficulty 2; the player house takes index 2, a computer house index 0';
export const boot = 'mission';
export const mission = 'sov06lmd.map';
export const difficulty = 'hard';

export async function run({ page, config, expect, table, section }) {
    section('A: the slider in the game options');
    const probe = await page.evaluate(() => {
        const debug = window.__ra2debug;
        const game = debug.game;
        const home = game.map.getStartViewLocation();
        return {
            slider: game.gameOpts?.campaign?.difficulty ?? null,
            speed: game.gameOpts?.gameSpeed ?? null,
            home: home ? { rx: home.x, ry: home.y } : null,
            tick: game.currentTick,
            houses: game.getAllPlayers().map((player) => ({
                name: player.name,
                isAi: player.isAi,
                playerControl: player.isInPlayerControl ?? null,
                index: player.difficultyIndex,
                rof: player.rofMultiplier,
                firepower: player.firepowerMultiplier,
            })),
        };
    });
    table('houses', probe.houses);
    // No object to frame: the cast is the HomeCell tile alone (as scenario-load).
    await page.evaluate(() => { window.__e2eCast = { scene: [] }; });
    const reveal = await revealCast(page, ['scene'], { extraTiles: [probe.home] });
    const framed = await frameCast(page, ['scene'], { extraTiles: [probe.home] });
    expect(reveal.clear && framed.visible, 'the opening view is out of the shroud and on screen',
        `shrouded ${reveal.shrouded.join(',')}, zoom ${framed.zoom.got}`);
    await markAction(page, {
        caption: `campaign-difficulty: ?difficulty=hard at speed ${config.gameSpeed}, tick ${probe.tick}\ncampaign.difficulty ${probe.slider}  AC-15`,
    });
    expect(probe.slider === 2, 'AC-15 campaign.difficulty is 2 for difficulty=hard', `${probe.slider}`);
    expect(probe.speed === config.gameSpeed, `AC-15 the game runs at speed ${config.gameSpeed}`, `${probe.speed}`);

    section('B: the house indices');
    const player = probe.houses.find((house) => house.name === 'Russians');
    const computer = probe.houses.find((house) => house.isAi && house.playerControl === false);
    await caption(page, `campaign-difficulty: Russians index ${player?.index}, ${computer?.name} index ${computer?.index}  AC-4 AC-5 AC-15`);
    expect(player?.index === 2, 'AC-4 the PlayerControl=yes player house takes the slider, 2', `${player?.index}`);
    expect(!!computer && computer.index === 0, 'AC-5 a computer house without PlayerControl takes 2 - slider, 0',
        `${computer?.name} ${computer?.index}`);
    await page.waitForTimeout(1500);
}
