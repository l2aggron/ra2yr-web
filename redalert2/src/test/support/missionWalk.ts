import { controlsHouse } from '@/game/playerControl';
import { ObjectType } from '@/engine/type/ObjectType';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';
import { OrderType } from '@/game/order/OrderType';
import { GameStatus } from '@/game/Game';
import { ActionsApi } from '@/game/api/ActionsApi';
import { EventType } from '@/game/event/EventType';
import { activeUnitInfantryCount, ownedBuildingCount, ownedUnitCount, ownedNavyCount, ownedInfantryCount } from '@/game/trigger/triggerHouse';
import { orderAttack, sites } from './missionPlayer';
import type { Action, Attack, Capture, Clear, IdleResult, Move, Step } from './missionSteps';
import '@/game/gameobject/trait/HarvesterTrait';
import { SpeedType } from '@/game/type/SpeedType';
import { BuildStatus } from '@/game/gameobject/BuildStatus';
import { AttackTask } from '@/game/gameobject/task/AttackTask';

type Raid = Extract<Action, { kind: 'attack' | 'destroy' }>;
interface PlayerOrders {
    capture(action: Capture): Generator<void, () => boolean> | (() => boolean);
    move(action: Move): () => boolean;
    clear(action: Clear): void;
    destroy(action: Extract<Action, { kind: 'destroy' }>): void;
    attack(action: Attack): Generator<void, void> | void;
    sacrifice(action: Extract<Action, { kind: 'sacrifice' }>): void;
}

export function perform(player: PlayerOrders, action: Move): () => boolean;
export function perform(player: PlayerOrders, action: Action): ReturnType<PlayerOrders["capture" | "attack"]> | undefined;
export function perform(player: PlayerOrders, action: Action) {
    switch (action.kind) {
        case 'capture': return player.capture(action);
        case 'move': return player.move(action);
        case 'clear': player.clear(action); break;
        case 'destroy': player.destroy(action); break;
        case 'attack': return player.attack(action);
        case 'sacrifice': player.sacrifice(action); break;
    }
}

interface Kill { tick: number; target: string; shooter: number; weapon: string }

function landCount(owner: any, rules: any) {
    return ownedUnitCount(owner, rules) - ownedNavyCount(owner) + ownedInfantryCount(owner);
}

export function orders(game: any, actions: Pick<ActionsApi, 'orderUnits'>, kills: Kill[], scout: (target: any, timeout?: number, units?: any[]) => Generator<void> | void, unreachable = new Set<string>()): PlayerOrders {
    const local = game.localPlayer;
    const byId = (a: any, b: any) => a.id - b.id;
    const enemy = (name: string) => {
        const house = game.getPlayerByName(name);
        if (house === local || game.alliances.areAllied(local, house)) throw Error('Friendly target ' + name);
        return house;
    };
    const targets = ({ house, names, at }: Raid, owner = enemy(house)) => owner.getOwnedObjects().filter((o: any) =>
        o.isSpawned && game.map.isWithinBounds(o.tile) && (o.isBuilding() || o.isVehicle() || o.isInfantry()) &&
        names.includes(o.name) && !o.rules.immune && (!at || o.tile.rx === at[0] && o.tile.ry === at[1])).sort(byId);
    const shooter = (house: any) => {
        const unit = house.getOwnedObjects().sort(byId).find((o: any) => o.isUnit() && o.rules.primary);
        if (!unit) throw Error('No attacker for ' + house.name);
        return { player: house, obj: unit };
    };
    // ceiling: a live run decides reachability, including actual weapon range and line of fire.
    const damage = (killer: any) => {
        const owned = local.getOwnedObjects();
        const speeds = new Set<SpeedType>(owned.filter((o: any) => o.isSpawned && o.isUnit())
            .map((o: any) => o.rules.speedType));
        const regions = [...speeds].filter(speed => speed !== SpeedType.Winged)
            .map(speed => staging(game.map, owned, speed));
        return (target: any) => {
            const { rx, ry } = target.tile;
            const nearby = () => {
                for (let x = -6; x <= 6; x++) for (let y = -6; y <= 6; y++) {
                    if (x * x + y * y > 36) continue;
                    const tile = game.map.tiles.getByMapCoords(rx + x, ry + y);
                    if (tile && regions.some(allowed => allowed(tile))) return true;
                }
                return false;
            };
            if (!(target.isUnit() && (target.rules.naval || target.isAircraft())) && !nearby()) {
                unreachable.add(target.name + '@' + rx + ',' + ry);
            }
            game.destroyObject(target, killer);
        };
    };
    return {
        *capture({ house, names }) {
            const rules = game.rules.getObject('SENGINEER', ObjectType.Infantry);
            const allowed = staging(game.map, local.getOwnedObjects(), rules.speedType);
            const buildings: any[] = [];
            for (const name of names) {
                const list = targets({ kind: 'destroy', expected: 1, house, names: [name] });
                if (list.length !== 1 || !list[0].isBuilding()) throw Error('Expected one building ' + name);
                const building = list[0];
                const ids: number[] = [];
                for (const { rx, ry } of sites(building, 1, 5)) {
                    const tile = game.map.tiles.getByMapCoords(rx, ry);
                    if (!tile || !allowed(tile) || game.map.getObjectsOnTile(tile).length ||
                        !game.map.terrain.getPassableSpeed(tile, rules.speedType, false, false)) continue;
                    const engineer = game.createUnitForPlayer(rules, local);
                    game.spawnObject(engineer, tile);
                    ids.push(engineer.id);
                    // Send escorts with the same capture order in case a defender shoots the first engineer.
                    if (ids.length === 3) break;
                }
                if (!ids.length) throw Error('No engineer position for ' + name);
                const wait = scout(building);
                if (wait) yield* wait;
                actions.orderUnits(ids, OrderType.Capture, building.id);
                buildings.push(building);
            }
            return () => buildings.every(building => building.owner === local);
        },
        move({ unit, house, at: [rx, ry] }) {
            const owner = house ? game.getPlayerByName(house) : local;
            if (!controlsHouse(local, owner, true)) throw Error('Uncontrolled house ' + house);
            const mover = owner.getOwnedObjects().sort(byId).find((o: any) =>
                o.name === unit && o.isUnit() && o.isSpawned);
            if (!mover) throw Error('No mover ' + unit);
            actions.orderUnits([mover.id], OrderType.Move, rx, ry);
            return () => mover.isSpawned && mover.tile.rx === rx && mover.tile.ry === ry;
        },
        clear({ house, scope, spare, at, radius }) {
            const owner = enemy(house);
            const kill = damage(shooter(local));
            let spared = false;
            for (const o of owner.getOwnedObjects().sort(byId)) {
                if (!o.isSpawned || o.isDestroyed || !game.map.isWithinBounds(o.tile) || o.rules.immune) continue;
                const eligible = o.isBuilding() ? scope !== 'units' && scope !== 'land' :
                    scope !== 'buildings' && (o.isVehicle() || o.isInfantry());
                if (!eligible || (scope === 'land' && o.rules.naval)) continue;
                if (at && (o.tile.rx - at[0]) ** 2 + (o.tile.ry - at[1]) ** 2 > radius ** 2) continue;
                if (!spared && o.name === spare) {
                    spared = true;
                    continue;
                }
                kill(o);
            }
        },
        sacrifice({ enemy: name, scope }) {
            const killer = shooter(enemy(name));
            // Include crews and passengers released in this tick before the event poll.
            const seen = new Set<number>();
            while (true) {
                const victims = local.getOwnedObjects().filter((o: any) => !seen.has(o.id) &&
                    o.isSpawned && !o.isDestroyed && game.map.isWithinBounds(o.tile) &&
                    (scope === 'all' || (scope === 'buildings' ? o.isBuilding() : o.isUnit()))).sort(byId);
                if (!victims.length) break;
                for (const o of victims) {
                    seen.add(o.id);
                    if (o.isSpawned && !o.isDestroyed && game.map.isWithinBounds(o.tile)) game.destroyObject(o, killer);
                }
            }
        },
        destroy(raid) {
            // Enemy attacks can also hit allied objectives such as Neutral's Parliament.
            const owner = raid.enemy ? game.getPlayerByName(raid.house) : enemy(raid.house);
            const kill = damage(shooter(raid.enemy ? enemy(raid.enemy) : local));
            const list = targets(raid, owner).filter((o: any) => !raid.cells ||
                raid.cells.some(([x, y]) => o.tile.rx === x && o.tile.ry === y));
            if (list.length !== raid.expected || raid.names.some(name => !list.some((o: any) => o.name === name))) {
                const objects = owner.getOwnedObjects().filter((o: any) => raid.names.includes(o.name));
                throw Error('Expected ' + raid.expected + ' ' + raid.names + ' of ' + raid.house +
                    ', got ' + list.length + ' candidates=' + objects.map(describe));
            }
            for (const o of list.slice(0, raid.spareOne ? -1 : undefined)) if (!o.isDestroyed) kill(o);
        },
        *attack(raid) {
            const list = targets(raid);
            if (list.length !== 1) throw Error('Expected one ' + raid.names + ', got ' + list.length);
            const target = list[0];
            const rules = game.rules.getObject(raid.unit, raid.infantry ? ObjectType.Infantry : ObjectType.Vehicle);
            const ids: number[] = [];
            // Launch rocketeers on reachable land and fly the crossing under a move order.
            const fly = raid.unit === 'JUMPJET';
            const allowed = staging(game.map, local.getOwnedObjects(), fly ? SpeedType.Foot : rules.speedType, raid.transport);
            const ordered = new Set<AttackTask>();
            const units: any[] = [];
            for (const { rx, ry } of sites(target, raid.distance ?? 3, fly ? 100 : 10)) {
                const tile = game.map.tiles.getByMapCoords(rx, ry);
                if (!tile || !allowed(tile) || game.map.getObjectsOnTile(tile).length ||
                    !game.map.terrain.getPassableSpeed(tile, rules.speedType, false, false)) continue;
                const unit = game.createUnitForPlayer(rules, local);
                unit.veteranTrait.setVeteranLevel(VeteranLevel.Elite);
                game.spawnObject(unit, tile);
                // A rejected order must not get credit for an autonomous guard shot.
                const trait = unit.unitOrderTrait;
                const add = trait.addOrder;
                trait.addOrder = function(order: any, queue: boolean) {
                    if (order.orderType === OrderType.Attack && order.target.obj === target) {
                        const process = order.process;
                        order.process = function() {
                            const tasks = process.call(this);
                            for (const task of tasks ?? []) if (task instanceof AttackTask) ordered.add(task);
                            return tasks;
                        };
                    }
                    return add.call(this, order, queue);
                };
                units.push(unit);
                ids.push(unit.id);
                if (ids.length === (raid.count ?? 12)) break;
            }
            if (!ids.length) throw Error('No reachable positions at tick=' + game.currentTick + ' for ' + raid.unit + ' speed=' + rules.speedType + ' near ' + describe(target) + ' from ' + local.getOwnedObjects().filter((o: any) => o.isUnit()).map((o: any) => o.name + '/' + o.rules.speedType));
            game.events.subscribe(EventType.ObjectDestroy, ({ target: dead, attackerInfo: a }: any) => {
                // Prism fragments carry the parent shooter as destroyer, like Game.destroyObject.
                const shooter = a?.obj ?? a?.destroyer;
                if (dead === target && a?.weapon && a.player === local && shooter && attacking(shooter, target, ordered)) {
                    kills.push({ tick: game.currentTick, target: target.name, shooter: shooter.id, weapon: a.weapon.rules.name });
                }
            });
            if (fly) actions.orderUnits(ids, OrderType.Move, target.tile.rx, target.tile.ry);
            const wait = scout(target, fly ? 1200 : 30, units);
            if (wait) yield* wait;
            orderAttack(actions, ids, target.id);
        },
    };
}

function describe(o: any) {
    const team = o.team;
    return o.name + '@' + o.tile?.rx + ',' + o.tile?.ry + (team ?
        ' team=' + team.type.id + ' line=' + team.cursor + ' ' + JSON.stringify(team.type.script?.lines[team.cursor]) +
        ' task=' + o.unitOrderTrait?.getCurrentTask()?.constructor.name : '');
}

export function staging(map: any, owned: any[], speed: SpeedType, transport?: Attack['transport']) {
    const islands = map.terrain.getIslandIdMap(speed, speed === SpeedType.Foot, false);
    const regions = new Set(owned.filter(o => o.isSpawned && !o.isDestroyed && !o.tileElevation && o.isUnit() && o.rules.speedType === speed &&
        map.isWithinBounds(o.tile)).map(o => islands.get(o.tile, !!o.onBridge)));
    // ceiling: shared movement cells permit staging. A live run must drive and unload the craft.
    if (transport === 'SAPC' && (speed === SpeedType.Foot || speed === SpeedType.Track)) {
        for (const craft of owned) {
            if (craft.name !== transport || !craft.isSpawned || craft.isDestroyed || !craft.transportTrait ||
                !map.isWithinBounds(craft.tile)) continue;
            const movement = map.terrain.getIslandIdMap(craft.rules.speedType, false, false);
            const origin = movement.get(craft.tile, !!craft.onBridge);
            if (origin === undefined) continue;
            for (const tile of map.tiles.getAll()) {
                if (map.isWithinBounds(tile) && movement.get(tile, false) === origin) {
                    regions.add(islands.get(tile, false));
                }
            }
        }
    }
    regions.delete(undefined);
    return (tile: any) => map.isWithinBounds(tile) && regions.has(islands.get(tile, false));
}

export function attacking(shooter: any, target: any, ordered: Set<AttackTask>) {
    const task = shooter.unitOrderTrait?.getCurrentTask();
    return task instanceof AttackTask && ordered.has(task) && !task.isCancelling() && (task as any).target.obj === target;
}

export function departed(transport: any) {
    return !!transport && !transport.isSpawned && !transport.isDestroyed;
}

export function checkSale(buildings: any[]) {
    if (!buildings.some(o => o.buildStatus === BuildStatus.BuildDown)) throw Error('Fire sale did not start');
}

export function checkDelay(id: string, after: number, start: number | undefined, tick: number) {
    if (start === undefined || tick - start < after) throw Error(id + ' early at ' + tick + ', start=' + start + ' after=' + after);
}

export function checkResultTick(flag: number | undefined, last: number) {
    if (flag !== last) throw Error('Result tick ' + flag + ', final link ' + last);
}

export function checkIdle(path: Step[], fired: Map<string, number>, result?: string, expected?: IdleResult) {
    if (expected === 'overrun' ? result !== undefined && result !== 'lose' : result !== expected) throw Error('Idle result ' + result);
    for (const step of path) {
        if (!step.opening && !step.automatic && fired.has(step.id)) throw Error('Idle fired ' + step.id + ' at ' + fired.get(step.id));
    }
}

function missing(game: any, instance: any) {
    const { trigger, disabled, conditions, timer, house, targets } = instance;
    const events = conditions.map(({ event, valueHouse }: any, index: number) => {
        const n = Number(event.params[1]);
        let current;
        switch (event.type) {
            case 9: current = activeUnitInfantryCount(valueHouse, game.rules); break;
            case 10: current = ownedBuildingCount(valueHouse, game.rules); break;
            case 11: current = [ownedBuildingCount(valueHouse, game.rules), activeUnitInfantryCount(valueHouse, game.rules)]; break;
            case 13: current = (game.currentTick - timer.start) + '/' + timer.duration; break;
            case 36: current = game.triggers.getLocalVariable(n); break;
            case 48: current = targets.map((o: any) => [o.name, o.owner?.name, 'alive=' + !o.isDestroyed, o.healthTrait.health]); break;
            case 17: current = [...house.buildings].filter(o => o.factoryTrait).map(describe); break;
            case 56: current = landCount(valueHouse, game.rules); break;
            case 58: {
                const power = conditions[index].targetPlayer?.powerTrait;
                current = power && [power.power, power.drain, power.getBlackoutDuration()];
                break;
            }
            case 57: current = [...house.buildings].filter(o => o.rules.index === n).length; break;
            // ceiling: other event families expose only the fired bit until a path uses them.
            default: current = Boolean(instance.mask & (1 << index));
        }
        return 'event ' + event.type + '[' + event.params + '] current=' + JSON.stringify(current);
    });
    return Error('Missing ' + trigger.id + ' ' + trigger.name + ' tick=' + game.currentTick +
        ' disabled=' + disabled + ' ' + events.join(', '));
}

export function livePump<T>(game: { currentTick: number }, walk: Generator<void, T>) {
    let next = 0;
    let stopped = false;
    return (error?: Error) => {
        if (stopped) return;
        if (error || game.currentTick > next) {
            stopped = true;
            walk.return(undefined!);
            throw error ?? Error('Skipped tick ' + next);
        }
        if (game.currentTick < next) return;
        next++;
        const step = walk.next();
        if (step.done) {
            stopped = true;
            return step.value;
        }
    };
}

export function* walkMission(game: any, actions: Pick<ActionsApi, 'orderUnits'>, path: Step[], goal: 'win' | 'lose',
    limitTicks = 4000, idleTicks = 0, idleResult?: IdleResult,
    observe: { lock?(locked: boolean, tick: number): void; link?(id: string, tick: number): void;
        attack?(id: string, target: any, units: any[]): void } = {}) {
    const kills: Kill[] = [];
    const lockTicks: number[] = [];
    const drops: any[] = [];
    let landed = 0;
    if (path.some(step => step.action?.kind === 'capture')) {
        game.events.subscribe(EventType.ObjectSpawn, ({ gameObject: obj }: any) => {
            if (obj.owner === game.localPlayer && (obj.rules?.engineer || obj.isInfantry()) && obj.tileElevation > 0) drops.push(obj);
        });
    }
    const boarded = new Map<string, any>();
    game.events.subscribe(EventType.EnterObject, ({ source, target }: any) => {
        if (target.transportTrait) boarded.set(source.name + ':' + target.name, target);
    });
    const locks: boolean[] = [];
    let executing: string | undefined;
    game.events.subscribe(EventType.TriggerInputLock, (e: any) => {
        if (e.locked && locks.at(-1) && path.some(step => step.id === executing && step.repeatLock)) return;
        locks.push(e.locked);
        lockTicks.push(game.currentTick);
        observe.lock?.(e.locked, game.currentTick);
    });
    // Observe the action walk itself. A volatile trigger disappears and a persistent
    // trigger can fire more than once, so polling the instance list loses evidence.
    const manager = game.triggers;
    const execute = manager.executeActions;
    const fired = new Map<string, number>();
    manager.executeActions = function(instance: any, ...args: any[]) {
        const id = instance.trigger.id;
        const sale = path.find(step => step.id === id)?.sale;
        const buildings = sale && [...game.getPlayerByName(sale).buildings].filter(o => o.buildStatus !== BuildStatus.BuildDown);
        const tick = game.currentTick;
        const previous = executing;
        executing = id;
        try {
            const result = execute.call(this, instance, ...args);
            if (buildings) checkSale(buildings);
            if (!fired.has(id)) {
                fired.set(id, tick);
                observe.link?.(id, tick);
            }
            return result;
        } finally {
            executing = previous;
        }
    };
    const steps: { id: string; tick: number; level: number }[] = [];
    function* advance(done: () => boolean, until: number) {
        while (!done() && game.status !== GameStatus.Ended && game.currentTick < Math.min(limitTicks + idleTicks, until)) {
            const tick = game.currentTick;
            yield;
            if (game.currentTick !== tick + 1) throw Error('Stopped at ' + tick);
        }
    }
    let currentLink = '';
    const unreachable = new Set<string>();
    const player = orders(game, actions, kills, function* (target, timeout = 30, units) {
        const shroud = game.mapShroudTrait.getPlayerShroud(game.localPlayer);
        const visible = () => !shroud.isShrouded(target.tile, target.tileElevation);
        yield* advance(visible, game.currentTick + timeout);
        if (!visible() || locks.at(-1)) throw Error('Cannot order attack on ' + target.name);
        if (units) observe.attack?.(currentLink, target, units);
    }, unreachable);
    try {
        let opened = false;
        let nextDefence = 0;
        for (const { id, within, after, from, opening, defend, prepare, action, evacuation } of path) {
            currentLink = id;
            if (!opening && !opened) {
                const unlocked = () => locks.includes(true) && locks.at(-1) === false;
                yield* advance(unlocked, limitTicks);
                if (!unlocked()) throw Error('Opening input lock ' + locks);
                opened = true;
                if (idleTicks) {
                    const end = game.currentTick + idleTicks;
                    yield* advance(() => false, end);
                    checkIdle(path, fired, game.localResult, idleResult);
                    if (idleResult === 'lose' ? game.status !== GameStatus.Ended : !game.localResult && game.currentTick !== end) throw Error('Short control ' + game.currentTick);
                    return { steps, fired, links: [], locks, lockTicks, kills, landed, unreachable: [...unreachable].sort(), boarded: [], result: game.localResult, tick: game.currentTick };
                }
            }
            const instance = manager.triggerInstances.get(id);
            if (!instance && !fired.has(id)) throw Error('Missing trigger definition ' + id);
            const deadline = game.currentTick + within;
            if (defend) {
                if (!opened || fired.has(id)) throw Error('Unexpected defence state ' + id);
                // Keep the same cadence when the next wave arrives between patrols.
                let first = true;
                yield* advance(() => {
                    if (fired.has(id)) return true;
                    if (game.currentTick >= nextDefence && game.status !== GameStatus.Ended) {
                        if (locks.at(-1)) throw Error('Input locked during defence ' + id);
                        if (first) steps.push({ id, tick: game.currentTick, level: 1 });
                        first = false;
                        player.clear({ kind: 'clear', scope: 'units', ...defend });
                        nextDefence = game.currentTick + 45;
                    }
                    return false;
                }, deadline);
            }
            for (const order of [prepare, action].flat()) {
                if (!order) continue;
                if (!opened || locks.at(-1) || fired.has(id)) throw Error('Unexpected input or trigger state ' + id);
                // The last men of a paradrop can still hang a few ticks above the ground.
                if (order.kind === 'capture') yield* advance(() => drops.every(o => !o.isSpawned || o.tileElevation === 0), deadline);
                if (order.kind === 'capture') landed = drops.filter(o => o.rules.engineer && o.isSpawned && o.tileElevation === 0).length;
                const before = kills.length;
                const operation = perform(player, order);
                const arrived = operation && typeof operation !== 'function' ? yield* operation : operation;
                steps.push({ id, tick: game.currentTick, level: order.kind === 'attack' || order.kind === 'move' || order.kind === 'capture' ? 2 : 1 });
                if (arrived) {
                    // Entering the tagged perimeter can fire the link before the destination.
                    const complete = () => arrived() || (order.kind === 'move' && fired.has(id));
                    yield* advance(complete, deadline);
                    if (!complete()) throw missing(game, instance);
                }
                if (order.kind === 'attack') {
                    yield* advance(() => kills.length > before || fired.has(id), deadline);
                    if (kills.length === before) throw Error('No ordered weapon kill for ' + id);
                }
                if (order.kind === 'clear') {
                    // Event 11 counts active vehicles and infantry plus significant buildings.
                    // A preparation may reserve one target for an ordered weapon kill.
                    const owner = game.getPlayerByName(order.house);
                    const remaining = order.spare ? 1 : 0;
                    const cleared = () => order.scope === 'land' ? landCount(owner, game.rules) === remaining :
                        (order.scope === 'units' || ownedBuildingCount(owner, game.rules) === remaining) &&
                        (order.scope === 'buildings' || activeUnitInfantryCount(owner, game.rules) ===
                            (order.scope === 'units' ? remaining : 0));
                    yield* advance(() => {
                        if (fired.has(id)) return true;
                        if (!cleared()) {
                            if (locks.at(-1)) throw Error('Input locked during clear ' + id);
                            perform(player, order);
                        }
                        // Keep sampling for new production until the event's next eight-tick poll.
                        return order !== action && cleared();
                    }, deadline);
                    if (!cleared()) {
                        const error = missing(game, instance);
                        error.message += ' left=' + owner.getOwnedObjects().filter((o: any) => o.isSpawned).map(describe);
                        throw error;
                    }
                }
                if (order.kind === 'sacrifice' && order === action) {
                    yield* advance(() => {
                        if (fired.has(id)) return true;
                        if (locks.at(-1)) throw Error('Input locked during sacrifice ' + id);
                        perform(player, order);
                        return false;
                    }, deadline);
                }
                if (order !== action) {
                    const poll = game.currentTick + 9;
                    yield* advance(() => fired.has(id), Math.min(poll, deadline));
                    if (fired.has(id)) throw Error(id + ' fired during preparation at ' + fired.get(id));
                    if (game.currentTick < poll) throw missing(game, instance);
                }
            }
            yield* advance(() => fired.has(id), deadline);
            if (!fired.has(id)) throw missing(game, instance);
            if (after !== undefined) checkDelay(id, after, from ? fired.get(from) : 0, fired.get(id)!);
            if (action?.kind === 'sacrifice' && action.scope === 'buildings' &&
                !activeUnitInfantryCount(game.localPlayer, game.rules)) throw Error('No unit survived ' + id);
            if (evacuation) {
                // Script 14 boards the passenger, then 37 removes the team.
                const evacuated = () => departed(boarded.get(evacuation));
                yield* advance(evacuated, deadline);
                if (!evacuated()) throw Error('Missing evacuation ' + evacuation + ' after ' + id);
            }
            if (!action && !defend) steps.push({ id, tick: fired.get(id)!, level: 0 });
        }
        const links = path.map(({ id }) => [id, fired.get(id)!] as const);
        const sequence = [...fired.keys()].filter(id => path.some(step => step.id === id));
        if (path.some(({ id }, i) => sequence[i] !== id)) throw Error('Out of order ' + sequence);
        checkResultTick(game.resultFlagTick, links.at(-1)![1]);
        yield* advance(() => game.status === GameStatus.Ended, limitTicks);
        if (game.localResult !== goal || game.status !== GameStatus.Ended) throw Error('Result ' + game.localResult);
        // A short scene can still hold the lock when the last link fires, so the pairs are read at the end.
        if (!opened || locks.at(-1) !== !!path.at(-1)?.finalLock || locks.some((locked, i) => locked !== (i % 2 === 0))) {
            throw Error('Unpaired input locks ' + locks);
        }
        return { steps, fired, links, locks, lockTicks, kills, landed, unreachable: [...unreachable].sort(), boarded: [...boarded.keys()], result: game.localResult, tick: game.currentTick };
    } finally {
        manager.executeActions = execute;
    }
}
