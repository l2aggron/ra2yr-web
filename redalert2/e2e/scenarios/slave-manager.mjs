import { caption, frameCast, revealCast, selectUnits, OrderType, LandType, ObjectType } from '../lib/game.mjs';
import {
    SCENE_MAP, FRAME_PADDINGS, CLEAR_RADIUS, PATCH_REACH, ringDistance,
    toYuriSkirmish, stageYuriScene, orderAtTile, installTickHook, untilTick,
    clearOre, plantOre, findOpenCell, readMiner, readSlaves,
} from '../lib/slaveMiner.mjs';

export const description = 'A Slave Miner takes its crew across the base and loses it to an enemy on the next drive';
export const boot = 'menu';
export const map = SCENE_MAP;

export async function run({ page, config, expect, log, table, section }) {
    await toYuriSkirmish(page, log, { map: config.map ?? map });
    expect(Number(config.gameSpeed) === 6, 'speed 6');
    const { scene, staged, oreB } = await stageYuriScene(page, { expect, log });
    const revealed = await revealCast(page, null, { extraTiles: [scene.centreA, scene.centreB] });
    expect(revealed.clear, 'both ore fields and the cast are revealed', revealed);
    let frame;
    for (const padding of FRAME_PADDINGS) {
        frame = await frameCast(page, null, { padding });
        if (frame.visible) break;
    }
    expect(frame.fits, 'the drive fits in the viewport', frame);
    const wait = async (label, each) => {
        const result = await untilTick(page, 2400, { pollMs: 40, each });
        const row = await readMiner(page);
        log(label + ' tick ' + row.tick);
        expect(result.stopped, label, row);
        if (!result.stopped) throw new Error(label + ' timed out at tick ' + row.tick);
    };
    const order = async (id, type, tile) => {
        await selectUnits(page, [id]);
        await orderAtTile(page, [id], type, tile);
    };

    section('AC-1 and AC-3 to AC-5');
    await caption(page, 'AC-1   Watch the crew dig at the first ore field');
    await order(staged.report.miner[0], OrderType.Gather, scene.cellsA[0]);
    await wait('AC-1 crew on ore', async () => (await readSlaves(page)).some(s => !s.empty));
    await installTickHook(page);
    await page.evaluate(() => {
        let miner = window.__e2eCast.miner;
        const rows = window.__managerRows = [];
        let last;
        window.__e2eTickHooks.push(tick => {
            while (miner.replacedBy) miner = miner.replacedBy;
            if (!miner.isSpawned) return;
            window.__e2eCast.miner = miner;
            const { slaves, aboard } = miner.slaveMinerTrait.debugGetState();
            const crew = slaves.map(id => window.__ra2debug.game.getObjectById(id));
            const row = { tick, form: miner.name, rx: miner.tile.rx, ry: miner.tile.ry,
                aboard, outside: slaves.length, credits: miner.owner.credits,
                linked: crew.every(s => s.slaveOwnerMiner === miner),
                carrying: crew.filter(s => !s.harvesterTrait.isEmpty()).length };
            const key = [row.form, row.aboard, row.outside, row.linked, row.credits, row.carrying].join('/');
            if (key !== last) rows.push(row);
            last = key;
        });
    });
    await caption(page, 'AC-3 / AC-4   Follow the loaded workers to the moving vehicle');
    const first = await readMiner(page);
    await order(first.id, OrderType.Move, scene.centreB);
    await clearOre(page, { centre: scene.home, radius: CLEAR_RADIUS, keep: [], tiberium: LandType.Tiberium });
    await wait('AC-4 whole crew aboard', () => page.evaluate(() => {
        const m = window.__e2eCast.miner;
        return m.isVehicle() && m.slaveMinerTrait.debugGetState().aboard === m.rules.slavesNumber
            && m.unitOrderTrait.isIdle();
    }));
    const parked = await readMiner(page);
    const rows = await page.evaluate(() => window.__managerRows);
    table('boarding ticks', rows, ['tick', 'form', 'rx', 'ry', 'outside', 'aboard', 'carrying', 'credits']);
    expect(rows.every(r => r.linked) && ringDistance(parked, first) > PATCH_REACH,
        'AC-1 the crew stayed linked through the drive', parked);
    expect(rows.some((r, i) => i && r.form === 'SMIN' && r.aboard > rows[i - 1].aboard
        && r.credits > rows[i - 1].credits), 'AC-3 a boarding tick credited the house', rows);

    await caption(page, 'AC-5   The same miner deploys across the base and lets its crew out');
    const cells = oreB.filter(c => ringDistance(c, parked) > 0);
    await plantOre(page, cells, ObjectType.Overlay);
    await order(parked.id, OrderType.Gather, cells[0]);
    await wait('AC-5 crew outside', async () => (await readMiner(page)).deployed
        && (await readSlaves(page)).length === rows.at(-1).aboard);
    const second = await readMiner(page);
    expect(ringDistance(second, scene.centreB) <= PATCH_REACH, 'AC-5 deployed at the other field', second);

    section('AC-8');
    await caption(page, 'AC-8   On the return drive the enemy tank destroys the miner. Watch the workers change colour.');
    const cell = await findOpenCell(page, scene.cellsA, [LandType.Clear, LandType.Road, LandType.Rough]);
    if (!cell || cell.error) throw new Error('No enemy tank position at the cleared field');
    await page.evaluate(([tile, type]) => {
        const { game, localPlayer } = window.__ra2debug;
        const enemy = game.getCombatants().find(p => p !== localPlayer && !p.defeated
            && !game.alliances.areAllied(p, localPlayer));
        if (!enemy) throw new Error('No enemy combatant');
        const tank = game.createUnitForPlayer(game.rules.getObject('HTNK', type), enemy);
        game.spawnObject(tank, game.map.tiles.getByMapCoords(tile.rx, tile.ry));
        tank.moveTrait.setDisabled(true);
        tank.attackTrait.setDisabled(true);
        window.__e2eCast.enemy = tank;
    }, [cell, ObjectType.Vehicle]);
    await revealCast(page);
    await order(second.id, OrderType.Move, first);
    await wait('AC-8 mobile again', async () => !(await readMiner(page)).deployed);
    const kill = await page.evaluate(() => {
        const { game } = window.__ra2debug;
        const { miner, enemy } = window.__e2eCast;
        const crew = miner.slaveMinerTrait.debugGetState().slaves.map(id => game.getObjectById(id));
        game.destroyObject(miner, { obj: enemy, player: enemy.owner });
        return { tick: game.currentTick, killer: enemy.owner.name, outside: crew.length,
            freed: crew.filter(s => s.isSpawned && !s.slaveOwnerMiner && s.owner === enemy.owner).length };
    });
    log('AC-8 destruction ' + JSON.stringify(kill));
    expect(kill.outside > 0 && kill.freed === kill.outside, 'AC-8 all surviving workers joined the killer', kill);
    await caption(page, 'AC-8   The liberated workers belong to the enemy at tick ' + kill.tick);
    await untilTick(page, 120);
}
