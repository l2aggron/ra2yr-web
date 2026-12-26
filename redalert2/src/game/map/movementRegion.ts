import { LandType } from "@/game/type/LandType";
import { MovementZone as Zone } from "@/game/type/MovementZone";
import { SpeedType } from "@/game/type/SpeedType";

interface Cell {
    rx: number;
    ry: number;
    z?: number;
    landType?: LandType;
}
interface RegionMap {
    terrain?: { readonly movementRegionVersion?: number };
    tiles: { getByMapCoords(x: number, y: number): Cell | undefined | null };
    isWithinBounds(tile: Cell): boolean;
    getTheaterType(): number;
    tileOccupation: {
        getGroundObjectsOnTile(tile: Cell): readonly any[];
        getBridgeOnTile(tile: Cell): { tileElevation: number } | undefined;
    };
}
interface RegionRules {
    getLandRules(land: LandType): { getSpeedModifier(speed: SpeedType): number };
}

// 0x82A594, asm:1782041. Bit n admits passability class n.
const allowed: Record<Zone, number> = {
    [Zone.Normal]: 1, [Zone.Crusher]: 3, [Zone.Destroyer]: 7, [Zone.CrusherAll]: 7,
    [Zone.Amphibious]: 25, [Zone.AmphibiousCrusher]: 27, [Zone.AmphibiousDestroyer]: 63,
    [Zone.Subterranean]: 71, [Zone.Infantry]: 33, [Zone.InfantryDestroyer]: 39,
    [Zone.Fly]: 127, [Zone.Water]: 16,
};
export function zoneAllows(zone: Zone, type: number): boolean {
    return !!(allowed[zone] & (1 << type));
}

/** 0x483C80. Ordinary foundations and mobile occupants do not split a region.
 * ceiling: add FirestormWall and LaserFence when those building effects exist. */
export function cellPassability(map: RegionMap, rules: RegionRules, tile: Cell): number {
    if (!map.isWithinBounds(tile)) return 7;
    const land = tile.landType!;
    const objects = map.tileOccupation.getGroundObjectsOnTile(tile);
    const wall = objects.find(o => o.isBuilding?.() && o.rules?.wall);
    if (wall) return wall.rules.crushable ? 1 : 2;
    // ceiling: only the first overlay counts. A wall overlay under the side cell of a high bridge reads as rock.
    const overlay = objects.find(o => o.isOverlay())?.rules;
    if (overlay) {
        if (overlay.crushable) return 1;
        if (overlay.wall) return 2;
        if (!rules.getLandRules(overlay.land).getSpeedModifier(SpeedType.Foot) || overlay.isARock) return 6;
        if (overlay.isRubble) return 0;
    }
    if (land === LandType.Water) return 4;
    if (land === LandType.Beach) return 3;
    if (rules.getLandRules(land).getSpeedModifier(SpeedType.Foot) <= .01) return 6;
    const tree = objects.find(o => o.isTerrain());
    if (tree) return tree.rules.getOccupationBits(map.getTheaterType()) === 7 ? 2 : 5;
    return 0;
}

export type Region = (tile: Cell, onBridge: boolean) => boolean;

/**
 * 0x56D230 / 0x56C510. The leader always queries the upper level, the target its actual level.
 * ceiling: full floods omit retail's partial update history and broken deck far-end substitution.
 */
export function movementRegion(game: { map: RegionMap; rules: RegionRules }, zone: Zone, start: Cell, components?: Map<Cell, Region>, useDeck = true): Region {
    const { map, rules } = game;
    const bridge = (tile: Cell) => map.tileOccupation.getBridgeOnTile(tile);
    const cellClass = (tile: Cell, deck: boolean) =>
        deck && map.isWithinBounds(tile) ? 0 : cellPassability(map, rules, tile);
    const upper = useDeck && !!bridge(start);
    // All impassable cells share a single number (c:303618-303629).
    if (!zoneAllows(zone, cellClass(start, upper))) {
        return (tile, onBridge) => !zoneAllows(zone, cellClass(tile, onBridge && !!bridge(tile)));
    }

    const ground = new Map<Cell, boolean>();
    const decks = new Map<Cell, boolean>();
    const queue: { tile: Cell; height: number; type: number }[] = [];
    function visit(tile: Cell, deck: boolean, height: number, from?: typeof queue[number]) {
        const seen = deck ? decks : ground;
        if (seen.has(tile)) return;
        const type = cellClass(tile, deck);
        // ceiling: apply the ordinary slope limit in every direction. Retail's eastward
        // run accepts up to three levels depending on the original flood seed.
        // ceiling: mixed class 6 links depend on retail flood order. Only two
        // class 6 cells always bypass the height limit (c:303813, 303835).
        if (from && (from.type !== 6 || type !== 6) && Math.abs(height - from.height) >= 2) return;
        const open = zoneAllows(zone, type);
        seen.set(tile, open);
        if (open) queue.push({ tile, height, type });
    }
    const z = (start.z ?? 0) + (upper ? bridge(start)!.tileElevation : 0);
    visit(start, upper, z);
    for (let i = 0; i < queue.length; i++) {
        const { tile } = queue[i];
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
            if (!dx && !dy) continue;
            const next = map.tiles.getByMapCoords(tile.rx + dx, tile.ry + dy);
            if (!next) continue;
            visit(next, false, next.z ?? 0, queue[i]);
            const deck = bridge(next);
            if (deck) visit(next, true, (next.z ?? 0) + deck.tileElevation, queue[i]);
        }
    }
    const region: Region = (tile, onBridge) => (onBridge && bridge(tile) ? decks : ground).get(tile) === true;
    // A scanner always starts on the upper level, even over reachable ground.
    if (components) {
        for (const [tile, open] of ground) if (open && !bridge(tile)) components.set(tile, region);
        for (const [tile, open] of decks) if (open) components.set(tile, region);
    }
    return region;
}

const regions = new WeakMap<object, { version: number; zones: Map<Zone, Map<Cell, Region>> }>();

export function cachedMovementRegion(game: { map: RegionMap; rules: RegionRules }, zone: Zone, start: Cell, useDeck = true): Region {
    // A bridge cache entry identifies the deck. Its ground may be in a different component.
    if (!useDeck && game.map.tileOccupation.getBridgeOnTile(start)) {
        return movementRegion(game, zone, start, undefined, false);
    }
    const version = game.map.terrain?.movementRegionVersion;
    if (version === undefined) return movementRegion(game, zone, start);
    let cache = regions.get(game);
    if (cache?.version !== version) {
        cache = { version, zones: new Map() };
        regions.set(game, cache);
    }
    let components = cache.zones.get(zone);
    if (!components) cache.zones.set(zone, components = new Map());
    return components.get(start) ?? movementRegion(game, zone, start, components);
}
