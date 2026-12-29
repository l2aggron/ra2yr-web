import { expect, test } from 'bun:test';
import { fixedTeam, realTeam, dir } from './leaveHarness';
import { ResignGameAction } from '@/game/action/ResignGameAction';
import { DropPlayerAction } from '@/game/action/DropPlayerAction';
import { AllianceStatus } from '@/game/Alliances';
import { DeployOrder } from '@/game/order/DeployOrder';
import { encode, restore } from '@/game/snapshot';

for (const Action of [DropPlayerAction, ResignGameAction]) {
    test('AC-1 classic ' + Action.name, () => {
        const { game, lost, first, best, spawn } = fixedTeam('classic');
        const tank = spawn('MTNK', lost);
        const action = new Action(game, first.name);
        action.player = lost;
        action.process();
        expect(tank.isDestroyed).toBe(true);
        expect(first.credits + best.credits).toBe(0);
    });
}

test('AC-3 weakest counts limbo at cost and excludes cash', () => {
    const { first, best, lost, spawn, drop } = fixedTeam('weakest');
    first.credits = 10000;
    spawn('E1', first);
    const tank = spawn('MTNK', best);
    tank.purchaseValue = 1;
    tank.limboData = { container: {} };
    const prize = spawn('E1', lost);
    drop();
    expect(prize.owner.name).toBe(first.name);
    expect([first.credits, best.credits]).toEqual([10051, 50]);
});

test('AC-4 weakest breaks ties in alliance order', () => {
    const { first, lost, spawn, drop } = fixedTeam('weakest');
    const prize = spawn('E1', lost);
    drop();
    expect(prize.owner.name).toBe(first.name);
});

for (const kind of ['yard', 'limbo MCV']) {
    test('AC-5 noBuild excludes a cheap ' + kind, () => {
        const { first, best, lost, spawn, drop } = fixedTeam('noBuild');
        if (kind === 'yard') spawn('GAPOWR', best).rules.constructionYard = true;
        else spawn('MTNK', best).limboData = { container: {} };
        spawn('ORCA', first);
        const prize = spawn('E1', lost);
        drop();
        expect(prize.owner.name).toBe(first.name);
    });
}

test('AC-6 noBuild falls back to weakest', () => {
    const { first, best, lost, spawn, drop } = fixedTeam('noBuild');
    spawn('MTNK', first);
    spawn('MTNK', best);
    spawn('E1', best);
    const prize = spawn('E1', lost);
    drop();
    expect(prize.owner.name).toBe(first.name);
});

for (const rule of ['weakest', 'noBuild'] as const) {
    test('AC-3 AC-5 ' + rule + ' takes the cheaper ally, not the first', () => {
        const { first, best, lost, spawn, drop } = fixedTeam(rule);
        for (let i = 0; i < 3; i++) spawn('E1', first);
        spawn('E1', best);
        const prize = spawn('E1', lost);
        drop();
        expect(prize.owner.name).toBe(best.name);
    });
}

test('AC-6 noBuild falls back to the cheaper ally, not the first', () => {
    const { first, best, lost, spawn, drop } = fixedTeam('noBuild');
    spawn('MTNK', first);
    spawn('E1', first);
    spawn('MTNK', best);
    const prize = spawn('E1', lost);
    drop();
    expect(prize.owner.name).toBe(best.name);
});

test('AC-15 sequential drops pass on the current holdings once', () => {
    const { game, first, best, lost, spawn, drop } = fixedTeam('weakest');
    game.alliances.setAlliance(first, best, AllianceStatus.Formed);
    const prize = spawn('E1', lost);
    drop();
    expect(prize.owner.name).toBe(first.name);
    const next = new DropPlayerAction(game, best.name);
    next.player = first;
    next.process();
    expect([prize.owner.name, best.credits]).toEqual([best.name, 101]);
});

test.skipIf(!dir)('AC-7 noBuild tracks the MCV through the yard swap', async () => {
    const game = await realTeam();
    game.gameOpts.leaveRule = 'noBuild';
    const rich = game.getPlayerByName('Rich');
    const lost = game.getPlayerByName('Lost');
    const spare = rich.getOwnedObjects()[0];
    const start = spare.tile;
    game.changeObjectOwner(spare, lost, lost);
    for (const [dx, dy] of [[3,0],[-5,0],[0,4],[0,-5],[4,4]]) {
        game.getConstructionWorker(rich).placeAt('GAREFN',
            game.map.tiles.getByMapCoords(start.rx + dx, start.ry + dy)!, true);
    }
    const initial = encode(game);
    const builder = game.getPlayerByName('Builder');
    const mcv = builder.getOwnedObjects()[0];
    mcv.unitOrderTrait.addOrder(new DeployOrder(game, false).set(mcv, undefined), false);
    while (mcv.isSpawned && game.currentTick < 200) game.update();
    expect(mcv.isSpawned).toBe(false);
    const swap = game.currentTick;
    expect(swap).toBeGreaterThanOrEqual(2);
    for (let tick = swap - 2; tick <= swap + 2; tick++) {
        restore(game, initial);
        const unit = game.getPlayerByName('Builder').getOwnedObjects()[0];
        unit.unitOrderTrait.addOrder(new DeployOrder(game, false).set(unit, undefined), false);
        while (game.currentTick < tick) game.update();
        const assets = game.getPlayerByName('Builder').getOwnedObjects(true);
        expect(assets.some((o: any) => o.rules.constructionYard)).toBe(tick >= swap);
        expect(assets.some((o: any) => game.rules.general.baseUnit.includes(o.name))).toBe(tick < swap);
        const value = (items: any[]) => items.reduce((sum, o) => sum + o.rules.cost, 0);
        expect(value(assets)).toBeLessThan(value(game.getPlayerByName('Rich').getOwnedObjects(true)));
        const action = new DropPlayerAction(game, 'Builder');
        action.player = game.getPlayerByName('Lost');
        const prize = action.player.getOwnedObjects()[0];
        action.process();
        expect([tick, prize.owner.name]).toEqual([tick, 'Rich']);
    }
}, 60000);
