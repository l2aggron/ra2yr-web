// An Attack order does not end a Slave Miner's relocation, and a target does
// not keep a deployed miner on an empty patch (AC-14, AC-13).
//
// Retail, AC-14: `EventClass::ProcessEvent` calls `SlaveManagerClass::AllGuard`
// for every mission except Attack (gamemd.exe.asm:347650-347656), and the click
// carries no destination (`ClickedMission(1, target, 0, 0)`,
// gamemd.exe.c:179966-179971). The manager stays in Travelling, and
// `ProcessDeployAction` 0x6AFD60 case 2 tries to deploy as soon as the miner has
// no destination. A miner still rolling is refused, tries again 30 ticks later,
// and after a second refusal scans for the nearest ore and drives there. Either
// way it deploys with no further order, beside the ore nearest to where the
// attack caught it.
//
// Retail, AC-13: case 5 reads no mission (gamemd.exe.c:570274-570324), so a
// deployed miner with a target and no ore in its short scan still packs up.
//
// One scene runs both. The miner is sent at the far patch, caught on the road,
// and told to attack a held enemy tank. It deploys beside the near patch. It is
// then told to attack the same tank, and the near patch is removed under it while
// it fires.
import {
    ObjectType, OrderType, LandType, EventType,
    caption, markAction, frameCast, revealCast, orFail,
} from '../lib/game.mjs';
import {
    ORE_DISTANCE, PATCH_REACH, FRAME_PADDINGS, ringDistance,
    SCENE_MAP, toYuriSkirmish, stageYuriScene, clearOre, findOpenCell,
    readGeneralKeys, installTickHook, readTick, untilTick, orderAtTile,
} from '../lib/slaveMiner.mjs';

export const description =
    'An Attack order leaves a relocating Slave Miner travelling, and a deployed miner '
    + 'with a target still gets up when its ore is gone';

export const boot = 'menu';
export const map = SCENE_MAP;

/** Budgets in simulation ticks (speed 6 runs 60 of them a second). */
const CATCH_TICKS = 1200;
const ATTACK_DEPLOY_TICKS = 900;
const READY_TICKS = 600;
const FIRING_TICKS = 60;
const REDEPLOY_TICKS = 2400;
/** Rings the miner covers toward the far patch before the Attack order. */
const CATCH_RINGS = 2;
/** The manager's ten-frame gate, plus the page round trip of the removal. */
const DECISION_TICKS = 14;

/** A held, disarmed enemy tank that the tick hook keeps alive. */
const spawnEnemy = (page, cell, vehicleType) => page.evaluate(([rx, ry, type]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const houses = game.playerList.getCombatants()
        .filter((player) => player !== debug.localPlayer && player.isAi && !player.defeated
            && !game.alliances.areAllied(player, debug.localPlayer))
        .map((player) => ({ player, assets: player.getOwnedObjects(true).length }))
        .sort((a, b) => b.assets - a.assets);
    if (!houses.length || !houses[0].assets) return { error: 'no hostile AI house with assets' };
    const unit = game.createUnitForPlayer(game.rules.getObject('HTNK', type), houses[0].player);
    try {
        game.spawnObject(unit, game.map.tiles.getByMapCoords(rx, ry));
    } catch (error) {
        houses[0].player.removeOwnedObject(unit);
        unit.dispose();
        return { error: `could not spawn the enemy: ${error}` };
    }
    unit.moveTrait.setDisabled(true);
    unit.attackTrait?.setDisabled(true);
    window.__e2eCast.enemy = unit;
    return { id: unit.id, house: houses[0].player.name };
}, [cell.rx, cell.ry, vehicleType]);

const holdMiner = (page, id, disabled) => page.evaluate(([unitId, off]) => {
    window.__ra2debug.game.getObjectById(unitId).moveTrait.setDisabled(off);
}, [id, disabled]);

/**
 * Per tick: every change of the miner's object or task queue. Keeps the enemy
 * alive. Every hit the enemy takes is logged with its tick and the id of the
 * object that fired it, so "it fires" is read from damage, not from a task name.
 */
const traceMiner = (page, minerId, enemyId) => page.evaluate(([id, targetId, damageType]) => {
    const game = window.__ra2debug.game;
    const enemy = game.getObjectById(targetId);
    const fullHealth = enemy.healthTrait.health;
    const rows = [];
    window.__e2eTrace = rows;
    const hits = [];
    window.__e2eHits = hits;
    game.events.subscribe(damageType, (event) => {
        if (event.target !== enemy) return;
        hits.push({ tick: game.currentTick, from: event.attacker?.obj?.id ?? null, hp: event.damageHitPoints });
    });
    let object = game.getObjectById(id);
    let key = null;
    window.__e2eTickHooks.push((tick) => {
        if (enemy.isSpawned) enemy.healthTrait.health = fullHealth;
        while (object.replacedBy) object = object.replacedBy;
        if (!object.isSpawned) return;
        const queue = object.unitOrderTrait.getTasks()
            .map((task) => task.constructor?.name ?? '?').join(' ') || '-';
        const rowKey = `${object.id}|${queue}|${object.buildStatus}`;
        if (rowKey === key) return;
        key = rowKey;
        rows.push({
            tick, id: object.id, name: object.name, deployed: !object.isVehicle?.(),
            ready: !object.isVehicle?.() && object.buildStatus === 1,
            queue, rx: object.tile.rx, ry: object.tile.ry,
            onOre: object.tile.landType === window.__e2eScene.tiberium,
        });
    });
}, [minerId, enemyId, EventType.InflictDamage]);

const readTrace = (page) => page.evaluate(() => window.__e2eTrace);
const readHits = (page) => page.evaluate(() => window.__e2eHits);

const attackObject = (page, unitId, targetId) => page.evaluate(([id, target, order]) => {
    window.__ra2debug.actionsApi.orderUnits([id], order, target);
    return window.__ra2debug.game.currentTick;
}, [unitId, targetId, OrderType.Attack]);

export async function run({ page, config, expect, table, section, log }) {
    await toYuriSkirmish(page, log, { map: config.map ?? map });

    section('staging: a miner beside the near patch, a held enemy tank in weapon range');
    const general = await readGeneralKeys(page);
    const { scene, staged, oreB } = await stageYuriScene(page, {
        expect, log, minerAt: [ORE_DISTANCE + 2, 5],
    });
    const minerId = staged.report.miner[0];
    await holdMiner(page, minerId, true);
    const at = (along, across) => ({
        rx: scene.home.rx + scene.axis.x * along + scene.perp.x * across,
        ry: scene.home.ry + scene.axis.y * along + scene.perp.y * across,
    });
    const enemyCell = orFail(await findOpenCell(page, [
        at(ORE_DISTANCE, 8), at(ORE_DISTANCE + 1, 8), at(ORE_DISTANCE - 1, 8),
        at(ORE_DISTANCE, 9), at(ORE_DISTANCE + 2, 8),
    ], [LandType.Clear, LandType.Road, LandType.Rough]), 'find a cell for the enemy tank');
    const enemy = orFail(await spawnEnemy(page, enemyCell, ObjectType.Vehicle), 'spawn the enemy tank');
    log(`  miner #${minerId}; enemy #${enemy.id} (${enemy.house}) at ${enemyCell.rx},${enemyCell.ry}`);

    section('framing');
    const patchCells = oreB.map((ore) => ({ rx: ore.rx, ry: ore.ry }));
    const revealed = await revealCast(page, null, { extraTiles: patchCells });
    let framed = null;
    for (const padding of FRAME_PADDINGS) {
        framed = await frameCast(page, null, { padding, extraTiles: patchCells });
        framed.padding = padding;
        log(`  framed at padding ${padding}: ${JSON.stringify(framed)}`);
        if (framed.visible) break;
    }
    expect(revealed.clear, 'the cast and the far patch are out of the shroud', revealed);
    expect(framed.visible, 'and all of them are on screen', framed);
    await markAction(page, {
        caption: 'AC-14: a Slave Miner relocating to the far patch\nis about to get an Attack order',
    });

    await installTickHook(page);
    await traceMiner(page, minerId, enemy.id);
    await holdMiner(page, minerId, false);
    const startCell = { rx: staged.report.miner[2], ry: staged.report.miner[3] };
    await orderAtTile(page, [minerId], OrderType.Gather, scene.cellsB[0]);

    const caught = await untilTick(page, CATCH_TICKS, {
        pollMs: 50,
        each: async () => {
            const last = (await readTrace(page)).at(-1);
            const now = await page.evaluate((id) => {
                let unit = window.__ra2debug.game.getObjectById(id);
                while (unit?.replacedBy) unit = unit.replacedBy;
                return unit ? { rx: unit.tile.rx, ry: unit.tile.ry } : null;
            }, minerId);
            return !!last && /MoveTask.*DeployIntoTask/.test(last.queue) && !!now
                && ringDistance(now, startCell) >= CATCH_RINGS;
        },
    });
    section('the miner was on the road to the far patch');
    expect(caught.stopped, `caught driving, ${CATCH_RINGS} rings from its start`, caught);

    await caption(page, 'AC-14: Attack order mid-drive\nthe relocation goes on: it deploys with no further order');
    const attackedOn = await attackObject(page, minerId, enemy.id);
    log(`  Attack order sent on tick ${attackedOn}`);
    const landed = await untilTick(page, ATTACK_DEPLOY_TICKS, {
        pollMs: 100,
        each: async () => (await readTrace(page)).some((row) => row.deployed),
    });
    let rows = await readTrace(page);
    table('  every change of the miner up to the deploy', rows, ['tick', 'name', 'queue', 'rx', 'ry']);

    section('it deployed with no further order (AC-14)');
    const firstBuilding = rows.find((row) => row.deployed) ?? null;
    expect(landed.stopped && firstBuilding !== null,
        `it deployed within ${ATTACK_DEPLOY_TICKS} ticks of the Attack order`, { landed, last: rows.at(-1) });
    if (firstBuilding) {
        log(`  deployed on tick ${firstBuilding.tick}, ${firstBuilding.tick - attackedOn} ticks after the order`);
        expect(ringDistance(firstBuilding, scene.centreB) > PATCH_REACH,
            'short of the far patch it was driving to',
            { at: firstBuilding, patchB: scene.centreB, reach: PATCH_REACH });
        expect(ringDistance(firstBuilding, scene.centreA) <= PATCH_REACH,
            'beside the near patch, the ore closest to where the attack caught it',
            { at: firstBuilding, patchA: scene.centreA, reach: PATCH_REACH });
    }
    // The second half needs the deployed miner this half did not produce.
    if (!firstBuilding) return;

    const ready = await untilTick(page, READY_TICKS, {
        each: async () => (await readTrace(page)).some((row) => row.ready),
    });
    expect(ready.stopped, 'the deployed miner finished its build-up', ready);
    const buildingId = (await readTrace(page)).find((row) => row.deployed)?.id;

    await caption(page, 'AC-13: the deployed miner fires at the tank\nits near patch is still there, so it stays');
    const fireOrderedOn = await attackObject(page, buildingId, enemy.id);
    const minerHits = async () => (await readHits(page))
        .filter((hit) => hit.from === buildingId && hit.tick >= fireOrderedOn);
    const firing = await untilTick(page, READY_TICKS, {
        each: async () => (await minerHits()).length > 0,
    });
    const firstHit = (await minerHits())[0] ?? null;
    expect(firing.stopped && firstHit !== null, 'the deployed miner hit the tank', { firing, firstHit });
    if (firstHit) log(`  first hit on tick ${firstHit.tick}, ${firstHit.tick - fireOrderedOn} ticks after the order, ${firstHit.hp} hp`);
    const firingFrom = await readTick(page);
    await untilTick(page, FIRING_TICKS, { pollMs: 100 });
    const firingTo = await readTick(page);
    rows = await readTrace(page);
    const lateHits = (await minerHits()).filter((hit) => hit.tick > firingFrom);
    section('with ore in its short scan it keeps firing (AC-13)');
    expect(rows.at(-1).deployed, `it was still deployed ${FIRING_TICKS} ticks later`, { last: rows.at(-1) });
    expect(lateHits.length > 0, `and still hitting the tank between ticks ${firingFrom} and ${firingTo}`,
        { hits: lateHits.length, last: lateHits.at(-1) ?? null });

    await caption(page, 'AC-13: the near patch is gone, the target is not\nretail packs up anyway');
    const removedOn = await readTick(page);
    await clearOre(page, {
        centre: scene.home,
        radius: general.longScan + ORE_DISTANCE,
        keep: oreB,
        tiberium: LandType.Tiberium,
    });
    log(`  the near patch was removed on tick ${removedOn}`);
    const moved = await untilTick(page, REDEPLOY_TICKS, {
        each: async () => {
            const trace = await readTrace(page);
            return trace.some((row) => row.deployed && row.ready && row.id !== buildingId);
        },
    });
    rows = await readTrace(page);
    table('  every change of the miner after the first deploy',
        rows.filter((row) => row.tick >= firstBuilding?.tick), ['tick', 'name', 'queue', 'rx', 'ry', 'onOre']);

    section('it packed up while firing and went to the far patch (AC-13)');
    const packIndex = rows.findIndex((row) => row.tick >= removedOn && /UndeployIntoTask/.test(row.queue));
    const pack = packIndex >= 0 ? rows[packIndex] : null;
    expect(pack !== null, 'it queued an undeploy with no order given', { last: rows.at(-1) });
    if (pack) {
        log(`  undeploy queued on tick ${pack.tick}, ${pack.tick - removedOn} ticks after the ore went`);
        expect(pack.tick - removedOn <= DECISION_TICKS,
            `within the manager's ten-tick gate (${DECISION_TICKS} ticks)`,
            { packedOn: pack.tick, removedOn, limit: DECISION_TICKS });
        expect(/AttackTask/.test(rows[packIndex - 1]?.queue ?? ''),
            'and the task it gave up was the attack', { before: rows[packIndex - 1], pack });
    }
    const second = rows.find((row) => row.deployed && row.ready && row.id !== buildingId) ?? null;
    expect(moved.stopped && second !== null, `it redeployed within ${REDEPLOY_TICKS} ticks`, { moved });
    if (second) {
        expect(ringDistance(second, scene.centreB) <= PATCH_REACH, 'beside the far patch',
            { at: second, patchB: scene.centreB, reach: PATCH_REACH });
        expect(!second.onOre, 'and never on an ore cell', { onOre: second.onOre });
    }

    await caption(page, 'Done (AC-14, AC-13): the attack did not end the relocation\nand a target did not hold the miner on an empty patch');
    await page.waitForTimeout(2000);
}
