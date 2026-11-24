// Cloak stages: the cloak is a four-state machine, not a switch
// (yr-cloak-stages AC-12, AC-13, AC-14, AC-15; spec cloak-and-detection SPEC-CLK-7).
//
// Retail: TechnoClass+0x220 runs Uncloaked -> Cloaking -> Cloaked -> Uncloaking.
// A StageClass counter steps once per CloakingSpeed frames on the
// [General] CloakingStages=9 scale (per-frame update 0x6FB740, Cloak 0x703770,
// Uncloak 0x7036C0). Cloaking ends when VisualCharacter 0x703860 reaches
// Shadowy, at stage 5: 5 x CloakingSpeed ticks. Uncloaking runs from stage 8
// down to 0: 8 x CloakingSpeed ticks. Retail CloakingSpeed is 1 on [DLPH] and
// 5 on [SQD], so at speed 6 (60 ticks/s):
//
//   a Dolphin cloaks in 5 ticks and a Giant Squid in 25, so the Squid reaches
//   Cloaked 20 ticks after a Dolphin that began on the same tick      (AC-12);
//   the Squid stays drawn for the enemy through its whole Cloaking window,
//   because GetFireError 0x6FC0B0 refuses only a Hidden target and the
//   half-cloaked object is not Hidden                                   (AC-13);
//   once Cloaked it is Hidden to an enemy with no sensor on it          (AC-14);
//   a hit puts it into Uncloaking, and it is Uncloaked 40 ticks later   (AC-15).
//
// The scene: an enemy Giant Squid and an enemy Dolphin, spawned on the same
// tick on two free water cells two apart, frozen (no move, no attack), with no
// local sensor within 10 cells. The cells are framed and revealed BEFORE the
// spawn, because the whole cloak (18-tick CloakDelay + 25 ticks) is over in
// under a second; the recording then shows the spawn and the fade.
//
// Evidence: an in-page recorder subscribed to ObjectCloakChange logs every
// state change with game.currentTick, and a requestAnimationFrame loop samples
// the Squid's renderable (`get3DObject().visible`, the cloak opacity) once per
// animation frame. A sample's `tick` is game.currentTick when it was read,
// i.e. one past the last completed tick.
//
// The map: `bayopigs.map` unless E2E_MAP says otherwise; it has open water near
// the start positions. No usable water fails the run with the reason.
import {
    ObjectType, LandType, EventType, spawnCast, revealCast, frameCast,
    markAction, caption, castSelect,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const description =
    'Cloak stages: a Giant Squid cloaks 20 ticks after a Dolphin, stays drawn while Cloaking, hides once Cloaked and uncloaks 40 ticks after a hit';
export const map = 'bayopigs.map';

const TICKS_PER_SECOND = 60;
const SENSOR_CLEARANCE = 10;
const STATE = ['Uncloaked', 'Cloaking', 'Cloaked', 'Uncloaking'];

const seconds = (ticks) => `${(ticks / TICKS_PER_SECOND).toFixed(3)} s`;

/**
 * Two free water cells on one row, `gap` apart, that the Squid's SpeedType can
 * float on, nearest the MCV but at least SENSOR_CLEARANCE cells from any
 * local object that has sensors.
 */
const findWater = (page, gap) => page.evaluate(([spacing, WATER, VEHICLE, clearance]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const map = game.map;
    const anchor = debug.localPlayer.getOwnedObjects().find((object) => object.isUnit?.() && object.isSpawned);
    if (!anchor) return { error: 'local player owns no spawned unit to anchor on' };
    const floatType = game.rules.getObject('SQD', VEHICLE).speedType;
    const cheb = (a, b) => Math.max(Math.abs(a.rx - b.rx), Math.abs(a.ry - b.ry));
    const at = (rx, ry) => map.tiles.getByMapCoords(rx, ry);
    const sensors = debug.localPlayer.getOwnedObjects()
        .filter((object) => object.isSpawned && (object.rules?.sensors || object.rules?.sensorArray));
    const ok = (tile) => !!tile && map.mapBounds.isWithinBounds(tile)
        && tile.landType === WATER
        && !map.tileOccupation.getObjectsOnTile(tile).length
        && map.terrain.getPassableSpeed(tile, floatType, false, false) > 0
        && sensors.every((sensor) => cheb(sensor.tile, tile) > clearance);
    const mapName = game.gameOpts?.mapName ?? '?';
    const waters = map.tiles.getAll()
        .filter((tile) => tile.landType === WATER && map.mapBounds.isWithinBounds(tile))
        .sort((a, b) => cheb(a, anchor.tile) - cheb(b, anchor.tile));
    if (!waters.length) return { error: 'the map has no water', map: mapName };
    for (const w of waters) {
        const other = at(w.rx + spacing, w.ry);
        if (ok(w) && ok(other)) {
            return {
                map: mapName,
                mcv: { rx: anchor.tile.rx, ry: anchor.tile.ry },
                sqd: { rx: w.rx, ry: w.ry },
                dlph: { rx: other.rx, ry: other.ry },
                fromMcv: cheb(w, anchor.tile),
                localSensors: sensors.length,
            };
        }
    }
    return { error: `no two free floatable water cells ${spacing} apart, ${clearance}+ cells from a local sensor`, map: mapName };
}, [gap, LandType.Water, ObjectType.Vehicle, SENSOR_CLEARANCE]);

/**
 * Install the recorder before anything is spawned: the ObjectCloakChange log
 * and the per-animation-frame sampler of the cast's Squid. Written to survive
 * an engine whose CloakableTrait has no getCloakState (a red run on the old
 * two-state flag), so a break shows as failed expectations, not a crash.
 */
const installRecorder = (page) => page.evaluate((CLOAK) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const stateOf = (unit) => {
        const trait = unit?.cloakableTrait;
        if (!trait) return null;
        return typeof trait.getCloakState === 'function' ? trait.getCloakState() : (trait.isCloaked() ? 2 : 0);
    };
    const rec = window.__cloakRec = { events: [], samples: [], running: true };
    game.events.subscribe(CLOAK, (event) => {
        const unit = event.target;
        rec.events.push({ tick: game.currentTick, id: unit.id, name: unit.name, state: stateOf(unit) });
    });
    const frame = () => {
        if (!rec.running) return;
        const sqd = window.__e2eCast?.sqd;
        if (sqd) {
            const renderable = debug.renderableManager.getRenderableByGameObject(sqd);
            rec.samples.push({
                tick: game.currentTick,
                state: stateOf(sqd),
                visible: !!renderable?.get3DObject()?.visible,
                opacity: renderable?.lastCloakOpacity ?? null,
            });
        }
        requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    return true;
}, EventType.ObjectCloakChange);

const recorder = (page) => page.evaluate(() => {
    const rec = window.__cloakRec;
    return { events: rec.events.slice(), samples: rec.samples.slice(), tick: window.__ra2debug.game.currentTick };
});

/** Poll the recorder until `done(rec)` holds or `maxMs` passes. */
async function waitFor(page, done, maxMs) {
    const start = Date.now();
    let rec = await recorder(page);
    while (!done(rec) && Date.now() - start < maxMs) {
        await page.waitForTimeout(100);
        rec = await recorder(page);
    }
    return rec;
}

const firstTick = (events, name, state, after = -1) =>
    events.find((event) => event.name === name && event.state === state && event.tick > after)?.tick ?? null;

export async function run({ page, config, expect, table, section, log }) {
    const speed = await gameSpeedState(page);
    section('the speed the harness set');
    expect(speed.speed === 4 && config.gameSpeed === 6,
        'the game runs at speed 6 (60 ticks/s -> multiplier 4)', speed);

    // ---------------------------------------------------------- the water
    section('the water');
    const water = await findWater(page, 2);
    log(`  water ${JSON.stringify(water)}`);
    expect(!water.error, `map "${water.map}" has two free floatable water cells away from any local sensor`, water);

    // Frame and reveal the two cells before anyone stands on them: the cloak is
    // over within a second of the spawn.
    await spawnCast(page, {});
    const extraTiles = [water.sqd, water.dlph];
    const revealed = await revealCast(page, [], { extraTiles });
    const framed = await frameCast(page, [], { extraTiles });
    log(`  framed ${JSON.stringify(framed)}`);
    section('framing');
    expect(revealed.clear, 'both water cells are out of the shroud', revealed);
    expect(framed.visible, 'both water cells are on screen', framed);

    await installRecorder(page);
    await markAction(page, {
        caption: 'cloak-stages: enemy Giant Squid (CloakingSpeed 5) and Dolphin (1)\nspawned on one tick; both start Cloaking after CloakDelay (AC-12)',
    });
    const cast = await spawnCast(page, {
        sqd: ['SQD', ObjectType.Vehicle, 0, 0, 'enemy'],
        dlph: ['DLPH', ObjectType.Vehicle, water.dlph.rx - water.sqd.rx, water.dlph.ry - water.sqd.ry, 'enemy'],
    }, { anchor: water.sqd, merge: true, freeze: ['sqd', 'dlph'] });
    log(`  cast ${JSON.stringify(cast)}`);
    expect(cast.sqd[2] === water.sqd.rx && cast.sqd[3] === water.sqd.ry
        && cast.dlph[2] === water.dlph.rx && cast.dlph[3] === water.dlph.ry,
    'both actors stand on the framed, revealed cells', { cast, framedCells: extraTiles });
    await castSelect(page, ['sqd', 'dlph']);

    // --------------------------------------------- AC-12, AC-13, AC-14: cloak
    await caption(page, 'AC-12 AC-13: the Squid fades over 25 ticks and stays drawn while Cloaking;\nthe Dolphin is Cloaked in 5');
    let rec = await waitFor(page, (r) => {
        const cloaked = firstTick(r.events, 'SQD', 2);
        return cloaked !== null && r.tick >= cloaked + 30;
    }, 15000);
    await caption(page, 'AC-14: the Squid is Cloaked -- Hidden to us, we have no sensor on it');
    await page.waitForTimeout(1000);
    rec = await recorder(page);
    table('  state changes', rec.events.map((event) => ({ ...event, state: STATE[event.state] ?? event.state })),
        ['tick', 'name', 'state']);

    const sqdCloaking = firstTick(rec.events, 'SQD', 1);
    const dlphCloaking = firstTick(rec.events, 'DLPH', 1);
    const sqdCloaked = firstTick(rec.events, 'SQD', 2);
    const dlphCloaked = firstTick(rec.events, 'DLPH', 2);
    log(`  SQD   Cloaking at tick ${sqdCloaking}, Cloaked at ${sqdCloaked}`
        + (sqdCloaking !== null && sqdCloaked !== null ? ` (${sqdCloaked - sqdCloaking} ticks, ${seconds(sqdCloaked - sqdCloaking)})` : ''));
    log(`  DLPH  Cloaking at tick ${dlphCloaking}, Cloaked at ${dlphCloaked}`
        + (dlphCloaking !== null && dlphCloaked !== null ? ` (${dlphCloaked - dlphCloaking} ticks, ${seconds(dlphCloaked - dlphCloaking)})` : ''));

    section('AC-12 - the Squid is Cloaked 20 ticks after the Dolphin');
    expect(sqdCloaking !== null && sqdCloaking === dlphCloaking,
        'both begin Cloaking on the same tick', { sqdCloaking, dlphCloaking });
    const lag = sqdCloaked !== null && dlphCloaked !== null ? sqdCloaked - dlphCloaked : null;
    expect(lag !== null && Math.abs(lag - 20) <= 1,
        `the Squid reaches Cloaked 20+-1 ticks after the Dolphin (measured ${lag} ticks, ${lag === null ? '-' : seconds(lag)})`,
        { sqdCloaked, dlphCloaked, lag });

    section('AC-13 - the Squid stays drawn through its Cloaking window');
    // A sample read at currentTick c reflects the ticks up to c - 1, so the
    // Cloaking window is c in [Cloaking + 1, Cloaked].
    const window13 = sqdCloaking === null || sqdCloaked === null ? []
        : rec.samples.filter((s) => s.tick >= sqdCloaking + 1 && s.tick <= sqdCloaked);
    table('  Squid samples while Cloaking', window13, ['tick', 'state', 'visible', 'opacity']);
    expect(window13.length >= 3, 'at least 3 animation-frame samples fall inside the Cloaking window',
        { samples: window13.length, sqdCloaking, sqdCloaked });
    expect(window13.length > 0 && window13.every((s) => s.visible),
        'the enemy Squid is visible on every sample of its Cloaking window',
        { hidden: window13.filter((s) => !s.visible) });
    const opacities = [...new Set(window13.map((s) => s.opacity))];
    log(`  opacity steps seen while Cloaking: ${JSON.stringify(opacities)}`);

    section('AC-14 - the Squid is hidden once Cloaked for 2 ticks');
    const window14 = sqdCloaked === null ? []
        : rec.samples.filter((s) => s.tick >= sqdCloaked + 3);
    expect(window14.length >= 3, 'at least 3 samples 2+ ticks into Cloaked', { samples: window14.length });
    expect(window14.length > 0 && window14.every((s) => !s.visible),
        'the enemy Squid is hidden on every sample 2+ ticks after it reached Cloaked',
        { visible: window14.filter((s) => s.visible).slice(0, 5), first: window14[0] });

    // ------------------------------------------------- AC-15: hit and uncloak
    await caption(page, 'AC-15: the Cloaked Squid is hit -- Uncloaking from stage 8,\nUncloaked 40 ticks later');
    const hit = await page.evaluate(() => {
        const debug = window.__ra2debug;
        const game = debug.game;
        const sqd = window.__e2eCast.sqd;
        const source = debug.localPlayer.getOwnedObjects().find((object) => object.isUnit?.() && object.isSpawned);
        const tick = game.currentTick;
        const before = sqd.healthTrait.getHitPoints();
        sqd.healthTrait.inflictDamage(20, source, game);
        return { tick, before, after: sqd.healthTrait.getHitPoints() };
    });
    log(`  hit at tick ${hit.tick}: ${hit.before} -> ${hit.after} hp`);
    rec = await waitFor(page, (r) => firstTick(r.events, 'SQD', 0, hit.tick - 1) !== null, 10000);
    await caption(page, 'AC-15: the Squid is Uncloaked again');
    await page.waitForTimeout(1500);
    rec = await recorder(page);
    const uncloaking = firstTick(rec.events, 'SQD', 3, hit.tick - 1);
    const uncloaked = firstTick(rec.events, 'SQD', 0, hit.tick - 1);
    const took = uncloaked === null ? null : uncloaked - hit.tick;
    log(`  SQD Uncloaking at tick ${uncloaking}, Uncloaked at ${uncloaked}`
        + (took === null ? '' : ` (${took} ticks after the hit, ${seconds(took)})`));
    table('  state changes after the hit',
        rec.events.filter((e) => e.tick >= hit.tick).map((e) => ({ ...e, state: STATE[e.state] ?? e.state })),
        ['tick', 'name', 'state']);

    section('AC-15 - the hit Squid is Uncloaked 40 ticks later');
    expect(hit.after < hit.before, 'the hit lands', hit);
    expect(took !== null && Math.abs(took - 40) <= 1,
        `the Squid reaches Uncloaked 40+-1 ticks after the hit (measured ${took} ticks, ${took === null ? '-' : seconds(took)})`,
        { hitTick: hit.tick, uncloaking, uncloaked, took });

    await page.evaluate(() => { window.__cloakRec.running = false; });
    await caption(page, 'Done: Squid Cloaked 20 ticks after the Dolphin, drawn while Cloaking,\nhidden once Cloaked, Uncloaked 40 ticks after the hit (AC-12..AC-15)');
}
