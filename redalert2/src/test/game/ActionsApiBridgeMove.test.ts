import { describe, expect, test } from 'bun:test';
// HarvesterTrait first breaks the MoveTask import cycle the order classes
// pull in (same trick as the other order tests).
import '@/game/gameobject/trait/HarvesterTrait';
import { ActionsApi } from '@/game/api/ActionsApi';
import { ActionType } from '@/game/action/ActionType';
import { OrderType } from '@/game/order/OrderType';
import { Target, TargetBridgeMode } from '@/game/Target';
import { MoveOrder } from '@/game/order/MoveOrder';
import { LandType } from '@/game/type/LandType';

// onBridgeLandType only needs to be defined (Target.ts checks `!== undefined`);
// the actual LandType value carried there is irrelevant to these tests.
function fakeTile(rx: number, ry: number, onBridgeLandType?: LandType) {
    return { rx, ry, landType: LandType.Clear, onBridgeLandType };
}

// A bridge overlay shaped like Target.ts expects one, so a leftover "pass the
// bridge as the target object" implementation runs the real Target logic
// instead of crashing on a missing method.
function fakeBridge() {
    return {
        isOverlay: () => true,
        isBridge: () => true,
        isBuilding: () => false,
        isTechno: () => false,
        isInfantry: () => false,
        isVehicle: () => false,
        isHighBridge: () => true,
        isLowBridge: () => false,
        tileElevation: 4,
        rules: { wall: false },
    };
}

function createHarness(bridgeTile?: { rx: number; ry: number }, bridge?: any) {
    const pushed: any[] = [];
    const actionFactory = { create: (actionType: ActionType) => ({ actionType }) };
    const actionQueue = { push: (action: any) => { pushed.push(action); } };
    const localPlayer = { name: 'p1', getDebugMode: () => false };
    const objectsById = new Map<number, any>();

    const tileOccupation = {
        getBridgeOnTile: (tile: any) =>
            bridgeTile && tile.rx === bridgeTile.rx && tile.ry === bridgeTile.ry ? bridge : undefined,
    };

    const game: any = {
        rules: { getBuilding: () => ({}), getObject: () => ({}) },
        getPlayerByName: (name: string) => ({ name }),
        map: {
            tiles: {
                getByMapCoords: (x: number, y: number) =>
                    (x < 0 || y < 0 ? undefined : fakeTile(x, y, bridgeTile && x === bridgeTile.rx && y === bridgeTile.ry ? LandType.Road : undefined)),
            },
            tileOccupation,
        },
        getWorld: () => ({ hasObjectId: (id: number) => objectsById.has(id) }),
        getObjectById: (id: number) => objectsById.get(id),
        createTarget: (obj: any, tile: any, bridgeMode?: TargetBridgeMode) => new Target(obj, tile, tileOccupation, bridgeMode),
    };

    const api = new ActionsApi(game, actionFactory as any, actionQueue as any, localPlayer as any);
    return { api, pushed, objectsById };
}

function orderUnitsAction(pushed: any[]) {
    return pushed.find((action) => action.actionType === ActionType.OrderUnits);
}

describe('AC-1/AC-2/AC-3: tile-form move onto a bridge deck addresses it by tile, not by object', () => {
    test('AC-1: target.obj stays undefined even though a bridge sits on the destination tile', () => {
        const { api, pushed } = createHarness({ rx: 3, ry: 4 }, fakeBridge());
        api.orderUnits([1], OrderType.Move, 3, 4, true);
        const action = orderUnitsAction(pushed);
        expect(action.target.obj).toBeUndefined();
    });

    test('AC-2: game.createTarget is invoked with TargetBridgeMode.Bridge', () => {
        const { api, pushed } = createHarness({ rx: 3, ry: 4 }, fakeBridge());
        api.orderUnits([1], OrderType.Move, 3, 4, true);
        const action = orderUnitsAction(pushed);
        expect(action.target.getBridgeMode()).toBe(TargetBridgeMode.Bridge);
    });

    test('AC-3: the bridge is still recovered from the tile via target.getBridge()/isBridge()', () => {
        const bridge = fakeBridge();
        const { api, pushed } = createHarness({ rx: 3, ry: 4 }, bridge);
        api.orderUnits([1], OrderType.Move, 3, 4, true);
        const action = orderUnitsAction(pushed);
        expect(action.target.getBridge()).toBe(bridge);
        expect(action.target.isBridge()).toBe(true);
    });
});

describe('AC-4: MoveOrder.isValid() accepts the bridge-deck target built by orderUnits', () => {
    test('a ground vehicle is valid to move onto the objectless bridge target', () => {
        const { api, pushed } = createHarness({ rx: 3, ry: 4 }, fakeBridge());
        api.orderUnits([1], OrderType.Move, 3, 4, true);
        const action = orderUnitsAction(pushed);

        const sourceObject = { isBuilding: () => false };
        const unitSelection = { isSelected: () => false };
        const order = new MoveOrder({}, {}, unitSelection, false);
        order.set(sourceObject, action.target);

        expect(order.isValid()).toBe(true);
    });
});

describe('AC-5: the coordinate branch never attaches an object, for any order type', () => {
    test.each([OrderType.Attack, OrderType.Dock])('order type %p also leaves target.obj undefined', (orderType) => {
        const { api, pushed } = createHarness({ rx: 3, ry: 4 }, fakeBridge());
        api.orderUnits([1], orderType, 3, 4, true);
        const action = orderUnitsAction(pushed);
        expect(action.target.obj).toBeUndefined();
    });
});

describe('AC-6/AC-7: explicit bridge mode selection in the tile form', () => {
    test('AC-6: useBridge === false sends TargetBridgeMode.Ground and suppresses the bridge', () => {
        // The tile itself would auto-pick a bridge (onBridgeLandType set), so a
        // false isBridge() here proves the explicit Ground mode was honoured,
        // not merely the absence of a bridge on the tile.
        const { api, pushed } = createHarness({ rx: 3, ry: 4 }, fakeBridge());
        api.orderUnits([1], OrderType.Move, 3, 4, false);
        const action = orderUnitsAction(pushed);
        expect(action.target.getBridgeMode()).toBe(TargetBridgeMode.Ground);
        expect(action.target.isBridge()).toBe(false);
    });

    test('AC-7: omitting useBridge sends TargetBridgeMode.Auto', () => {
        const { api, pushed } = createHarness({ rx: 3, ry: 4 }, fakeBridge());
        api.orderUnits([1], OrderType.Move, 3, 4);
        const action = orderUnitsAction(pushed);
        expect(action.target.getBridgeMode()).toBe(TargetBridgeMode.Auto);
    });
});

describe('AC-8: the object form keeps addressing its target object', () => {
    test('target.obj is the object resolved from game.getObjectById', () => {
        const { api, pushed, objectsById } = createHarness();
        const targetObject = {
            isOverlay: () => false,
            isBuilding: () => false,
            tile: fakeTile(7, 8),
        };
        objectsById.set(42, targetObject);
        api.orderUnits([1], OrderType.Move, 42);
        const action = orderUnitsAction(pushed);
        expect(action.target.obj).toBe(targetObject);
    });
});

describe('AC-9: an off-map tile-form destination drops the order without throwing', () => {
    test('no OrderUnits action is queued and no exception is thrown', () => {
        const { api, pushed } = createHarness();
        expect(() => api.orderUnits([1], OrderType.Move, -1, -1, true)).not.toThrow();
        expect(orderUnitsAction(pushed)).toBeUndefined();
    });
});
