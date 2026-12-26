// Chaos Drone deploy gas (task yr-chaos-drone-deploy-gas, yr-port 5.4zh;
// AC-10..AC-14; spec deploy). Grouped: one row, one deploy, one move.
//
// Retail UnitClass::Mission_Unload 0x73D630, the vehicle branch
// (gamemd.exe.asm:1427153-1427196): a vehicle with DeployFire=yes and
// IsSimpleDeployer=no (stock: [CAOS]) does not deploy. Every pass it sets its
// own cell as the target and fires weapon 0, the Primary [ChaosAttack]
// (Warhead=PsychGasCreate, CellSpread=3, Psychedelic=yes), when the weapon is
// ready; the next pass comes Random(0,2) + 14 ticks later. A shot therefore
// comes on the first pass at least ROF ticks after the last one: the gap is
// ROF to ROF + 17: the reload itself draws 0 to 2 ticks (SPEC-DIFF-10), and the
// pass adds up to 15 (the refused pass before it is at most ROF - 1 ticks after
// the shot, the next pass at most 16 later). Deployed is never set, so the
// drone takes a move order and drives off.
//
// The ROF is read from the live weapon, not assumed. The game loads the
// rulesmd.ini of expandmd01.mix (the 1.001 patch), where [ChaosAttack] ROF=45;
// the ra2md.mix copy (the decompile cache's rulesmd.ini) says ROF=30. AC-13 as
// first written (30 to 46 ticks) assumed 30; measured 2026-11-25 the live gaps
// were 48, 60, 46 - inside 45 to 60.
//
// The row, left to right (offsets in tiles from the corridor start, all on one
// row):
//   +3  own CAOS            -- the subject; gets the deploy, then the move
//   +4  own MTNK, frozen    -- own house in the cloud: never berserk (AC-11)
//   +5  enemy MTNK, frozen  -- 2 cells: berserk (AC-10)
//   +6  enemy E1, frozen    -- 3 cells: berserk (AC-10)
//   +9  enemy MTNK, frozen  -- 6 cells: never berserk (AC-12)
// Frozen units neither move nor shoot (the probe's `freeze`), so nobody fires
// at anybody and the drone is the only actor. The move order sends the drone
// to the corridor start, 3 tiles behind it (AC-14).
//
// The scenario wraps the drone's two weapons' fire() to log tick and weapon
// name, each victim's berserkTrait.refresh() to log the tick and duration, the
// drone's setDeployed() and its addOrder(). It changes no game rule.
// Game speed 6 (60 ticks/s), asserted.
import { installProbe } from '../lib/targeting.mjs';
import {
    OrderType, caption, frameCast, markAction, orderUnits, revealCast, selectUnits,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const description =
    'Chaos Drone deploy: ChaosAttack gas on its own cell every ROF to ROF+17 ticks berserks enemies within 3 cells, '
    + 'never its own house or a unit 6 cells off; the drone is never deployed and drives off on a move order';

const CORRIDOR = 10;
const DRONE = 3;
const TICKS_PER_SECOND = 60;
const BERSERK_WITHIN = 60;
/** Pass delay is 14 + Random(0,2): at most 16 ticks between two passes. */
const PASS_MAX = 16;
const SHOTS = 4;

const secs = (ticks) => `${ticks} ticks (${(ticks / TICKS_PER_SECOND).toFixed(2)} s)`;

/** Everything the assertions read, in one call. */
const readState = (page) => page.evaluate(() => {
    const cg = window.__cg;
    const { game, drone } = window.__e2eCast;
    const members = ['ownTank', 'enemyTank', 'enemyGi', 'farTank'];
    const victims = {};
    for (const key of members) {
        const unit = window.__e2eCast[key];
        victims[key] = {
            id: unit.id, name: unit.name, owner: unit.owner.name,
            rx: unit.tile.rx, ry: unit.tile.ry,
            distance: cg.distance(unit),
            berserk: unit.berserkTrait?.isActive() ?? null,
            refreshes: cg.berserk[key].slice(),
        };
    }
    return {
        tick: game.currentTick,
        drone: {
            rx: drone.tile.rx, ry: drone.tile.ry,
            deployed: drone.deployerTrait.isDeployed(),
            tasks: drone.unitOrderTrait.getTasks().map((task) => task.constructor.name),
        },
        shots: cg.shots.slice(),
        orders: cg.orders.slice(),
        deployLog: cg.deployLog.slice(),
        victims,
    };
});

/** Wait in sim ticks until `done(state)` holds or `limit` ticks pass; returns the last state. */
async function waitFor(page, done, limit) {
    const start = (await readState(page)).tick;
    let state;
    do {
        await page.waitForTimeout(100);
        state = await readState(page);
    } while (!done(state) && state.tick - start < limit);
    return state;
}

export async function run({ page, config, expect, section, log }) {
    const speed = await gameSpeedState(page);
    section('the speed the harness set');
    expect(speed.speed === 4 && config.gameSpeed === 6, 'the game runs at speed 6 (60 ticks/s -> multiplier 4)', speed);

    section('the scene');
    const corridor = await installProbe(page, CORRIDOR);
    log(`  corridor from ${corridor.rx},${corridor.ry}, enemy house ${corridor.enemy}`);
    const cast = await page.evaluate(([rx, ry, at]) => {
        const api = window.__aq;
        const game = api.game;
        const drone = api.spawn('CAOS', api.me, rx + at, ry);
        const ownTank = api.spawn('MTNK', api.me, rx + at + 1, ry);
        const enemyTank = api.spawn('MTNK', api.enemy, rx + at + 2, ry);
        const enemyGi = api.spawn('E1', api.enemy, rx + at + 3, ry);
        const farTank = api.spawn('MTNK', api.enemy, rx + at + 6, ry);
        // Frozen in the same evaluate as the spawn, so no tick passes in between.
        for (const unit of [ownTank, enemyTank, enemyGi, farTank]) api.freeze(unit);
        // The hostile bot must not order its props away either.
        for (const unit of [enemyTank, enemyGi, farTank]) unit.unitOrderTrait.addOrder = () => undefined;
        api.cast({ drone, ownTank, enemyTank, enemyGi, farTank });

        const LEPTONS_PER_TILE = 256;
        const cg = {
            shots: [], orders: [], deployLog: [],
            berserk: { ownTank: [], enemyTank: [], enemyGi: [], farTank: [] },
            /** Horizontal distance from the drone, in cells (the gas measures from the shot's cell centre). */
            distance(unit) {
                const a = unit.position.worldPosition;
                const b = drone.position.worldPosition;
                return Math.hypot(a.x - b.x, a.z - b.z) / LEPTONS_PER_TILE;
            },
        };
        window.__cg = cg;
        for (const weapon of [drone.primaryWeapon, drone.secondaryWeapon].filter(Boolean)) {
            const fire = weapon.fire.bind(weapon);
            weapon.fire = (target, engine, multiplier) => {
                cg.shots.push({ tick: game.currentTick, weapon: weapon.name, rx: target.tile?.rx, ry: target.tile?.ry,
                    droneRx: drone.tile.rx, droneRy: drone.tile.ry });
                return fire(target, engine, multiplier);
            };
        }
        for (const key of Object.keys(cg.berserk)) {
            const trait = window.__e2eCast[key].berserkTrait;
            if (!trait) continue;
            const refresh = trait.refresh.bind(trait);
            trait.refresh = (duration, engine) => {
                cg.berserk[key].push({ tick: game.currentTick, duration });
                return refresh(duration, engine);
            };
        }
        const deployer = drone.deployerTrait;
        const setDeployed = deployer.setDeployed.bind(deployer);
        deployer.setDeployed = (deployed) => {
            cg.deployLog.push({ tick: game.currentTick, deployed });
            return setDeployed(deployed);
        };
        const orders = drone.unitOrderTrait;
        const addOrder = orders.addOrder.bind(orders);
        orders.addOrder = (order, queued) => {
            cg.orders.push({ tick: game.currentTick, type: order.orderType });
            return addOrder(order, queued);
        };
        const row = (unit) => [unit.id, unit.name, unit.tile.rx, unit.tile.ry, unit.owner.name];
        return {
            drone: row(drone), ownTank: row(ownTank), enemyTank: row(enemyTank),
            enemyGi: row(enemyGi), farTank: row(farTank),
            weapons: [drone.primaryWeapon?.name, drone.secondaryWeapon?.name],
            rof: drone.primaryWeapon?.rof,
            iniRof: drone.primaryWeapon?.rules.rof,
        };
    }, [corridor.rx, corridor.ry, DRONE]);
    log(`  cast ${JSON.stringify(cast)}`);
    expect(cast.weapons[0] === 'ChaosAttack', 'the drone\'s Primary is ChaosAttack', cast.weapons);
    expect(Number.isInteger(cast.rof) && cast.rof > 0, 'the drone\'s Primary has a positive ROF', cast);
    const ROF_DRAW_MAX = 2;
    const GAP_MIN = cast.rof;
    const GAP_MAX = cast.rof + ROF_DRAW_MAX + PASS_MAX - 1;
    log(`  live [ChaosAttack] ROF ${cast.iniRof}, effective ${cast.rof}: shot gaps must be ${GAP_MIN} to ${GAP_MAX} ticks`);

    const destination = { rx: corridor.rx, ry: corridor.ry };
    const extraTiles = [destination, { rx: corridor.rx, ry: corridor.ry - 2 }, { rx: corridor.rx + CORRIDOR, ry: corridor.ry + 2 }];
    const revealed = await revealCast(page, null, { extraTiles });
    let framed;
    for (const padding of [0.85, 0.7, 0.55, 0.45]) {
        framed = await frameCast(page, null, { extraTiles, padding });
        if (framed.visible) break;
    }
    expect(revealed.clear, 'every cast member and the move destination are out of the shroud', revealed);
    expect(framed.visible, 'every cast member and the move destination are on screen', framed);

    const before = await readState(page);
    log(`  distances from the drone in cells: ${Object.entries(before.victims).map(([k, v]) => `${k} ${v.distance.toFixed(3)}`).join(', ')}`);
    expect(before.shots.length === 0 && !before.drone.deployed && before.drone.tasks.length === 0,
        'before the order the drone is idle, undeployed and has fired nothing', before.drone);

    await selectUnits(page, [cast.drone[0]]);
    await markAction(page, { caption: 'Chaos Drone deploy: gas on its own cell berserks enemies within 3 cells - AC-10' });

    section('AC-10: the deploy order gasses the enemies within 3 cells');
    await orderUnits(page, [cast.drone[0]], OrderType.DeploySelected);
    let state = await waitFor(page, (s) => s.orders.length >= 1 && s.tick - s.orders[0].tick >= BERSERK_WITHIN, 600);
    const orderTick = state.orders[0]?.tick;
    log(`  deploy order (${state.orders[0]?.type}) reached the drone at tick ${orderTick}; tasks ${JSON.stringify(state.drone.tasks)}`);
    expect(state.drone.tasks.includes('UnloadFireTask'), 'the deploy order runs UnloadFireTask', state.drone);
    for (const key of ['enemyTank', 'enemyGi']) {
        const victim = state.victims[key];
        const first = victim.refreshes[0];
        const delay = first ? first.tick - orderTick : null;
        log(`  ${key} (${victim.name}, ${victim.distance.toFixed(3)} cells): first berserk at tick ${first?.tick ?? '-'}`
            + (first ? `, ${secs(delay)} after the order, duration ${first.duration}` : ''));
        expect(!!first && delay <= BERSERK_WITHIN && victim.berserk,
            `the enemy ${victim.name} ${victim.distance.toFixed(2)} cells off goes berserk within ${BERSERK_WITHIN} ticks`, victim);
    }

    await caption(page, `ChaosAttack every ${GAP_MIN}-${GAP_MAX} ticks (ROF ${cast.rof}); own tank and the tank 6 cells off stay sane - AC-13 AC-11 AC-12`);
    section('AC-13: the shot cadence; AC-11, AC-12: the own unit and the unit 6 cells off');
    state = await waitFor(page, (s) => s.shots.length >= SHOTS, 400);
    const shots = state.shots;
    const gaps = shots.slice(1).map((shot, i) => shot.tick - shots[i].tick);
    log(`  shots: ${shots.map((s) => `${s.tick} ${s.weapon} @${s.rx},${s.ry}`).join('; ')}`);
    log(`  gaps: ${gaps.map(secs).join(', ')}`);
    expect(shots.length >= SHOTS, `at least ${SHOTS} shots logged`, shots);
    expect(shots.every((s) => s.weapon === 'ChaosAttack'), 'every shot is the Primary ChaosAttack, never VirtualScanner', shots);
    expect(shots.every((s) => s.rx === s.droneRx && s.ry === s.droneRy), 'every shot aims at the drone\'s own cell', shots);
    expect(gaps.every((gap) => gap >= GAP_MIN && gap <= GAP_MAX), `every gap is ${GAP_MIN} to ${GAP_MAX} ticks`, gaps);
    expect(!state.drone.deployed && state.deployLog.length === 0, 'the drone is never deployed while it gasses', state.deployLog);

    for (const key of ['ownTank', 'farTank']) {
        const victim = state.victims[key];
        log(`  ${key} (${victim.name}, ${victim.owner}, ${victim.distance.toFixed(3)} cells): ${victim.refreshes.length} berserk hits, active ${victim.berserk}`);
    }
    expect(state.victims.ownTank.refreshes.length === 0 && !state.victims.ownTank.berserk,
        'AC-11 the own-house tank next to the drone is never berserk', state.victims.ownTank);
    expect(state.victims.farTank.refreshes.length === 0 && !state.victims.farTank.berserk,
        'AC-12 the enemy tank 6 cells off is never berserk', state.victims.farTank);

    await caption(page, 'A move order ends the gassing and the drone drives off - AC-14');
    section('AC-14: the move order');
    const startTile = { rx: state.drone.rx, ry: state.drone.ry };
    const shotsBeforeMove = state.shots.length;
    await orderUnits(page, [cast.drone[0]], OrderType.Move, destination.rx, destination.ry);
    state = await waitFor(page, (s) => s.drone.rx === destination.rx && s.drone.ry === destination.ry && s.drone.tasks.length === 0, 600);
    const moveOrder = state.orders.find((o) => o.type === OrderType.Move);
    const displacement = Math.max(Math.abs(state.drone.rx - startTile.rx), Math.abs(state.drone.ry - startTile.ry));
    log(`  move order at tick ${moveOrder?.tick}; drone from ${startTile.rx},${startTile.ry} to ${state.drone.rx},${state.drone.ry} `
        + `(${displacement} cells) by tick ${state.tick}, ${secs(state.tick - (moveOrder?.tick ?? state.tick))} after the order`);
    log(`  shots after the move order: ${state.shots.length - shotsBeforeMove}`);
    expect(!!moveOrder, 'the move order reached the drone', state.orders);
    expect(displacement > 0, 'the drone left its tile', { startTile, now: state.drone });
    expect(state.drone.rx === destination.rx && state.drone.ry === destination.ry, 'the drone reached the move destination', state.drone);
    expect(!state.drone.tasks.includes('UnloadFireTask'), 'the move order ended UnloadFireTask', state.drone);
    expect(state.deployLog.length === 0, 'the drone was never deployed, start to finish', state.deployLog);
    await caption(page, 'Chaos Drone deploy gas - done');
    await page.waitForTimeout(1000);
}
