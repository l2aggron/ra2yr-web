import { ObjectType } from "@/engine/type/ObjectType";
import type { Game } from "@/game/Game";
import type { Building } from "@/game/gameobject/Building";
import { ExitFactoryTask } from "@/game/gameobject/task/move/ExitFactoryTask";
import { FactoryTrait, freeInfantrySubCell } from "@/game/gameobject/trait/FactoryTrait";
import type { Tile } from "@/game/map/Tile";
import { Vector2 } from "@/game/math/Vector2";
import { FactoryType } from "@/game/rules/TechnoRules";
import { isHumanControlled } from "@/game/team/Team";
import { Mission } from "@/game/type/Mission";
import { SpeedType } from "@/game/type/SpeedType";
import { FacingUtil } from "./FacingUtil";
import { getZoneType } from "./ZoneType";

type Offset = [number, number];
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

function offsets(b: Building): Offset[] {
    const name = b.art.art.getString("Foundation", "1x1")!.replace("X", "x");
    return Object.hasOwn(exits, name) ? exits[name] : [];
}

const scan: Offset[] = [[0,0], [0,-1], [1,-1], [1,0], [1,1], [0,1], [-1,1], [-1,0], [-1,-1]];

// 0x459CA0 tests for an empty cell, before any particular man tries to enter.
export function findExitBuilding(game: Game, origin: Tile): Building | undefined {
    const map = game.map;
    let last: Building | undefined;
    for (const [dx, dy] of scan) {
        const tile = map.tiles.getByMapCoords(origin.rx + dx, origin.ry + dy);
        if (!tile) continue;
        const b = map.getGroundObjectsOnTile(tile).find((o: any) => o.type === ObjectType.Building);
        if (!b || b.rules.wall || b.healthTrait.getHitPoints() <= 0) continue;
        if (offsets(b).some(([x, y]) => {
            const t = map.tiles.getByMapCoords(b.tile.rx + x, b.tile.ry + y);
            if (!t) return false;
            // 0x568300 checks the full diamond. MapBounds stores twice the INI dimensions.
            const size = map.mapBounds.getFullSize();
            const width = size.width / 2, sum = t.rx + t.ry;
            return sum > width && sum <= width + size.height && Math.abs(t.rx - t.ry) < width &&
                !map.getGroundObjectsOnTile(t).length &&
                map.terrain.getPassableSpeed(t, SpeedType.Foot, false, false, [], false, false, true) > 0;
        })) last = b;
    }
    return last;
}

// 0x44EFB0. Hospitals walk paired sides in place of the foundation table.
function* candidates(b: Building, given?: Tile): Generator<Offset> {
    const r = b.rules;
    if (r.gdiBarracks) yield [1, 2];
    if (r.nodBarracks) yield [2, 2];
    if (r.yuriBarracks) yield [2, 1];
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

// Area Guard keeps the walk off the footprint even when SetFocus clears the post.
class GuardExitTask extends ExitFactoryTask {
    getMission(): Mission { return Mission.AreaGuard; }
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

// KickOut 0x443C60. ceiling: no pre-existing radio contact blocks the exit.
// The reinforcement releases its own contact before the next man.
export function kickOut(game: Game, b: Building, man: any, origin: Tile, exits: Map<string, number[]>): boolean {
    const r = b.rules;
    if (r.refinery || r.weeder) return false;
    // ceiling: at a land war factory retail sets the man on the building's exit coordinate with no exit
    // search and puts the factory on mission 16 (c:59393-59447). Here he stands on the exit cell, outside
    // the vehicle ramp. The naval branch (c:59448-59541) is not ported: naval exits keep the walk.
    const direct = r.weaponsFactory && !r.naval;
    const barracks = !r.weaponsFactory && (r.factory === FactoryType.InfantryType ||
        r.hospital || r.armory || r.cloning);
    const { map } = game;
    const { rx, ry } = b.tile;
    for (const [x, y] of candidates(b, barracks ? undefined : origin)) {
        const exit = map.tiles.getByMapCoords(rx + x, ry + y);
        if (!exit || !map.isWithinBounds(exit)) continue;
        const key = `${exit.rx},${exit.ry}`;
        const reserved = exits.get(key) ?? [];
        const subCell = exitSubCell(game, exit, man, reserved);
        if (subCell === undefined) continue;
        // ceiling: retail checks the cell bits (c:239330-239346). Also count
        // walkers from this call until they appear in tile occupation.
        reserved.push(subCell);
        exits.set(key, reserved);
        const { width, height } = b.getFoundation();
        const start = direct ? exit : map.tiles.getByMapCoords(rx + Math.max(0, Math.min(width - 1, x)),
            ry + Math.max(0, Math.min(height - 1, y)));
        if (!start) return false;
        const guard = !r.weaponsFactory && (r.hospital || !isHumanControlled(b.owner, game.isCampaign));
        if (barracks && r.factory === FactoryType.InfantryType && !r.cloning) {
            FactoryTrait.cloneAtVats(b, { rules: man.rules }, game, guard && !!game.houseProduction);
        }
        man.position.subCell = subCell;
        man.direction = FacingUtil.fromMapCoords(new Vector2(x + 0.5 - width / 2, y + 0.5 - height / 2));
        man.zone = getZoneType(start.landType);
        man.inPlayfield = map.isWithinBounds(start);
        // ceiling: spawnObject cannot report a failed Unlimbo or apply ExitCoord.
        game.spawnObject(man, start);
        if (direct) return true;
        if (guard) {
            man.guardMode = true;
            game.houseProduction?.assignPost(man, exit, b.owner, !!r.factory);
        }
        // ceiling: the barracks walk ignores the movement target (+0x5A4)
        // and the two type flags that gate Move at c:59243-59245.
        const Walk = guard ? GuardExitTask : ExitFactoryTask;
        man.unitOrderTrait.addTask(new Walk(game, b, exit, man.guardArea));
        return true;
    }
    return false;
}
