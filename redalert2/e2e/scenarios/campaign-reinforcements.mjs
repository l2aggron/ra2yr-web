// yr-port 1.7 AC-31. Only the mission timers issue orders.
import { caption, frameCast, markAction, revealCast } from '../lib/game.mjs';

export const description = 'The Soviet Rhino, five cosmonauts and MCV enter the lunar battlefield at speed 6';
export const boot = 'mission';
export const mission = 'sov06lmd.map';

export async function run({ page, config, expect, log }) {
    const start = await page.evaluate(() => {
        const { game } = window.__ra2debug;
        window.__e2eCast = {};
        const extraTiles = [0, 4, 5].map(index => {
            const { rx, ry } = game.map.getTileAtWaypoint(index);
            return { rx, ry };
        });
        return { extraTiles, speed: game.speed.value };
    });
    expect(Number(config.gameSpeed) === 6 && start.speed === 4, 'AC-31 speed 6 at 60 ticks per second');
    const options = { extraTiles: start.extraTiles, padding: 0.65 };
    const frame = await frameCast(page, [], options);
    const revealed = await revealCast(page, [], options);
    expect(frame.visible && revealed.clear, 'AC-31 waypoints 0, 4 and 5 are visible and clear');
    const label = text => `Campaign reinforcements   AC-31   Speed 6\n${text}`;
    await markAction(page, { caption: label('Watch for the Rhino tank') });

    const read = () => page.evaluate(() => {
        const { game } = window.__ra2debug;
        const units = game.localPlayer.getOwnedObjects().filter(o =>
            o.isSpawned && game.map.isWithinBounds(o.tile));
        const cast = window.__e2eCast;
        for (const name of ['HTNK', 'LUNR', 'SMCV']) cast[name] = units.filter(o => o.name === name);
        return { tick: game.currentTick, tanks: cast.HTNK.length, troops: cast.LUNR.length, mcvs: cast.SMCV.length };
    });
    const time = tick => `tick ${tick} (${(tick / 60).toFixed(1)} s)`;
    let state = await read();
    for (const [key, count, text] of [
        ['tanks', 1, 'The Rhino has entered. Watch for five cosmonauts.'],
        ['troops', 5, 'Five cosmonauts have entered. Watch for the MCV.'],
        ['mcvs', 1, 'The convoy is on the map.'],
    ]) {
        while (state[key] < count && state.tick < 950) {
            await page.waitForTimeout(80);
            state = await read();
        }
        expect(state[key] === count, `AC-31 ${count} ${key} inside the map`, JSON.stringify(state));
        log(`${time(state.tick)}  ${text}`);
        await caption(page, label(`${time(state.tick)}  ${text}`));
    }
    const shown = await frameCast(page, null, options);
    expect(shown.visible && !shown.shrouded.length, 'AC-31 all seven arrivals are visible and clear', JSON.stringify(shown));
    await page.waitForTimeout(1000);
}
