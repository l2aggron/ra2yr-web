import { expect, test } from 'bun:test';
import { OrderUnitsAction } from '@/game/action/OrderUnitsAction';
import { Techno } from '@/game/gameobject/Techno';
import { ChronoLocomotor } from '@/game/gameobject/locomotor/ChronoLocomotor';
import { AttackTask } from '@/game/gameobject/task/AttackTask';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { MoveState, MoveResult } from '@/game/gameobject/trait/MoveTrait';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { WarpedOutTrait } from '@/game/gameobject/trait/WarpedOutTrait';
import { Vector2 } from '@/game/math/Vector2';
import { AttackOrder } from '@/game/order/AttackOrder';
import { StopOrder } from '@/game/order/StopOrder';
import { OrderType } from '@/game/order/OrderType';
import { Target } from '@/game/Target';
import { ActionFilter, DefaultActionHandler } from '@/gui/screen/game/worldInteraction/DefaultActionHandler';

function scene() {
    const player = {};
    const traits = { filter: () => [] };
    const tileOccupation = { calculateTilesForGameObject: (tile: any) => [tile], getBridgeOnTile: () => undefined };
    const game: any = {
        traits, rules: { general: { chronoMinimumDelay: 2 } },
        map: { tileOccupation, getGroundObjectsOnTile: () => [] },
        mapShroudTrait: { getPlayerShroud: () => ({ isShrouded: () => false }) },
        isValidTarget: () => true,
    };
    const enemy = { tile: {}, healthTrait: {}, isBuilding: () => false, isOverlay: () => false };
    const object = new Target(enemy, enemy.tile, tileOccupation);
    const cell = new Target(undefined, enemy.tile, tileOccupation);
    const locomotor = new ChronoLocomotor(game);
    const unit: any = {
        owner: player, traits, rules: {}, tile: {}, isSpawned: true, flashTicks: 0,
        isTechno: () => true, isUnit: () => true, isBuilding: () => false,
        resetGuardModeToIdle() {},
        position: { getMapPosition: () => new Vector2() },
        moveTrait: { locomotor, isDisabled: () => false, unreservePathNodes() {} },
        attackTrait: { isDisabled: () => false, selectWeaponVersus: () => ({ warhead: { rules: {} } }) },
    };
    const warp = unit.warpedOutTrait = new WarpedOutTrait(unit);
    const orders = unit.unitOrderTrait = new UnitOrderTrait(unit);
    unit.cachedTraits = { tick: [warp, orders] };
    const tick = () => Techno.prototype.update.call(unit, game);
    const context = { getOrCreateSelection: () => ({ getSelectedUnits: () => [unit] }) };
    const attack = () => new AttackOrder(game, { forceAttack: true });
    function issue(target?: Target) {
        const action = new OrderUnitsAction(game, game.map, context, {
            create: (type: OrderType) => type === OrderType.Stop ? new StopOrder(game) : attack(),
        });
        action.player = player;
        action.orderType = target ? OrderType.ForceAttack : OrderType.Stop;
        action.target = target;
        action.process();
    }
    locomotor.tick(unit, new Vector2(256, 0), 1, false);
    return { game, unit, enemy, object, cell, warp, orders, issue, tick, attack };
}

test('AC-1/3/4 only an object or a targetless order passes during warp-in, none while frozen', () => {
    const { game, warp, issue, object, cell, orders, tick } = scene();
    issue(cell);
    expect(orders.isIdle()).toBe(true);
    issue(object);
    expect(orders.isIdle()).toBe(false);
    orders.clearOrders();
    issue();
    expect(orders.isIdle()).toBe(false);
    tick();
    tick();
    expect(orders.debugGetState().orders).toEqual([OrderType.Stop]);
    tick();
    expect(orders.isIdle()).toBe(true);
    warp.setActive(true, true, game);
    for (const target of [object, cell, undefined]) {
        issue(target);
        expect(orders.isIdle()).toBe(true);
    }
});

for (const stop of [false, true]) {
    test('AC-2 warp-in delays move cancellation and ' + (stop ? 'Stop' : 'attack'), () => {
        const { game, unit, warp, orders, object, issue, tick } = scene();
        // MoveTask sets ReachedNextWaypoint after applying the teleport distance.
        const offset = new Vector2();
        const move = new MoveTask(game, unit.tile, false, { targetOffset: offset });
        Object.assign(move, { status: TaskStatus.Running, path: [], targetOffset: offset, canStopAtTile: () => true });
        unit.moveTrait.moveState = MoveState.ReachedNextWaypoint;
        orders.addTaskToFront(move as any);
        issue(stop ? undefined : object);
        expect(move.status).toBe(TaskStatus.Cancelling);
        tick();
        tick();
        expect(warp.isActive()).toBe(false);
        expect(orders.getCurrentTask()).toBe(move);
        expect(unit.moveTrait.lastMoveResult).toBeUndefined();
        tick();
        expect(unit.moveTrait.lastMoveResult).toBe(MoveResult.Cancel);
        if (stop) expect(orders.isIdle()).toBe(true);
        else expect(orders.getCurrentTask()).toBeInstanceOf(AttackTask);
    });
}

test('AC-5 warp-in cursor accepts objects, rejects cells and preserves mixed selections', () => {
    const { game, unit, enemy, attack, warp } = scene();
    const handler: any = new DefaultActionHandler({}, unit.owner, {}, game.map);
    handler.selectAction = { setForce() { return this; }, setTypeSelect() { return this; } };
    const order = attack();
    handler.defaultActions = [order];
    const cursor = (gameObject?: any, selected = [unit]) => handler.getDefaultAction(unit, selected,
        { gameObject, tile: enemy.tile }, ActionFilter.NoSelect, false, false, undefined, false);
    expect(cursor(enemy)).toBe(order);
    expect(cursor()).toBeUndefined();
    const ore = { ...enemy, isOverlay: () => true, isBridge: () => false, isTiberium: () => true };
    expect(cursor(ore)).toBeUndefined();
    expect(cursor(undefined, [unit, { warpedOutTrait: new WarpedOutTrait({}) }])).toBe(order);
    warp.setActive(true, true, game);
    expect(cursor(enemy)).toBeUndefined();
});
