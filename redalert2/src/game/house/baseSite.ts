import { ObjectType } from '@/engine/type/ObjectType';
import type { Game } from '../Game';
import type { Player } from '../Player';
import type { Tile } from '../map/Tile';
import type { TechnoRules } from '../rules/TechnoRules';
import { baseSelection } from './basePlan';
import { coordsOf, distance3 } from '../team/Team';
import type { Building } from '../gameobject/Building';
import { SpeedType } from '../type/SpeedType';
import { nearByLocation } from '../map/nearByLocation';

const directions = [[0,-1],[1,-1],[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1]];
const distance = (a: Tile, b: Tile) => Math.max(Math.abs(a.rx - b.rx), Math.abs(a.ry - b.ry));

// 0x50B760 uses the ordinary spacing even for protected buildings.
export function nearBase(game: Game, house: Player, name: string, tile: Tile): boolean {
    const marks = game.houseProduction?.edges.get(house)?.marks;
    if (!marks) return false;
    const s = game.rules.ai.aiBaseSpacing;
    const { width, height } = game.art.getObject(name, ObjectType.Building).foundation;
    for (let x = -s - 1; x <= width + 2*s; x++) for (let y = -s - 1; y <= height + 2*s; y++) {
        if (marks.has(game.map.tiles.getByMapCoords(tile.rx + x, tile.ry + y)!)) return true;
    }
    return false;
}

function outward(game: Game, marks: Set<Tile>, cell: Tile) {
    let x = 0, y = 0;
    for (const [dx, dy] of directions) {
        if (marks.has(game.map.tiles.getByMapCoords(cell.rx + dx, cell.ry + dy)!)) {
            x -= dx;
            y -= dy;
        }
    }
    if (!x && !y) return -1;
    // Components are at most three. Only a 3:1 ratio rounds to an axis.
    if (Math.abs(x) > 2 * Math.abs(y)) y = 0;
    if (Math.abs(y) > 2 * Math.abs(x)) x = 0;
    return directions.findIndex(([dx,dy]) => dx === Math.sign(x) && dy === Math.sign(y));
}

// ScanBuildLocation, 0x5060B0.
export function findSite(game: Game, house: Player, type: TechnoRules,
    score: (cell: Tile, centre: Tile) => number = distance): Tile | undefined {
    const hp = game.houseProduction!;
    const centre = hp.baseSpawnCells.get(house);
    if (type.naval) {
        const { shipyard, aiNavalYardAdjacency } = game.rules.general;
        const yard = [...house.buildings].find(b => game.rules.ai.buildConst.includes(b.name));
        const origin = hp.base(house).tile ?? centre;
        // asm 465220-465236 selects both dimensions from first(Shipyard).
        const ship = baseSelection(game, house).first(shipyard);
        if (!ship || !yard || !origin) return;
        const f = game.art.getObject(ship, ObjectType.Building).foundation;
        const tile = nearByLocation(game, origin, SpeedType.Float, -1, f.width + 2, f.height + 2);
        // asm 465284-465312 compares Coord::Length with the rule shifted by eight.
        return tile && distance3(coordsOf(yard as unknown as Building), coordsOf(tile)) <= aiNavalYardAdjacency * 256
            ? tile : undefined;
    }
    if (!centre) return hp.base(house).tile;
    const edge = hp.edges.get(house);
    if (!edge) return;
    const { marks, cells } = edge;
    const { width, height } = game.art.getObject(type.name, ObjectType.Building).foundation;
    const spacing = game.rules.ai.aiBaseSpacing;
    const s = spacing + Number(type.protectWithWall || type.wantsExtraSpace);
    const worker = game.getConstructionWorker(house);
    const clear = (tx: number, ty: number, margin: number) => {
        for (let x = -margin; x < width + margin; x++) for (let y = -margin; y < height + margin; y++) {
            const t = game.map.tiles.getByMapCoords(tx + x, ty + y);
            if (!t || marks.has(t) || t.rampType || !game.map.isWithinBounds(t)) return false;
            if (game.map.getGroundObjectsOnTile(t).some(o => o.isOverlay() || o.isBuilding() || o.isInfantry() || o.isVehicle())) return false;
        }
        return true;
    };
    const sorted = [...cells].map((cell, i) => ({ cell, score: i + 1000 * score(cell, centre) }))
        .sort((a,b) => a.score - b.score);
    for (let attempt = 0; attempt < 2; attempt++) for (const { cell } of sorted) {
        const d = outward(game, marks, cell);
        if (d < 0) continue;
        const [dx, dy] = directions[d];
        const [sx, sy] = directions[(d + 6) % 8];
        const x = cell.rx + (dx > 0 ? s : dx < 0 ? 1 - width - s : 0);
        const y = cell.ry + (dy > 0 ? s + 1 : dy < 0 ? 1 - height - s : 0);
        for (let pass = 0; pass < 2; pass++) for (let step = 1; step >= -1; step--) {
            const tx = x + step*sx - pass*dx, ty = y + step*sy - pass*dy;
            if (!clear(tx, ty, s - pass*spacing)) continue;
            const tile = game.map.tiles.getByMapCoords(tx, ty)!;
            if (Math.abs(tile.z - centre.z) < 3 && nearBase(game, house, type.name, tile)
                && worker.canPlaceAt(type.name, tile, { normalizedTile: true, ignoreAdjacent: true, ignoreShroud: true })) return tile;
        }
    }
}
