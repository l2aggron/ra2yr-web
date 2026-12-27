import { isInAir } from '@/game/WeaponTargeting';
import { hiddenByCloak } from '@/game/cloakVisibility';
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
type Objective = { house: string; type: string; attacker?: string };
interface Phase {
    next?: { own: string[]; count: number; phase: Phase };
    miners?: number;
    reserve?: number;
    defend?: { radius: number; units: string[]; antiAir: string[]; scout?: Cell };
    buildings: string[];
    vehicles: string[];
    infantry?: string[];
    ships?: string[];
    patrol?: { types: string[]; station: Cell };
    army: string[];
    rally: Cell;
    minimum: number;
    route: Cell[];
    attackMove?: boolean;
    targets: Objective[];
    departure: number;
    capture?: Objective[];
    strike?: { weapon: number; offset: Cell };
}

export interface Schedule extends Phase {
    limit: number;
    waitForUnlock: boolean;
}

const near = (o: any, [x, y]: Cell) => (o.tile.rx - x) ** 2 + (o.tile.ry - y) ** 2 <= 64;

export function honestPlayer(game: any, factory: ActionFactory, queue: ActionQueue, schedule: Schedule) {
    let plan: Phase = schedule;
    const player = game.localPlayer;
    const actions = new ActionsApi(game, factory, queue, { name: player.name, getDebugMode: () => false });
    const shroud = game.mapShroudTrait.getPlayerShroud(player);
    let locked = schedule.waitForUnlock;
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
            if (player.credits < rules.cost + (plan.reserve ?? 0) || !player.production.isAvailableForProduction(rules)) continue;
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

    function defend(owned: any[], rule: NonNullable<Phase['defend']>) {
        const bases = owned.filter(o => o.isBuilding());
        const guards = owned.filter(o => rule.units.includes(o.name));
        let ground, air;
        let closest = rule.radius ** 2;
        for (const house of game.playerList.getAll()) {
            if (house === player || game.alliances.isAlliedWith(player, house)) continue;
            for (const o of house.getOwnedObjects()) {
                if (shroud.isShrouded(o.tile, o.tileElevation) || hiddenByCloak(player, o, game.alliances) || !o.isUnit()) continue;
                if (isInAir(o)) {
                    air ??= o;
                    continue;
                }
                for (const base of bases) {
                    const d = (base.tile.rx - o.tile.rx) ** 2 + (base.tile.ry - o.tile.ry) ** 2;
                    if (d <= closest && (!ground || d < closest)) {
                        ground = o;
                        closest = d;
                    }
                }
            }
        }
        const aa = guards.filter(o => rule.antiAir.includes(o.name));
        if (air && aa.length) orderAttack(actions, aa.map(o => o.id), air.id);
        else if (!ground && rule.scout && aa.length >= 3 && game.currentTick % 300 === 0 &&
            shroud.isShrouded(game.map.tiles.getByMapCoords(...rule.scout), 0)) {
            actions.orderUnits(aa.map(o => o.id), OrderType.Move, ...rule.scout);
        }
        const fighters = guards.filter(o => !air || !aa.includes(o));
        if (ground && fighters.length) orderAttack(actions, fighters.map(o => o.id), ground.id);
        return new Set(guards.filter(o => ground || (air && aa.includes(o))).map(o => o.id));
    }

    function visible({ house, type }: Objective) {
        return game.getPlayerByName(house).getOwnedObjects().find((o: any) =>
            !shroud.isShrouded(o.tile, o.tileElevation) && o.name === type);
    }

    return () => {
        if (locked || game.currentTick % 30) return;
        const owned: any[] = player.getOwnedObjects().sort((a: any, b: any) => a.id - b.id);
        const next = plan.next;
        if (next && owned.filter(o => next.own.includes(o.name)).length >= next.count) {
            plan = next.phase;
            group.clear();
            indices.clear();
            step = 0;
            lastOrder = '';
        }
        maintain(owned);
        const mining = owned.filter(o => o.name === 'CMIN').length < (plan.miners ?? 0);
        const canGrow = [
            produce(QueueType.Vehicles, ObjectType.Vehicle, mining ? ['CMIN'] : plan.vehicles),
            produce(QueueType.Infantry, ObjectType.Infantry, plan.infantry),
            produce(QueueType.Ships, ObjectType.Vehicle, plan.ships),
        ].some(Boolean);
        if (plan.capture && game.currentTick % 180 === 0) {
            const buildings = plan.capture.map(visible).filter(Boolean);
            const engineers = owned.filter(o => o.name === 'ENGINEER');
            for (let i = 0; i < Math.min(buildings.length, engineers.length); i++) {
                actions.orderUnits([engineers[i].id], OrderType.Capture, buildings[i].id);
            }
        }
        const busy = plan.defend && defend(owned, plan.defend);
        const target = plan.targets.filter(t => !t.attacker || owned.some(o => o.name === t.attacker)).map(visible).find(Boolean);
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
            const patrol = owned.filter(o => types.includes(o.name) && !busy?.has(o.id) && !near(o, station));
            if (patrol.length) actions.orderUnits(patrol.map(o => o.id), OrderType.AttackMove, ...station);
        }
        const army = owned.filter(o => plan.army.includes(o.name) && !busy?.has(o.id));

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
            if (lastOrder !== 'attack' + target.id || game.currentTick % 180 === 0) {
                // A neutral building takes the Ctrl attack only.
                actions.orderUnits(ids, target.owner?.isNeutral ? OrderType.ForceAttack : OrderType.Attack, target.id);
            }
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
