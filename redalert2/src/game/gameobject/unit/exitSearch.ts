import { ObjectType } from "@/engine/type/ObjectType";
import type { Game } from "@/game/Game";
import type { Building } from "@/game/gameobject/Building";
import type { Tile } from "@/game/map/Tile";
import { Infantry } from '@/game/gameobject/Infantry';

export type Offset = [number, number];
// 0x89D368, filled by 0x45C300. The omissions and repeats affect the first hit.
const exits: Record<string, Offset[]> = {
    "1x1": [[0,1], [-1,1], [1,1], [-1,0], [1,0], [0,-1], [-1,-1], [1,-1]],
    "2x1": [[0,1], [1,1], [-1,1], [2,1], [-1,0], [2,0], [0,-1], [1,-1], [-1,-1], [2,-1]],
    "1x2": [[0,2], [1,2], [-1,2], [-1,1], [1,1], [-1,0], [1,0], [0,-1], [-1,-1], [1,-1]],
    "2x2": [[0,2], [1,2], [-1,2], [2,2], [-1,1], [2,1], [-1,0], [2,0], [0,-1], [1,-1], [-1,-1], [2,-1]],
    "2x3": [[0,3], [1,3], [-1,3], [2,3], [-1,2], [2,2], [-1,1], [2,1], [-1,0], [2,0], [0,-1], [1,-1], [-1,-1], [2,-1]],
    "3x2": [[0,2], [1,2], [2,2], [-1,2], [3,2], [-1,1], [3,1], [-1,0], [3,0], [0,-1], [1,-1], [2,-1], [-1,-1], [3,-1]],
    "3x3": [[0,3], [1,3], [2,3], [-1,3], [3,3], [-1,2], [3,2], [-1,1], [3,1], [-1,0], [3,0], [0,-1], [1,-1], [2,-1], [-1,-1], [3,-1]],
    "3x5": [[-1,-1], [0,-1], [1,-1], [2,-1], [3,-1], [-1,0], [3,0], [-1,1], [3,1], [-1,2], [3,2], [-1,3], [3,3], [-1,4], [3,4], [-1,5], [0,5], [1,5], [2,5], [3,5]],
    "4x2": [[0,2], [1,2], [2,2], [3,2], [-1,2], [4,2], [-1,1], [4,1], [-1,0], [4,0], [0,-1], [1,-1], [2,-1], [3,-1], [-1,-1], [4,-1]],
    "3x3Refinery": [[0,0]],
    "1x3": [[-1,-1], [0,-1], [1,-1], [-1,0], [1,0], [-1,1], [1,1], [-1,2], [1,2], [-1,3], [0,3], [1,3]],
    "3x1": [[-1,-1], [0,-1], [1,-1], [2,-1], [3,-1], [-1,0], [3,0], [-1,1], [0,1], [1,1], [2,1], [3,1]],
    "4x3": [[0,3], [1,3], [2,3], [-1,3], [3,3], [-1,2], [3,2], [-1,1], [3,1], [-1,0], [3,0], [0,-1], [1,-1], [2,-1], [-1,-1], [3,-1]],
    "1x4": [[-1,-1], [0,-1], [1,-1], [-1,0], [1,0], [-1,1], [1,1], [-1,2], [1,2], [-1,3], [1,3], [-1,4], [0,4], [1,4]],
    "1x5": [[-1,-1], [0,-1], [1,-1], [-1,0], [1,0], [-1,1], [1,1], [-1,2], [1,2], [-1,3], [1,3], [-1,4], [1,4], [-1,5], [0,5], [1,5]],
    "2x6": [[-1,-1], [0,-1], [1,-1], [2,-1], [-1,0], [2,0], [-1,1], [2,1], [-1,2], [2,2], [-1,3], [2,3], [-1,5], [2,5], [-1,6], [0,6], [1,6], [2,6]],
    "2x5": [[-1,-1], [0,-1], [1,-1], [2,-1], [-1,0], [2,0], [-1,1], [2,1], [-1,2], [2,2], [-1,3], [2,3], [-1,5], [0,5], [1,5], [2,5]],
    "5x3": [[-1,-1], [0,-1], [1,-1], [2,-1], [3,-1], [4,-1], [5,-1], [-1,0], [5,0], [-1,1], [5,1], [-1,2], [5,2], [-1,3], [0,3], [1,3], [2,3], [3,3], [4,3], [5,3]],
    "4x4": [[-1,-1], [0,-1], [1,-1], [2,-1], [3,-1], [4,-1], [-1,4], [0,4], [1,4], [2,4], [3,4], [4,4], [-1,0], [-1,1], [-1,2], [-1,3], [-1,4], [4,0], [4,1], [4,2], [4,3], [4,4]],
    "3x4": [[0,4], [1,4], [2,4], [-1,4], [3,4], [-1,2], [3,2], [-1,1], [3,1], [-1,0], [3,0], [0,-1], [1,-1], [2,-1], [-1,-1], [3,-1]],
    "6x4": [[2,-1]],
    "0x0": [],
};

export function offsets(b: Building): Offset[] {
    const name = b.art.art.getString("Foundation", "1x1")!.replace("X", "x");
    return Object.hasOwn(exits, name) ? exits[name] : [];
}

// 0x44EFB0. Hospitals walk paired sides in place of the foundation table.
export function* doors(b: Building): Generator<Offset> {
    const r = b.rules;
    if (r.gdiBarracks) yield [1, 2];
    if (r.nodBarracks) yield [2, 2];
    if (r.yuriBarracks) yield [2, 1];
}

function* candidates(b: Building, given?: Tile): Generator<Offset> {
    yield* doors(b);
    const r = b.rules;
    const { width, height } = b.getFoundation();
    if (r.naval && r.weaponsFactory) {
        // ceiling: use the foundation centre for the virtual coordinate at c:67361.
        const x = Math.floor(width / 2), y = Math.floor(height / 2);
        yield [x + 1, y + 1];
        yield [x + 1, y];
        yield [x, y + 1];
    }
    if (given) yield [given.rx - b.tile.rx, given.ry - b.tile.ry];
    if (!r.hospital) {
        yield* offsets(b);
        return;
    }
    for (let x = -1; x <= width; x++) {
        yield [x, height];
        yield [x, -1];
    }
    for (let y = -1; y <= height; y++) {
        yield [width, y];
        yield [-1, y];
    }
}

export function freeInfantrySubCell(occupied: number[]): number | undefined {
    return Infantry.SUB_CELLS.find(sc => !occupied.includes(sc));
}

export function exitSubCell(game: Game, exit: Tile, man: any, reserved: number[] = [], deck = false): number | undefined {
    const map = game.map;
    if (!map.terrain.getPassableSpeed(exit, man.rules.speedType, true, deck)) return;
    const obstacles = map.terrain.findObstacles({ tile: exit, onBridge: deck ? map.tileOccupation.getBridgeOnTile(exit) : undefined }, man);
    if (obstacles.some(({ obj }) => !obj.isInfantry() && !obj.isTerrain())) return;
    const occupied = reserved.slice();
    for (const obj of map.getGroundObjectsOnTile(exit)) {
        if (obj.type === ObjectType.Infantry && !!obj.onBridge === deck) {
            // Infantry of a house that the man's house is not allied with closes the cell (c:239326-239338).
            if (!game.isAlliedWithObject(man, obj)) return;
            // A man who walks in from another cell holds only the place he heads for.
            if (obj.tile === exit) occupied.push(obj.position.subCell);
            if (obj.moveTrait.isMoving()) occupied.push(obj.position.desiredSubCell);
        } else if (obj.type === ObjectType.Terrain) {
            occupied.push(...obj.rules.getOccupiedSubCells(map.getTheaterType()));
        }
    }
    return freeInfantrySubCell(occupied);
}

export function findExit(game: Game, b: Building, man: any, given?: Tile, exits?: Map<string, number[]>, direct = false) {
    const { map } = game;
    const { rx, ry } = b.tile;
    for (const [x, y] of candidates(b, given)) {
        const exit = map.tiles.getByMapCoords(rx + x, ry + y);
        if (!exit || !map.isWithinBounds(exit)) continue;
        // ceiling: retail leaves the height to +0x1AC. A man cannot walk to a cell a cliff away, and he would hold the queue.
        if (Math.abs(exit.z - b.tile.z) >= 4) continue;
        const key = `${exit.rx},${exit.ry}`;
        const reserved = exits?.get(key) ?? [];
        const subCell = exitSubCell(game, exit, man, reserved);
        if (subCell === undefined) continue;
        // ceiling: retail checks the cell bits (c:239330-239346). Also count
        // walkers from this call until they appear in tile occupation.
        if (exits) {
            reserved.push(subCell);
            exits.set(key, reserved);
        }
        const { width, height } = b.getFoundation();
        const start = direct ? exit : map.tiles.getByMapCoords(rx + Math.max(0, Math.min(width - 1, x)),
            ry + Math.max(0, Math.min(height - 1, y)));
        if (!start) return;
        return { start, exit, subCell, x, y };
    }
}
