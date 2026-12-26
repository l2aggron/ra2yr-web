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
import type { Action, Attack, Step } from './missionSteps';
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

type Raid = Exclude<Action, { kind: 'sacrifice' }>;
interface PlayerOrders {
    destroy(action: Raid): void;
    attack(action: Attack): void;
    sacrifice(enemy: string): void;
}

export function perform(player: PlayerOrders, action: Action) {
    switch (action.kind) {
        case 'destroy': return player.destroy(action);
        case 'attack': return player.attack(action);
        case 'sacrifice': return player.sacrifice(action.enemy);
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
    const targets = ({ house, names, at }: Raid) => [...enemy(house).buildings].filter(o =>
        names.includes(o.name) && !o.rules.immune && (!at || o.tile.rx === at[0] && o.tile.ry === at[1])).sort(byId);
    const shooter = (house: any) => {
        const unit = house.getOwnedObjects().sort(byId).find((o: any) => o.isUnit() && o.rules.primary);
        if (!unit) throw Error('No attacker for ' + house.name);
        return { player: house, obj: unit };
    };
    return {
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
            for (const o of targets(raid)) if (!o.isDestroyed) game.destroyObject(o, killer);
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
            case 11: current = [ownedBuildingCount(valueHouse, game.rules), activeUnitInfantryCount(valueHouse, game.rules)]; break;
            case 13: current = (game.currentTick - timer.start) + '/' + timer.duration; break;
            case 36: current = game.triggers.getLocalVariable(n); break;
            case 48: current = targets.map((o: any) => [o.name, o.owner?.name, 'alive=' + !o.isDestroyed, o.healthTrait.health]); break;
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
    const locks: boolean[] = [];
    game.events.subscribe(EventType.TriggerInputLock, (e: any) => locks.push(e.locked));
    // Observe the action walk itself. A volatile trigger disappears and a persistent
    // trigger can fire more than once, so polling the instance list loses evidence.
    const manager = game.triggers;
    const execute = manager.executeActions;
    const fired = new Map<string, number>();
    manager.executeActions = function(instance: any, ...args: any[]) {
        const id = instance.trigger.id;
        if (!fired.has(id)) fired.set(id, game.currentTick);
        return execute.call(this, instance, ...args);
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
        advance(() => locks.includes(true) && locks.at(-1) === false, limitTicks);
        if (!locks.includes(true) || locks.at(-1) !== false) throw Error('Opening input lock ' + locks);
        for (const { id, within, prepare, action } of path) {
            const instance = manager.triggerInstances.get(id);
            if (!instance && !fired.has(id)) throw Error('Missing trigger definition ' + id);
            const before = kills.length;
            for (const order of [prepare, action]) {
                if (!order) continue;
                if (locks.at(-1) || fired.has(id)) throw Error('Unexpected input or trigger state ' + id);
                perform(player, order);
                steps.push({ id, tick: game.currentTick, level: order.kind === 'attack' ? 2 : 1 });
            }
            advance(() => fired.has(id), game.currentTick + within);
            if (!fired.has(id)) throw missing(game, instance);
            if (!action) steps.push({ id, tick: fired.get(id)!, level: 0 });
            if (action?.kind === 'attack' && kills.length === before) throw Error('No ordered weapon kill for ' + id);
        }
        if (locks.at(-1) || locks.some((locked, i) => locked !== (i % 2 === 0))) {
            throw Error('Unpaired input locks ' + locks);
        }
        const links = path.map(({ id }) => [id, fired.get(id)!] as const);
        const sequence = [...fired.keys()].filter(id => path.some(step => step.id === id));
        if (path.some(({ id }, i) => sequence[i] !== id)) throw Error('Out of order ' + sequence);
        advance(() => game.status === GameStatus.Ended, limitTicks);
        if (game.localResult !== goal || game.status !== GameStatus.Ended) throw Error('Result ' + game.localResult);
        return { steps, links, locks, kills, result: game.localResult, tick: game.currentTick };
    } finally {
        manager.executeActions = execute;
        turns.dispose();
    }
}
