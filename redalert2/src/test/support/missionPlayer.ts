import { ObjectType } from '@/engine/type/ObjectType';
import { ActionsApi } from '@/game/api/ActionsApi';
import { GameApi } from '@/game/api/GameApi';
import { OrderType } from '@/game/order/OrderType';
import { QueueStatus, QueueType } from '@/game/player/production/ProductionQueue';
import type { ActionFactory } from '@/game/action/ActionFactory';
import type { ActionQueue } from '@/game/action/ActionQueue';

export const moonHouses = ['Americans', 'Alliance', 'YuriCountry'];
// Event 57 in 08B8E03C, 08BE205C and 08BEB06C, indices 300..303 and 354.
export const moonObjectives = ['YACNST', 'YAPOWR', 'YABRCK', 'YAWEAP', 'YACOMD'];
const plan = ['NAPOWR', 'NAHAND', 'NAWEAP', 'NARADR', 'NATECH', 'NAINDP'];

function* sites(anchor: any, first: number, last: number) {
    for (let r = first; r <= last; r++) {
        for (let dx = -r; dx <= r; dx++) {
            for (let dy = -r; dy <= r; dy++) {
                if (Math.max(Math.abs(dx), Math.abs(dy)) === r) {
                    yield { rx: anchor.tile.rx + dx, ry: anchor.tile.ry + dy };
                }
            }
        }
    }
}

function* front(yard: any) {
    for (let dx = -6; dx <= 6; dx++) {
        for (let dy = -6; dy <= 6; dy++) yield { rx: yard.tile.rx + dx, ry: yard.tile.ry + dy };
    }
}

const byId = (a: any, b: any) => a.id - b.id;
const id = (o: any) => o.id;
const distance = (o: any) => Math.hypot(o.tile.rx - 112, o.tile.ry - 135);

// ceiling: a fixed opening and attack schedule for sov06lmd on Normal. Call before each turn.
export function missionPlayer(game: any, name: string, factory: ActionFactory, queue: ActionQueue, goal: 'win' | 'lose') {
    const actions = new ActionsApi(game, factory, queue, { name, getDebugMode: () => false });
    const api = new GameApi(game, true);
    const player = game.getPlayerByName(name);
    const production = player.production;

    function build(kind: QueueType, next: string | undefined, positions: Iterable<{ rx: number; ry: number }>) {
        const line = production.getQueue(kind);
        if (next && line.status === QueueStatus.Idle) {
            actions.queueForProduction(kind, ObjectType.Building, next, 1);
        }
        if (line.status !== QueueStatus.Ready) return;
        const ready = line.getFirst().rules.name;
        for (const tile of positions) {
            if (api.canPlaceBuilding(name, ready, tile)) {
                actions.placeBuilding(ready, tile.rx, tile.ry);
                return;
            }
        }
    }

    function deploy(mcv: any) {
        const worker = game.getConstructionWorker(player);
        for (const { rx, ry } of sites(mcv, 0, 20)) {
            const tile = game.map.tiles.getByMapCoords(rx, ry);
            if (!tile || !worker.canPlaceAt(mcv.rules.deploysInto, tile, { ignoreObjects: [mcv], ignoreAdjacent: true })) continue;
            if (tile === mcv.tile) actions.orderUnits([mcv.id], OrderType.DeploySelected);
            else actions.orderUnits([mcv.id], OrderType.Move, rx, ry);
            return;
        }
    }

    return () => {
        const tick = game.currentTick;
        if (tick % 30) return;
        const owned = player.getOwnedObjects().sort(byId);
        const units = owned.filter((o: any) => !o.isBuilding());
        if (goal === 'lose') {
            if (units.length && tick % 180 === 0) actions.orderUnits(units.map(id), OrderType.Move, 81, 108);
            return;
        }

        const has = (type: string) => owned.find((o: any) => o.name === type);
        const count = (type: string) => owned.filter((o: any) => o.name === type).length;
        const yard = has('NACNST');
        const minds = game.getPlayerByName('YuriCountry').getOwnedObjects()
            .filter((o: any) => o.name === 'MIND').sort(byId);
        if (!yard && tick < 3000) {
            const mind = minds.find((o: any) => o.tile.rx > 100);
            if (tick === 900 && mind) {
                actions.orderUnits(units.filter((o: any) => o.name === 'LUNR').map(id), OrderType.Attack, mind.id);
            }
            const mcv = has('SMCV');
            if (mcv && tick >= 1500 && tick % 150 === 0) deploy(mcv);
            return;
        }
        if (yard) {
            const next = has('NAHAND') && count('NAPOWR') < 5 ? 'NAPOWR'
                : plan.find(type => !has(type)) ?? (count('NAWEAP') < 3 ? 'NAWEAP' : undefined);
            build(QueueType.Structures, next, sites(yard, 3, 12));
            build(QueueType.Armory, has('NAHAND') && count('NAFLAK') < 4 ? 'NAFLAK' : undefined, front(yard));
        }
        if (has('NAWEAP') && production.getQueue(QueueType.Vehicles).currentSize === 0 && tick % 150 === 0) {
            const vehicle = tick < 8000 ? 'HTK' : tick < 13000 ? 'APOC' : 'HTNK';
            actions.queueForProduction(QueueType.Vehicles, ObjectType.Vehicle, vehicle, 2);
        }

        if (tick < 27000) {
            const mind = minds.find((o: any) => o.tile.rx > 85 && o.tile.ry > 108);
            if (mind && tick % 90 === 0) {
                const guards = units.filter((o: any) => ['DRON', 'LUNR'].includes(o.name));
                if (guards.length) actions.orderUnits(guards.map(id), OrderType.Attack, mind.id);
            }
            return;
        }
        if (!units.length || tick % 60) return;
        for (const house of moonHouses) {
            const target = game.getPlayerByName(house).getOwnedObjects()
                .filter((o: any) => moonObjectives.includes(o.name) || o.name === 'YAPSYT')
                .sort((a: any, b: any) => distance(a) - distance(b) || byId(a, b))[0];
            if (target) {
                const shroud = game.mapShroudTrait.getPlayerShroud(player);
                const seen = (o: any) => !shroud.isShrouded(o.tile, o.tileElevation);
                const threats = moonHouses.flatMap(h => game.getPlayerByName(h).getOwnedObjects())
                    .filter(o => ['MIND', 'YAPSYT', 'LTNK', 'YTNK', 'LUNR', 'DISK', 'YAGGUN'].includes(o.name) && seen(o))
                    .sort(byId);
                const groups = new Map<any, number[]>();
                for (const unit of units) {
                    const aa = unit.name !== 'HTNK';
                    let best = target;
                    let score = 100;
                    for (const enemy of threats) {
                        const air = ['LUNR', 'DISK'].includes(enemy.name);
                        if (!aa && air) continue;
                        const d = Math.hypot(enemy.tile.rx - unit.tile.rx, enemy.tile.ry - unit.tile.ry);
                        if (d > 9) continue;
                        const cost = d + (air || ['MIND','YAPSYT'].includes(enemy.name) ? 0 : 5);
                        if (cost < score) {
                            best = enemy;
                            score = cost;
                        }
                    }
                    if (!groups.has(best)) groups.set(best, []);
                    groups.get(best)!.push(unit.id);
                }
                for (const [enemy, ids] of groups) {
                    if (seen(enemy)) actions.orderUnits(ids, OrderType.Attack, enemy.id);
                    else actions.orderUnits(ids, OrderType.Move, enemy.tile.rx, enemy.tile.ry);
                }
                return;
            }
        }
    };
}
