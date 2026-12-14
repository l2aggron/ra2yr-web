// Map action 116 (Stop Sounds At) stops the sounds that action 99 (Play Sound At)
// started at its waypoint -- task stop-sounds-at (yr-port 1.8d), SPEC-TRIGSND-3, AC-12, AC-13.
//
// A STAGED scene. The page opens `/?mission=all01umd.map&speed=6`. all01umd's opening
// triggers (`Traffic_Sounds*`, `Bird_Sounds1`, `WindSounds*_Pre`, `Crickets1`) play action-99
// ambient sounds at waypoints whose cells hold no building and no terrain object, so each is a
// free-standing point sound. The mission's own 116 chain (`Kill_Sounds1/2/3`) fires only near
// the end of the mission. So the scenario picks one coordinate that holds point sounds, finds
// its waypoint, and runs action 116 there through `__ra2debug.runTriggerAction(116, waypoint)`
// (WorldView): the real `StopSoundFxAtExecutor` path, outside any trigger.
//
// Missions with a 116 that the scenario could reach without staging are blocked by other rows:
// - sov03umd does not start ("The campaign game has no human house", GameLoader.ts:85): queue
//   row 1.2c map-country-player-house.
// - all02umd throws at tick 39 (DestroyedAllBuildingsCondition reads the owner of ownerless
//   debris): queue row 1.9b destroyed-buildings-ownerless.
//
// Phases, captioned:
//   A  the mission runs at speed 6; the AudioContext must be "running"          speed
//   B  wait for the opening 99 sounds; pick the chosen coordinate, frame it      AC-12
//   C  run 116 on its waypoint: the count there drops from >0 to 0               AC-12
//   D  600 ticks: the count there stays 0, the other coordinates keep playing    AC-13
//
// The probe is `__ra2debug.triggerSounds()` (WorldView): `{ audioState, atPoint, onObject,
// points }`, the action-99 handles that TriggerActionFxHandler still holds and that still play.
// A suspended AudioContext plays nothing, so no count is trusted before `audioState` reads
// "running"; the scenario fails loudly otherwise.
//
// Red: take the `case EventType.TriggerStopSoundFx` arm out of TriggerActionFxHandler;
// AC-12 fails (the count stays above 0) and AC-13 fails, in one run with E2E_KEEP_GOING=1.
//
// Env: E2E_SSA_MAX_TICKS (default 1800) caps the wait for the opening sounds.
import { markAction, caption, revealCast, frameCast } from '../lib/game.mjs';

export const description =
    'all01umd at speed 6: action 116 on a waypoint stops the action-99 point sounds there, and only there';
export const boot = 'mission';
export const mission = 'all01umd.map';
// Page console lines worth seeing in the run log: a failed game init names its cause there.
export const consoleFilter = /GameScreen|Error|error|Failed|Uncaught/;

const STOP_SOUNDS_AT = 116;
const MAX_TICKS = Number(process.env.E2E_SSA_MAX_TICKS ?? 1800);
const STOP_WAIT_TICKS = 60;
const HOLD_TICKS = 600;
// Ticks run at 60 per second at speed 6.
const sec = (ticks) => Number((ticks / 60).toFixed(1));

/** The probe, plus the tick. `points` carry the cell (rx, ry) of each coordinate. */
const readProbe = (page) => page.evaluate(() => {
    const debug = window.__ra2debug;
    const probe = debug.triggerSounds?.();
    const tick = debug.game.currentTick;
    if (!probe) return { tick, probe: false };
    const points = probe.points.map((p) => ({
        ...p, rx: Math.round(p.x / 256 - 0.5), ry: Math.round(p.z / 256 - 0.5),
    }));
    return { tick, probe: true, audioState: probe.audioState, atPoint: probe.atPoint, onObject: probe.onObject, points };
});
const key = (p) => `${p.x},${p.y},${p.z}`;
const countAt = (read, chosen) => read.points.filter((p) => key(p) === key(chosen)).reduce((n, p) => n + p.count, 0);
const countElsewhere = (read, chosen) => read.points.filter((p) => key(p) !== key(chosen)).reduce((n, p) => n + p.count, 0);

export async function run({ page, config, expect, table, section, log }) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error?.message ?? error).slice(0, 300)));

    section('A: the mission runs; the AudioContext plays');
    let read = await readProbe(page);
    if (read.probe && read.audioState !== 'running') {
        // A trusted click is a user activation; the game's click handler then plays a UI sound,
        // which resumes a context that the autoplay policy held suspended.
        log(`  audioState ${read.audioState} at tick ${read.tick}: one click on the map to wake it`);
        await page.mouse.click(40, 40);
        await page.waitForTimeout(1000);
        read = await readProbe(page);
    }
    expect(read.probe, 'the probe __ra2debug.triggerSounds() is there', JSON.stringify(read));
    expect(read.audioState === 'running', 'the AudioContext is "running" (no count is trusted otherwise)',
        `audioState ${read.audioState} at tick ${read.tick}`);
    if (read.audioState !== 'running') return;
    const speed = await page.evaluate(() => window.__ra2debug.game.speed.value);
    expect(speed === 4, 'the game runs at the multiplier of speed 6 (x4, 60 ticks/s)', `game.speed ${speed}`);

    section(`B: wait (up to tick ${MAX_TICKS}) for the opening action-99 sounds`);
    await caption(page, `stop-sounds-at: ${mission} at speed ${config.gameSpeed}\n`
        + 'waiting for the opening action-99 point sounds  AC-12');
    let lastReport = 0;
    for (;;) {
        read = await readProbe(page);
        // Two coordinates at least: AC-13 needs one beside the chosen one.
        if (read.points.length >= 2 || read.tick > MAX_TICKS) break;
        if (Date.now() - lastReport > 30000) {
            lastReport = Date.now();
            log(`  tick ${read.tick} (${sec(read.tick)} s): ${read.points.length} coordinates, ${read.atPoint} point sounds`);
        }
        await page.waitForTimeout(200);
    }
    table('point sounds before the stop', read.points.map((p) => ({ x: p.x, y: p.y, z: p.z, rx: p.rx, ry: p.ry, count: p.count })));
    expect(read.points.length >= 2,
        `AC-12 setup: action-99 point sounds play at two coordinates or more (tick ${read.tick}, ${sec(read.tick)} s)`,
        `${read.points.length} coordinates, ${read.atPoint} point sounds`);
    if (read.points.length < 2) return;

    // The chosen coordinate: the first one whose cell is a waypoint with no building and no
    // terrain object (else 116 takes the object branch, SPEC-TRIGSND-5).
    const pick = await page.evaluate((points) => {
        const game = window.__ra2debug.game;
        const waypoints = game.map.mapFile?.waypoints ?? [];
        for (const point of points) {
            const waypoint = waypoints.find((w) => w.rx === point.rx && w.ry === point.ry);
            if (!waypoint) continue;
            const tile = game.map.tiles.getByMapCoords(point.rx, point.ry);
            const objects = tile ? game.map.getObjectsOnTile(tile) : [];
            if (objects.some((obj) => obj.isBuilding() || obj.isTerrain())) continue;
            return { point, waypoint: waypoint.number };
        }
        return null;
    }, read.points);
    expect(!!pick, 'a coordinate with point sounds sits on a waypoint cell with no building or terrain object',
        JSON.stringify(read.points));
    if (!pick) return;
    const chosen = pick.point;
    const before = { tick: read.tick, at: countAt(read, chosen), elsewhere: countElsewhere(read, chosen) };

    await page.evaluate(() => (window.__e2eCast = {}));
    const reveal = await revealCast(page, null, { extraTiles: [{ rx: chosen.rx, ry: chosen.ry }] });
    const framed = await frameCast(page, null, { extraTiles: [{ rx: chosen.rx, ry: chosen.ry }] });
    expect(reveal.clear && framed.visible, `the chosen waypoint ${pick.waypoint} (${chosen.rx},${chosen.ry}) is out of the shroud and on screen`,
        `shrouded ${reveal.shrouded?.join(',')}, zoom ${framed.zoom?.got}`);
    await markAction(page, {
        caption: `stop-sounds-at: waypoint ${pick.waypoint} (cell ${chosen.rx},${chosen.ry}): ${before.at} point sounds\n`
            + `next: trigger action 116 on it must drop them to 0  AC-12`,
    });

    section(`C: action 116 on waypoint ${pick.waypoint}`);
    const fired = await page.evaluate(([type, waypoint]) => {
        const debug = window.__ra2debug;
        const tick = debug.game.currentTick;
        debug.runTriggerAction(type, waypoint);
        return { tick };
    }, [STOP_SOUNDS_AT, pick.waypoint]);
    let after;
    for (;;) {
        after = await readProbe(page);
        if (countAt(after, chosen) === 0 || after.tick > fired.tick + STOP_WAIT_TICKS) break;
        await page.waitForTimeout(50);
    }
    const stopTicks = after.tick - fired.tick;
    await caption(page, `stop-sounds-at: action 116 at tick ${fired.tick} on waypoint ${pick.waypoint}\n`
        + `count there ${before.at} -> ${countAt(after, chosen)}, read at tick ${after.tick}  AC-12`);
    table('chosen coordinate before and after', [
        { when: 'before', tick: before.tick, seconds: sec(before.tick), atChosen: before.at, elsewhere: before.elsewhere },
        { when: 'action 116', tick: fired.tick, seconds: sec(fired.tick) },
        { when: 'after', tick: after.tick, seconds: sec(after.tick), atChosen: countAt(after, chosen), elsewhere: countElsewhere(after, chosen) },
    ]);
    expect(before.at > 0 && countAt(after, chosen) === 0,
        `AC-12 action 116 drops the point sounds at waypoint ${pick.waypoint} from ${before.at} to 0`,
        `${countAt(after, chosen)} at tick ${after.tick}, ${stopTicks} ticks (${sec(stopTicks)} s) after the action`);

    section(`D: ${HOLD_TICKS} ticks at 0 there, the others keep playing`);
    await caption(page, `stop-sounds-at: waypoint ${pick.waypoint} silent since tick ${after.tick}\n`
        + `holding ${HOLD_TICKS} ticks: 0 there, the other coordinates keep playing  AC-13`);
    const holdFrom = after.tick;
    let maxAt = 0;
    let minElsewhere = Infinity;
    let samples = 0;
    let last = after;
    while (last.tick < holdFrom + HOLD_TICKS) {
        await page.waitForTimeout(250);
        last = await readProbe(page);
        maxAt = Math.max(maxAt, countAt(last, chosen));
        minElsewhere = Math.min(minElsewhere, countElsewhere(last, chosen));
        samples++;
    }
    await caption(page, `stop-sounds-at: waypoint ${pick.waypoint} max ${maxAt} over ticks ${holdFrom}..${last.tick}`
        + ` (${last.tick - holdFrom} ticks, ${sec(last.tick - holdFrom)} s); elsewhere min ${minElsewhere}  AC-13`);
    expect(maxAt === 0, `AC-13 waypoint ${pick.waypoint} stays at 0 for ${HOLD_TICKS} ticks after the stop`,
        `max ${maxAt} over ${samples} samples, ticks ${holdFrom}..${last.tick}`);
    expect(minElsewhere > 0, `AC-13 the other coordinates keep playing through the hold`,
        `min ${minElsewhere} point sounds elsewhere, ${last.points.length} coordinates at tick ${last.tick}`);
    expect(errors.length === 0, 'no page error', errors.slice(0, 3).join(' || '));
    await page.waitForTimeout(2500);
}
