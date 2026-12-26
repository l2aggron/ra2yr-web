import { AiDifficulty } from '../gameopts/GameOpts';
import { DummyBot } from '../bot/DummyBot';
import { BuiltInBotAdapter } from '../ai/thirdpartbot/builtIn/BuiltInBotAdapter';
import { BuiltInBot } from '../ai/thirdpartbot/builtIn/bot/bot';
import { BOT_DOCTRINES, OPENING_BOOKS, COUNTRY_FLAVOR } from '../ai/thirdpartbot/builtIn/bot/strategy/doctrines';
import { BOT_PERSONALITIES, EASY_BOT_PROFILE, NORMAL_BOT_PROFILE, BRUTAL_BOT_PROFILE } from '../ai/thirdpartbot/builtIn/botProfiles';
import { BUILDING_NAME_TO_RULES, COLLECTOR_RULES } from '../ai/thirdpartbot/builtIn/bot/logic/building/buildingRules';
import { DeployerTrait } from '../gameobject/trait/DeployerTrait';
import { resolveDeployingAnimArt } from '../art/animDuration';
import { Graph, GraphNode } from '@/util/Graph';
import { EventDispatcher } from '@/util/event';
import { QuadTree } from '@/util/QuadTree';
import { ProductionTrait } from '../trait/ProductionTrait';
import { Traits } from '../Traits';
import { WeaponTargeting } from '../WeaponTargeting';
import { Terrain } from '../map/Terrain';
import { MapShroud } from '../map/MapShroud';
import { ObjectPosition } from '../gameobject/ObjectPosition';

// Only these record fields have exclusively screen listeners. Mixed dispatchers
// belong to anchors and retain the fresh game's simulation subscriptions.
export function isScreenEvent(owner: any, key: string, value: unknown) {
    return value instanceof EventDispatcher && (
        (key === '_onPositionChange' && owner instanceof ObjectPosition) ||
        (key === '_onChange' && owner instanceof MapShroud)
    );
}

export function canSnapshot(game: any): boolean {
    // A Custom slot can resolve to a different adapter after an upload.
    for (const ai of game.gameOpts?.aiPlayers ?? []) {
        if (ai?.difficulty === AiDifficulty.Custom) return false;
    }
    for (const adapter of game.botManager?.bots?.values() ?? []) {
        if (adapter instanceof DummyBot) continue;
        if (!(adapter instanceof BuiltInBotAdapter) || !((adapter as any).innerBot instanceof BuiltInBot)) return false;
    }
    return true;
}

// ceiling: restore after start and before screen attachment. Uploaded bots
// have opaque state and must use replay saves.
// All subscriptions below are installed by GameFactory, Game.init and Game.start.
// Keep their owners and the dispatcher instances that the unsubscribe closures use.
export function bindings(game: any) {
    if (!canSnapshot(game)) throw Error('Cannot snapshot an uploaded bot');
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
    anchor('speed', game.speed);
    anchor('desiredSpeed', game.desiredSpeed);
    anchor('debugText', game.debugText);
    anchor('world', game.world);
    anchor('events', game.events, 'dispatchersByType');
    anchor('triggers', game.triggers, 'disposables', 'cellView');
    anchor('botManager', game.botManager, 'disposables', 'botDebugIndex', 'actionLogger');
    anchor('botManager.queue', game.botManager?.actionQueue);
    anchor('botManager.api', game.botManager?.gameApi);
    anchor('botManager.mapApi', game.botManager?.gameApi?.mapApi);
    anchor('botManager.rulesApi', game.botManager?.gameApi?.rulesApi);
    // The bounds listener retains PlayerData.startLocation. Scouting
    // excludes that spawn by identity when it rebuilds the queue.
    game.botManager?.gameApi?.mapApi?.cachedStartingLocations?.forEach((point: object, i: number) =>
        anchor('botManager.spawn.' + i, point));
    let index = 0;
    for (const adapter of game.botManager?.bots?.values() ?? []) {
        const path = 'bots.' + index++;
        anchor(path, adapter, 'debugMode');
        const bot = adapter.innerBot ?? adapter;
        // The debug list can still point at obsolete grids after a bounds
        // change. The fresh list already references the anchored grids.
        anchor(path + '.inner', bot, '_debugGridCaches', 'debugMode');
        for (const key of ['actionsApi', 'productionApi', 'logger']) anchor(path + '.' + key, bot[key]);
        const awareness = bot.matchAwareness;
        // The bounds listener closes over awareness. Grid callbacks use the
        // fresh API and grid owners. ceiling: debug heatmap extrema restart.
        anchor(path + '.awareness', awareness);
        anchor(path + '.sectors', awareness?.sectorCache);
        anchor(path + '.grid', awareness?.sectorCache?.gridCache);
        anchor(path + '.space', awareness?.buildSpaceCache);
        anchor(path + '.distance', awareness?.buildSpaceCache?.distanceTransformCache, 'cells');
        // Keep the fresh comparator. Serialize _nodes and _leaf directly:
        // reinserting equal priorities can change the next dequeue.
        anchor(path + '.heap', awareness?.scoutingManager?.scoutingQueue?._heap);
    }
    anchor('map', game.map);
    anchor('terrain', game.map?.terrain);
    anchor('bridges', game.map?.bridges);
    anchor('mapBounds', game.map?.mapBounds);
    anchor('tileOccupation', game.map?.tileOccupation);
    anchor('shroud', game.mapShroudTrait);
    traits('game', game);
    for (const trait of game.traits?.getAll() ?? []) {
        if (trait instanceof ProductionTrait) keep.get(trait)!.add('speedCheat');
    }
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
export const botTables = { BOT_DOCTRINES, OPENING_BOOKS, COUNTRY_FLAVOR, BOT_PERSONALITIES,
    EASY_BOT_PROFILE, NORMAL_BOT_PROFILE, BRUTAL_BOT_PROFILE, BUILDING_NAME_TO_RULES, COLLECTOR_RULES };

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
    if (game.botManager?.bots?.size) {
        // ROLLED_THIS_MATCH is startup-only. rulesCache repopulates per RulesApi.
        for (const [key, table] of Object.entries(botTables)) add(table, 'botTables/' + key);
        let index = 0;
        for (const adapter of game.botManager.bots.values()) {
            if (adapter instanceof DummyBot) continue;
            paths.set(adapter.innerBot.logStatus, 'botLog/' + index++);
        }
    }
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
    // Object.freeze cannot protect Map.set. Only its frozen values have paths.
    paths.delete(BUILDING_NAME_TO_RULES);
    return paths;
}

export function omit(owner: any, key: string, keep?: Set<string>) {
    if (keep?.has(key)) return true;
    if (key === 'traitsByTypeCache' && owner instanceof Traits) return true;
    if (key === 'targetChecks' && owner instanceof WeaponTargeting) return true;
    return false;
}

export function afterRestore(value: any, getKey: Function, art: any) {
    if (value instanceof DeployerTrait) {
        const unit = (value as any).gameObject;
        // A disposed unit drops its back pointer, and a late reference can still hold its traits.
        if (!unit) return;
        unit.art.deployingAnim = resolveDeployingAnimArt(unit.rules.deployingAnim, art);
    }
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
type NodeData = { tile: { id: string }; onBridge?: object; islandId?: number; gate?: object };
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
        if (!(data instanceof Int32Array) || !Array.isArray(tiles) || !(bridges instanceof Map)) {
            throw Error('Invalid graph storage');
        }
        const graph = new Graph<NodeData>();
        const nodes: GraphNode<NodeData>[] = [];
        for (let i = 0; i < data.length; i += 3 + data[i + 2]) {
            if (i + 3 > data.length || data[i + 2] < 0 || data[i + 2] > data.length - i - 3 ||
                data[i] < 0 || data[i] >= tiles.length || !tiles[data[i]]) throw Error('Invalid graph row');
            const tile = tiles[data[i]];
            const onBridge = bridges.get(nodes.length);
            nodes.push(graph.addNode(tile.id + (onBridge ? '_bridge' : ''), {
                tile, onBridge, islandId: data[i + 1] || undefined,
            }));
        }
        for (const id of bridges.keys()) {
            if (!Number.isInteger(id) || id < 0 || id >= nodes.length) throw Error('Invalid graph bridge');
        }
        let cursor = 0;
        nodes.forEach((node, id) => {
            cursor += 2;
            const count = data[cursor++];
            // addLink would also insert the reverse edge ahead of its turn.
            for (let j = 0; j < count; j++) {
                const neighbor = nodes[id + data[cursor++]];
                if (!neighbor) throw Error('Invalid graph neighbor');
                node.neighbors.add(neighbor);
            }
            // The gate is not packed: the restored tile occupation names it.
            node.data.gate = (terrain as any).nodeData(node.data.tile, node.data.onBridge).gate;
        });
        graphs.set(key, { graph, allowOffMap });
    }
    (terrain as any).passabilityGraphs = graphs;
}
