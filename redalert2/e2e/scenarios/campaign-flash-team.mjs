// yr-port 1.8e. Trigger 08EFDB7C of sov06lmd flashes the Mastermind of team 0853DB7C for 90 frames (action 104).
import { caption, frameCast, markAction, revealCast } from '../lib/game.mjs';

export const description = 'Zofia points at the Mastermind of sov06lmd: it flashes for 90 frames (trigger action 104), at speed 6';
export const boot = 'mission';
export const mission = 'sov06lmd.map';

export async function run({ page, config, expect, log }) {
    const start = await page.evaluate(() => {
        const { game } = window.__ra2debug;
        // The neutral tour begins with one Mastermind outside every base; the script line picks it as a recruit.
        const minds = game.getAllPlayers().flatMap(p => p.getOwnedObjects()).filter(o => o.name === 'MIND');
        window.__e2eCast = { mind: minds.filter(o => o.tile.rx === 115 && o.tile.ry === 119) };
        return { speed: game.speed.value, tick: game.currentTick, cast: window.__e2eCast.mind.length, all: minds.map(o => [o.id, o.tile.rx, o.tile.ry]) };
    });
    expect(Number(config.gameSpeed) === 6 && start.speed === 4, 'speed 6 at 60 ticks per second');
    expect(start.cast === 1 && start.tick < 950, 'the Mastermind stands at (115,119) before the speech', JSON.stringify(start));
    const frame = await frameCast(page, null, { padding: 0.4 });
    const revealed = await revealCast(page);
    expect(frame.visible && revealed.clear, 'the Mastermind is visible and clear');
    const label = text => `Flash Team (trigger action 104)   1.8e AC-1, AC-3, AC-4   Speed 6\n${text}`;
    await markAction(page, { caption: label('The Mastermind has its normal light. The flash comes with Zofia\'s line, at about tick 990.') });
    // One reading per drawn frame, until the flash is over.
    const rows = await page.evaluate(() => new Promise(resolve => {
        const { game, renderableManager } = window.__ra2debug;
        const mind = window.__e2eCast.mind[0];
        const renderable = renderableManager.getRenderableByGameObject(mind);
        const rows = [];
        const deadline = performance.now() + 60000;
        let done = 0;
        const read = () => {
            rows.push({ tick: game.currentTick, flash: mind.flashTicks, light: renderable.vxlExtraLight.x, base: renderable.baseVxlExtraLight.x });
            if (rows.some(row => row.flash > 0) && mind.flashTicks === 0) done++;
            if (done > 30 || performance.now() > deadline) resolve(rows);
            else requestAnimationFrame(read);
        };
        requestAnimationFrame(read);
    }));
    const flashing = rows.filter(row => row.flash > 0);
    const first = flashing[0], last = flashing.at(-1);
    const lit = flashing.filter(row => row.flash & 2), plain = flashing.filter(row => !(row.flash & 2));
    const calm = rows.filter(row => row.flash === 0).map(row => row.light);
    const base = Math.max(...calm);
    log(`  flash from tick ${first?.tick} to ${last?.tick}, ${lit.length} lit and ${plain.length} plain readings, light ${base.toFixed(3)} -> ${Math.max(...lit.map(r => r.light)).toFixed(3)}`);
    expect(!!first && first.flash <= 90 && first.flash >= 80 && last.tick - first.tick >= 80 && last.tick - first.tick <= 90,
        'AC-1, AC-3 the counter runs down from 90, one per tick', JSON.stringify({ first, last }));
    // The light was drawn at some tick between the reading before and this one: one counter value of that span must explain it.
    const explained = row => {
        const before = rows[rows.indexOf(row) - 1]?.flash ?? 0;
        if (before < row.flash) return true; // the flash began after the last drawn frame
        const isLit = Math.abs(row.light - 2) < 0.01;
        for (let count = row.flash; count <= before; count++) if (!!(count & 2) === isLit) return true;
        return false;
    };
    const wrong = flashing.filter(row => !explained(row));
    const bright = flashing.filter(row => Math.abs(row.light - 2) < 0.01).length;
    expect(wrong.length === 0 && bright > 10 && flashing.length - bright > 10,
        'AC-4 the light is 2 while bit 2 of the counter is set, and normal between', JSON.stringify({ bright, normal: flashing.length - bright, wrong: wrong.slice(0, 6) }));
    // The map light under the unit changes by itself, so the reference is the base light of the same reading.
    expect(rows.at(-1).light === rows.at(-1).base && rows[0].light === rows[0].base,
        'AC-6 the light is the plain light of the map before and after the flash', JSON.stringify([rows[0], rows.at(-1)]));
    await caption(page, label('The flash is over: the light is normal again.'));
    await page.waitForTimeout(1200);
}
