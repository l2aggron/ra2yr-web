import type { Game } from '@/game/Game';
import type { Player } from '@/game/Player';
import type { Tile } from '@/game/map/Tile';
import { nearByLocation } from '@/game/map/nearByLocation';
import { SpeedType } from '@/game/type/SpeedType';
import { coordsOf, distance3, isInLimbo } from '@/game/team/Team';

export interface BaseCentre {
    tile?: Tile;
    radius: number;
}

// 0x4FD150. Only the mean and the divisor use price weights.
export function baseCentre(game: Game, house: Player, override?: Tile): BaseCentre {
    let x = 0, y = 0, weight = 0;
    const positions = [];
    for (const building of house.buildings as Set<any>) {
        if (isInLimbo(building) || building.healthTrait.getHitPoints() <= 0) continue;
        const point = coordsOf(building);
        positions.push(point);
        const w = Math.trunc(game.sellTrait.computePurchaseValue(building.rules, house) / 1000) + 1;
        if (w <= 0) continue;
        x += point.x * w;
        y += point.y * w;
        weight += w;
    }
    if (!weight) return { radius: 0 };
    const origin = { rx: Math.trunc(x / weight / 256), ry: Math.trunc(y / weight / 256) };
    const tile = nearByLocation(game, origin, SpeedType.Foot);
    const centre = override ?? tile;
    if (!centre || weight === 1) return { tile, radius: 512 };
    const point = coordsOf(centre);
    const sum = positions.reduce((total, p) => total + distance3(p, point), 0);
    return { tile, radius: Math.max(512, Math.trunc(sum / weight)) };
}
