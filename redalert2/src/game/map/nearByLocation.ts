import type { Game } from "@/game/Game";
import { SpeedType } from "@/game/type/SpeedType";
import type { GameMap } from "@/game/GameMap";
import type { Tile } from "./Tile";

type Cell = Pick<Tile, "rx" | "ry">;

// 0x6D6410, asm:1253884-1254025. Retail walks back from +6 cells in
// eight-lepton steps. The last sample in each cell is its near edge.
// A level shifts both coordinates by 128 leptons, so only that edge matters.
function hidden(game: Game, tile: Tile): boolean {
    for (let d = 6; d > 0; d--) {
        const front = game.map.tiles.getByMapCoords(tile.rx + d, tile.ry + d);
        if (!front) continue;
        // ceiling: the port has no separate +0x140 bit 12. Use a deck on
        // the candidate as the gate for counting the front deck (+4 levels).
        const deck = tile.onBridgeLandType !== undefined && front.onBridgeLandType !== undefined;
        if (front.z - tile.z + (deck ? 4 : 0) > 2 * (d - 1)) return true;
    }
    return false;
}

/** 0x56DC20. Zone ids come from Terrain.getIslandIdMap for this speed. */
export function nearByLocation(
    game: Game, origin: Cell, speed: SpeedType, zoneId = -1,
    width = 1, height = 1, closeTo: Cell | null = null, walls = false,
): Tile | undefined {
    const map: GameMap = game.map;
    const size = map.tiles.getMapSize();
    const limit = Math.min(size.width + size.height, 32);
    const islands = zoneId < 0 ? undefined : map.terrain.getIslandIdMap(speed, speed === SpeedType.Foot, walls);
    const visible: Tile[] = [], obscured: Tile[] = [];
    function clear(tile: Tile): boolean {
        if (!map.isWithinBounds(tile)) return false;
        // ceiling: 0x4834A0 judges a bridge cell by its deck for every speed. The port judges a ship by the
        // water under the deck, so beside a bridge the count, and with it the pick, can differ for Float.
        const deck = tile.onBridgeLandType !== undefined && speed !== SpeedType.Float;
        if (islands && islands.get(tile, deck) !== zoneId) return false;
        // ceiling: use ground occupants and Terrain reservations for the retail occupation bits.
        if (map.getGroundObjectsOnTile(tile).some(o => o.isTechno() && !!o.onBridge === deck)) return false;
        // Retail speed 4 is Winged. The port numbers it 7.
        return speed === SpeedType.Winged || map.terrain.getPassableSpeed(tile, speed, false, deck, [], false, walls) > 0;
    }
    function visit(dx: number, dy: number): void {
        if (visible.length + obscured.length === 24) return;
        const tile = map.tiles.getByMapCoords(origin.rx + dx, origin.ry + dy);
        if (!tile || !clear(tile)) return;
        for (let x = 0; x < width; x++) {
            for (let y = 0; y < height; y++) {
                if (!x && !y) continue;
                const part = map.tiles.getByMapCoords(tile.rx + x, tile.ry + y);
                if (!part || !clear(part)) return;
            }
        }
        (hidden(game, tile) ? obscured : visible).push(tile);
    }
    for (let r = 0; r < limit; r++) {
        for (let x = -r; x <= r; x++) {
            visit(x, -r);
            visit(x, r);
        }
        for (let y = 1-r; y < r; y++) {
            visit(-r, y);
            visit(r, y);
        }
        if (visible.length || obscured.length === 24) break;
    }
    const cells = visible.length ? visible : obscured;
    if (!cells.length) return undefined;
    if (!closeTo) return cells[game.currentTick % cells.length];
    const distance = (t: Tile) => (t.rx - closeTo.rx) ** 2 + (t.ry - closeTo.ry) ** 2;
    return cells.reduce((best, t) => distance(t) < distance(best) ? t : best);
}
