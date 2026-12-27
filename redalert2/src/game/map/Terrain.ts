import { TileCollection, TileDirection, Tile } from "@/game/map/TileCollection";
import { SpeedType } from "@/game/type/SpeedType";
import { Graph, GraphNode } from "@/util/Graph";
import { PathFinder } from "@/game/map/pathFinder/PathFinder";
import { isNotNullOrUndefined } from "@/util/typeGuard";
import { RadialTileFinder } from "@/game/map/tileFinder/RadialTileFinder";
import { rectContainsPoint } from "@/util/geometry";
import { LandType, getLandType } from "@/game/type/LandType";
import { OccupationBits } from "@/game/rules/TerrainRules";
import { MapBounds } from "@/game/map/MapBounds";
import { Rules } from "@/game/rules/Rules";
import { crushesAllWalls } from "@/game/gameobject/unit/crush";
import { isWallObject } from "@/game/map/TileOccupation";
interface GameObject {
    tile: Tile;
    onBridge?: boolean;
    isTerrain(): boolean;
    isOverlay(): boolean;
    isBridge(): boolean;
    isTiberium(): boolean;
    isBuilding(): boolean;
    isAircraft(): boolean;
    isInfantry(): boolean;
    isVehicle(): boolean;
    isSmudge(): boolean;
    isHighBridge(): boolean;
    isBridgePlaceholder(): boolean;
    isUnit(): boolean;
    isDestroyed: boolean;
    rules: any;
    art: any;
    position: any;
    moveTrait: any;
    tankBunkerTrait?: { isOccupied(): boolean };
    gateTrait?: { isOpen(): boolean };
}
interface Bridge {
    tileElevation?: number;
    isHighBridge(): boolean;
}
interface PathNode {
    tile: Tile;
    onBridge?: Bridge;
}
interface TileOccupation {
    onChange: {
        subscribe(handler: (event: {
            tiles: Tile[];
            object: GameObject;
        }) => void): void;
        unsubscribe(handler: (event: {
            tiles: Tile[];
            object: GameObject;
        }) => void): void;
    };
    calculateTilesForGameObject(tile: Tile, object: GameObject): Tile[];
    getBridgeOnTile(tile: Tile): Bridge | undefined;
    getObjectsOnTile(tile: Tile): GameObject[];
    getGroundObjectsOnTile(tile: Tile): GameObject[];
}
interface NodeData {
    tile: Tile;
    onBridge?: Bridge;
    gate?: GameObject;
    islandId?: number;
}
interface PathOptions {
    gateStepCost?: (gate: GameObject) => number;
    allowOffMap?: boolean;
    maxExpandedNodes?: number;
    bestEffort?: boolean;
    excludeTiles?: (node: PathNode) => boolean;
    /** No step leads into such a node; the best-effort path ends before it. */
    isClosed?: (node: PathNode) => boolean;
    ignoredBlockers?: GameObject[];
    /** The mover's MovementZone is CrusherAll, so no wall stops it. */
    crushesAllWalls?: boolean;
}
interface Obstacle {
    obj: GameObject;
    static: boolean;
}
function calculateDistance(nodeA: GraphNode<NodeData>, nodeB: GraphNode<NodeData>): number {
    const dx = Math.abs(nodeA.data.tile.rx - nodeB.data.tile.rx);
    const dy = Math.abs(nodeA.data.tile.ry - nodeB.data.tile.ry);
    return dx + dy + (Math.SQRT2 - 2) * Math.min(dx, dy);
}
function calculateHeuristic(nodeA: GraphNode<NodeData>, nodeB: GraphNode<NodeData>, pathInfo?: {
    parent?: {
        node: GraphNode<NodeData>;
        dirX: number;
        dirY: number;
    };
    dirX?: number;
    dirY?: number;
}): number {
    const dx = Math.abs(nodeA.data.tile.rx - nodeB.data.tile.rx);
    const dy = Math.abs(nodeA.data.tile.ry - nodeB.data.tile.ry);
    let distance = dx + dy + (Math.SQRT2 - 2) * Math.min(dx, dy);
    if (pathInfo?.parent) {
        const parentNode = pathInfo.parent.node;
        const newDirX = parentNode.data.tile.rx - nodeA.data.tile.rx;
        const newDirY = parentNode.data.tile.ry - nodeA.data.tile.ry;
        pathInfo.dirX = newDirX;
        pathInfo.dirY = newDirY;
        if (newDirX !== pathInfo.parent.dirX || newDirY !== pathInfo.parent.dirY) {
            distance += 0.2;
        }
    }
    return distance;
}
export class Terrain {
    private passabilityGraphs = new Map<string, { graph: Graph<NodeData>; allowOffMap: boolean }>();
    private invalidatedTiles = new Map<string, Set<Tile>>();
    /**
     * Cells held by an object that is not on the map yet, keyed by cell and
     * layer, with a count so two holds on one cell release independently.
     * Retail's only such hold is a MakeInfantry animation: AnimClass's
     * MarkAllOccupationBits (vtable +0xF0 of the vtable at 0x7E3354, gamemd.exe 0x426270; ReSource label AnimClass__UpdateDamageRadius) sets an
     * infantry sub-cell bit in CellClass::OccupationFlags (+0x124, or
     * AltOccupationFlags +0x128 on a raised deck) with the anim's house as
     * InfantryOwnerIndex, so the cell reads as taken until the product lands.
     */
    private reservedCells = new Map<string, number>();
    constructor(private tiles: TileCollection, private theaterType: any, private mapBounds: MapBounds, private tileOccupation: TileOccupation, private rules: Rules) {
        this.tileOccupation.onChange.subscribe(this.handleTileOccupationUpdate);
        this.mapBounds.onLocalResize.subscribe(this.handleMapBoundsResize);
    }
    movementRegionVersion = 0;
    private handleTileOccupationUpdate = ({ tiles, object }: {
        tiles: Tile[];
        object: GameObject;
    }) => {
        // cellPassability reads even overlays which do not block a pathfinding graph.
        // TileOccupation has already applied the overlay to landType. Ore and
        // ordinary ground share class 0, so harvesting there keeps the flood.
        const changesOverlay = object.isOverlay() && (!object.isTiberium() || tiles.some(tile => {
            if (tile.belowCliff) return true;
            const land = getLandType(tile.terrainType);
            return land !== LandType.Clear && land !== LandType.Road && land !== LandType.Rough;
        }));
        if (changesOverlay || object.isTerrain() || (object.isBuilding() && object.rules.wall)) {
            this.movementRegionVersion++;
        }
        const relevantTiles = tiles.filter(tile => {
            let speedType = SpeedType.Foot;
            let isInfantry = true;
            if (object.isTerrain() &&
                object.rules.getOccupationBits(this.theaterType) !== OccupationBits.All) {
                speedType = SpeedType.Wheel;
                isInfantry = false;
            }
            return (object.isOverlay() && (object.isBridge() || object.isTiberium() ||
                object.rules.noUseTileLandType !== false)) ||
                this.isBlockerObject(object, tile, false, speedType, isInfantry) ||
                this.isBlockerObject(object, tile, true, speedType, isInfantry) ||
                (object.isBuilding() && (object.rules.leaveRubble || object.rules.gate));
        });
        if (relevantTiles.length) {
            this.invalidateTiles(relevantTiles);
        }
    };
    /** Holds `tile` (on the deck when `bridgeLevel`) against vehicles until releaseCell. */
    reserveCell(tile: Tile, bridgeLevel: boolean): void {
        const key = this.getReservationKey(tile, bridgeLevel);
        this.reservedCells.set(key, (this.reservedCells.get(key) ?? 0) + 1);
        this.invalidateTiles([tile]);
    }
    releaseCell(tile: Tile, bridgeLevel: boolean): void {
        const key = this.getReservationKey(tile, bridgeLevel);
        const count = (this.reservedCells.get(key) ?? 0) - 1;
        if (count > 0) {
            this.reservedCells.set(key, count);
        }
        else {
            this.reservedCells.delete(key);
        }
        this.invalidateTiles([tile]);
    }
    private getReservationKey(tile: Tile, bridgeLevel: boolean): string {
        return tile.rx + "," + tile.ry + (bridgeLevel ? "_bridge" : "");
    }
    private handleMapBoundsResize = () => {
        this.movementRegionVersion++;
        this.passabilityGraphs.clear();
    };
    private getGraphKey(speedType: SpeedType, onBridge: boolean, crushesAllWalls: boolean, allowOffMap = false): string {
        return speedType + "_" + Number(onBridge) + (crushesAllWalls ? "_cw" : "") + (allowOffMap ? "_off" : "");
    }
    private invalidateTiles(tiles: Tile[]): void {
        if (!tiles.length)
            return;
        [...this.passabilityGraphs.keys()].forEach(graphKey => {
            let invalidatedSet = this.invalidatedTiles.get(graphKey);
            if (invalidatedSet) {
                tiles.forEach(tile => invalidatedSet!.add(tile));
            }
            else {
                this.invalidatedTiles.set(graphKey, new Set(tiles));
            }
        });
    }
    computePath(speedType: SpeedType, onBridge: boolean, startTile: Tile, startOnBridge: boolean, endTile: Tile, endOnBridge: boolean, options: PathOptions = {}): PathNode[] {
        let { maxExpandedNodes = Number.POSITIVE_INFINITY, bestEffort = true, excludeTiles, ignoredBlockers = [], crushesAllWalls = false, allowOffMap = false } = options;
        const graph = this.computePassabilityGraph(speedType, onBridge, crushesAllWalls, allowOffMap);
        const ignoredTiles = ignoredBlockers
            .map(blocker => this.tileOccupation.calculateTilesForGameObject(blocker.tile, blocker))
            .reduce((acc, tiles) => acc.concat(tiles), []);
        if (ignoredTiles.length) {
            this.updatePassability(ignoredTiles, speedType, onBridge, graph, ignoredBlockers, undefined, crushesAllWalls, allowOffMap);
        }
        const startNodeId = this.getNodeId(startTile, startOnBridge);
        const hasStartNode = graph.hasNode(startNodeId);
        if (!hasStartNode) {
            graph.addNode(startNodeId, this.nodeData(startTile, this.tileOccupation.getBridgeOnTile(startTile)));
            this.updatePassability([startTile], speedType, onBridge, graph, ignoredBlockers, 1, crushesAllWalls, allowOffMap);
        }
        const endNodeId = this.getNodeId(endTile, endOnBridge);
        const hasEndNode = graph.hasNode(endNodeId);
        let finalEndTile = endTile;
        let finalEndOnBridge = endOnBridge;
        let addedEndNode = false;
        // The graph mutations above (ignored blockers, forced start node) MUST
        // be reverted even when the search throws — a skipped cleanup leaves
        // force-passable ghost nodes inside buildings in the shared graph, and
        // every later query near them misbehaves (units pathing through
        // buildings, "toId is not defined" crashes on ordinary move orders,
        // war factories wedged mid-delivery).
        try {
            const useIslandCheck = hasStartNode && !ignoredTiles.length;
            let islandChecker: ((tile: Tile, onBridge: boolean) => boolean) | undefined;
            let useIslandIds = false;
            if (useIslandCheck) {
                const islandIdMap = this.getIslandIdMap(speedType, onBridge, crushesAllWalls, allowOffMap);
                const startIslandId = islandIdMap.get(startTile, startOnBridge);
                // An undefined start island id (freshly re-added node) would make
                // the checker accept every NODELESS tile (undefined === undefined)
                // and hand the path finder a target that isn't in the graph.
                useIslandIds = startIslandId !== undefined;
                islandChecker = useIslandIds
                    ? (tile, tileOnBridge) => islandIdMap.get(tile, tileOnBridge) === startIslandId
                    : (tile, tileOnBridge) => this.getPassableSpeed(tile, speedType, onBridge, tileOnBridge, ignoredBlockers, false, crushesAllWalls, allowOffMap) > 0;
            }
            else {
                islandChecker = (tile, tileOnBridge) => this.getPassableSpeed(tile, speedType, onBridge, tileOnBridge, ignoredBlockers, false, crushesAllWalls, allowOffMap) > 0;
            }
            if (!hasEndNode || !islandChecker(endTile, endOnBridge)) {
                const fallbackTile = bestEffort ?
                    new RadialTileFinder(this.tiles, this.mapBounds, endTile, { width: 1, height: 1 }, 1, useIslandCheck ? 15 : 5, (tile) => islandChecker!(tile, false) &&
                        Math.abs(tile.z - endTile.z) < 2 &&
                        !excludeTiles?.({ tile, onBridge: undefined })).getNextTile() : undefined;
                if (fallbackTile) {
                    finalEndTile = fallbackTile;
                    finalEndOnBridge = false;
                }
                else {
                    if (useIslandCheck && useIslandIds) {
                        return [];
                    }
                    // Graph.addNode on an EXISTING id replaces its data, wiping
                    // the island id while keeping edges — only add when absent.
                    if (!hasEndNode) {
                        graph.addNode(endNodeId, this.nodeData(endTile));
                        addedEndNode = true;
                    }
                    maxExpandedNodes = Math.min(maxExpandedNodes, 500);
                }
            }
            const finalStartId = this.getNodeId(startTile, startOnBridge);
            const finalEndId = this.getNodeId(finalEndTile, finalEndOnBridge);
            if (!graph.hasNode(finalStartId) || !graph.hasNode(finalEndId)) {
                // Unreachable/unknown endpoint: "no path", never a crash.
                return [];
            }
            const { gateStepCost, isClosed } = options;
            const pathFinder = new PathFinder(graph, {
                bestEffort,
                maxExpandedNodes,
                excludedNodes: excludeTiles,
                distance: gateStepCost || isClosed ? (from, to: GraphNode<NodeData>) => {
                    if (isClosed?.(to.data)) return Infinity;
                    const distance = calculateDistance(from, to);
                    if (!gateStepCost || !to.data.gate) return distance;
                    const cost = gateStepCost(to.data.gate);
                    // Move 7 is forbidden except at the goal (c:36649-36660).
                    return distance * (cost === Infinity && to.id === finalEndId ? 10000 : cost);
                } : calculateDistance,
                heuristic: calculateHeuristic
            });
            let path = pathFinder
                .find(finalStartId, finalEndId)
                .map((node: GraphNode<NodeData>) => ({
                tile: node.data.tile,
                onBridge: node.data.onBridge
            }));
            if ((path.length < 2) ||
                (excludeTiles && path.length &&
                    ((!bestEffort && path[0].tile !== finalEndTile) ||
                        path[path.length - 1].tile !== startTile))) {
                path = [];
            }
            return path;
        }
        finally {
            if (!hasStartNode) {
                graph.removeNode(startNodeId);
                this.updatePassability([startTile], speedType, onBridge, graph, [], undefined, crushesAllWalls, allowOffMap);
            }
            if (addedEndNode) {
                graph.removeNode(endNodeId);
            }
            if (ignoredTiles.length) {
                this.updatePassability(ignoredTiles, speedType, onBridge, graph, [], undefined, crushesAllWalls, allowOffMap);
            }
        }
    }
    computeAllPassabilityGraphs(): void {
        Object.keys(SpeedType).forEach(key => {
            const speedType = Number(key);
            if (!isNaN(speedType) && speedType !== SpeedType.Winged) {
                this.computePassabilityGraph(speedType, false);
                this.computePassabilityGraph(speedType, true);
            }
        });
    }
    private computePassabilityGraph(speedType: SpeedType, onBridge: boolean, crushesAllWalls: boolean = false, allowOffMap = false): Graph<NodeData> {
        const graphKey = this.getGraphKey(speedType, onBridge, crushesAllWalls, allowOffMap);
        const cached = this.passabilityGraphs.get(graphKey);
        let graph: Graph<NodeData>;
        if (cached) {
            graph = cached.graph;
            const invalidatedSet = this.invalidatedTiles.get(graphKey);
            if (invalidatedSet?.size) {
                this.updatePassability([...invalidatedSet], speedType, onBridge, graph, [], undefined, crushesAllWalls, cached.allowOffMap);
                invalidatedSet.clear();
                this.computeIslandIds(graph);
            }
        }
        else {
            graph = new Graph<NodeData>();
            this.passabilityGraphs.set(graphKey, { graph, allowOffMap });
            this.tiles.forEach(tile => {
                this.computePassability(tile, speedType, onBridge, graph, [], undefined, crushesAllWalls, allowOffMap);
            });
            this.computeIslandIds(graph);
        }
        return graph;
    }
    private updatePassability(tiles: Tile[], speedType: SpeedType, onBridge: boolean, graph: Graph<NodeData>, ignoredBlockers: GameObject[] = [], forcePassable?: number, crushesAllWalls: boolean = false, allowOffMap = false): void {
        const affectedTiles = new Set<Tile>();
        tiles.forEach(tile => {
            [
                tile,
                this.tiles.getNeighbourTile(tile, TileDirection.Right),
                this.tiles.getNeighbourTile(tile, TileDirection.BottomRight),
                this.tiles.getNeighbourTile(tile, TileDirection.Bottom),
                this.tiles.getNeighbourTile(tile, TileDirection.BottomLeft)
            ]
                .filter(isNotNullOrUndefined)
                .forEach(t => affectedTiles.add(t));
        });
        const savedIslandIds = new Map<string, number | undefined>();
        tiles.forEach(tile => {
            const nodes = [
                graph.getNode(this.getNodeId(tile, false)),
                graph.getNode(this.getNodeId(tile, true))
            ];
            for (const node of nodes) {
                if (node) {
                    savedIslandIds.set(node.id, node.data.islandId);
                    graph.removeNode(node.id);
                }
            }
        });
        affectedTiles.forEach(tile => {
            this.computePassability(tile, speedType, onBridge, graph, ignoredBlockers, forcePassable && tiles.includes(tile) ? forcePassable : undefined, crushesAllWalls, allowOffMap);
        });
        savedIslandIds.forEach((islandId, nodeId) => {
            const node = graph.getNode(nodeId);
            if (node) {
                node.data.islandId = islandId;
            }
        });
    }
    private computePassability(tile: Tile, speedType: SpeedType, onBridge: boolean, graph: Graph<NodeData>, ignoredBlockers: GameObject[] = [], forcePassable?: number, crushesAllWalls: boolean = false, allowOffMap = false): void {
        const directions = [
            TileDirection.Left,
            TileDirection.TopLeft,
            TileDirection.Top,
            TileDirection.TopRight
        ];
        // Reverse links would test the blocked start again. Only the entered cell matters (c:683810).
        if (forcePassable) {
            directions.push(TileDirection.Right, TileDirection.BottomRight, TileDirection.Bottom, TileDirection.BottomLeft);
        }
        if (forcePassable || this.getPassableSpeed(tile, speedType, onBridge, false, ignoredBlockers, false, crushesAllWalls, allowOffMap)) {
            const nodeId = this.getNodeId(tile, false);
            if (!graph.hasNode(nodeId)) {
                graph.addNode(nodeId, this.nodeData(tile));
            }
            for (const direction of directions) {
                this.connectTiles(tile, undefined, direction, speedType, onBridge, graph, ignoredBlockers, crushesAllWalls, allowOffMap);
            }
        }
        const bridge = this.tileOccupation.getBridgeOnTile(tile);
        if (bridge && (forcePassable || this.getPassableSpeed(tile, speedType, onBridge, true, ignoredBlockers, false, crushesAllWalls, allowOffMap))) {
            const nodeId = this.getNodeId(tile, true);
            if (!graph.hasNode(nodeId)) {
                graph.addNode(nodeId, this.nodeData(tile, bridge));
            }
            for (const direction of directions) {
                this.connectTiles(tile, bridge, direction, speedType, onBridge, graph, ignoredBlockers, crushesAllWalls, allowOffMap);
            }
        }
    }
    private connectTiles(tile: Tile, bridge: Bridge | undefined, direction: TileDirection, speedType: SpeedType, onBridge: boolean, graph: Graph<NodeData>, ignoredBlockers: GameObject[] = [], crushesAllWalls: boolean = false, allowOffMap = false): void {
        const neighborTile = this.tiles.getNeighbourTile(tile, direction);
        if (!neighborTile)
            return;
        let neighborBridge = this.tileOccupation.getBridgeOnTile(neighborTile);
        const maxElevationDiff = (bridge || neighborBridge) ? 0 : 1;
        const elevationDiff = Math.abs(tile.z + (bridge?.tileElevation ?? 0) -
            (neighborTile.z + (neighborBridge?.tileElevation ?? 0)));
        if (elevationDiff > maxElevationDiff) {
            if ((!neighborBridge && !bridge) ||
                Math.abs(tile.z - neighborTile.z) !== 0 ||
                !graph.hasNode(this.getNodeId(tile, false))) {
                return;
            }
            bridge = neighborBridge = undefined;
        }
        if (!this.getPassableSpeed(neighborTile, speedType, onBridge, !!neighborBridge, ignoredBlockers, false, crushesAllWalls, allowOffMap)) {
            return;
        }
        const neighborNodeId = this.getNodeId(neighborTile, !!neighborBridge);
        const neighborNode = graph.getNode(neighborNodeId) ??
            graph.addNode(neighborNodeId, this.nodeData(neighborTile, neighborBridge));
        const currentNodeId = this.getNodeId(tile, !!bridge);
        const currentNode = graph.getNode(currentNodeId);
        if (currentNode) {
            currentNode.addLink(neighborNode);
        }
    }
    private nodeData(tile: Tile, onBridge?: Bridge): NodeData {
        const gate = onBridge ? undefined : this.tileOccupation.getObjectsOnTile?.(tile).find(obj => obj.isBuilding() && obj.rules.gate);
        return { tile, onBridge, gate };
    }
    private getNodeId(tile: Tile, onBridge: boolean): string {
        return tile.id + (onBridge ? "_bridge" : "");
    }
    private computeIslandIds(graph: Graph<NodeData>): void {
        let islandId = 1;
        graph.forEachNode(node => {
            node.data.islandId = undefined;
        });
        graph.forEachNode(node => {
            if (!node.data.islandId) {
                this.floodIslandId(node, islandId++);
            }
        });
    }
    private floodIslandId(startNode: GraphNode<NodeData>, islandId: number): void {
        const queue = [startNode];
        while (queue.length) {
            const node = queue.pop()!;
            node.data.islandId = islandId;
            for (const neighbor of node.neighbors) {
                if (!neighbor.data.islandId) {
                    queue.push(neighbor);
                }
            }
        }
    }
    getIslandIdMap(speedType: SpeedType, onBridge: boolean, crushesAllWalls: boolean, allowOffMap = false) {
        const graph = this.computePassabilityGraph(speedType, onBridge, crushesAllWalls, allowOffMap);
        return {
            get: (tile: Tile, onBridge: boolean): number | undefined => {
                const nodeId = this.getNodeId(tile, onBridge);
                return graph.getNode(nodeId)?.data.islandId;
            }
        };
    }
    /** The nodes that `start` reaches with the `isClosed` ones shut. An island id knows no house, so it cannot tell. */
    getReachableMap(start: PathNode, speedType: SpeedType, isInfantry: boolean, crushesAllWalls: boolean, allowOffMap: boolean, isClosed: (node: PathNode) => boolean) {
        const graph = this.computePassabilityGraph(speedType, isInfantry, crushesAllWalls, allowOffMap);
        const first = graph.getNode(this.getNodeId(start.tile, !!start.onBridge));
        const reached = new Set<string>(first ? [first.id] : []);
        const queue = first ? [first] : [];
        while (queue.length) {
            for (const neighbor of queue.pop()!.neighbors) {
                if (!reached.has(neighbor.id) && !isClosed(neighbor.data)) {
                    reached.add(neighbor.id);
                    queue.push(neighbor);
                }
            }
        }
        return { has: (tile: Tile, onBridge: boolean): boolean => reached.has(this.getNodeId(tile, onBridge)) };
    }
    public getPassableSpeed(tile: Tile, speedType: SpeedType, onBridge: boolean, bridgeLevel: boolean, ignoredBlockers: GameObject[] = [], skipBlockerCheck = false, crushesAllWalls = false, allowOffMap = false): number {
        if (!allowOffMap && !this.mapBounds.isWithinBounds(tile))
            return 0;
        let landType = bridgeLevel ? tile.onBridgeLandType : tile.landType;
        if (landType === undefined)
            return 0;
        if (!bridgeLevel && speedType === SpeedType.Track &&
            (landType === LandType.Wall || (landType === LandType.Rock && tile.belowCliff &&
                this.tileOccupation.getObjectsOnTile(tile).some(isWallObject)))) {
            landType = getLandType(tile.terrainType);
        }
        const landRules = this.rules.getLandRules(landType);
        const speedModifier = landRules.getSpeedModifier(speedType);
        if (!speedModifier)
            return 0;
        if (!skipBlockerCheck) {
            // `onBridge` is this signature's misnomer: every caller passes
            // unit.isInfantry() here - the bridge flag is `bridgeLevel` - and
            // it is what isBlockerObject receives as its isInfantry argument.
            const isInfantry = onBridge;
            // A held cell carries one infantry sub-cell bit, which bars a
            // vehicle from the whole cell; infantry may still share it.
            // ceiling: retail also bars infantry from that one sub-cell; the
            // product's own placement check (findObstacles) covers that case.
            if (!isInfantry && this.reservedCells.has(this.getReservationKey(tile, bridgeLevel))) {
                return 0;
            }
            for (const obj of this.tileOccupation.getObjectsOnTile(tile)) {
                if (ignoredBlockers.includes(obj)) {
                    // The mover has business with this object: producing it,
                    // docking with it, entering or leaving it. That is retail's
                    // radio contact, and retail still applies
                    // NumberImpassableRows inside it - a docking vehicle may
                    // cross the open columns, not the whole footprint. Only
                    // where the building states an N: with the key absent
                    // retail has no cell-level answer (its units never stand on
                    // such a foundation, they are absorbed on contact), while
                    // this engine models entering as reaching a foundation
                    // tile, so the link stays wholesale there and for infantry.
                    if (obj.isBuilding() &&
                        !isInfantry &&
                        obj.rules.numberImpassableRows >= 0 &&
                        this.isFoundationCellBlocked(obj, tile, true)) {
                        return 0;
                    }
                    continue;
                }
                if (this.isBlockerObject(obj, tile, bridgeLevel, speedType, isInfantry, crushesAllWalls)) {
                    return 0;
                }
            }
        }
        return speedModifier;
    }
    /**
     * Retail BuildingClass::IsCellImpassable (gamemd.exe 0x458A00): a cell is
     * blocked while `cell.MapCoords.X < origin.X + NumberImpassableRows`, so N
     * counts columns along the foundation's width from the origin cell.
     * BuildingTypeClass seeds the field -1, which is why an absent key blocks
     * the whole foundation and an explicit 0 blocks nothing; an occupied tank
     * bunker blocks regardless of N. `applyImpassableRows` is the caller's
     * verdict on whether this mover gets the exception at all.
     */
    /**
     * Retail BuildingClass::IsCellImpassable (0x458A00): the cells this building
     * keeps closed even to a mover that holds its link. A vehicle gets the
     * NumberImpassableRows rule, infantry the whole foundation. Distinct from
     * isBlockerObject, which answers for a mover with no link at all and so is
     * true across the whole foundation.
     */
    public isImpassableFoundationCell(building: GameObject, tile: Tile, isInfantry: boolean): boolean {
        return this.isFoundationCellBlocked(building, tile, !isInfantry);
    }
    private isFoundationCellBlocked(obj: GameObject, tile: Tile, applyImpassableRows: boolean): boolean {
        const foundation = obj.art.foundation;
        const impassableColumns = applyImpassableRows &&
            obj.rules.numberImpassableRows >= 0 &&
            !(obj.rules.bunker && obj.tankBunkerTrait?.isOccupied())
            ? obj.rules.numberImpassableRows
            : foundation.width;
        return rectContainsPoint({
            x: obj.tile.rx,
            y: obj.tile.ry,
            width: impassableColumns - 1,
            height: foundation.height - 1
        }, { x: tile.rx, y: tile.ry });
    }
    private isBlockerObject(obj: GameObject, tile: Tile, bridgeLevel: boolean, speedType: SpeedType, isInfantry: boolean, crushesAllWalls: boolean = false): boolean {
        if (obj.isTerrain() && isInfantry &&
            obj.rules.getOccupationBits(this.theaterType) !== OccupationBits.All) {
            return false;
        }
        // A placed wall follows the cell rule before the foundation can block it.
        if (isWallObject(obj)) {
            return !crushesAllWalls && !(obj.rules.crushable &&
                (speedType === SpeedType.Track || speedType === SpeedType.Hover));
        }
        if (obj.isBuilding()) {
            if (obj.rules.invisibleInGame)
                return false;
            if (obj.isDestroyed && obj.rules.leaveRubble)
                return false;
            if (obj.rules.gate)
                return false;
            // Retail UnitClass::IsCellOccupied has one more pass-through for a
            // Bib=yes building: it probes the cell one step EAST of the tested
            // one and lets the mover past when that cell is not the same
            // building (gamemd.exe.c:683985-683994, the offset being element 2
            // of the adjacency table sub_49F2F0 builds, (+1,0)). On a
            // rectangle that is the last column of the footprint - the door
            // strip - and it needs no link at all. Three cells on a 5x3 war
            // factory, which is what upstream Chrono Divide approximated with
            // its weaponsFactory width-1 rule.
            if (!isInfantry &&
                obj.rules.bib &&
                tile.rx === obj.tile.rx + obj.art.foundation.width - 1) {
                return false;
            }
            // Otherwise IsCellImpassable is consulted on two paths only: the
            // mover is in radio contact with the building (handled in
            // getPassableSpeed, where the link is `ignoredBlockers`), or the
            // building is UnitRepair / Bunker, which are open to anyone. Every
            // other mover falls through to Move::NoMove and meets the whole
            // foundation. Infantry never gets any of it - the exception lives
            // in UnitClass::IsCellOccupied, not InfantryClass's.
            const openToEveryMover = !isInfantry &&
                (obj.rules.unitRepair || obj.rules.bunker);
            return this.isFoundationCellBlocked(obj, tile, openToEveryMover);
        }
        if (obj.isAircraft() || obj.isInfantry() || obj.isVehicle() || obj.isSmudge()) {
            return false;
        }
        if (obj.isOverlay()) {
            // A bridge never blocks: a high bridge is the deck above or the
            // span over the ground, and a low bridge IS the ground of its cell
            // (TileOccupation.computeTileLandType, SPEC-BRDG-29).
            if (obj.isBridge() ||
                obj.isTiberium() ||
                obj.rules.crate ||
                obj.isBridgePlaceholder()) {
                return false;
            }
        }
        // Retail CellClass::IsClearToMove (0x4834A0) keys a wall overlay off
        // the mover's MovementZone, not off its SpeedType: CrusherAll passes
        // any wall, Crusher and AmphibiousCrusher only a Crushable=yes one.
        // Only the CrusherAll bit has to enter the SpeedType-keyed graph - a
        // Rhino and a Battle Fortress are both Track, and only the second
        // flattens a Kremlin wall.
        if ([SpeedType.Track, SpeedType.Hover].includes(speedType) && obj.rules.crushable) {
            return false;
        }
        return true;
    }
    findObstacles(pathNode: PathNode, unit: GameObject): Obstacle[] {
        const speedType = unit.rules.speedType;
        const isInfantry = unit.isInfantry();
        const crossesAllWalls = crushesAllWalls(unit.rules.movementZone);
        const obstacles: Obstacle[] = [];
        for (const obj of this.tileOccupation.getGroundObjectsOnTile(pathNode.tile)) {
            if (obj === unit)
                continue;
            const isStaticBlocker = this.isBlockerObject(obj, pathNode.tile, !!pathNode.onBridge, speedType, isInfantry, crossesAllWalls);
            let shouldInclude = false;
            if (isStaticBlocker) {
                shouldInclude = true;
            }
            else if (obj.isUnit()) {
                const sameLocation = (obj.tile === pathNode.tile && obj.onBridge === !!pathNode.onBridge);
                const inReservedPath = obj.moveTrait.reservedPathNodes.find((node: PathNode) => node.tile === pathNode.tile && !!node.onBridge === !!pathNode.onBridge);
                if (sameLocation || inReservedPath) {
                    shouldInclude = true;
                }
            }
            else if (([SpeedType.Track, SpeedType.Hover].includes(speedType) && obj.rules.crushable) ||
                (crossesAllWalls && isWallObject(obj))) {
                shouldInclude = true;
            }
            else if (isInfantry && obj.isTerrain()) {
                shouldInclude = true;
            }
            else if (obj.isBuilding() && obj.rules.gate) {
                // Unit/InfantryClass::IsCellOccupied (c:683938-683962,
                // c:239287-239302) skip a gate that is open (IsOpen 0x4525F0)
                // for a mover of any house; a gate that is not open stays a
                // dynamic obstacle, which MoveTask asks to open for an ally.
                // SPEC-GATE-10.
                shouldInclude = !pathNode.onBridge && !obj.gateTrait?.isOpen();
            }
            if (shouldInclude) {
                const obstacle: Obstacle = { obj, static: isStaticBlocker };
                if (obj.isInfantry() && isInfantry) {
                    if (obj.position.desiredSubCell === unit.position.desiredSubCell) {
                        obstacles.push(obstacle);
                    }
                }
                else {
                    const skipForInfantryTerrain = obj.isTerrain() &&
                        isInfantry &&
                        !obj.rules.getOccupiedSubCells(this.theaterType).includes(unit.position.desiredSubCell);
                    if (!skipForInfantryTerrain) {
                        obstacles.push(obstacle);
                    }
                }
            }
        }
        return obstacles;
    }
    dispose(): void {
        this.tileOccupation.onChange.unsubscribe(this.handleTileOccupationUpdate);
        this.mapBounds.onLocalResize.unsubscribe(this.handleMapBoundsResize);
    }
}
