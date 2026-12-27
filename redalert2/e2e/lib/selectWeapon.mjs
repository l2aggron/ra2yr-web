// Shared staging, probes and phases of the retail weapon-selection scenarios
// (yr-select-weapon-retail AC-28, AC-29, AC-30; kflow/specs/weapon-selection.md).
//
// Retail TechnoClass::SelectWeapon 0x6F3330 (gamemd.exe.c:625701-625827) names
// ONE weapon slot per attack pass; the three stock cases that change are:
//   - [SQD] (NavalTargeting=3) vs [BSUB] on water: SquidPunch, not SquidGrab (AC-28);
//   - [BORIS] vs a hostile [YAREFN]: AKM, not the Flare (AC-29);
//   - [BSUB] (LandTargeting=2) force-fired at a land cell: CruiseLauncher (AC-30).
//
// One module, three phases, four scenario files: the atomic files stage exactly
// one scene and run one phase, the grouped file stages all three on one map and
// runs them in turn. The staging, the recorder and the assertions are the same
// code, so a red grouped run and a green atomic one cannot disagree about what
// was measured.
//
// How the fired weapon is read (all page-side, nothing in the engine changes):
//   - `Weapon.fire` of every weapon of every actor is wrapped, so a shot is
//     logged with game.currentTick, the actor, the slot, the rules name of the
//     weapon and the target, whatever `fire` does next (a grab or a drain can
//     return early and never dispatch an event);
//   - `EventType.WeaponFire` is subscribed: a shot that really left the muzzle;
//   - `EventType.ObjectSpawn` is subscribed: the projectile an actor spawned
//     (`fromObject`), and any `BPLN` -- a MiG of a Boris airstrike.
// The chooser's own answer is also read before each order
// (`attackTrait.selectWeaponVersus`), so a red run says whether the chooser or
// the attack task is wrong.
import {
    EventType, ObjectType, LandType, OrderType, spawnCast, orderUnits, orderUnitsAtTile,
    revealCast, frameCast, markAction, caption,
} from './game.mjs';

/** Ticks per second at game speed 6 (the scenario asserts the multiplier). */
export const TICKS_PER_SECOND = 60;
const POLL_MS = 100;
const PHASE_TIMEOUT_MS = 45_000;

/** Stock names the scenes are made of. */
export const SQUID = 'SQD';
export const BOOMER = 'BSUB';
export const BORIS = 'BORIS';
export const SLAVE_MINER = 'YAREFN';

/** Cells of the land block: the Slave Miner is 2x2 at its corner, Boris stands 5 cells along. */
const BLOCK_W = 7;
const BLOCK_H = 3;
const BORIS_DX = 5;
const SQUID_ROW = 5;

export const seconds = (ticks) => `${(ticks / TICKS_PER_SECOND).toFixed(2)} s`;

/**
 * Where the scenes go, found in-page near the MCV:
 *   squid:  a free open-water row of SQUID_ROW cells; the squid at its first
 *           cell, the prop Boomer at the third;
 *   boomer: a free water cell for the shooting Boomer, three or more rows or
 *           seven or more columns from the squid row, and a land cell 6 to 12
 *           cells from it, at least 4 cells off the land block;
 *   boris:  a free flat land block of BLOCK_W x BLOCK_H cells, the Slave Miner
 *           on its corner and Boris BORIS_DX cells along its first row.
 * Every cell is inside the pannable map, free and bridgeless; water cells are
 * floatable for [BSUB]'s SpeedType, land cells walkable for infantry.
 */
const findStage = (page, need) => page.evaluate(([want, c]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const map = game.map;
    const anchor = debug.localPlayer.getOwnedObjects().find((object) => object.isUnit?.() && object.isSpawned);
    if (!anchor) return { error: 'local player owns no spawned unit to anchor on' };
    const floatType = game.rules.getObject('BSUB', c.VEHICLE).speedType;
    const footType = game.rules.getObject('E1', c.INFANTRY).speedType;
    const at = (rx, ry) => map.tiles.getByMapCoords(rx, ry);
    const free = (tile) => !!tile && map.mapBounds.isWithinBounds(tile)
        && !map.tileOccupation.getObjectsOnTile(tile).length && !map.tileOccupation.getBridgeOnTile(tile);
    const waterOk = (rx, ry) => {
        const tile = at(rx, ry);
        return free(tile) && tile.landType === c.WATER && map.terrain.getPassableSpeed(tile, floatType, false, false) > 0;
    };
    const landOk = (rx, ry) => {
        const tile = at(rx, ry);
        return free(tile) && ![c.WATER, c.BEACH, c.CLIFF, c.WALL].includes(tile.landType)
            && map.terrain.getPassableSpeed(tile, footType, false, false) > 0;
    };
    const cheb = (a, b) => Math.max(Math.abs(a.rx - b.rx), Math.abs(a.ry - b.ry));
    const here = { rx: anchor.tile.rx, ry: anchor.tile.ry };
    const all = map.tiles.getAll().filter((tile) => map.mapBounds.isWithinBounds(tile));
    const nearest = (ref) => all.slice().sort((a, b) => cheb(a, ref) - cheb(b, ref));
    const result = { map: game.gameOpts?.mapName ?? '?', mcv: here };
    let ref = here;

    if (want.squid) {
        const rowOk = (rx, ry) => {
            for (let d = 0; d < c.ROW; d++) if (!waterOk(rx + d, ry)) return false;
            return true;
        };
        const first = nearest(here).find((tile) => tile.landType === c.WATER && rowOk(tile.rx, tile.ry));
        if (!first) return { error: `no free open-water row of ${c.ROW} cells`, map: result.map };
        result.squid = { rx: first.rx, ry: first.ry };
        result.prop = { rx: first.rx + 2, ry: first.ry };
        result.row = { from: { rx: first.rx, ry: first.ry }, to: { rx: first.rx + c.ROW - 1, ry: first.ry } };
        ref = result.squid;
    }
    if (want.boomer) {
        const apart = (tile) => !result.row
            || Math.abs(tile.ry - result.row.from.ry) >= 3 || Math.abs(tile.rx - result.row.from.rx) >= 7;
        const cell = nearest(ref).find((tile) => tile.landType === c.WATER && apart(tile) && waterOk(tile.rx, tile.ry));
        if (!cell) return { error: 'no free water cell for the shooting Boomer', map: result.map };
        result.boomer = { rx: cell.rx, ry: cell.ry };
    }
    if (want.boris) {
        const blockOk = (rx, ry) => {
            const z = at(rx, ry)?.z;
            for (let i = 0; i < c.BLOCK_W; i++) {
                for (let j = 0; j < c.BLOCK_H; j++) if (!landOk(rx + i, ry + j) || at(rx + i, ry + j).z !== z) return false;
            }
            return true;
        };
        const corner = nearest(ref).find((tile) => blockOk(tile.rx, tile.ry));
        if (!corner) return { error: `no free flat ${c.BLOCK_W}x${c.BLOCK_H} land block`, map: result.map };
        result.miner = { rx: corner.rx, ry: corner.ry };
        result.boris = { rx: corner.rx + c.BORIS_DX, ry: corner.ry };
        result.block = { from: { rx: corner.rx, ry: corner.ry }, to: { rx: corner.rx + c.BLOCK_W - 1, ry: corner.ry + c.BLOCK_H - 1 } };
    }
    if (want.boomer) {
        const offBlock = (tile) => !result.block
            || Math.max(result.block.from.rx - tile.rx, tile.rx - result.block.to.rx,
                result.block.from.ry - tile.ry, tile.ry - result.block.to.ry) >= 4;
        const land = nearest(result.boomer).find((tile) => {
            const d = cheb(tile, result.boomer);
            return d >= 6 && d <= 12 && landOk(tile.rx, tile.ry) && offBlock(tile);
        });
        if (!land) return { error: 'no free land cell 6 to 12 cells from the shooting Boomer', map: result.map };
        result.groundCell = { rx: land.rx, ry: land.ry, landType: land.landType };
    }
    return result;
}, [need, {
    WATER: LandType.Water, BEACH: LandType.Beach, CLIFF: LandType.Cliff, WALL: LandType.Wall,
    VEHICLE: ObjectType.Vehicle, INFANTRY: ObjectType.Infantry,
    ROW: SQUID_ROW, BLOCK_W, BLOCK_H, BORIS_DX,
}]);

/**
 * Wrap `Weapon.fire` of every weapon of the named cast members and subscribe to
 * the WeaponFire and ObjectSpawn events. Page-side only.
 */
const installRecorder = (page, keys, fireType, spawnType) => page.evaluate(([actors, fire, spawn]) => {
    const game = window.__ra2debug.game;
    const cast = window.__e2eCast;
    const rec = window.__swRec = { shots: [], events: [], spawns: [], planes: 0 };
    const who = (object) => actors.find((key) => cast[key] && cast[key] === object) ?? null;
    for (const key of actors) {
        const unit = cast[key];
        for (const slot of ['primaryWeapon', 'secondaryWeapon']) {
            const weapon = unit[slot];
            if (!weapon) continue;
            const original = weapon.fire.bind(weapon);
            weapon.fire = (target, g, multiplier = 1) => {
                rec.shots.push({
                    tick: game.currentTick, who: key, slot: slot === 'primaryWeapon' ? 'Primary' : 'Secondary',
                    weapon: weapon.rules.name, at: target?.obj?.id ?? null,
                    cell: target?.obj ? null : `${target?.tile?.rx},${target?.tile?.ry}`,
                });
                return original(target, g, multiplier);
            };
        }
    }
    game.events.subscribe(fire, (event) => {
        const key = who(event.gameObject);
        if (key) rec.events.push({ tick: game.currentTick, who: key, weapon: event.weapon?.rules?.name ?? null });
    });
    game.events.subscribe(spawn, (event) => {
        const object = event.gameObject;
        if (object?.name === 'BPLN') {
            rec.planes++;
            return;
        }
        const key = who(object?.fromObject);
        if (key) rec.spawns.push({ tick: game.currentTick, who: key, projectile: object.name });
    });
    return actors;
}, [keys, fireType, spawnType]);

const readRecorder = (page) => page.evaluate(() => {
    const rec = window.__swRec;
    return {
        tick: window.__ra2debug.game.currentTick,
        shots: rec.shots.slice(), events: rec.events.slice(), spawns: rec.spawns.slice(), planes: rec.planes,
    };
});

/** Poll until at least `count` shots of `who` are logged, or fail with the timeout in the data. */
async function waitShots(page, who, count, timeoutMs = PHASE_TIMEOUT_MS) {
    const started = Date.now();
    for (;;) {
        const rec = await readRecorder(page);
        if (rec.shots.filter((shot) => shot.who === who).length >= count) return rec;
        if (Date.now() - started > timeoutMs) return rec;
        await page.waitForTimeout(POLL_MS);
    }
}

/** Allow or forbid a cast member's attacking; a stopped one also drops its tasks. */
const setAttack = (page, key, enabled) => page.evaluate(([name, on]) => {
    const unit = window.__e2eCast[name];
    if (!on) unit.unitOrderTrait.cancelAllTasks();
    unit.attackTrait.setDisabled(!on);
    return !unit.attackTrait.isDisabled();
}, [key, enabled]);

/** What the chooser answers for `who` against a cast member or a cell, before any order. */
const previewWeapon = (page, who, targetKey, cell, force) => page.evaluate(([name, key, tile, forced]) => {
    const game = window.__ra2debug.game;
    const cast = window.__e2eCast;
    const unit = cast[name];
    const victim = key ? cast[key] : null;
    const target = victim
        ? game.createTarget(victim, victim.tile)
        : game.createTarget(undefined, game.map.tiles.getByMapCoords(tile.rx, tile.ry));
    const weapon = unit.attackTrait.selectWeaponVersus(unit, target, game, forced);
    return weapon
        ? { name: weapon.rules.name, slot: weapon === unit.primaryWeapon ? 'Primary' : 'Secondary' }
        : null;
}, [who, targetKey, cell, force]);

/** Extend only CloakDelay so a surfaced Boomer can still fire. */
export async function keepSurfaced(page, keys) {
    await page.evaluate(names => {
        const { game } = window.__e2eCast;
        for (const key of names) {
            const cloak = window.__e2eCast[key].cloakableTrait;
            cloak.cloakDelayMinutes = 60;
            cloak.restartCloakDelay(game.currentTick);
            cloak.uncloak(game, false);
        }
    }, keys);
    await page.waitForFunction(names => names.every(key =>
        window.__e2eCast[key].cloakableTrait.getCloakState() === 0), keys, { timeout: 5000 });
    return page.evaluate(names => names.map(key => ({
        key, surfaced: window.__e2eCast[key].cloakableTrait.getCloakState() === 0,
    })), keys);
}

/**
 * Spawn the enemy Slave Miner as a building, with its own gun switched off in
 * the same evaluate so it cannot shoot Boris before the order, and register it
 * in the cast. Buildings take `createObject` + `changeObjectOwner` (spawnOnTile).
 */
const spawnMiner = (page, tile) => page.evaluate(([name, rx, ry]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const me = debug.localPlayer;
    const enemy = game.playerList.getCombatants().find((candidate) =>
        candidate !== me && !candidate.isObserver && !game.alliances.areAllied(candidate, me));
    if (!enemy) return { error: 'no enemy house in this skirmish' };
    const building = game.createObject(2 /* ObjectType.Building */, name);
    game.changeObjectOwner(building, enemy);
    try {
        game.spawnObject(building, game.map.tiles.getByMapCoords(rx, ry));
    } catch (error) {
        building.owner.removeOwnedObject(building);
        building.dispose();
        return { error: `could not spawn ${name}: ${error}` };
    }
    // `Building.update` switches the gun of a finished, powered building back on every tick, and this one kills Boris.
    building.attackTrait.setDisabled(true);
    building.attackTrait.setDisabled = () => {};
    // A deployed miner with no ore in its short scan packs up and drives off (retail 0x6AFD60 case 5). This one is a target.
    building.slaveMinerTrait.tickDeployed = () => {};
    window.__e2eCast.miner = building;
    return { id: building.id, name: building.name, house: enemy.name };
}, [SLAVE_MINER, tile.rx, tile.ry]);

/**
 * Stage the named scenes (`{ squid, boris, boomer }`, booleans), frame them and
 * mark the action. Local actors are made inert BEFORE any enemy exists, so none
 * of them can open fire before its own phase.
 */
export async function stageScenes(page, scenes, { expect, table, section, log, config, gameSpeedState, title }) {
    const speed = await gameSpeedState(page);
    section('the speed the harness set');
    const ticksPerSecond = await page.evaluate(() => window.__ra2debug.game.speed.value * 15);
    expect(speed.speed === 4 && config.gameSpeed === 6 && ticksPerSecond === TICKS_PER_SECOND,
        'the game runs at speed 6 (60 ticks/s -> multiplier 4)', { speed, ticksPerSecond });

    section('the stage');
    const found = await findStage(page, scenes);
    log(`  stage ${JSON.stringify(found)}`);
    expect(!found.error, `map "${found.map}" has room for the scene`, found);
    if (found.error) return null;

    const local = {};
    if (scenes.squid) local.squid = [SQUID, ObjectType.Vehicle, found.squid.rx, found.squid.ry, 'local'];
    if (scenes.boomer) local.boomer = [BOOMER, ObjectType.Vehicle, found.boomer.rx, found.boomer.ry, 'local'];
    if (scenes.boris) local.boris = [BORIS, ObjectType.Infantry, found.boris.rx, found.boris.ry, 'local'];
    const localKeys = Object.keys(local);
    const origin = { rx: 0, ry: 0 };
    const cast = { ...await spawnCast(page, local, { anchor: origin }) };
    for (const key of localKeys) await setAttack(page, key, false);
    const props = {};
    if (scenes.squid) props.prop = [BOOMER, ObjectType.Vehicle, found.prop.rx, found.prop.ry, 'enemy'];
    if (Object.keys(props).length) Object.assign(cast, await spawnCast(page, props, { anchor: origin, merge: true, freeze: ['prop'] }));
    if (scenes.boris) {
        const miner = await spawnMiner(page, found.miner);
        if (miner.error) throw new Error(`the Slave Miner: ${miner.error}`);
        cast.miner = [miner.id, miner.name, found.miner.rx, found.miner.ry, miner.house];
    }
    const ships = [...(scenes.squid ? ['prop'] : []), ...(scenes.boomer ? ['boomer'] : [])];
    const surfaced = ships.length ? await keepSurfaced(page, ships) : [];
    table('  cast', Object.entries(cast).map(([key, row]) => ({
        key, id: row[0], name: row[1], at: `${row[2]},${row[3]}`, house: row[4],
    })), ['key', 'id', 'name', 'at', 'house']);
    expect(surfaced.every((row) => row.surfaced), 'every Boomer is surfaced before the action', surfaced);
    if (found.groundCell) log(`  ground cell ${found.groundCell.rx},${found.groundCell.ry} (landType ${found.groundCell.landType})`);

    const extraTiles = [
        ...(found.row ? [found.row.from, found.row.to] : []),
        ...(found.block ? [found.block.from, found.block.to] : []),
        ...(found.groundCell ? [found.groundCell] : []),
    ];
    const revealed = await revealCast(page, null, { extraTiles });
    section('framing');
    expect(revealed.clear, 'every actor and every cell the scene uses is out of the shroud (revealCast.clear)', revealed);
    const framed = await frameCast(page, null, { extraTiles });
    log(`  framed ${JSON.stringify({ zoom: framed.zoom, box: framed.box, margin: framed.margin })}`);
    expect(framed.visible, 'every actor and every cell the scene uses is inside the viewport (frameCast.visible)', framed);

    await installRecorder(page, localKeys, EventType.WeaponFire, EventType.ObjectSpawn);
    await markAction(page, { caption: `${title}\nstaging the scene` });
    if (scenes.boris) {
        const built = await waitFlag(page, () => window.__e2eCast.miner.buildStatus === 1, 'the Slave Miner built up');
        log(`  ${built}`);
    }
    return { found, framed, cast };
}

async function waitFlag(page, fn, label, timeoutMs = 30_000) {
    const started = Date.now();
    for (;;) {
        if (await page.evaluate(fn)) return `${label} after ${Date.now() - started} ms`;
        if (Date.now() - started > timeoutMs) throw new Error(`${label} did not happen within ${timeoutMs / 1000} s`);
        await page.waitForTimeout(POLL_MS);
    }
}

const shotRows = (rec, who, orderTick) => rec.shots.filter((shot) => shot.who === who)
    .map((shot) => ({ ...shot, since: shot.tick - orderTick, secs: seconds(shot.tick - orderTick) }));
const SHOT_COLUMNS = ['tick', 'since', 'secs', 'slot', 'weapon', 'at', 'cell'];
const count = (list, name) => list.filter((entry) => entry.weapon === name).length;

/** AC-28: a stock Giant Squid attacks a stock Boomer on water and fires SquidPunch. */
export async function squidPhase(page, { expect, table, section, log, cast, label }) {
    section('AC-28 - the squid punches the Boomer');
    await caption(page, `${label} AC-28\nGiant Squid vs Boomer on water: SquidPunch expected, not SquidGrab`);
    const preview = await previewWeapon(page, 'squid', 'prop', null, false);
    log(`  chooser before the order: ${JSON.stringify(preview)}`);
    await setAttack(page, 'squid', true);
    const orderTick = (await readRecorder(page)).tick;
    await orderUnits(page, [cast.squid[0]], OrderType.Attack, cast.prop[0]);
    const rec = await waitShots(page, 'squid', 3);
    await setAttack(page, 'squid', false);
    const rows = shotRows(rec, 'squid', orderTick);
    table('  the squid\'s shots (since = ticks after the order)', rows, SHOT_COLUMNS);
    const punches = count(rows, 'SquidPunch');
    const grabs = count(rows, 'SquidGrab');
    const punchEvents = count(rec.events.filter((event) => event.who === 'squid'), 'SquidPunch');
    log(`  squid: ${punches} SquidPunch shot(s), ${grabs} SquidGrab shot(s), ${punchEvents} SquidPunch WeaponFire event(s); `
        + `first shot ${rows[0] ? `${rows[0].since} ticks (${rows[0].secs}) after the order` : 'none'}`);
    expect(preview?.name === 'SquidPunch', 'AC-28: the chooser answers SquidPunch against the Boomer on water', preview);
    expect(punches >= 2 && punchEvents >= 1,
        `AC-28: the squid fires SquidPunch (measured ${punches} shots, ${punchEvents} fire events)`, { rows });
    expect(grabs === 0, `AC-28: the squid never fires SquidGrab (measured ${grabs})`, { rows });
    return { punches, grabs };
}

/** AC-29: Boris is ordered to attack a hostile Slave Miner and fires AKM, no Flare, no airstrike. */
export async function borisPhase(page, { expect, table, section, log, cast, label }) {
    section('AC-29 - Boris shoots the Slave Miner');
    await caption(page, `${label} AC-29\nBoris attacks a hostile deployed Slave Miner: AKM expected, no Flare, no airstrike`);
    const preview = await previewWeapon(page, 'boris', 'miner', null, false);
    log(`  chooser before the order: ${JSON.stringify(preview)}`);
    await setAttack(page, 'boris', true);
    const before = await readRecorder(page);
    const orderTick = before.tick;
    await orderUnits(page, [cast.boris[0]], OrderType.Attack, cast.miner[0]);
    const rec = await waitShots(page, 'boris', 3);
    const state = await page.evaluate(() => {
        const boris = window.__e2eCast.boris;
        const miner = window.__e2eCast.miner;
        return {
            onMission: !!boris.airstrikeTrait?.isOnMission?.(),
            minerHp: miner.healthTrait.getHitPoints(), minerMax: miner.healthTrait.maxHitPoints ?? null,
        };
    });
    await setAttack(page, 'boris', false);
    const rows = shotRows(rec, 'boris', orderTick);
    table('  Boris\' shots (since = ticks after the order)', rows, SHOT_COLUMNS);
    const akm = count(rows, 'AKM');
    const flares = count(rows, 'Flare');
    const akmEvents = count(rec.events.filter((event) => event.who === 'boris'), 'AKM');
    log(`  Boris: ${akm} AKM shot(s), ${flares} Flare shot(s), ${akmEvents} AKM WeaponFire event(s), ${rec.planes} BPLN spawned, `
        + `airstrike on mission ${state.onMission}, Slave Miner hp ${state.minerHp}; `
        + `first shot ${rows[0] ? `${rows[0].since} ticks (${rows[0].secs}) after the order` : 'none'}`);
    expect(preview?.name === 'AKM', 'AC-29: the chooser answers AKM against the Slave Miner', preview);
    expect(akm >= 2 && akmEvents >= 1, `AC-29: Boris fires AKM (measured ${akm} shots, ${akmEvents} fire events)`, { rows });
    expect(flares === 0, `AC-29: Boris fires no Flare (measured ${flares})`, { rows });
    expect(rec.planes === 0 && !state.onMission, `AC-29: no airstrike (measured ${rec.planes} MiGs, on mission ${state.onMission})`, { rec: rec.planes, state });
    return { akm, flares };
}

/** AC-30: a Boomer is force-fired at a land cell and launches a cruise missile. */
export async function boomerPhase(page, { expect, table, section, log, found, cast, label }) {
    section('AC-30 - the Boomer launches a cruise missile at the ground');
    const cell = found.groundCell;
    await caption(page, `${label} AC-30\nBoomer force-fired at land cell ${cell.rx},${cell.ry}: CruiseLauncher expected`);
    const preview = await previewWeapon(page, 'boomer', null, cell, true);
    log(`  chooser before the order: ${JSON.stringify(preview)}`);
    await setAttack(page, 'boomer', true);
    const orderTick = (await readRecorder(page)).tick;
    await orderUnitsAtTile(page, [cast.boomer[0]], OrderType.ForceAttack, cell);
    const rec = await waitShots(page, 'boomer', 2);
    await setAttack(page, 'boomer', false);
    const rows = shotRows(rec, 'boomer', orderTick);
    table('  the Boomer\'s shots (since = ticks after the order)', rows, SHOT_COLUMNS);
    const missiles = rows.filter((row) => row.weapon === 'CruiseLauncher');
    const torpedoes = count(rows, 'BoomerTorpedo');
    const launched = count(rec.events.filter((event) => event.who === 'boomer'), 'CruiseLauncher');
    const projectiles = [...new Set(rec.spawns.filter((spawn) => spawn.who === 'boomer').map((spawn) => spawn.projectile))];
    log(`  Boomer: ${missiles.length} CruiseLauncher shot(s) at cell ${missiles[0]?.cell ?? '-'}, ${torpedoes} BoomerTorpedo shot(s), `
        + `${launched} CruiseLauncher WeaponFire event(s), projectile object(s) spawned: ${JSON.stringify(projectiles)}; `
        + `first shot ${rows[0] ? `${rows[0].since} ticks (${rows[0].secs}) after the order` : 'none'}`);
    expect(preview?.name === 'CruiseLauncher', 'AC-30: the chooser answers CruiseLauncher for a forced shot at a land cell', preview);
    expect(missiles.length >= 1 && launched >= 1,
        `AC-30: the Boomer launches CruiseLauncher (measured ${missiles.length} shots, ${launched} fire events)`, { rows });
    expect(missiles.every((shot) => shot.cell === `${cell.rx},${cell.ry}`),
        'AC-30: every cruise missile is aimed at the ordered land cell', { rows, cell });
    expect(torpedoes === 0, `AC-30: the Boomer fires no torpedo at the ground (measured ${torpedoes})`, { rows });
    return { launched: missiles.length };
}

export async function finish(page, text) {
    await caption(page, text);
    await page.waitForTimeout(2000);
}
