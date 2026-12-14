// Map action 116 (Stop Sounds At) stops the sounds that action 99 (Play Sound At)
// started at its waypoint -- task stop-sounds-at (yr-port 1.8d), SPEC-TRIGSND-3, AC-12, AC-13.
//
// The page opens `/?mission=sov03umd.map&speed=6`. sov03umd is the stock mission whose
// stop triggers need the least: `_Amb_Drone @ AY` (event 47, elapsed scenario time 131 s =
// tick 1965) plays `_Amb_LondonCivilians` at waypoint AY (50), a cell with no building and no
// terrain object, so the sound is a free-standing point sound. `_Amb_Detect_AD_AE Dead`
// (event 36 on locals 5 and 6) runs 116 on AD and AY. The locals are set by
// `Destroyed_Building @ AD` / `@ AE`, tags on two Civie1 buildings (CAMIAM03, CAMIAM02).
// No stock trigger reaches a 116 without the player: all01umd's Kill_Sounds chain waits on
// the end of the mission, all02umd and sov02smd on the player destroying or capturing a
// building. So this scenario destroys the two tagged buildings (`game.destroyObject`, what
// the player's guns would do) and lets the mission's own triggers do the rest. It injects
// no trigger action.
//
// Phases, captioned:
//   A  the mission runs at speed 6, AD / AE / AY framed                        speed
//   B  wait for the 99 at AY: point sounds at AY above 0                       AC-12
//   C  destroy the AD and AE buildings; the 116 drops AY's point sounds to 0   AC-12
//   D  600 ticks: AY stays at 0                                                AC-13
//
// The probe is `__ra2debug.triggerSounds()` (WorldView): `{ atPoint, onObject, points }`,
// the action-99 handles that TriggerActionFxHandler still holds and that still play.
// A headless page may hold the AudioContext suspended; a loop handle then still reads
// as playing (AudioLoop.isPlaying is its own flag), so the count does not depend on it.
//
// Red: take the `case EventType.TriggerStopSoundFx` arm out of TriggerActionFxHandler;
// AC-12 fails (AY stays above 0) and AC-13 fails, in one run with E2E_KEEP_GOING=1.
//
// Env: E2E_SSA_MAX_TICKS (default 4500) caps the wait for the 99 at AY.
//
// BLOCKED (2026-12-14, two runs): the scenario has not passed yet, for two causes outside this task.
// 1. sov03umd does not start: "The campaign game has no human house" (GameLoader.ts:85). Its player
//    house `Soviets` has `Country=SovietsCountry`, a map-only country without Multiplay=yes, so
//    Player.isNeutral makes it neutral. The ceiling at GameFactory.ts:222-225 says no stock mission
//    does this; sov03umd does.
// 2. DestroyedAllBuildingsCondition.check reads `target.owner.country` of every ObjectDestroy target
//    before it tests isBuilding, and throws on an ownerless one (debris such as DBRIS6SM). Headless,
//    all02umd throws at tick 39 by itself, and sov03umd throws right after this scenario's kills.
import { markAction, caption, revealCast, frameCast } from '../lib/game.mjs';

export const description =
    'sov03umd at speed 6: the mission\'s own action 116 stops the action-99 point sound at waypoint AY';
export const boot = 'mission';
export const mission = 'sov03umd.map';
// Page console lines worth seeing in the run log: a failed game init names its cause there.
export const consoleFilter = /GameScreen|Error|error|Failed|Uncaught/;

const WAYPOINT = { AD: 29, AE: 30, AY: 50 };
// The two Civie1 buildings whose tags set locals 5 and 6 (sov03umd [Structures], [Tags]).
const TAGGED = { AD: 'CAMIAM03', AE: 'CAMIAM02' };
const MAX_TICKS = Number(process.env.E2E_SSA_MAX_TICKS ?? 4500);
const STOP_WAIT_TICKS = 300;
const HOLD_TICKS = 600;
// Ticks run at 60 per second at speed 6.
const sec = (ticks) => Number((ticks / 60).toFixed(1));

export async function run({ page, config, expect, table, section, log }) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error?.message ?? error).slice(0, 300)));

    section('A: the mission runs');
    const start = await page.evaluate(([waypoints, tagged]) => {
        const game = window.__ra2debug.game;
        const tiles = {};
        for (const [name, index] of Object.entries(waypoints)) {
            const tile = game.map.getTileAtWaypoint(index);
            tiles[name] = tile ? { rx: tile.rx, ry: tile.ry, z: tile.z } : null;
        }
        // The tagged building nearest its waypoint (the names repeat across the map).
        const cast = {};
        const found = {};
        for (const [wp, name] of Object.entries(tagged)) {
            const at = tiles[wp];
            const candidates = game.getWorld().getAllObjects()
                .filter((obj) => obj.isBuilding() && obj.name === name && !obj.isDestroyed)
                .sort((a, b) => (Math.abs(a.tile.rx - at.rx) + Math.abs(a.tile.ry - at.ry))
                    - (Math.abs(b.tile.rx - at.rx) + Math.abs(b.tile.ry - at.ry)));
            const building = candidates[0];
            if (building) {
                cast[wp] = building;
                found[wp] = { id: building.id, name, owner: building.owner?.name, rx: building.tile.rx, ry: building.tile.ry };
            }
        }
        window.__e2eCast = cast;
        return { tick: game.currentTick, speed: game.speed.value, tiles, found };
    }, [WAYPOINT, TAGGED]);
    table('waypoints', Object.entries(start.tiles).map(([name, tile]) => ({ waypoint: name, index: WAYPOINT[name], ...tile })));
    table('tagged buildings', Object.entries(start.found).map(([wp, b]) => ({ waypoint: wp, ...b })));
    expect(!!start.tiles.AY && !!start.found.AD && !!start.found.AE, 'the waypoints and the two tagged buildings exist',
        JSON.stringify(start));
    const ay = start.tiles.AY;
    const reveal = await revealCast(page, null, { extraTiles: [ay] });
    const framed = await frameCast(page, null, { extraTiles: [ay] });
    expect(reveal.clear && framed.visible, 'AD, AE and AY are out of the shroud and on screen',
        `shrouded ${reveal.shrouded.join(',')}, zoom ${framed.zoom.got}`);
    await markAction(page, {
        caption: `stop-sounds-at: ${mission} at speed ${config.gameSpeed}, tick ${start.tick}\n`
            + 'waiting for action 99 at waypoint AY  AC-12',
    });
    expect(start.speed === 4, 'the game runs at the multiplier of speed 6 (x4, 60 ticks/s)', `game.speed ${start.speed}`);

    /** The action-99 point sounds playing at AY's cell centre (any height), and the totals. */
    const readAy = () => page.evaluate(([rx, ry]) => {
        const debug = window.__ra2debug;
        const probe = debug.triggerSounds?.();
        if (!probe) return { tick: debug.game.currentTick, probe: false };
        const x = (rx + 0.5) * 256;
        const z = (ry + 0.5) * 256;
        const atAy = probe.points.filter((p) => p.x === x && p.z === z).reduce((n, p) => n + p.count, 0);
        return { tick: debug.game.currentTick, probe: true, atAy, atPoint: probe.atPoint, onObject: probe.onObject };
    }, [ay.rx, ay.ry]);

    section(`B: wait (up to tick ${MAX_TICKS}) for the action 99 at AY`);
    await caption(page, `stop-sounds-at: waiting (up to tick ${MAX_TICKS}) for _Amb_Drone @ AY\n`
        + 'action 99 plays _Amb_LondonCivilians at AY  AC-12');
    let before;
    let lastReport = 0;
    for (;;) {
        before = await readAy();
        if (!before.probe || before.atAy > 0 || before.tick > MAX_TICKS) break;
        if (Date.now() - lastReport > 30000) {
            lastReport = Date.now();
            log(`  tick ${before.tick} (${sec(before.tick)} s): at AY ${before.atAy}, point ${before.atPoint}, object ${before.onObject}`);
        }
        await page.waitForTimeout(200);
    }
    expect(before.probe, 'the probe __ra2debug.triggerSounds() is there', JSON.stringify(before));
    expect(before.atAy > 0, `AC-12 before the stop: action-99 point sounds play at AY (tick ${before.tick}, ${sec(before.tick)} s)`,
        `at AY ${before.atAy}, all points ${before.atPoint}, on objects ${before.onObject}`);

    section('C: destroy the tagged buildings at AD and AE; the mission runs 116 on AD and AY');
    const killed = await page.evaluate(() => {
        const debug = window.__ra2debug;
        const game = debug.game;
        const cast = window.__e2eCast;
        const tick = game.currentTick;
        for (const key of ['AD', 'AE']) {
            if (!cast[key].isDestroyed) game.destroyObject(cast[key]);
        }
        return { tick, destroyed: ['AD', 'AE'].map((key) => !!cast[key].isDestroyed) };
    });
    await caption(page, `stop-sounds-at: tick ${killed.tick}: AD and AE buildings destroyed\n`
        + `the mission's 116 must stop AY's point sound (${before.atAy} playing)  AC-12`);
    expect(killed.destroyed.every(Boolean), 'both tagged buildings are destroyed', JSON.stringify(killed));
    let after;
    for (;;) {
        after = await readAy();
        if (after.atAy === 0 || after.tick > killed.tick + STOP_WAIT_TICKS) break;
        await page.waitForTimeout(100);
    }
    const stopTicks = after.tick - killed.tick;
    table('AY before and after', [
        { when: 'before', tick: before.tick, seconds: sec(before.tick), atAy: before.atAy, atPoint: before.atPoint, onObject: before.onObject },
        { when: 'kill', tick: killed.tick, seconds: sec(killed.tick) },
        { when: 'after', tick: after.tick, seconds: sec(after.tick), atAy: after.atAy, atPoint: after.atPoint, onObject: after.onObject },
    ]);
    expect(after.atAy === 0,
        `AC-12 the stop trigger drops AY's point sounds from ${before.atAy} to 0`,
        `at AY ${after.atAy} at tick ${after.tick}, ${stopTicks} ticks (${sec(stopTicks)} s) after the kill`);

    section(`D: ${HOLD_TICKS} ticks at 0`);
    await caption(page, `stop-sounds-at: AY silent at tick ${after.tick} (${stopTicks} ticks after the kill)\n`
        + `holding ${HOLD_TICKS} ticks: AY must stay at 0  AC-13`);
    const holdFrom = after.tick;
    let maxAy = 0;
    let samples = 0;
    let last = after;
    while (last.tick < holdFrom + HOLD_TICKS) {
        await page.waitForTimeout(250);
        last = await readAy();
        maxAy = Math.max(maxAy, last.atAy);
        samples++;
    }
    await caption(page, `stop-sounds-at: AY held at ${maxAy} from tick ${holdFrom} to ${last.tick}`
        + ` (${last.tick - holdFrom} ticks, ${sec(last.tick - holdFrom)} s)  AC-13`);
    expect(maxAy === 0, `AC-13 AY stays at 0 for ${HOLD_TICKS} ticks after the stop`,
        `max ${maxAy} over ${samples} samples, ticks ${holdFrom}..${last.tick}; all points ${last.atPoint}`);
    expect(errors.length === 0, 'no page error', errors.slice(0, 3).join(' || '));
    await page.waitForTimeout(2500);
}
