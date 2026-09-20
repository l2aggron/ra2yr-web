// Task yr-simple-deployer-retail (move-refusal): a deployed vehicle must
// refuse move orders outright (no movement, no-move pointer) and must never
// be moved aside or undeployed by another unit's push -- while deployed
// infantry keep undeploying and moving aside on that same push path.
import { describe, expect, test } from 'bun:test';
// HarvesterTrait first: it breaks the MoveTask import cycle the order/task
// classes pull in (same trick as the other tests that touch MoveTask).
import '@/game/gameobject/trait/HarvesterTrait';
import { MoveOrder } from '@/game/order/MoveOrder';
import { MoveAsideTask } from '@/game/gameobject/task/move/MoveAsideTask';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { PointerType } from '@/engine/type/PointerType';
import { MovementZone } from '@/game/type/MovementZone';
import { SpeedType } from '@/game/type/SpeedType';
import { Vector2 } from '@/game/math/Vector2';

function fakeTile(rx: number, ry: number, z = 0) {
    return { rx, ry, z };
}

function createMap() {
    return {
        getObjectsOnTile: () => [],
        tiles: { getByMapCoords: (rx: number, ry: number) => fakeTile(rx, ry) },
        mapBounds: { isWithinBounds: () => true },
        terrain: {
            // Passable terrain on purpose: refusal must come from the deployed
            // state, not from an obstacle a stub could accidentally supply.
            getPassableSpeed: () => 1,
            findObstacles: () => [],
        },
        tileOccupation: {
            getBridgeOnTile: () => undefined,
            getGroundObjectsOnTile: () => [],
        },
    };
}

function createGame(map: any) {
    return {
        map,
        mapShroudTrait: { getPlayerShroud: () => undefined },
        areFriendly: () => true,
    };
}

function createVehicle(deployed: boolean, overrides: any = {}) {
    return {
        isBuilding: () => false,
        isInfantry: () => false,
        isVehicle: () => true,
        isUnit: () => true,
        isAircraft: () => false,
        isTechno: () => true,
        owner: {},
        onBridge: false,
        tile: fakeTile(5, 5),
        rules: {
            speedType: SpeedType.Track,
            movementZone: MovementZone.Normal,
            moveToShroud: false,
        },
        moveTrait: { isDisabled: () => false, collisionState: undefined, moveState: undefined },
        deployerTrait: {
            isDeployed: () => deployed,
            isTransitioning: () => false,
            setDeployed: () => {
                throw new Error('setDeployed should not be called on a vehicle');
            },
        },
        disguiseTrait: undefined,
        unitOrderTrait: { hasTasks: () => false },
        ...overrides,
    };
}

function createOrder(vehicle: any) {
    const map = createMap();
    const game = createGame(map);
    const unitSelection = { isSelected: () => false };
    const order = new MoveOrder(game, map, unitSelection);
    const target = { tile: fakeTile(10, 10), obj: undefined, getBridgeFor: () => undefined };
    order.set(vehicle, target);
    return order;
}

describe('AC-13/AC-15: deployed vehicle refuses a move order', () => {
    test('AC-13: the order is not allowed for a deployed vehicle, so the engine never queues a move task for it', () => {
        const vehicle = createVehicle(true);
        const order = createOrder(vehicle);
        expect(order.isAllowed()).toBe(false);
    });

    test('AC-15: the pointer reports the no-move cursor over an otherwise passable target cell', () => {
        const vehicle = createVehicle(true);
        const order = createOrder(vehicle);
        expect(order.getPointerType(false)).toBe(PointerType.NoMove);
    });

    test('an undeployed vehicle on the same tile is still allowed to move', () => {
        const vehicle = createVehicle(false);
        const order = createOrder(vehicle);
        expect(order.isAllowed()).toBe(true);
        expect(order.getPointerType(false)).toBe(PointerType.Move);
    });

    // Previous review round: the deploying/undeploying transition (~45 ticks,
    // DeployerTrait.beginTransition) is neither deployed nor undeployed, so
    // checking only isDeployed() let a move order queue mid-transition and the
    // jumpjet take off while setDeployed(true) landed later - a deployed
    // chopper flying across the map. isAllowed/getPointerType must also refuse
    // while isTransitioning() is true.
    test('a vehicle mid-deploy transition also refuses the move order (not deployed yet, but transitioning)', () => {
        const vehicle = createVehicle(false, {
            deployerTrait: {
                isDeployed: () => false,
                isTransitioning: () => true,
                setDeployed: () => {
                    throw new Error('setDeployed should not be called on a vehicle');
                },
            },
        });
        const order = createOrder(vehicle);
        expect(order.isAllowed()).toBe(false);
        expect(order.getPointerType(false)).toBe(PointerType.NoMove);
    });
});

describe('AC-14: deployed vehicle keeps itself deployed and in place under a move-aside push', () => {
    function runMoveAside(unit: any) {
        const map = createMap();
        const game = createGame(map);
        const task = new MoveAsideTask(game, new Vector2(1, 0));
        task.onTick(unit);
        return task;
    }

    test('a deployed vehicle is neither given a move task nor undeployed by a push', () => {
        const vehicle = createVehicle(true);
        const task = runMoveAside(vehicle);
        expect(task.children.length).toBe(0);
        expect(vehicle.deployerTrait.isDeployed()).toBe(true);
    });

    // Review round 4 [major]: the ~45-tick deploy transition is neither
    // deployed nor undeployed, but the chopper is already grounded and holds
    // its tile. A push that slips through the guard hands it a MoveTask, the
    // jumpjet lifts it, and DeployerTrait.onTick then completes the deploy in
    // mid-air. MoveOrder already refuses mid-transition; this sibling path
    // must refuse it too.
    test('a vehicle mid-deploy transition is neither pushed aside nor given a move task', () => {
        const vehicle = createVehicle(false, {
            deployerTrait: {
                isDeployed: () => false,
                isTransitioning: () => true,
                setDeployed: () => {
                    throw new Error('setDeployed should not be called on a vehicle');
                },
            },
        });
        const task = runMoveAside(vehicle);
        expect(task.children.length).toBe(0);
    });

    test('an undeployed vehicle in the same spot is still pushed aside normally', () => {
        const vehicle = createVehicle(false);
        const task = runMoveAside(vehicle);
        expect(task.children.length).toBe(1);
        expect(task.children[0]).toBeInstanceOf(MoveTask);
    });

    test('deployed infantry still undeploy and move aside on the same push', () => {
        let deployed = true;
        const infantry: any = {
            isBuilding: () => false,
            isInfantry: () => true,
            isVehicle: () => false,
            isUnit: () => true,
            isAircraft: () => false,
            owner: {},
            onBridge: false,
            tile: fakeTile(5, 5),
            stance: 'Deployed',
            rules: { movementZone: MovementZone.Infantry },
            moveTrait: { isDisabled: () => false, collisionState: undefined, moveState: undefined },
            deployerTrait: {
                isDeployed: () => deployed,
                setDeployed: (value: boolean) => { deployed = value; },
            },
            unitOrderTrait: { hasTasks: () => false },
        };
        const task = runMoveAside(infantry);
        expect(deployed).toBe(false);
        expect(task.children.length).toBe(1);
        expect(task.children[0]).toBeInstanceOf(MoveTask);
    });
});
