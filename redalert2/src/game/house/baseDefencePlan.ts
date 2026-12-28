import { ObjectType } from '@/engine/type/ObjectType';
import type { Game } from '../Game';
import type { Player } from '../Player';
import type { BaseNode } from '../MapHouses';
import type { Building } from '../gameobject/Building';
import type { Tile } from '../map/Tile';
import type { TechnoRules } from '../rules/TechnoRules';
import { GameMath } from '../math/GameMath';
import { retailAtan2 } from '../math/RetailAtan';
import { X87Chop as fp } from '../math/X87Chop';
import { baseSelection, prerequisitesMet } from './basePlan';
import { findSite } from './baseSite';

// 0x50C340. Repeated insertion at the same index reverses the walk.
function ring(game: Game, house: Player, nodes: BaseNode[], index: number, side: number) {
    const wall = game.rules.ai.concreteWalls.find(name => {
        const t = game.rules.buildingRules.get(name) as TechnoRules | undefined;
        return t && (t.planningSideRaw === -1 || t.planningSideRaw === side);
    });
    if (!wall) return false;
    for (let i = index - 1; i >= 0; i--) {
        const n = nodes[i];
        if (nodes[i+1].name === wall || (!n.rx && !n.ry)) continue;
        const tile = game.map.tiles.getByMapCoords(n.rx, n.ry);
        const b = tile && game.map.getGroundObjectsOnTile(tile).find(obj =>
            obj.isBuilding() && obj.owner === house && obj.name === n.name && obj.tile === tile);
        if (!b?.rules.protectWithWall) continue;
        const { width, height } = b.art.foundation;
        const insert = (x: number, y: number) => nodes.splice(i+1, 0, {
            name: wall, rx: n.rx+x, ry: n.ry+y, attempts: 0, placed: false,
        });
        for (let x = 0; x < width; x++) {
            insert(x,-1);
            insert(x,height);
        }
        for (let y = 0; y < height; y++) {
            insert(-1,y);
            insert(width,y);
        }
        insert(-1,-1);
        insert(width,-1);
        insert(-1,height);
        insert(width,height);
        return true;
    }
    return false;
}

function direction(from: Tile, to: Tile) {
    const angle = retailAtan2(from.ry - to.ry, to.rx - from.rx);
    return Math.trunc(fp.mul(fp.sub(angle, Math.PI/2), -10430.06004058427)) & 0xffff;
}

const keys = ['antiAirValue','antiArmorValue','antiInfantryValue'] as const;
const sum = (v: number[]) => v[0]+v[1]+v[2];

// 0x508150. The percent constant is a REAL4, the running product is x87.
function prediction(game: Game, house: Player) {
    if (house.enemyHouse) {
        const values = game.houseProduction!.forces.get(house.enemyHouse) ?? [0,0,0];
        const percent = game.rules.ai.aiForcePredictionFudge[house.difficultyIndex];
        const estimate = values.map(value => {
            const v = value + 3000;
            const f = Math.trunc(fp.mul(fp.mul(percent, Math.fround(.01)), v));
            return v + game.generateRandomInt(-f, f);
        });
        const total = sum(estimate);
        if (total > 0) return estimate.map(v => fp.toFloat32(fp.div(v,total)));
    }
    return [0,0,0].fill(Math.fround(.33));
}

// 0x505FD0 only consults the chosen category on the edge.
function defenceScore(buildings: Building[], quadrant: number, category: number) {
    const key = keys[category];
    return (cell: Tile, centre: Tile) => {
        let coverage = 0;
        for (const b of buildings) {
            // 0x506D50 promotes a nonpositive value to one before attenuation.
            const x = cell.rx-b.tile.rx, y = cell.ry-b.tile.ry;
            const squared = x*x + y*y;
            if (squared >= 36) continue;
            const d = GameMath.sqrt(squared);
            const divisor = fp.add(fp.mul(fp.sub(Math.max(d,1),1), .1), 1);
            coverage = Math.trunc(fp.add(coverage, fp.div(Math.max(1,b.rules[key]), divisor)));
        }
        const facing = ((direction(centre,cell)+128) >> 8) & 255;
        const delta = Math.abs(facing - quadrant*64);
        return coverage*128 + (delta >= 128 ? 255-delta : delta);
    };
}

// 0x506EF0. Cells_38 is populated only by save loading (0x42EE30).
function select(game: Game, house: Player, side: number, parent: string, tower?: TechnoRules) {
    const centre = game.houseProduction!.baseSpawnCells.get(house);
    const totals = Array.from({length: 4}, () => [0,0,0]);
    const buildings: Building[] = [];
    const owned = new Set<string>();
    for (const obj of house.buildings) {
        const b = obj as unknown as Building;
        if (!b.rules.isBaseDefense && b.name !== game.rules.general.wallTower) owned.add(b.name);
        if (!centre || b.tile === centre) continue;
        const values = keys.map(k => b.rules[k]);
        if (sum(values) <= 0) continue;
        buildings.push(b);
        const q = ((direction(centre,b.tile)+8192) >> 14) & 3;
        values.forEach((v,i) => totals[q][i] += v);
    }
    const strengths = totals.map(sum);
    const weakest = Math.min(...strengths);
    const q = strengths.indexOf(weakest);
    const [air, armour, infantry] = prediction(game,house).map((share,i) =>
        fp.toFloat32(fp.sub(share, weakest ? fp.div(totals[q][i],weakest) : 0)));
    const preferred = air > armour && air > infantry ? 0 : armour > infantry ? 1 : 2;
    const { ai } = game.rules;
    const tech = house.production?.maxTechLevel ?? game.rules.mpDialogSettings.techLevel;
    const possible = [...ai.baseDefenses[side] ?? []].reverse()
        .map(n => game.rules.buildingRules.get(n) as TechnoRules | undefined)
        .filter((t): t is TechnoRules => !!t && t.owner.includes(parent) && t.techLevel <= tech
            && prerequisitesMet(ai,t,owned));
    for (const category of new Set([preferred,1,2,0])) {
        const key = keys[category];
        const list = possible.filter(t => t[key] > 0);
        if (!list.length) continue;
        let roll = list.length === 1 ? 1 : game.generateRandomInt(1,list.reduce((s,t) => s+t[key],0));
        const type = list.find(t => (roll -= t[key]) <= 0)!;
        const tile = findSite(game,house,tower ?? type,defenceScore(buildings,q,category));
        if (tile) return { name: type.name, rx: tile.rx, ry: tile.ry };
        return;
    }
}

export function resolveDefence(game: Game, house: Player, nodes: BaseNode[], node: BaseNode) {
    const r = game.generateRandomInt(0,99);
    const { side, parent } = baseSelection(game,house);
    if (r < game.rules.general.aiPickWallDefensePercent[house.difficultyIndex]
        && ring(game,house,nodes,nodes.indexOf(node),side)) {
        nodes.splice(nodes.indexOf(node),1);
        return false;
    }
    const tower = node.pseudo === -1 ? undefined : game.rules.getBuilding(node.name) as TechnoRules;
    const choice = select(game,house,side,parent,tower);
    if (!choice) {
        nodes.splice(nodes.indexOf(node),node.pseudo === -1 ? 1 : 2);
        return false;
    }
    // 0x507A4C locates the tower and assigns the defence to the next node.
    if (tower) {
        node.rx = choice.rx;
        node.ry = choice.ry;
    }
    const target = tower ? nodes[nodes.indexOf(node)+1] : node;
    if (target?.pseudo === -1) {
        Object.assign(target,choice);
        delete target.pseudo;
    }
    return true;
}
