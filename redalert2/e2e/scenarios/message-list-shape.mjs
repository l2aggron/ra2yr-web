// A long text is cut into consecutive silent slots -- task message-list-shape (yr-port 1.8f).
// Retail MessageListClass::AddMessage 0x5D3BA0 cuts a text wider than the list with 0x433F50
// (c:46200-46279) and lists the remainder as new silent messages (c:391245-391255). The unit
// tests pin the cut (MessageListShape.test.ts); this scenario shows that the HUD has set the
// line width and glyph measure on the live list, so a real 300-character system message takes
// more than one slot.
//
// The page opens `/?mission=sov06lmd.map&speed=6`. The scenario adds one 300-character system
// message through `__ra2debug.messageList` and reads the list back.
//
// Phases, captioned:
//   A  the mission runs at speed 6, opening view framed           AC-21
//   B  a 300-character system message is added; read the slots    AC-21
//
// Red: remove the setLineWidth call in Messages.createUiObject: the list keeps one slot and
// AC-21 fails.
import { markAction, caption, revealCast, frameCast } from '../lib/game.mjs';

export const description =
    'sov06lmd at speed 6: a 300-character system message takes several message slots, only the first typed';
export const boot = 'mission';
export const mission = 'sov06lmd.map';

const LENGTH = 300;

export async function run({ page, config, expect, table, section, log }) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error?.message ?? error).slice(0, 300)));

    section('A: the mission runs');
    const start = await page.evaluate(() => {
        const game = window.__ra2debug.game;
        window.__e2eCast = {}; // no spawned cast: the opening view and the HUD message area are the scene
        const home = game.map.getStartViewLocation();
        return { tick: game.currentTick, speed: game.speed.value, home: home ? { rx: home.x, ry: home.y } : null };
    });
    const reveal = await revealCast(page, [], { extraTiles: [start.home] });
    const framed = await frameCast(page, [], { extraTiles: [start.home] });
    expect(reveal.clear && framed.visible, 'the opening view is out of the shroud and on screen',
        `shrouded ${reveal.shrouded.join(',')}, zoom ${framed.zoom.got}`);
    await markAction(page, {
        caption: `message-list-shape: ${mission} at speed ${config.gameSpeed}, tick ${start.tick}\n`
            + `adding a ${LENGTH}-character system message  AC-21`,
    });
    expect(start.speed === 4, 'the game runs at the multiplier of speed 6 (x4, 60 ticks/s)', `game.speed ${start.speed}`);

    section(`B: add a ${LENGTH}-character system message`);
    const read = await page.evaluate((length) => {
        const list = window.__ra2debug.messageList;
        list.messages.length = 0;
        const words = [];
        while (words.join(' ').length < length) words.push('lorem');
        const text = words.join(' ').slice(0, length);
        list.addSystemMessage(text, 'white');
        const slots = list.getAll();
        return {
            text,
            count: slots.length,
            animate: slots.map((m) => m.animate),
            lengths: slots.map((m) => m.text.length),
            joined: slots.map((m) => m.text).join('').replace(/\s+/g, ' ').trim(),
        };
    }, LENGTH);
    log(`  ${read.count} slots, lengths ${read.lengths.join(',')}, animate ${read.animate.join(',')}`);
    await caption(page, `message-list-shape: the ${LENGTH}-character text took ${read.count} slots `
        + `(first typed: ${read.animate[0]}, others typed: ${read.animate.slice(1).some(Boolean)})  AC-21`);
    table('slots', [{ count: read.count, lengths: read.lengths.join(','), animate: read.animate.join(',') }]);
    expect(read.count > 1, 'AC-21 the text takes more than one slot', `${read.count} slots`);
    expect(read.animate[0] === true && read.animate.slice(1).every((a) => a === false),
        'AC-21 the first slot is typed and the others are not', read.animate.join(','));
    expect(read.joined === read.text.replace(/\s+/g, ' ').trim(),
        'AC-21 the slots hold the whole text in order', `${read.joined.length} of ${read.text.length} chars`);
    expect(errors.length === 0, 'no page error', errors.slice(0, 3).join(' || '));
    await page.waitForTimeout(2500);
}
