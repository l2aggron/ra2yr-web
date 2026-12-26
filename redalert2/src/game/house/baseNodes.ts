import { ObjectType } from '@/engine/type/ObjectType';
import { SideType } from '../SideType';
import { PrereqCategory } from '../rules/GeneralRules';
import type { TechnoRules } from '../rules/TechnoRules';
import type { Game } from '../Game';
import type { Player } from '../Player';
import type { BaseNode } from '../MapHouses';
import type { Tile } from '../map/Tile';
import { canScatterForPlacement } from '../team/Team';
import { queueScatter } from '../gameobject/unit/scatterContent';
import type { HouseFactory } from './HouseFactory';

// 0x505360 tests only the list of owned building types. Each group
// requires one member, even when the normal production rules allow a unit.
function plantFor(game: Game, house: Player): string {
    const general = game.rules.getIni().getSection('General')!;
    const side = Number(house.country?.side);
    if (side === SideType.GDI) return general.getString('GDIPowerPlant');
    if (side === SideType.Yuri) return general.getString('ThirdPowerPlant');

    const advanced = general.getString('NodAdvancedPower');
    const type = game.rules.getObject(advanced, ObjectType.Building) as TechnoRules;
    const owned = new Set([...house.buildings].map(b => b.name));
    const categories = game.rules.general.prereqCategories;
    const ready = type.prerequisite.every(key => {
        for (const [category, members] of categories) {
            if (PrereqCategory[category].toUpperCase() === key.toUpperCase()) {
                return members.some(name => owned.has(name));
            }
        }
        return owned.has(key);
    });
    return ready ? advanced : general.getString('NodRegularPower');
}

// 0x4FE3E0 c 215424..215586. Insertion ends this building choice pass.
export function chooseNode(game: Game, house: Player, nodes: BaseNode[], node: BaseNode): TechnoRules | undefined {
    const type = game.rules.getObject(node.name, ObjectType.Building) as TechnoRules;
    const power = house.powerTrait;
    const drain = -type.power;
    if (drain > 0 && !game.rules.ai.buildConst.includes(type.name)
        && power.drain + drain > power.power && !power.getBlackoutDuration() && !power.isDrained()) {
        nodes.splice(nodes.indexOf(node), 0, { name: plantFor(game, house), rx: 0, ry: 0 });
        return undefined;
    }
    return type;
}

// 0x42E780 and 0x42E820. A wall accepts any building covering the cell.
// ceiling: count upgrades on their host when a campaign uses upgrade nodes.
export function isNodeBuilt(game: Game, house: Player, node: BaseNode): boolean {
    if (!node.rx && !node.ry) return false;
    const tile = game.map.tiles.getByMapCoords(node.rx, node.ry);
    if (!tile) return false;
    const wall = (game.rules.getObject(node.name, ObjectType.Building) as TechnoRules).wall;
    for (const obj of game.map.getGroundObjectsOnTile(tile)) {
        if (wall && obj.isOverlay() && obj.name === node.name) return true;
        if (obj.isBuilding() && (wall || (obj.owner === house && obj.name === node.name && obj.tile === tile))) return true;
    }
    return false;
}

// 0x45EE70 checks the mover owner's alliance towards the builder. A later
// hard obstruction takes precedence over a mover on an earlier cell.
function foundation(game: Game, house: Player, name: string, origin: Tile) {
    const { width, height } = game.art.getObject(name, ObjectType.Building).foundation;
    let blocked = false;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const tile = game.map.tiles.getByMapCoords(origin.rx + x, origin.ry + y);
            if (!tile) return 'refused';
            for (const obj of game.map.getGroundObjectsOnTile(tile)) {
                if (obj.isSmudge()) continue;
                // ceiling: c:79998 exempts overlay 2 for one Rules+0x87C type.
                // Resolve the key before supporting that special placement.
                if (obj.isOverlay() || obj.isTerrain() || obj.isBuilding()) return 'refused';
                if (!obj.isTechno()) continue;
                if (obj.owner !== house && !game.alliances.isAlliedWith(obj.owner, house)) return 'refused';
                blocked = true;
                if (obj.tile === tile && canScatterForPlacement(obj, tile)) queueScatter(game, obj);
            }
        }
    }
    return blocked ? 'blocked' : 'free';
}

// 0x443C60 case 2 resolves the type again. A second yard may already
// have filled the original node and left no node of that type.
export function placeNode(game: Game, house: Player, item: HouseFactory, nodes: BaseNode[] | undefined,
    node: BaseNode | undefined, centre: Tile | undefined): 'placed' | 'blocked' | 'refused' {
    const { name, wall, gate } = item.rules;
    const tile = node && (node.rx || node.ry) ? game.map.tiles.getByMapCoords(node.rx, node.ry) : centre;
    if (tile) {
        if (node) {
            node.rx = tile.rx;
            node.ry = tile.ry;
        }
        const result = foundation(game, house, name, tile);
        if (result === 'blocked') return result;
        const worker = game.getConstructionWorker(house);
        // ceiling: placeAt has no failed Unlimbo result. Use the port's land
        // and slope checks until spawnObject reports placement failure.
        if (result === 'free' && worker.canPlaceAt(name, tile, {
            normalizedTile: true, ignoreAdjacent: true, ignoreShroud: true,
        })) {
            worker.placeAt(name, tile, true, item.creditsEach);
            return 'placed';
        }
    }
    if (nodes && node) {
        if (wall || gate) nodes.splice(nodes.indexOf(node), 1);
        else {
            // ceiling: a blocked centre repeats build and refund indefinitely
            // until a plan centre or naval site search is available.
            const { rx, ry } = node;
            for (const n of nodes) {
                if (n.rx === rx && n.ry === ry) n.rx = n.ry = 0;
            }
        }
    }
    return 'refused';
}
