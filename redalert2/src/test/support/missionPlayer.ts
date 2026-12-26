import { AutoRepairTrait } from '@/game/gameobject/trait/AutoRepairTrait';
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
// Revisit the opening after losses. Flak cannons need fifty power each.
const plan = ['NAPOWR', 'NAHAND', 'NAWEAP', 'NAPOWR', 'NAPOWR', 'NARADR',
    'NAPOWR', 'NATECH', 'NAPOWR', 'NAPOWR', 'NAINDP', 'NAWEAP', 'NAPOWR', 'NADEPT', 'NAWEAP'];
// 08916D7C and 0891670C pay only after the last survivor dies.
const rewards = [{ rx: 75, ry: 101 }, { rx: 86, ry: 54 }];
// sov06lmd [Structures], in moonHouses order. Scout the original sites even
// if the enemy has sold, lost or replaced a building under the shroud.
const bases = [
    [[77, 110], [77, 106], [73, 106], [77, 101], [69, 100], [65, 99], [66, 95], [71, 93], [74, 93]],
    [[84, 62], [88, 61], [88, 56], [78, 58], [76, 51], [79, 50], [81, 47]],
    [[47, 39], [37, 38], [30, 35], [26, 39], [29, 47], [23, 46], [20, 48], [26, 60],
        [12, 44], [18, 34], [28, 26], [34, 28], [36, 25], [40, 16], [45, 14], [48, 21], [59, 24]],
].map(points => points.map(([rx, ry]) => ({ tile: { rx, ry } })));
const tanks = ['HTNK', 'APOC'];
const antiAir = ['HTK', 'LUNR', 'APOC'];
const defences = ['NAFLAK', 'NAFLAK', 'NALASR', 'NAFLAK', 'NAFLAK', 'NALASR',
    'NAFLAK', 'NAFLAK', 'NALASR', 'NAFLAK', 'NAFLAK', 'NALASR'];

export function* sites(anchor: any, first: number, last: number) {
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
    for (const [dx, dy] of [[-5, -4], [-1, -6], [-6, 0], [3, -5], [-5, 4], [0, -4]]) {
        yield { rx: yard.tile.rx + dx, ry: yard.tile.ry + dy };
    }
    yield* sites(yard, 4, 9);
}

const byId = (a: any, b: any) => a.id - b.id;
const id = (o: any) => o.id;
// Math.hypot differs in its last bits between V8 and JSC, and one tie then changes the whole game. sqrt does not.
const distance = (a: any, b: any) => Math.sqrt((a.tile.rx - b.tile.rx) ** 2 + (a.tile.ry - b.tile.ry) ** 2);

export function orderAttack(actions: Pick<ActionsApi, 'orderUnits'>, ids: number[], target: number) {
    actions.orderUnits(ids, OrderType.Attack, target);
}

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

    const shroud = game.mapShroudTrait.getPlayerShroud(player);
    const seen = (o: any) => !shroud.isShrouded(o.tile, o.tileElevation);
    const army = new Set<number>();
    let houseIndex = 0;
    let waypoint = 0;
    let gathering = 0;
    let leaving = false;
    let sweepUntil = 0;
    let sold = false;
    const collecting = new Map<number, number>();
    const rally = { tile: { rx: 99, ry: 120 } };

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
        const enemies = moonHouses.map(h => game.getPlayerByName(h).getOwnedObjects().filter(seen));
        const threats = enemies.flat().filter(o =>
            ['MIND', 'YAPSYT', 'LTNK', 'YTNK', 'LUNR', 'DISK', 'YAGGUN', 'TELE'].includes(o.name)).sort(byId);
        if (!yard && tick < 3000) {
            const mind = threats.find(o => o.name === 'MIND' && o.tile.rx > 100);
            if (tick >= 900 && mind) {
                orderAttack(actions, units.filter((o: any) => o.name === 'LUNR').map(id), mind.id);
            }
            const mcv = has('SMCV');
            if (mcv && tick >= 1500 && tick % 150 === 0) deploy(mcv);
            return;
        }
        for (const o of owned) {
            if (o.isBuilding() && o.rules.repairable && o.rules.clickRepairable &&
                o.healthTrait.health < 100 && o.traits.get(AutoRepairTrait).isDisabled()) {
                actions.toggleRepairWrench(o.id);
            }
        }
        if (!sold && houseIndex === 2 && player.credits < 1600 && has('NAWEAP')) {
            sold = true;
            const keep = has('NAWEAP');
            for (const o of owned) {
                if (o !== keep && ['NAHAND', 'NAWEAP', 'NARADR', 'NALASR'].includes(o.name)) {
                    actions.sellBuilding(o.id);
                }
            }
        }
        if (yard && !sold) {
            const missing = (list: string[]) => list.find((type, i) =>
                count(type) < list.slice(0, i + 1).filter(t => t === type).length &&
                production.isAvailableForProduction(game.rules.getBuilding(type)));
            build(QueueType.Structures, missing(plan), sites(yard, 3, 15));
            build(QueueType.Armory, has('NAHAND') ? missing(defences) : undefined, front(yard));
        }
        if (!sold && has('NARADR') && count('DESO') < 2 && !production.getQueue(QueueType.Infantry).currentSize) {
            actions.queueForProduction(QueueType.Infantry, ObjectType.Infantry, 'DESO', 1);
        }
        const armor = count('HTNK') + count('APOC');
        const plant = has('NAINDP');
        if (has('NAWEAP') && player.credits >= (plant ? 675 : 900) && production.getQueue(QueueType.Vehicles).currentSize < 2) {
            // Cover the opening with flak tracks, then buy the heavy tanks at the plant rate.
            const heavy = plant && has('NATECH') && count('APOC') * 3 < armor && player.credits >= 1400;
            const vehicle = count('HTK') < 6 ? 'HTK' : heavy ? 'APOC' : 'HTNK';
            actions.queueForProduction(QueueType.Vehicles, ObjectType.Vehicle, vehicle, 1);
        }
        if (!units.length || tick % 60) return;
        const reserve = (type: string, size: number) =>
            units.filter((o: any) => o.name === type && !army.has(o.id)).slice(0, size);
        const guard = new Set([...reserve('HTK', 3), ...reserve('HTNK', 1)]);
        const mobile = units.filter((o: any) => !guard.has(o) && o.name !== 'DESO');
        if (!leaving && (armor >= 36 || tick >= 24000 || player.credits <= 2500)) {
            leaving = true;
            gathering = tick + 600;
        }
        // ceiling: stop chasing scattered survivors after 30 seconds at 15 ticks/s.
        // A visible straggler can otherwise lead the whole column back to our yard.
        const objectives = () => enemies[houseIndex]?.filter((o: any) => moonObjectives.includes(o.name));
        let targetList = objectives();
        while (houseIndex < moonHouses.length && game.triggers.getLocalVariable(houseIndex + 1)) {
            if (houseIndex < rewards.length) {
                if (!sweepUntil) sweepUntil = tick + 450;
                const survivors = enemies[houseIndex];
                if (tick < sweepUntil && survivors.length) {
                    targetList = survivors;
                    break;
                }
                collecting.set(houseIndex, tick + 1200);
            }
            houseIndex++;
            waypoint = 0;
            sweepUntil = 0;
            gathering = tick + (houseIndex === 2 ? 1800 : 1200);
            rally.tile = houseIndex === 1 ? { rx: 81, ry: 80 } : { rx: 63, ry: 51 };
            targetList = objectives();
        }
        if (!targetList) return;
        let force = mobile.filter((o: any) => army.has(o.id));
        if (leaving && (tick <= gathering || force.length < 5)) {
            for (const o of mobile) army.add(o.id);
            force = mobile;
        }
        const median = (key: 'rx' | 'ry') => force.map((o: any) => o.tile[key])
            .sort((a: number, b: number) => a - b)[Math.floor(force.length / 2)];
        const center = force.length ? { tile: { rx: median('rx'), ry: median('ry') } } : rally;
        const nearest = (at: any) => (a: any, b: any) => distance(at, a) - distance(at, b) || byId(a, b);
        const target = targetList.sort(nearest(center))[0];
        const route = bases[houseIndex];
        if (!target && force.length && tick >= gathering) {
            if (distance(center, route[waypoint]) <= 5) waypoint = (waypoint + 1) % route.length;
            // Skip sites we already explored while fighting a visible target.
            for (let i = 0; i < route.length; i++) {
                const { rx, ry } = route[waypoint].tile;
                if (shroud.isShrouded(game.map.tiles.getByMapCoords(rx, ry))) break;
                waypoint = (waypoint + 1) % route.length;
            }
        }
        const scout = route[waypoint];
        const detached = new Set<number>();
        for (const [index, until] of collecting) {
            if (tick > until) continue;
            const { rx, ry } = rewards[index];
            const tile = game.map.tiles.getByMapCoords(rx, ry);
            if (shroud.isShrouded(tile)) continue;
            if (!game.map.getGroundObjectsOnTile(tile).some((o: any) => o.isOverlay() && o.rules.crate)) continue;
            const tank = force.filter((o: any) => tanks.includes(o.name) && !detached.has(o.id))
                .sort(nearest({ tile }))[0];
            if (tank) {
                actions.orderUnits([tank.id], OrderType.Move, rx, ry);
                detached.add(tank.id);
            }
        }
        const depot = has('NADEPT');
        if (depot && tick + 600 < gathering && player.credits > 0) {
            for (const o of force) {
                if (!tanks.includes(o.name) || o.healthTrait.health >= 55 || detached.has(o.id)) continue;
                if (tick % 300 === 0) actions.orderUnits([o.id], OrderType.Dock, depot.id);
                detached.add(o.id);
            }
        }
        // Concentrate the column's fire before the leading tanks can be turned.
        const focus = threats.filter(o => ['MIND', 'YAPSYT', 'YAGGUN'].includes(o.name) && distance(o, center) <= 14)
            .sort(nearest(center))[0];
        const groups = new Map<any, number[]>();
        for (const unit of units) {
            if (detached.has(unit.id)) continue;
            const attacking = army.has(unit.id);
            let best: any;
            let score = Infinity;
            for (const enemy of threats) {
                const air = enemy.name === 'DISK' || enemy.name === 'LUNR';
                if (air && !antiAir.includes(unit.name)) continue;
                if (enemy.isBuilding() && unit.name === 'DESO') continue;
                const d = distance(unit, enemy);
                // Everyone at home answers an attack on the base.
                const raid = !attacking && yard && !enemy.isBuilding() && distance(enemy, yard) <= 16;
                if (d > 11 && !raid) continue;
                const cost = d + (['MIND', 'YAPSYT'].includes(enemy.name) ? 0 : air ? 12 : 24);
                if (cost < score) {
                    best = enemy;
                    score = cost;
                }
            }
            if (attacking && focus && distance(unit, center) <= 15 && tick >= gathering) best = focus;
            if (!best) {
                if (!attacking) continue;
                best = tick < gathering ? rally : target ?? scout;
                if (['DISK', 'LUNR'].includes(best.name) && !antiAir.includes(unit.name)) continue;
                if (best === rally && distance(unit, rally) < 5) continue;
            }
            if (!groups.has(best)) groups.set(best, []);
            groups.get(best)!.push(unit.id);
        }
        for (const [enemy, ids] of groups) {
            if (enemy !== rally && enemy !== scout) orderAttack(actions, ids, enemy.id);
            else actions.orderUnits(ids, OrderType.Move, enemy.tile.rx, enemy.tile.ry);
        }
    };
}
