import { AutoRepairTrait } from '@/game/gameobject/trait/AutoRepairTrait';
import { ObjectType } from '@/engine/type/ObjectType';
import { ActionsApi } from '@/game/api/ActionsApi';
import { GameApi } from '@/game/api/GameApi';
import { OrderType } from '@/game/order/OrderType';
import { EventType } from '@/game/event/EventType';
import { QueueStatus, QueueType } from '@/game/player/production/ProductionQueue';
import type { ActionFactory } from '@/game/action/ActionFactory';
import type { ActionQueue } from '@/game/action/ActionQueue';
import { sites, orderAttack } from './missionPlayer';

type Cell = [number, number];
type Objective = { house: string; type: string };
export interface Schedule {
    buildings: string[];
    vehicles: string[];
    infantry?: string[];
    ships?: string[];
    patrol?: { types: string[]; station: Cell };
    army: string[];
    rally: Cell;
    limit: number;
    minimum: number;
    route: Cell[];
    attackMove?: boolean;
    targets: Objective[];
    waitForUnlock: boolean;
    departure: number;
    capture?: Objective[];
    strike?: { weapon: number; offset: Cell };
}

const near = (o: any, [x, y]: Cell) => (o.tile.rx - x) ** 2 + (o.tile.ry - y) ** 2 <= 64;

export function honestPlayer(game: any, factory: ActionFactory, queue: ActionQueue, plan: Schedule) {
    const player = game.localPlayer;
    const actions = new ActionsApi(game, factory, queue, { name: player.name, getDebugMode: () => false });
    const shroud = game.mapShroudTrait.getPlayerShroud(player);
    let locked = plan.waitForUnlock;
    game.events.subscribe(EventType.TriggerInputLock, (e: any) => { locked = e.locked; });
    const indices = new Map<QueueType, number>();
    let step = 0;
    const group = new Set<number>();
    let lastOrder = '';

    function produce(kind: QueueType, type: ObjectType, names?: string[]) {
        if (!names?.length) return false;
        const line = player.production.getQueue(kind);
        if (line.currentSize) return names.some(name => plan.army.includes(name));
        const index = indices.get(kind) ?? 0;
        for (let i = index; i < index + names.length; i++) {
            const next = names[i % names.length];
            const rules = game.rules.getObject(next, type);
            if (player.credits < rules.cost || !player.production.isAvailableForProduction(rules)) continue;
            actions.queueForProduction(kind, type, next, 1);
            indices.set(kind, i + 1);
            return plan.army.includes(next);
        }
        return false;
    }
    function maintain(owned: any[]) {
        const production = player.production;
        for (const o of owned) {
            if (o.isBuilding() && o.rules.repairable && o.rules.clickRepairable &&
                o.healthTrait.health < 100 && o.traits.get(AutoRepairTrait).isDisabled()) {
                actions.toggleRepairWrench(o.id);
            }
        }
        if (plan.buildings.length) {
            const line = production.getQueue(QueueType.Structures);
            if (line.status === QueueStatus.Idle) {
                const next = plan.buildings.find((type, i) =>
                    owned.filter(o => o.name === type).length < plan.buildings.slice(0, i + 1).filter(t => t === type).length &&
                    production.isAvailableForProduction(game.rules.getBuilding(type)));
                if (next) actions.queueForProduction(QueueType.Structures, ObjectType.Building, next, 1);
            } else if (line.status === QueueStatus.Ready) {
                const ready = line.getFirst().rules.name;
                const api = new GameApi(game, true);
                for (const anchor of owned.filter(o => o.isBuilding())) {
                    for (const tile of sites(anchor, 3, 12)) {
                        if (!api.canPlaceBuilding(player.name, ready, tile)) continue;
                        actions.placeBuilding(ready, tile.rx, tile.ry);
                        return;
                    }
                }
            }
        }
    }

    function visible({ house, type }: Objective) {
        return game.getPlayerByName(house).getOwnedObjects().find((o: any) =>
            !shroud.isShrouded(o.tile, o.tileElevation) && o.name === type);
    }

    return () => {
        if (locked || game.currentTick % 30) return;
        const owned: any[] = player.getOwnedObjects().sort((a: any, b: any) => a.id - b.id);
        maintain(owned);
        const canGrow = [
            produce(QueueType.Vehicles, ObjectType.Vehicle, plan.vehicles),
            produce(QueueType.Infantry, ObjectType.Infantry, plan.infantry),
            produce(QueueType.Ships, ObjectType.Vehicle, plan.ships),
        ].some(Boolean);
        if (plan.capture && game.currentTick % 180 === 0) {
            const building = plan.capture.map(visible).find(Boolean);
            const engineer = owned.find(o => o.name === 'ENGINEER');
            if (building && engineer) actions.orderUnits([engineer.id], OrderType.Capture, building.id);
        }
        const target = plan.targets.map(visible).find(Boolean);
        if (target && plan.strike) {
            const { weapon, offset } = plan.strike;
            const ready = player.superWeaponsTrait.getAll().some((w: any) => w.rules.type === weapon && w.canFire());
            if (ready) {
                const tile = game.map.tiles.getByMapCoords(target.tile.rx + offset[0], target.tile.ry + offset[1]);
                if (tile && !shroud.isShrouded(tile, 0)) actions.activateSuperWeapon(weapon, tile);
            }
        }
        if (plan.patrol && (!lastOrder || game.currentTick % 300 === 0)) {
            const { types, station } = plan.patrol;
            const patrol = owned.filter(o => types.includes(o.name) && !near(o, station));
            if (patrol.length) actions.orderUnits(patrol.map(o => o.id), OrderType.AttackMove, ...station);
        }
        const army = owned.filter(o => plan.army.includes(o.name));

        let force = army.filter(o => group.has(o.id));
        const regroup = force.length < Math.ceil(plan.minimum / 3);
        if (target?.healthTrait?.health <= 10 || (regroup && !canGrow && game.currentTick >= plan.departure)) {
            force = army;
            for (const o of force) group.add(o.id);
        } else if (regroup) {
            group.clear();
            step = 0;
            force = army.filter(o => near(o, plan.rally));
            if (force.length < plan.minimum || game.currentTick < plan.departure) force = [];
            for (const o of force) group.add(o.id);
        }
        if (game.currentTick % 180 === 0 || !lastOrder) {
            const waiting = army.filter(o => !group.has(o.id) && !near(o, plan.rally));
            if (waiting.length) actions.orderUnits(waiting.map(o => o.id), OrderType.Move, ...plan.rally);
        }
        if (!force.length) {
            lastOrder = 'rally';
            return;
        }
        const ids = force.map(o => o.id);
        if (target && (!plan.attackMove || force.some(o => near(o, [target.tile.rx, target.tile.ry])))) {
            if (lastOrder !== 'attack' + target.id || game.currentTick % 180 === 0) orderAttack(actions, ids, target.id);
            lastOrder = 'attack' + target.id;
            return;
        }
        if (step + 1 < plan.route.length && force.filter(o => near(o, plan.route[step])).length * 2 >= force.length) step++;
        if (lastOrder !== 'move' + step || game.currentTick % 300 === 0) {
            actions.orderUnits(ids, plan.attackMove ? OrderType.AttackMove : OrderType.Move, ...plan.route[step]);
            lastOrder = 'move' + step;
        }
    };
}
