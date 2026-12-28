import { isRetailAiHouse } from '@/game/house/isRetailAiHouse';
import { ObjectType } from "@/engine/type/ObjectType";
import type { Game } from "@/game/Game";
import type { Building } from "@/game/gameobject/Building";
import { ExitFactoryTask } from "@/game/gameobject/task/move/ExitFactoryTask";
import { FactoryTrait } from "@/game/gameobject/trait/FactoryTrait";
import type { Tile } from "@/game/map/Tile";
import { Vector2 } from "@/game/math/Vector2";
import { FactoryType } from "@/game/rules/TechnoRules";
import { isHumanControlled } from "@/game/team/Team";
import { Mission } from "@/game/type/Mission";
import { SpeedType } from "@/game/type/SpeedType";
import { FacingUtil } from "./FacingUtil";
import { getZoneType } from "./ZoneType";

import { findExit, offsets, type Offset } from "./exitSearch";
export { exitSubCell } from "./exitSearch";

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

// Area Guard keeps the walk off the footprint even when SetFocus clears the post.
class GuardExitTask extends ExitFactoryTask {
    getMission(): Mission { return Mission.AreaGuard; }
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
    const result = findExit(game, b, man, barracks ? undefined : origin, exits, direct);
    if (!result) return false;
    const { start, exit, subCell, x, y } = result;
    const { width, height } = b.getFoundation();
    const guard = !r.weaponsFactory && (r.hospital || !isHumanControlled(b.owner, game.isCampaign));
    if (barracks && r.factory === FactoryType.InfantryType && !r.cloning) {
        FactoryTrait.cloneAtVats(b, { rules: man.rules }, game, guard && !!game.houseProduction && (game.isCampaign || isRetailAiHouse(b.owner, game)));
    }
    man.position.subCell = subCell;
    man.direction = FacingUtil.fromMapCoords(new Vector2(x + 0.5 - width / 2, y + 0.5 - height / 2));
    man.zone = getZoneType(start.landType);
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
