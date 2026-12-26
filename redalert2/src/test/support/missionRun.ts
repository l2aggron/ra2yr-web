import { controlsHouse } from '@/game/playerControl';
import { ObjectType } from '@/engine/type/ObjectType';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';
import { OrderType } from '@/game/order/OrderType';
import { GameStatus } from '@/game/Game';
import { ActionFactory } from '@/game/action/ActionFactory';
import { ActionFactoryReg } from '@/game/action/ActionFactoryReg';
import { ActionQueue } from '@/game/action/ActionQueue';
import { ActionsApi } from '@/game/api/ActionsApi';
import { EventType } from '@/game/event/EventType';
import { activeUnitInfantryCount, ownedBuildingCount } from '@/game/trigger/triggerHouse';
import { SoloPlayTurnManager } from '@/network/gamestate/SoloPlayTurnManager';
import { orderAttack, sites } from './missionPlayer';
import type { Action, Attack, Capture, Clear, Move, Step } from './missionSteps';
import '@/game/gameobject/trait/HarvesterTrait';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from './headlessGame';

export async function openMission(map: string) {
    const { dir, searched } = locateGameRes();
    if (!dir) throw Error('Missing gameres-export in ' + searched.join(', '));
    const name = map + '.map';
    const mapFile = loadMapFile(await loadHeadlessEngine(dir), name);
    const game = await createHeadlessGame({ mapFile, gameOpts: createCampaignGameOpts(name, 6, 1),
        gameId: 'seed1', timestamp: 1765670400000, localPlayerName: mapFile.basic.player });
    game.start();
    return game;
}

type Raid = Extract<Action, { kind: 'attack' | 'destroy' }>;
interface PlayerOrders {
    capture(action: Capture): () => boolean;
    move(action: Move): () => boolean;
    clear(action: Clear): void;
    destroy(action: Extract<Action, { kind: 'destroy' }>): void;
    attack(action: Attack): void;
    sacrifice(enemy: string): void;
}

export function perform(player: PlayerOrders, action: Action): (() => boolean) | undefined {
    switch (action.kind) {
        case 'capture': return player.capture(action);
        case 'move': return player.move(action);
        case 'clear': player.clear(action); break;
        case 'destroy': player.destroy(action); break;
        case 'attack': player.attack(action); break;
        case 'sacrifice': player.sacrifice(action.enemy); break;
    }
}

interface Kill { tick: number; target: string; shooter: number; weapon: string }

export function orders(game: any, actions: Pick<ActionsApi, 'orderUnits'>, kills: Kill[], scout: (target: any) => void): PlayerOrders {
    const local = game.localPlayer;
    const byId = (a: any, b: any) => a.id - b.id;
    const enemy = (name: string) => {
        const house = game.getPlayerByName(name);
        if (house === local || game.alliances.areAllied(local, house)) throw Error('Friendly target ' + name);
        return house;
    };
    const targets = ({ house, names, at }: Raid) => enemy(house).getOwnedObjects().filter((o: any) =>
        o.isSpawned && (o.isBuilding() || o.isVehicle() || o.isInfantry()) &&
        names.includes(o.name) && !o.rules.immune && (!at || o.tile.rx === at[0] && o.tile.ry === at[1])).sort(byId);
    const shooter = (house: any) => {
        const unit = house.getOwnedObjects().sort(byId).find((o: any) => o.isUnit() && o.rules.primary);
        if (!unit) throw Error('No attacker for ' + house.name);
        return { player: house, obj: unit };
    };
    return {
        capture({ house, names }) {
            const rules = game.rules.getObject('SENGINEER', ObjectType.Infantry);
            const buildings = names.map(name => {
                const list = targets({ kind: 'destroy', house, names: [name] });
                if (list.length !== 1 || !list[0].isBuilding()) throw Error('Expected one building ' + name);
                const building = list[0];
                const ids: number[] = [];
                for (const { rx, ry } of sites(building, 1, 5)) {
                    const tile = game.map.tiles.getByMapCoords(rx, ry);
                    if (!tile || game.map.getObjectsOnTile(tile).length ||
                        !game.map.terrain.getPassableSpeed(tile, rules.speedType, false, false)) continue;
                    const engineer = game.createUnitForPlayer(rules, local);
                    game.spawnObject(engineer, tile);
                    ids.push(engineer.id);
                    // Send escorts with the same capture order in case a defender shoots the first engineer.
                    if (ids.length === 3) break;
                }
                if (!ids.length) throw Error('No engineer position for ' + name);
                scout(building);
                actions.orderUnits(ids, OrderType.Capture, building.id);
                return building;
            });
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
        clear({ house, scope, spare }) {
            const owner = enemy(house);
            const killer = shooter(local);
            let spared = false;
            for (const o of owner.getOwnedObjects().sort(byId)) {
                if (!o.isSpawned || o.isDestroyed || o.rules.immune) continue;
                const eligible = o.isBuilding() ? scope !== 'units' :
                    scope !== 'buildings' && (o.isVehicle() || o.isInfantry());
                if (!eligible) continue;
                if (!spared && o.name === spare) {
                    spared = true;
                    continue;
                }
                game.destroyObject(o, killer);
            }
        },
        sacrifice(name) {
            const killer = shooter(enemy(name));
            // Re-sample after destruction releases crews and passengers.
            // ceiling: three generations of survivors. Event 11 decides whether the house is clear.
            for (let wave = 0; wave < 3; wave++) {
                const victims = local.getOwnedObjects().filter((o: any) => o.isSpawned).sort(byId);
                if (!victims.length) break;
                for (const o of victims) if (!o.isDestroyed && o.isSpawned) game.destroyObject(o, killer);
            }
        },
        destroy(raid) {
            const killer = shooter(local);
            for (const o of targets(raid).slice(0, raid.spareOne ? -1 : undefined)) if (!o.isDestroyed) game.destroyObject(o, killer);
        },
        attack(raid) {
            const list = targets(raid);
            if (list.length !== 1) throw Error('Expected one ' + raid.names + ', got ' + list.length);
            const target = list[0];
            const rules = game.rules.getObject(raid.unit, ObjectType.Vehicle);
            const ids: number[] = [];
            const ordered = new Set<number>();
            for (const { rx, ry } of sites(target, raid.distance ?? 3, 10)) {
                const tile = game.map.tiles.getByMapCoords(rx, ry);
                if (!tile || game.map.getObjectsOnTile(tile).length ||
                    !game.map.terrain.getPassableSpeed(tile, rules.speedType, false, false)) continue;
                const unit = game.createUnitForPlayer(rules, local);
                unit.veteranTrait.setVeteranLevel(VeteranLevel.Elite);
                game.spawnObject(unit, tile);
                // A rejected order must not get credit for an autonomous guard shot.
                const trait = unit.unitOrderTrait;
                const add = trait.addOrder;
                trait.addOrder = function(order: any, queue: boolean) {
                    if (order.orderType === OrderType.Attack && order.target.obj === target) ordered.add(unit.id);
                    return add.call(this, order, queue);
                };
                ids.push(unit.id);
                if (ids.length === (raid.count ?? 12)) break;
            }
            if (!ids.length) throw Error('No attack positions');
            game.events.subscribe(EventType.ObjectDestroy, ({ target: dead, attackerInfo: a }: any) => {
                // Prism fragments carry the parent shooter as destroyer, like Game.destroyObject.
                const shooter = a?.obj ?? a?.destroyer;
                if (dead === target && a?.weapon && a.player === local && ordered.has(shooter?.id)) {
                    kills.push({ tick: game.currentTick, target: target.name, shooter: shooter.id, weapon: a.weapon.rules.name });
                }
            });
            scout(target);
            orderAttack(actions, ids, target.id);
        },
    };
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

export function runMission(game: any, path: Step[], goal: 'win' | 'lose', limitTicks = 4000) {
    const factory = new ActionFactory();
    const name = game.localPlayer.name;
    new ActionFactoryReg().register(factory, game, name);
    const input = new ActionQueue();
    const turns = new SoloPlayTurnManager(game, game.localPlayer, input);
    const kills: Kill[] = [];
    const actions = new ActionsApi(game, factory, input, { name, getDebugMode: () => false });
    const drops: any[] = [];
    let landed = 0;
    if (path.some(step => step.action?.kind === 'capture')) {
        game.events.subscribe(EventType.ObjectSpawn, ({ gameObject: obj }: any) => {
            if (obj.owner === game.localPlayer && obj.rules?.engineer && obj.tileElevation > 0) drops.push(obj);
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
    });
    // Observe the action walk itself. A volatile trigger disappears and a persistent
    // trigger can fire more than once, so polling the instance list loses evidence.
    const manager = game.triggers;
    const execute = manager.executeActions;
    const fired = new Map<string, number>();
    manager.executeActions = function(instance: any, ...args: any[]) {
        const id = instance.trigger.id;
        if (!fired.has(id)) fired.set(id, game.currentTick);
        const previous = executing;
        executing = id;
        try {
            return execute.call(this, instance, ...args);
        } finally {
            executing = previous;
        }
    };
    const steps: { id: string; tick: number; level: number }[] = [];
    const advance = (done: () => boolean, until: number) => {
        while (!done() && game.status !== GameStatus.Ended && game.currentTick < Math.min(limitTicks, until)) {
            const tick = game.currentTick;
            turns.doGameTurn(0);
            if (game.currentTick !== tick + 1) throw Error('Stopped at ' + tick);
            if (game.currentTick % 200 === 0) Bun.gc(true);
        }
    };
    const player = orders(game, actions, kills, target => {
        const shroud = game.mapShroudTrait.getPlayerShroud(game.localPlayer);
        const visible = () => !shroud.isShrouded(target.tile, target.tileElevation);
        advance(visible, game.currentTick + 30);
        if (!visible() || locks.at(-1)) throw Error('Cannot order attack on ' + target.name);
    });
    turns.init();
    try {
        let opened = false;
        for (const { id, within, opening, prepare, action, evacuation } of path) {
            if (!opening && !opened) {
                const unlocked = () => locks.includes(true) && locks.at(-1) === false;
                advance(unlocked, limitTicks);
                if (!unlocked()) throw Error('Opening input lock ' + locks);
                opened = true;
            }
            const instance = manager.triggerInstances.get(id);
            if (!instance && !fired.has(id)) throw Error('Missing trigger definition ' + id);
            const deadline = game.currentTick + within;
            for (const order of [prepare, action].flat()) {
                if (!order) continue;
                if (!opened || locks.at(-1) || fired.has(id)) throw Error('Unexpected input or trigger state ' + id);
                if (order.kind === 'capture') landed = drops.filter(o => o.isSpawned && o.tileElevation === 0).length;
                const before = kills.length;
                const arrived = perform(player, order);
                steps.push({ id, tick: game.currentTick, level: order.kind === 'attack' || order.kind === 'move' || order.kind === 'capture' ? 2 : 1 });
                if (arrived) {
                    // Entering the tagged perimeter can fire the link before the destination.
                    const complete = () => arrived() || (order.kind === 'move' && fired.has(id));
                    advance(complete, deadline);
                    if (!complete()) throw missing(game, instance);
                }
                if (order.kind === 'attack') {
                    advance(() => kills.length > before || fired.has(id), deadline);
                    if (kills.length === before) throw Error('No ordered weapon kill for ' + id);
                }
                if (order.kind === 'clear') {
                    // Event 11 counts active vehicles and infantry plus significant buildings.
                    // A preparation may reserve one target for an ordered weapon kill.
                    const owner = game.getPlayerByName(order.house);
                    const remaining = order.spare ? 1 : 0;
                    const cleared = () =>
                        (order.scope === 'units' || ownedBuildingCount(owner, game.rules) === remaining) &&
                        (order.scope === 'buildings' || activeUnitInfantryCount(owner, game.rules) ===
                            (order.scope === 'units' ? remaining : 0));
                    advance(() => {
                        if (fired.has(id)) return true;
                        if (!cleared()) {
                            if (locks.at(-1)) throw Error('Input locked during clear ' + id);
                            perform(player, order);
                        }
                        // Keep sampling for new production until the event's next eight-tick poll.
                        return order !== action && cleared();
                    }, deadline);
                    if (!cleared()) throw missing(game, instance);
                }
            }
            advance(() => fired.has(id), deadline);
            if (!fired.has(id)) throw missing(game, instance);
            if (evacuation) {
                // Script 14 boards the passenger, then 37 removes the team.
                const departed = () => boarded.has(evacuation) && !boarded.get(evacuation).isSpawned;
                advance(departed, deadline);
                if (!departed()) throw Error('Missing evacuation ' + evacuation + ' after ' + id);
            }
            if (!action) steps.push({ id, tick: fired.get(id)!, level: 0 });
        }
        if (!opened || locks.at(-1) !== !!path.at(-1)?.finalLock || locks.some((locked, i) => locked !== (i % 2 === 0))) {
            throw Error('Unpaired input locks ' + locks);
        }
        const links = path.map(({ id }) => [id, fired.get(id)!] as const);
        const sequence = [...fired.keys()].filter(id => path.some(step => step.id === id));
        if (path.some(({ id }, i) => sequence[i] !== id)) throw Error('Out of order ' + sequence);
        advance(() => game.status === GameStatus.Ended, limitTicks);
        if (game.localResult !== goal || game.status !== GameStatus.Ended) throw Error('Result ' + game.localResult);
        return { steps, links, locks, kills, landed, boarded: [...boarded.keys()], result: game.localResult, tick: game.currentTick };
    } finally {
        manager.executeActions = execute;
        turns.dispose();
    }
}
