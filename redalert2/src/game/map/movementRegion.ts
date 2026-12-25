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
    const foot = rules.getLandRules(land).getSpeedModifier(SpeedType.Foot);
    const objects = map.tileOccupation.getGroundObjectsOnTile(tile);
    const overlay = objects.find(o => o.isOverlay())?.rules;
    if (overlay) {
        if (overlay.crushable) return 1;
        if (overlay.wall) return 2;
        if (!foot || overlay.isARock) return 6;
        if (overlay.isRubble) return 0;
    }
    if (land === LandType.Water) return 4;
    if (land === LandType.Beach) return 3;
    if (foot <= .01) return 6;
    const tree = objects.find(o => o.isTerrain());
    if (tree) return tree.rules.getOccupationBits(map.getTheaterType()) === 7 ? 2 : 5;
    return 0;
}

export type Region = (tile: Cell, onBridge: boolean) => boolean;

/**
 * 0x56D230 / 0x56C510. The leader always queries the upper level, the target its actual level.
 * ceiling: rebuild on each scan. A map version could cache regions but would not reproduce
 * the history of retail's partial updates. A broken deck has no far-end substitution here.
 */
export function movementRegion(game: { map: RegionMap; rules: RegionRules }, zone: Zone, start: Cell): Region {
    const { map, rules } = game;
    const bridge = (tile: Cell) => map.tileOccupation.getBridgeOnTile(tile);
    const passable = (tile: Cell, deck: boolean) => zoneAllows(zone,
        deck && map.isWithinBounds(tile) ? 0 : cellPassability(map, rules, tile));
    const upper = !!bridge(start);
    // All impassable cells share a single number (c:303618-303629).
    if (!passable(start, upper)) return (tile, onBridge) => !passable(tile, onBridge && !!bridge(tile));

    const ground = new Map<Cell, boolean>();
    const decks = new Map<Cell, boolean>();
    const queue: { tile: Cell; height: number }[] = [];
    function visit(tile: Cell, deck: boolean, height: number, from: number) {
        const seen = deck ? decks : ground;
        // ceiling: apply the ordinary slope limit in every direction. Retail's eastward
        // run accepts up to three levels depending on the original flood seed.
        if (seen.has(tile) || Math.abs(height - from) >= 2) return;
        const open = passable(tile, deck);
        seen.set(tile, open);
        if (open) queue.push({ tile, height });
    }
    const z = (start.z ?? 0) + (bridge(start)?.tileElevation ?? 0);
    visit(start, upper, z, z);
    for (let i = 0; i < queue.length; i++) {
        const { tile, height } = queue[i];
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
            if (!dx && !dy) continue;
            const next = map.tiles.getByMapCoords(tile.rx + dx, tile.ry + dy);
            if (!next) continue;
            visit(next, false, next.z ?? 0, height);
            const deck = bridge(next);
            if (deck) visit(next, true, (next.z ?? 0) + deck.tileElevation, height);
        }
    }
    return (tile, onBridge) => (onBridge && bridge(tile) ? decks : ground).get(tile) === true;
}
