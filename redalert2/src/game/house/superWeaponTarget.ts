import { isRetailAiHouse } from './isRetailAiHouse';
import type { Game } from '../Game';
import type { Player } from '../Player';
import type { Tile } from '../map/Tile';
import type { IonClass } from '../rules/GeneralRules';
import { FactoryType } from '../rules/TechnoRules';
import { ZoneType } from '../gameobject/unit/ZoneType';
import { nearByLocation } from '../map/nearByLocation';
import { SpeedType } from '../type/SpeedType';
import { SuperWeaponType as SW } from '../type/SuperWeaponType';
import { armyCells } from '../trigger/armyCells';
import { coordsOf, distance3, isInLimbo } from '../team/Team';

// The Techno vector appends on construction. A world scan alone drops passengers,
// and re-entry can change world order. Merge both hash lists and use creation ids.
// ceiling: map classes still load in port order (SPEC-HSCN-16), as in greatestThreat.
function technos(game: Game): any[] {
    return [...game.world.getAllObjects(), ...game.getLimboObjects()]
        // Retail walls are overlays outside the TechnoClass array.
        .filter(o => o.isTechno() && !(o.isBuilding() && o.rules.wall))
        .sort((a, b) => a.id - b.id);
}

function cell(game: Game, obj: any): Tile | undefined {
    const p = coordsOf(obj);
    return game.map.tiles.getByMapCoords(Math.trunc(p.x / 256), Math.trunc(p.y / 256));
}

function value(obj: any, game: Game, difficulty: number): number {
    const r = obj.rules;
    const weight = (key: IonClass) => game.rules.general.ionValues.get(key)?.[difficulty] ?? 0;
    if (obj.isBuilding()) {
        if (r.factory === FactoryType.BuildingType) return weight('ConYard');
        if (r.factory === FactoryType.UnitType && !r.naval) return weight('WarFactory');
        if (r.power > 0) return weight('Power');
        if (r.isBaseDefense) return weight('BaseDefense');
        if (r.isPlug) return weight('Plug');
        if (r.isTemple) return weight('Temple');
        if (r.hoverPad) return weight('Helipad');
        return game.rules.ai.buildTech.includes(r.name) ? weight('TechCenter') : 4;
    }
    if (obj.isInfantry()) {
        if (r.engineer) return weight('Engineer');
        return r.vehicleThief ? weight('Thief') : 2;
    }
    if (obj.isVehicle()) {
        if (r.harvester) return weight('Harvester');
        if (game.rules.ai.buildConst.includes(r.deploysInto)) return weight('MCV');
        return r.passengers > 0 ? weight('APC') : 2;
    }
    return 1;
}

// FindSWBuilding 0x50CBF0. The random override precedes the candidate test.
function strike(game: Game, house: Player) {
    const choices: (Tile | undefined)[] = [];
    let best = 0;
    for (const obj of technos(game)) {
        const enemy = obj.owner === house.enemyHouse;
        const tile = cell(game, obj);
        let score = enemy && tile && game.map.isWithinBounds(tile) ? value(obj, game, house.difficultyIndex) : 0;
        // ceiling: retail also draws on the frame an uncloaking building still has fade stage 15.
        if (obj.cloakableTrait?.isCloaked()) {
            score = game.generateRandomInt(0, best + 10);
        }
        // vt+120 Ground layer (2), +144 alive, +129 out of limbo.
        // ceiling: difficulty 0 also checks FactoryClass+88 (asm:352478) with
        // +56 set and +112 clear. HouseFactory stores rules, no product object.
        if (!enemy || obj.zone === ZoneType.Air || obj.isDestroyed || isInLimbo(obj)) continue;
        if (score > best) {
            best = score;
            choices.length = 0;
        }
        if (score === best) choices.push(tile);
    }
    if (choices.length) return choices[game.generateRandomInt(0, choices.length - 1)];
}

function cluster(game: Game, house: Player, mutator: boolean) {
    let best = 0;
    let target: Tile | undefined;
    for (const centre of technos(game).reverse()) {
        if (isInLimbo(centre) || !(mutator ? centre.isInfantry() : centre.isUnit())) continue;
        let score = 0;
        const deck = mutator && !!centre.onBridge; // Dominator reads only Cell+228.
        for (let i = 0; i < (mutator ? 10 : 38); i++) {
            const [dx, dy] = armyCells[i];
            const tile = game.map.tiles.getByMapCoords(centre.tile.rx + dx, centre.tile.ry + dy);
            if (!tile) continue;
            for (const obj of game.map.getGroundObjectsOnTile(tile)) {
                if (!obj.isTechno() || !!obj.onBridge !== deck || obj.zone === ZoneType.Air) continue;
                if (obj.owner && (obj.owner === house || game.alliances.isAlliedWith(house, obj.owner))) continue;
                // CanBePermaMC, c:264881-264893.
                if (mutator ? !obj.isInfantry() : obj.isBuilding() || obj.rules.immuneToPsionics ||
                    obj.invulnerableTrait?.isActive() || obj.rules.balloonHover) continue;
                score++;
            }
        }
        if (score > best) {
            best = score;
            target = centre.tile;
        }
    }
    if (target && game.map.isWithinBounds(target)) return target;
}

// 0x4FAF00 after a successful launch. All houses observe it in reverse order.
export function recordShieldEvents(game: Game, target: Tile): void {
    const rules = game.rules.general;
    for (const house of [...game.getAllPlayers()].reverse()) {
        if (!house.isAi || house.isNeutral || !house.superWeaponsTrait) continue;
        if (!game.isCampaign && !isRetailAiHouse(house, game)) continue;
        const base = game.houseProduction?.base(house).tile;
        if (!base || distance3(coordsOf(base), coordsOf(target)) > rules.aiSuperDefenseDistance) continue;
        if (game.generateRandomInt(0, 99) > rules.aiSuperDefenseProbability[house.difficultyIndex]) continue;
        // House+0x50 tracks [AI] BuildConst types in ownership order (asm:116508-116545).
        const first = [...house.buildings].find(b => game.rules.ai.buildConst.includes(b.name));
        const tile = first ? cell(game, first) : base;
        if (tile) house.superWeaponsTrait.shieldEvent = { tile, tick: game.currentTick };
    }
}

export function superWeaponTarget(game: Game, house: Player, type: SW) {
    const state = house.superWeaponsTrait;
    if (type === SW.ForceShield) {
        if (state.shieldTarget) return state.shieldTarget;
        const event = state.shieldEvent;
        if (event && event.tick + game.rules.general.aiSuperDefenseFrames > game.currentTick) return event.tile;
        return;
    }
    if (type === SW.GeneticConverter || type === SW.PsychicDominator) {
        if (!state.superWeaponTarget) return cluster(game, house, type === SW.GeneticConverter);
        return;
    }
    if (state.superWeaponTarget) return state.superWeaponTarget;
    if (type === SW.MultiMissile || type === SW.LightningStorm) return strike(game, house);
    const base = game.houseProduction?.base(house.enemyHouse ?? house).tile;
    if (!base) return;
    const start = nearByLocation(game, base, SpeedType.Foot, -1, 5, 5);
    // ceiling: on failure retail adds (2,2) to the empty cell and fires at (2,2). We hold.
    if (start) return game.map.tiles.getByMapCoords(start.rx + 2, start.ry + 2);
}
