// Homing missiles, a Terror Drone and the proximity fuse against targets that
// are DRIVING away -- the live half of yr-bullet-fuse-keys finding 1 / AC-14.
//
// Retail BulletClass::Update 0x4666E0 (:682-714) puts a fused bullet onto the
// target's LIVE position before it explodes (SPEC-PROJ-19..21). The fuse point
// itself is recorded once, at launch (BulletFuse), so before the fix a homing
// bullet whose fuse fired went off near where the target USED TO BE: a missile
// at a receding target burst short. The ground and AA lanes fail without the
// fix (measured 2026-11-22: bursts 57-60 leptons from the launch-time point,
// 145-213 from the live target, no damage). The Terror Drone lane does NOT: its
// 12-tick flight is shorter than the ~10 ticks a move order takes, so the victim
// has barely moved when the fuse fires; the unit test (BulletFuse.test.ts AC-11)
// decides the drone case, this lane only shows the infestation.
//
// The missiles are staged with the target starting to move late in the flight
// (E2E_LATE_GROUND / E2E_LATE_AIR ticks after launch). A target already at speed
// when the missile launches mostly gets a fuse Missed, which never moves the
// bullet (SPEC-PROJ-21), so that staging cannot tell the fix apart.
//
// Grouped: one map, one framed scene, three behaviours in sequence. The stage is
// three parallel lanes, a hostile firer at the west end of each, a local
// target that drives (flies) east away from it:
//   lane 0  IFV (HoverMissile, AAHeatSeeker2 AG)  -> Rhino tank   AC-14 ground, AC-8
//   lane 1  Apocalypse (MammothTusk, AAHeatSeeker) -> aircraft    AC-14 AA,     AC-8
//   lane 2  Terror Drone (DroneJump, JUMP)         -> Grizzly     AC-11, AC-8
// The firers are hostile and the targets are the local player's, so the target
// can be ordered to move through the UI's own action api. A receding target is
// the case the fix decides: the bullet reaches the launch-time point of the
// target while the target is already further along the line, the fuse says Hit
// there, and only the move onto the live target puts the blast on it.
//
// Detonations are read from the engine's own ObjectDestroy event for a
// projectile (Projectile.detonate calls game.destroyObject before the blast), so
// they are sampled per tick, not per wall-clock poll; seconds are ticks / 60 at
// speed 6.
//
// A torpedo (`[Torpedo]`, Typhoon Attack Sub) volley at a moving ship is NOT
// staged: it needs open water wide enough for two ships on the pinned map and a
// shoreline search of its own; it shares the code path (ROT>=1, Arm=2) with the
// ground missile lane.
import {
    ObjectType, OrderType, EventType, orderUnits, spawnCast, castFreeze, castSelect,
    markAction, caption, frameCast, revealCast, muteBots,
} from '../lib/game.mjs';

export const description =
    'Homing missiles and a Terror Drone against driving targets: the fused bullet '
    + 'detonates on the live target (AC-14, AC-8, AC-11)';

export const consoleFilter = /Parasite|parasite/;

const POLL_MS = Number(process.env.E2E_POLL_MS ?? 200);
// Lane geometry, in tiles from the free spot the stage finds.
const LANE_LENGTH = Number(process.env.E2E_LANE_LENGTH ?? 14);
const GAP = 5;
// A detonation within a quarter of a cell of the live target counts as ON it:
// a moved bullet is exactly on it (0 leptons), and an arrival without the fuse
// stops within one step of flight (<= 40 leptons, HoverMissile) plus the
// target's own step, which stays under 64.
const ON_TARGET = 64;
// The target must have moved at least half a cell between launch and
// detonation in some shot, or the scene proves nothing about a moving target.
const MOVED = 128;
const TICKS_PER_SECOND = 60;
// E2E_ONLY=ground,drone runs a subset of the behaviours while tuning the staging.
const ONLY = process.env.E2E_ONLY?.split(',') ?? null;
const EXPLORE = !!process.env.E2E_EXPLORE;
const AIR_HOVER = Number(process.env.E2E_AIR_HOVER ?? 3);
const AIR_TARGET = process.env.E2E_AIR_TARGET ?? 'ZEP';

// Ticks of flight after which the target is told to drive off (see `lateMove`).
// A missile flies HIGH and only comes down onto the target at the end; the fuse
// tests the 3D distance to the target's LAUNCH position, so it can only say Hit
// when the target has barely left that point by the time the missile arrives.
// A target already at speed when the missile launches gets outrun and the fuse
// says Missed instead, which never moves the bullet (SPEC-PROJ-20). Starting the
// target late in the flight is the case the move onto the live target decides.
// Air, measured over the 8-cell shot: up to 18 ticks both missiles say Missed,
// from 20 both say Hit, and past 24 the target no longer covers MOVED leptons.
const LATE = {
    ground: Number(process.env.E2E_LATE_GROUND ?? 8),
    air: Number(process.env.E2E_LATE_AIR ?? 21),
};
const LANES = [
    { key: 'ground', ac: 'AC-14 / AC-8', firer: ['FV', 'fvFirer'], target: ['HTNK', 'htnkTarget'], minShots: 2, maxTicks: 1500 },
    { key: 'air', ac: 'AC-14 / AC-8', firer: ['APOC', 'apocFirer'], target: [AIR_TARGET, 'airTarget'], minShots: 2, maxTicks: 1800 },
];

const stage = (page) => page.evaluate(([length, gap, airName]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const Vehicle = 7;
    const Aircraft = 1;
    const anchor = debug.localPlayer.getOwnedObjects().find((object) => object.isUnit?.() && object.isSpawned);
    const tileAt = (rx, ry) => game.map.tiles.getByMapCoords(rx, ry);
    const rulesOf = (name, type) => game.rules.getObject(name, type);
    const free = (rx, ry, rules) => {
        const tile = tileAt(rx, ry);
        return !!tile && game.map.tileOccupation.getObjectsOnTile(tile).length === 0
            && game.map.terrain.getPassableSpeed(tile, rules.speedType, false, false) > 0;
    };
    const lanesFree = (x0, y0) => {
        const rules = rulesOf('HTNK', Vehicle);
        for (const row of [y0, y0 + 6]) {
            for (let k = -1; k <= length + 1; k++) if (!free(x0 + k, row, rules)) return false;
        }
        // The aircraft climbs before it passes a building, so it neither settles on its hover point nor drives off in time.
        for (let k = 0; k <= length + 1; k++) {
            for (let side = 2; side <= 4; side++) {
                const tile = tileAt(x0 + k, y0 + side);
                if (!tile || game.map.tileOccupation.getObjectsOnTile(tile).some((object) => object.isBuilding())) return false;
            }
        }
        return free(x0, y0 + 3, rulesOf('APOC', Vehicle));
    };
    let best = null;
    for (let dx = -34; dx <= 34 && !best; dx++) {
        // Nearest spots first: sweep outward by the larger of |dx|, |dy|.
        for (let dy = -34; dy <= 34; dy++) {
            const x0 = anchor.tile.rx + dx;
            const y0 = anchor.tile.ry + dy;
            const score = Math.max(Math.abs(dx), Math.abs(dy));
            if (score < 3) continue;
            if (!lanesFree(x0, y0)) continue;
            if (!best || score < best.score) best = { x0, y0, score };
        }
    }
    if (!best) throw new Error('no free three-lane stage near the start');
    return best;
}, [LANE_LENGTH, GAP, AIR_TARGET]);

const installTap = (page) => page.evaluate(([destroyType, spawnType, trace]) => {
    window.__fuseTrace = trace;
    const game = window.__ra2debug.game;
    const shots = [];
    const launches = new Map();
    window.__fuseShots = shots;
    const pos = (v) => ({ x: v.x, y: v.y, z: v.z });
    const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
    const solid = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    game.events.subscribe(spawnType, (event) => {
        const object = event.gameObject;
        if (!object.isProjectile?.() || !object.target?.obj) return;
        const record = { tick: game.currentTick, target: pos(object.target.getWorldCoords()), trace: [], done: false };
        launches.set(object.id, record);
        if (!window.__fuseWrapped) {
            // One wrapper on Projectile.update, after the real update: the late
            // move order (see `lateMove`) fires from inside the tick, at an exact
            // age of flight, which a 200 ms wall-clock poll (about 12 ticks at
            // speed 6) cannot do; EXPLORE also takes one trace row per tick.
            window.__fuseWrapped = true;
            const proto = Object.getPrototypeOf(object);
            const original = proto.update;
            proto.update = function (...args) {
                const result = original.apply(this, args);
                const rec = launches.get(this.id);
                const late = window.__lateMove;
                if (rec && late && !late.done && this.target?.obj?.id === late.targetId
                    && game.currentTick - rec.tick >= late.age) {
                    late.done = true;
                    late.tick = game.currentTick;
                    window.__ra2debug.actionsApi.orderUnits([late.targetId], late.order, late.rx, late.ry);
                }
                if (window.__fuseTrace && rec && !rec.done && this.target?.obj) {
                    const here = this.position.worldPosition;
                    const live = this.target.obj.position.worldPosition;
                    rec.trace.push([game.currentTick - rec.tick, Math.round(flat(here, rec.target)),
                        Math.round(flat(here, live)), Math.round(here.y - rec.target.y)]);
                }
                return result;
            };
        }
    });
    game.events.subscribe(destroyType, (event) => {
        const object = event.target;
        if (!object.isProjectile?.()) return;
        const launch = launches.get(object.id);
        const target = object.target?.obj;
        if (!launch || !target) return;
        launch.done = true;
        const at = pos(object.position.worldPosition);
        const live = pos(target.position.worldPosition);
        const shot = {
            tick: game.currentTick,
            launchTick: launch.tick,
            projectile: object.name,
            weapon: object.fromWeapon?.rules?.name ?? null,
            firer: object.fromObject?.name ?? null,
            targetId: target.id,
            flight: game.currentTick - launch.tick,
            dLive: Math.round(flat(at, live)),
            dLaunch: Math.round(flat(at, launch.target)),
            d3Live: Math.round(solid(at, live)),
            d3Launch: Math.round(solid(at, launch.target)),
            dyLive: Math.round(at.y - live.y),
            travel: Math.round(flat(live, launch.target)),
            hpBefore: target.healthTrait?.getHitPoints() ?? null,
            hpAfter: null,
            trace: window.__fuseTrace ? launch.trace.map((row) => row.join('/')).join(' ') : undefined,
        };
        shots.push(shot);
        game.afterTick({ run() { shot.hpAfter = target.healthTrait?.getHitPoints() ?? 0; } }, 'e2eFuseShotHp', target);
    });
    return game.speed.value * 15;
}, [EventType.ObjectDestroy, EventType.ObjectSpawn, EXPLORE && !!process.env.E2E_TRACE]);

/** Arm the in-tick Move order: it goes out when the first projectile aimed at `id` is `age` ticks old. */
const lateMove = (page, id, rx, ry, age) => page.evaluate(([targetId, order, x, y, ticks]) => {
    window.__lateMove = { targetId, order, rx: x, ry: y, age: ticks, done: false, tick: null };
    return true;
}, [id, OrderType.Move, rx, ry, age]);

const tickNow = (page) => page.evaluate(() => window.__ra2debug.game.currentTick);

// A target gets its legs back and keeps its weapon off (a prop that drives, never
// shoots); a firer gets both in `attackWith`.
const unfreezeTarget = (page, key) => page.evaluate((target) => {
    window.__e2eCast[target].moveTrait?.setDisabled(false);
    return true;
}, key);

/**
 * Free hostile cast member `who` and force-fire `weapon` (by rules name) at local cast member `at`, in ONE page task:
 * a tick between the two lets the firer open fire by itself, and the order then cuts that volley after one missile.
 */
const attackWith = (page, who, at, weaponName) => page.evaluate(([source, victimKey, wanted]) => {
    const cast = window.__e2eCast;
    const attacker = cast[source];
    const victim = cast[victimKey];
    attacker.moveTrait?.setDisabled(false);
    attacker.attackTrait?.setDisabled(false);
    const weapon = [attacker.primaryWeapon, attacker.secondaryWeapon]
        .find((candidate) => candidate?.rules?.name === wanted);
    if (!weapon) return { error: `${attacker.name} has no ${wanted}` };
    attacker.unitOrderTrait.cancelAllTasks();
    attacker.unitOrderTrait.addTask(attacker.attackTrait.createAttackTask(
        cast.game, victim, victim.tile, weapon, { force: true }));
    return { weapon: weapon.rules.name, speed: weapon.speed };
}, [who, at, weaponName]);

const readCast = (page, key) => page.evaluate((name) => {
    const unit = window.__e2eCast[name];
    const alive = !!unit.isSpawned && !unit.isDestroyed;
    const world = unit.position.worldPosition;
    return {
        id: unit.id, name: unit.name, alive,
        hp: unit.healthTrait?.getHitPoints() ?? null,
        rx: unit.tile?.rx ?? null, ry: unit.tile?.ry ?? null,
        x: Math.round(world.x), z: Math.round(world.z), y: Math.round(world.y),
        spawned: !!unit.isSpawned,
        infested: !!unit.parasiteableTrait?.isInfested?.(),
        parasite: unit.parasiteableTrait?.getParasite?.()?.name ?? null,
    };
}, key);

async function waitShots(page, count, maxTicks, since) {
    let state = null;
    for (;;) {
        await page.waitForTimeout(POLL_MS);
        state = await page.evaluate((from) => ({
            tick: window.__ra2debug.game.currentTick,
            shots: window.__fuseShots.filter((shot) => shot.tick >= from).length,
        }), since);
        if (state.shots >= count || state.tick - since > maxTicks) {
            // The rest of the burst may still be in the air.
            await page.waitForTimeout(1000);
            return page.evaluate((from) => ({
                tick: window.__ra2debug.game.currentTick,
                shots: window.__fuseShots.filter((shot) => shot.tick >= from).length,
            }), since);
        }
    }
}

const SHOT_COLUMNS = ['tick', 't', 'weapon', 'flight', 'travel', 'dLive', 'dLaunch', 'd3Live', 'd3Launch', 'hpBefore', 'hpAfter'];
const decorate = (shots, startTick) => shots.map((shot) => ({
    ...shot, t: Number(((shot.tick - startTick) / TICKS_PER_SECOND).toFixed(2)),
}));

export async function run({ page, expect: strictExpect, table, section, log }) {
    // E2E_EXPLORE=1 prints every expectation instead of stopping at the first
    // failure, for reading the numbers of a staging change.
    const expect = EXPLORE
        ? (ok, label, detail) => log(`  ${ok ? 'ok     ' : 'NOT ok '} ${label}  ${JSON.stringify(detail)?.slice(0, 260) ?? ''}`)
        : strictExpect;
    expect(await muteBots(page) > 0, 'the bots are silent, so nobody takes the firers off their targets');
    const spot = await stage(page);
    log(`  stage: lanes from ${spot.x0},${spot.y0} (${LANE_LENGTH} tiles), ${spot.score} tiles from the start`);
    const { x0, y0 } = spot;
    const cast = await spawnCast(page, {
        fvFirer: ['FV', ObjectType.Vehicle, 0, 0, 'enemy'],
        htnkTarget: ['HTNK', ObjectType.Vehicle, GAP, 0],
        apocFirer: ['APOC', ObjectType.Vehicle, 0, 3, 'enemy'],
        airTarget: [AIR_TARGET, ObjectType.Vehicle, GAP + 1, 3],
        dronFirer: ['DRON', ObjectType.Vehicle, GAP - 2, 6, 'enemy'],
        mtnkTarget: ['MTNK', ObjectType.Vehicle, GAP, 6],
    }, {
        anchor: { rx: x0, ry: y0 },
        freeze: ['fvFirer', 'htnkTarget', 'apocFirer', 'airTarget', 'dronFirer', 'mtnkTarget'],
    });
    log(`  cast ${JSON.stringify(cast)}`);

    const ends = [{ rx: x0 + LANE_LENGTH, ry: y0 }, { rx: x0 + LANE_LENGTH, ry: y0 + 6 }, { rx: x0 - 1, ry: y0 }];
    const revealed = await revealCast(page, null, { extraTiles: ends });
    expect(revealed.clear, 'every actor and lane end is out of the shroud', revealed);
    const framed = await frameCast(page, null, { extraTiles: ends });
    log(`  framed ${JSON.stringify({ zoom: framed.zoom, box: framed.box, margin: framed.margin })}`);
    expect(framed.visible, 'every actor and lane end is inside the viewport', framed);
    expect(framed.shrouded.length === 0, 'frameCast agrees nobody is in the black', framed);

    const ticksPerSecond = await installTap(page);
    expect(ticksPerSecond === TICKS_PER_SECOND, 'the game runs at speed 6 (60 ticks per second)', { ticksPerSecond });
    await markAction(page, { caption: 'fuse-moving-target\nhoming missiles and a Terror Drone vs driving targets' });

    // ---------------------------------------------------------------- lanes 0, 1
    const allShots = {};
    for (const [index, lane] of LANES.entries()) {
        if (ONLY && !ONLY.includes(lane.key)) continue;
        const [firerName, firerKey] = lane.firer;
        const [targetName, targetKey] = lane.target;
        const row = y0 + index * 3;
        const label = index === 0 ? 'anti-ground missile volley (IFV, HoverMissile) at a driving Rhino tank'
            : `anti-air missile volley (Apocalypse, MammothTusk) at a flying ${targetName}`;
        section(`${lane.ac} - ${label}`);
        await caption(page, `fuse-moving-target ${lane.ac}\n${label}`);
        await castSelect(page, [targetKey, firerKey]);

        const weaponName = index === 0 ? 'HoverMissile' : 'MammothTusk';
        await unfreezeTarget(page, targetKey);
        if (lane.key === 'air') {
            // The aircraft first flies to a hover point and settles there: a
            // freshly spawned one sits on the ground, where the Apocalypse's
            // 120mm shoots it instead of the missiles, and it must be airborne
            // and still when the volley launches (see LATE).
            const hover = { rx: x0 + GAP + AIR_HOVER, ry: row };
            const lift = await readCast(page, targetKey);
            await orderUnits(page, [lift.id], OrderType.Move, hover.rx, hover.ry);
            let settled = null;
            for (let i = 0; i < 100; i++) {
                await page.waitForTimeout(POLL_MS);
                settled = await readCast(page, targetKey);
                if (settled.rx === hover.rx && settled.ry === hover.ry) break;
            }
            await page.waitForTimeout(1500);
            settled = await readCast(page, targetKey);
            log(`  air: hover point ${hover.rx},${hover.ry}; the aircraft is at ${settled.rx},${settled.ry}, height ${settled.y} leptons`);
        }
        const start = await tickNow(page);
        const before = await readCast(page, targetKey);
        const weapon = await attackWith(page, firerKey, targetKey, weaponName);
        expect(!weapon.error && weapon.weapon === weaponName, `the ${firerName} fires ${weaponName}`, weapon);
        await lateMove(page, before.id, x0 + LANE_LENGTH, row, LATE[lane.key]);
        const state = await waitShots(page, lane.minShots, lane.maxTicks, start);
        const after = await readCast(page, targetKey);
        const shots = decorate(await page.evaluate((from) =>
            window.__fuseShots.filter((shot) => shot.tick >= from), start), start);
        allShots[lane.key] = shots;
        log(`  ${lane.key}: ${shots.length} detonations in ${state.tick - start} ticks`
            + ` (${((state.tick - start) / TICKS_PER_SECOND).toFixed(1)} s), target`
            + ` ${before.rx},${before.ry} -> ${after.rx},${after.ry}, hp ${before.hp} -> ${after.hp}`);
        table(`  ${lane.key} detonations (leptons, horizontal; flight in ticks)`, shots, SHOT_COLUMNS);
        if (EXPLORE) for (const shot of shots) log(`  TRACE ${lane.key} ${shot.tick}: ${shot.trace}`);

        // The first volley only: it is the one launched at the target before it
        // moved; later volleys chase a target already at speed (see LATE).
        const aimed = shots.filter((shot) => shot.firer === firerName && shot.weapon === weaponName && shot.targetId === before.id);
        const firstLaunch = Math.min(...aimed.map((shot) => shot.launchTick));
        const mine = aimed.filter((shot) => shot.launchTick <= firstLaunch + 12);
        const lateInfo = await page.evaluate(() => window.__lateMove);
        log(`  ${lane.key}: move order sent at tick ${lateInfo.tick - start} of the lane, first launch at ${firstLaunch - start}`);
        expect(mine.length >= lane.minShots, `${lane.key}: the ${weaponName} volley detonated at least ${lane.minShots} times`,
            { shots: mine.length, ticks: state.tick - start });
        expect(mine.some((shot) => shot.travel >= MOVED),
            `${lane.key}: the target moved at least ${MOVED} leptons between launch and detonation in some shot`,
            { travel: mine.map((shot) => shot.travel) });
        // The fuse reads the 3D distance to the target's LAUNCH position (BulletFuse),
        // so the shots are classified in 3D.
        const onTarget = mine.filter((shot) => shot.d3Live < ON_TARGET);
        const staleBurst = mine.filter((shot) => shot.d3Launch < ON_TARGET && shot.d3Live >= ON_TARGET);
        const missed = mine.filter((shot) => shot.d3Live >= ON_TARGET);
        log(`  ${lane.key}: ${onTarget.length} of ${mine.length} missiles on the live target, ${missed.length} burst short`
            + ` (fuse Missed: the bullet is not moved, SPEC-PROJ-20)`);
        expect(staleBurst.length === 0,
            `${lane.ac} ${lane.key}: no missile bursts at the launch-time position while the target is elsewhere`,
            staleBurst.length ? { staleBurst: staleBurst.map((shot) => ({ tick: shot.tick, d3Live: shot.d3Live, d3Launch: shot.d3Launch, travel: shot.travel })) }
                : { d3Live: mine.map((shot) => shot.d3Live), d3Launch: mine.map((shot) => shot.d3Launch) });
        expect(onTarget.length >= 1,
            `${lane.ac} ${lane.key}: a missile launched at the target before it moved detonates within ${ON_TARGET} leptons of it`,
            { d3Live: mine.map((shot) => shot.d3Live), d3Launch: mine.map((shot) => shot.d3Launch), travel: mine.map((shot) => shot.travel) });
        const harmless = onTarget.filter((shot) => !(shot.hpAfter < shot.hpBefore));
        expect(harmless.length === 0, `${lane.ac} ${lane.key}: a missile on the live target damaged it`,
            harmless.length ? { harmless } : { hp: onTarget.map((shot) => `${shot.hpBefore}->${shot.hpAfter}`) });

        await castFreeze(page, firerKey);
        await castFreeze(page, targetKey);
        await page.waitForTimeout(800);
    }

    // ----------------------------------------------------------------- lane 2
    if (ONLY && !ONLY.includes('drone')) return;
    section('AC-11 / AC-8 - a Terror Drone at a driving Grizzly');
    await caption(page, 'fuse-moving-target AC-11 / AC-8\nTerror Drone (JUMP) at a driving Grizzly: it infests, it does not fall to the map');
    await castSelect(page, ['mtnkTarget', 'dronFirer']);
    await unfreezeTarget(page, 'mtnkTarget');
    const droneStart = await tickNow(page);
    const tank = await readCast(page, 'mtnkTarget');
    // The Grizzly is at speed before the drone jumps.
    await orderUnits(page, [tank.id], OrderType.Move, x0 + LANE_LENGTH, y0 + 6);
    await page.waitForTimeout(300);
    const droneWeapon = await attackWith(page, 'dronFirer', 'mtnkTarget', 'DroneJump');
    expect(!droneWeapon.error, 'the Terror Drone fires DroneJump', droneWeapon);
    let drone = null;
    let rows = [];
    for (;;) {
        await page.waitForTimeout(POLL_MS);
        const [now, victim, attacker] = await Promise.all([
            tickNow(page), readCast(page, 'mtnkTarget'), readCast(page, 'dronFirer')]);
        drone = { tick: now - droneStart, victim, attacker };
        rows.push({
            tick: now - droneStart, t: Number(((now - droneStart) / TICKS_PER_SECOND).toFixed(2)),
            tank: `${victim.rx},${victim.ry}`, tankHp: victim.hp, infested: victim.infested,
            parasite: victim.parasite, droneSpawned: attacker.spawned,
        });
        if (victim.infested || now - droneStart > 1200) break;
    }
    // One more second of the infestation, so the footage shows it holding.
    await page.waitForTimeout(1200);
    const infested = await readCast(page, 'mtnkTarget');
    const droneAfter = await readCast(page, 'dronFirer');
    const droneShots = decorate(await page.evaluate((from) =>
        window.__fuseShots.filter((shot) => shot.tick >= from && shot.weapon === 'DroneJump'), droneStart), droneStart);
    table('  drone shots', droneShots, SHOT_COLUMNS);
    if (EXPLORE) log(`  TRACE drone: ${droneShots[0]?.trace}`);
    table('  drone run (every poll up to the infestation)', rows.filter((_, i) => i % 3 === 0 || i === rows.length - 1),
        ['tick', 't', 'tank', 'tankHp', 'infested', 'parasite', 'droneSpawned']);
    expect(droneShots.length >= 1, 'the drone\'s bullet detonated', { shots: droneShots.length });
    expect(droneShots.some((shot) => shot.travel >= MOVED),
        `the Grizzly moved at least ${MOVED} leptons between the jump and its detonation`,
        { travel: droneShots.map((shot) => shot.travel) });
    expect(infested.alive && infested.infested && infested.parasite === 'DRON',
        'AC-11: the Terror Drone infested the driving Grizzly',
        { infested: infested.infested, parasite: infested.parasite, alive: infested.alive, ticks: drone.tick });
    expect(!droneAfter.spawned,
        'AC-11: the drone is riding the vehicle, not standing on the map', { spawned: droneAfter.spawned });
    const first = droneShots[0];
    expect(first.d3Live < ON_TARGET,
        `AC-8: the drone's bullet detonated within ${ON_TARGET} leptons of the live Grizzly`,
        { d3Live: first.d3Live, d3Launch: first.d3Launch, travel: first.travel });

    await caption(page, 'fuse-moving-target\ndone');
    await page.waitForTimeout(800);
}
