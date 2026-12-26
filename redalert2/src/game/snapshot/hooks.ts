import { ReturnOreTask } from '../gameobject/task/harvester/ReturnOreTask';
import { HarvesterStatus } from '../gameobject/trait/HarvesterTrait';
import { TaskGroup } from '../gameobject/task/system/TaskGroup';
import { PackBuildingTask } from '../gameobject/task/morph/PackBuildingTask';
import { Graph, GraphNode } from '@/util/Graph';
import { GatherOreTask } from '../gameobject/task/harvester/GatherOreTask';
import { CallbackTask } from '../gameobject/task/system/CallbackTask';
import { WaitMinutesTask } from '../gameobject/task/system/WaitMinutesTask';
import { MoveResult } from '../gameobject/trait/MoveTrait';
import { EventDispatcher } from '@/util/event';
import { QuadTree } from '@/util/QuadTree';
import { Traits } from '../Traits';
import { WeaponTargeting } from '../WeaponTargeting';
import { Terrain } from '../map/Terrain';

// ceiling: campaign play before screen attachment. A skirmish needs bot state
// and its own subscription hooks before it can use these bindings.
// All subscriptions below are installed by GameFactory, Game.init and Game.start.
// Keep their owners and the dispatcher instances that the unsubscribe closures use.
export function bindings(game: any) {
    const anchors = new Map<any, string>();
    const keep = new Map<any, Set<string>>();
    function anchor(path: string, value: any, ...fields: string[]) {
        if (!value || anchors.has(value)) return;
        anchors.set(value, path);
        for (const key of Object.keys(value)) {
            if (value[key] instanceof EventDispatcher) fields.push(key);
        }
        keep.set(value, new Set(fields));
    }
    function traits(path: string, owner: any) {
        owner.traits?.getAll().forEach((trait: any, i: number) => anchor(path + '.traits.' + i, trait));
    }
    anchor('game', game);
    anchor('world', game.world);
    anchor('events', game.events, 'dispatchersByType');
    anchor('triggers', game.triggers, 'disposables', 'cellView');
    anchor('botManager', game.botManager, 'disposables', 'botDebugIndex', 'actionLogger');
    anchor('map', game.map);
    anchor('terrain', game.map?.terrain);
    anchor('bridges', game.map?.bridges);
    anchor('mapBounds', game.map?.mapBounds);
    anchor('tileOccupation', game.map?.tileOccupation);
    anchor('shroud', game.mapShroudTrait);
    traits('game', game);
    for (const key of ['teamTypeArray', 'scriptTypeArray', 'taskForceArray']) {
        // TypeArray is module-private. The fresh instance supplies its prototype and allocator.
        anchor('teamData.' + key, game.teamData?.[key], 'allocate');
    }
    game.playerList?.getAll().forEach((player: any, i: number) => {
        const path = 'players.' + i;
        anchor(path, player);
        traits(path, player);
        anchor(path + '.worker', game.constructionWorkers.get(player), 'disposables');
        anchor(path + '.production', player.production);
        player.production?.queues.forEach((queue: any, key: number) => anchor(path + '.queue.' + key, queue));
    });
    return { anchors, keep };
}

// ceiling: both loaders must supply the same data and collection order.
// Add content IDs before supporting snapshots across data revisions.
// Paths use distinct segments for property names and collection positions.
// Traverse only data properties so saving cannot run a getter or populate a cache.
export function references(game: any) {
    const paths = new Map<object, string>();
    function add(value: any, path: string) {
        if (value && typeof value === 'object' && !paths.has(value)) paths.set(value, path);
    }
    add(game.rules, 'rules');
    add(game.art, 'art');
    add(game.ai, 'ai');
    add(game.engine, 'engine');
    add(game.map?.mapFile, 'mapFile');
    add(game.map?.tiles?.tileSets, 'tileSets');
    for (const [value, path] of paths) {
        if (ArrayBuffer.isView(value)) continue;
        let i = 0;
        if (value instanceof Map) {
            for (const [key, item] of value) {
                add(key, path + '/k' + i);
                add(item, path + '/v' + i++);
            }
        } else if (value instanceof Set) {
            for (const item of value) add(item, path + '/s' + i++);
        }
        for (const key of Object.keys(value)) {
            add(Object.getOwnPropertyDescriptor(value, key)?.value, path + '/.' + key.replace(/~/g, '~0').replace(/\//g, '~1'));
        }
    }
    return paths;
}

export function omit(owner: any, key: string, keep?: Set<string>) {
    if (keep?.has(key)) return true;
    if (key === 'traitsByTypeCache' && owner instanceof Traits) return true;
    if (key === 'targetChecks' && owner instanceof WeaponTargeting) return true;
    return false;
}

export function afterRestore(value: any, getKey: Function) {
    if (value instanceof Traits) (value as any).traitsByTypeCache = new Map();
    if (value instanceof WeaponTargeting) {
        const targeting = value as any;
        targeting.targetChecks = [];
        targeting.initConditions();
    }
    if (value instanceof QuadTree) {
        (value as any).config.getKey = getKey;
    }
}

// Path search breaks ties in neighbor order. A rebuild loses the order
// left by temporary blockers, even if it produces the same set of edges.
type NodeData = { tile: { id: string }; onBridge?: object; islandId?: number };
type Road = { graph: Graph<NodeData>; allowOffMap: boolean };

export function packGraphs(graphs: Map<string, Road>) {
    const tiles: NodeData['tile'][] = [];
    const indices = new Map<object, number>();
    const entries = Array.from(graphs, ([key, { graph, allowOffMap }]) => {
        const ids = new Map<GraphNode<NodeData>, number>();
        const bridges = new Map<number, object>();
        graph.forEachNode(node => ids.set(node, ids.size));
        const data: number[] = [];
        for (const [node, id] of ids) {
            const { tile, onBridge, islandId } = node.data;
            if (!indices.has(tile)) {
                indices.set(tile, tiles.length);
                tiles.push(tile);
            }
            if (onBridge) bridges.set(id, onBridge);
            // Island numbers start at one. Deltas keep nearby links small.
            data.push(indices.get(tile)!, islandId ?? 0, node.neighbors.size);
            for (const neighbor of node.neighbors) data.push(ids.get(neighbor)! - id);
        }
        return { key, allowOffMap, bridges, data: new Int32Array(data) };
    });
    return { tiles, entries };
}

export function restoreGraphs(terrain?: Terrain) {
    if (!terrain) return;
    const { tiles, entries } = (terrain as any).passabilityGraphs as ReturnType<typeof packGraphs>;
    const graphs = new Map<string, Road>();
    for (const { key, allowOffMap, bridges, data } of entries) {
        const graph = new Graph<NodeData>();
        const nodes: GraphNode<NodeData>[] = [];
        for (let i = 0; i < data.length; i += 3 + data[i + 2]) {
            const tile = tiles[data[i]];
            const onBridge = bridges.get(nodes.length);
            nodes.push(graph.addNode(tile.id + (onBridge ? '_bridge' : ''), {
                tile, onBridge, islandId: data[i + 1] || undefined,
            }));
        }
        let cursor = 0;
        nodes.forEach((node, id) => {
            cursor += 2;
            const count = data[cursor++];
            // addLink would also insert the reverse edge ahead of its turn.
            for (let j = 0; j < count; j++) node.neighbors.add(nodes[id + data[cursor++]]);
        });
        graphs.set(key, { graph, allowOffMap });
    }
    (terrain as any).passabilityGraphs = graphs;
}

// GatherOreTask queues its five-second retry as a child. Its one-second
// wait-tile callback belongs to the unit queue and is not a child.
export function bindCallbacks(owner: any, callbacks: Map<Function, any>) {
    if (owner instanceof GatherOreTask || owner instanceof ReturnOreTask ||
        (owner instanceof TaskGroup && owner.children[0] instanceof PackBuildingTask)) {
        for (const child of owner.children) {
            if (child instanceof CallbackTask) callbacks.set((child as any).cb, owner);
        }
    }
}

export function taskCallback(owner: any, game: any) {
    if (owner instanceof TaskGroup) {
        // ceiling: SellTrait is the only caller of ConstructionWorker.unplace.
        // The refund inputs must remain stable while the building packs.
        return (building: any) => {
            const refund = building.rules.wall ? 0 : game.sellTrait.computeRefundValue(building);
            game.unspawnObject(building);
            game.sellTrait.afterObjectUnspawned(building, refund);
        };
    }
    if (owner instanceof ReturnOreTask) {
        return (unit: any) => {
            const result = unit.moveTrait.lastMoveResult;
            if (result === MoveResult.Fail) {
                unit.harvesterTrait.status = HarvesterStatus.LookingForRefinery;
            } else if ((owner as any).reservedDockNumber === undefined) {
                if (result === MoveResult.CloseEnough) owner.children.push(new WaitMinutesTask(5 / 60));
                if (result === MoveResult.Success) owner.children.push(new WaitMinutesTask(2 / 60));
            }
        };
    }
    return (unit: any) => {
        if (![MoveResult.Success, MoveResult.CloseEnough, MoveResult.Cancel].includes(unit.moveTrait.lastMoveResult)) {
            owner.children.push(new WaitMinutesTask(5 / 60));
        }
    };
}
