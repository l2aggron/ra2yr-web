// yr-port 1.7 AC-31. Only the mission timers issue orders.
import { caption, frameCast, markAction, revealCast } from '../lib/game.mjs';

export const description = 'The Soviet convoys of sov06lmd arrive from off the map: Rhinos, five cosmonauts and the MCV, at speed 6';
export const boot = 'mission';
export const mission = 'sov06lmd.map';

export async function run({ page, config, expect, log }) {
    const start = await page.evaluate(() => {
        const { game } = window.__ra2debug;
        window.__e2eCast = {};
        const extraTiles = [0, 3, 4, 5].map(index => {
            const { rx, ry } = game.map.getTileAtWaypoint(index);
            return { rx, ry };
        });
        return { extraTiles, speed: game.speed.value };
    });
    expect(Number(config.gameSpeed) === 6 && start.speed === 4, 'AC-31 speed 6 at 60 ticks per second');
    const options = { extraTiles: start.extraTiles, padding: 0.65 };
    const frame = await frameCast(page, [], options);
    const revealed = await revealCast(page, [], options);
    expect(frame.visible && revealed.clear, 'AC-31 waypoints 0, 3, 4 and 5 are visible and clear');
    const label = text => `Campaign reinforcements   AC-31   Speed 6\n${text}`;
    const read = () => page.evaluate(() => {
        const { game } = window.__ra2debug;
        const units = game.localPlayer.getOwnedObjects().filter(o =>
            o.isSpawned && game.map.isWithinBounds(o.tile));
        const cast = window.__e2eCast;
        for (const name of ['HTNK', 'LUNR', 'SMCV']) cast[name] = units.filter(o => o.name === name);
        return { tick: game.currentTick, tanks: cast.HTNK.length, troops: cast.LUNR.length, mcvs: cast.SMCV.length };
    });
    // A crash of the simulation stops the ticks: the wall clock ends every wait, and the check after it fails.
    const deadline = Date.now() + 120000;
    const waiting = (tick, last) => tick < last && Date.now() < deadline;
    const time = tick => `tick ${tick} (${(tick / 60).toFixed(1)} s)`;
    // A unit that crosses the map edge stands at the border of the picture for a moment: frame the cast again
    // until all of it is on screen and out of the shroud.
    const settledFrame = async maxTick => {
        for (;;) {
            const { tick } = await read();
            const frame = await frameCast(page, null, options);
            if ((frame.visible && !frame.shrouded.length) || !waiting(tick, maxTick)) return { tick, ...frame };
            await page.waitForTimeout(250);
        }
    };
    // The harness gives the page 8 s before a scenario starts, so most of the first convoy (ticks 75, 300 and
    // 450) is on the map by now. The two Rhinos of trigger 093BDCBC come at tick 1500, on film.
    let state = await read();
    while (state.mcvs < 1 && waiting(state.tick, 950)) {
        await page.waitForTimeout(80);
        state = await read();
    }
    const first = state;
    expect(first.tanks === 1 && first.troops === 5 && first.mcvs === 1,
        'AC-31 the Rhino, five cosmonauts and the MCV are inside the map', JSON.stringify(first));
    expect(first.tick < 1500, 'AC-31 the film starts before the second convoy', JSON.stringify(first));
    const seen = await settledFrame(950);
    expect(seen.visible && !seen.shrouded.length, 'AC-31 the first convoy is visible and clear', JSON.stringify(seen));
    await markAction(page, { caption: label(`${time(first.tick)}  The first convoy is here: Rhino, five cosmonauts, MCV. Two more Rhinos drive in at tick 1500.`) });
    for (const count of [2, 3]) {
        while (state.tanks < count && waiting(state.tick, 1700)) {
            await page.waitForTimeout(80);
            state = await read();
        }
        expect(state.tanks >= count && state.tick > 1500, `AC-31 Rhino ${count} of 3 drives in from the map edge`, JSON.stringify(state));
        const arrival = await settledFrame(state.tick + 60);
        expect(arrival.visible && !arrival.shrouded.length, `AC-31 Rhino ${count} is visible and clear as it enters`, JSON.stringify(arrival));
        log(`${time(state.tick)}  Rhino ${count} is inside the map`);
        await caption(page, label(`${time(state.tick)}  Rhino ${count} of 3 is inside the map`));
    }
    const shown = await settledFrame(2100);
    expect(shown.visible && !shown.shrouded.length && shown.cast === 9, 'AC-31 all nine units are visible and clear', JSON.stringify(shown));
    await page.waitForTimeout(1000);
}
