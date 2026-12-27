import '@/game/GameFactory';
import { expect, test } from 'bun:test';
import { MapRadiationTrait } from '@/game/trait/MapRadiationTrait';
import { NotifyTick } from '@/game/trait/interface/NotifyTick';
import { TransportTrait } from '@/game/gameobject/trait/TransportTrait';
import { NotifyDestroy } from '@/game/gameobject/trait/interface/NotifyDestroy';
import { Warhead } from '@/game/Warhead';

function fixture(delay = 4, application = 3) {
    const a = { rx: 1, ry: 1, z: 0, rampType: 0 }, b = { rx: 2, ry: 1, z: 0, rampType: 0 },
        c = { rx: 2, ry: 2, z: 1, rampType: 0 };
    const victims = new Map<object, any[]>();
    const map = {
        tiles: { getByMapCoords: (x: number, y: number) => [a, b, c].find(t => t.rx === x && t.ry === y) },
        mapBounds: { isWithinBounds: () => true }, tileOccupation: { getBridgeOnTile: () => undefined },
        getGroundObjectsOnTile: (tile: object) => victims.get(tile) ?? [], getObjectsOnTile: () => [],
    };
    const rules: any = {
        radiation: { radDurationMultiple: 1, radLevelDelay: delay, radApplicationDelay: application,
            radLevelMax: 500, radLevelFactor: 0.8, radSiteWarhead: 'RadSite' },
        getWarhead: () => ({ radiation: true, verses: new Map() }),
    };
    const rad = new MapRadiationTrait(map, rules);
    const deaths: any[] = [];
    const game: any = {
        currentTick: 0, map, rules, mapRadiationTrait: rad, gameOpts: {},
        traits: { filter: () => [] }, events: { dispatch() {} },
        destroyObject(obj: any, killer: unknown, force: boolean) {
            deaths.push([obj, killer, force]);
            if (force) obj.transportTrait?.[NotifyDestroy.onDestroy](obj, game, killer, force);
        },
    };
    function advance(n: number) {
        for (let i = 0; i < n; i++, game.currentTick++) rad[NotifyTick.onTick](game);
    }
    function victim(tile: object) {
        const hits: number[] = [];
        const unit: any = {
            isSpawned: true, isUnit: () => true, isTechno: () => false, isBuilding: () => false,
            isOverlay: () => false, isAircraft: () => false, isTerrain: () => false, isInfantry: () => false,
            moveTrait: { reservedPathNodes: [] }, rules: {}, tile, position: {}, onAttack() {},
            healthTrait: { health: 1000, getHitPoints() { return this.health; },
                inflictDamage(n: number) { hits.push(n); this.health = Math.max(0, this.health - n); } },
        };
        victims.set(tile, [unit]);
        return { unit, hits };
    }
    return { a, b, c, game, rad, deaths, advance, victim };
}

test('AC-1 site level falls every frame between steps', () => {
    const { a, game, rad, advance } = fixture();
    game.rules.radiation.radDurationMultiple = 2;
    rad.createRadSite(a, 10, 1);
    advance(1);
    expect(rad.getRadSiteLevel(a)).toBe(9);
    advance(2);
    expect(rad.getRadSiteLevel(a)).toBe(8);
    expect(rad.getRadLevel(a)).toBe(10);
});

test('AC-2 weaker shot adds to remainder and retains spread', () => {
    const { a, b, rad, advance } = fixture();
    rad.createRadSite(a, 12, 1);
    advance(5);
    rad.createRadSite(a, 8, 0);
    expect(rad.getRadSiteLevel(a)).toBe(15);
    // A third under round toward zero, times 15, is just below 5. The x87 chop makes every such share one less.
    expect(rad.getRadLevel(b)).toBe(4);
    advance(3);
    expect(rad.getRadLevel(a)).toBe(15);
    advance(1);
    expect(rad.getRadLevel(a)).toBe(10);
});

test('AC-3 overlapping sites step independently and retain fractions', () => {
    const { a, b, rad, advance } = fixture();
    rad.createRadSite(a, 10, 1);
    advance(2);
    rad.createRadSite(b, 12, 1);
    advance(2);
    expect(rad.getRadLevel(a)).toBe(8);
    expect(rad.getRadLevel(b)).toBe(13);
    advance(2);
    expect(rad.getRadLevel(a)).toBe(7);
    expect(rad.getRadLevel(b)).toBe(9);
});

test('AC-3 zero steps clear overlap on restart and expiry leaves cells alone', () => {
    const { a, b, rad, advance } = fixture();
    rad.createRadSite(b, 120, 1);
    rad.createRadSite(a, 2, 1);
    advance(1);
    rad.createRadSite(a, 1, 1);
    expect(rad.getRadLevel(b)).toBeUndefined();
    advance(2);
    expect(rad.getRadSiteLevel(a)).toBeUndefined();
    expect(rad.getRadLevel(a)).toBe(2);
});

test('AC-4 a ramp counts at its centre height', () => {
    // 500 on a cell beside one four levels up: d is trunc(hypot(256, 416 - rise)), the share (384 - d) / 384 is
    // out of reach at spread 1, so spread 2 (640) is used.
    const level = (rampType: number) => {
        const { a, b, rad } = fixture();
        Object.assign(a, { rampType });
        b.z = 4;
        rad.createRadSite(a, 500, 2);
        return rad.getRadLevel(b);
    };
    // Flat 488, a straight ramp (+52) 445, an outer corner (+0) 488, an inner corner (+104) 403.
    expect([0, 1, 5, 9].map(level)).toEqual([488, 445, 488, 403].map(d => Math.trunc((640 - d) / 640 * 500)));
});

test('AC-4 truncated 3D distance and half-cell edge', () => {
    const { a, b, c, rad } = fixture();
    rad.createRadSite(a, 384, 1);
    expect(rad.getRadLevel(b)).toBe(127);
    expect(rad.getRadLevel(c)).toBe(7); // 8 / 384 under the chop, times 384
});

for (const spread of [0, 1.9]) test('AC-4 detonation with CellSpread ' + spread, () => {
    const { a, b, game, rad } = fixture();
    const wh = new Warhead({ cellSpread: spread } as any);
    wh.detonate(game, 0, a as any, 0, { x: 0, y: 0, z: 0 }, 0, undefined, {},
        { weapon: { rules: { radLevel: 30 } } } as any, false, undefined, undefined, false, false);
    expect(rad.getRadLevel(a)).toBe(30);
    expect(rad.getRadLevel(b)).toBe(spread ? 9 : undefined);
});

test('AC-5 frame multiples follow decay, truncate twice and cap only on read', () => {
    const { a, b, game, rad, advance, victim } = fixture(2, 3);
    const center = victim(a), edge = victim(b);
    game.currentTick = 1;
    rad.createRadSite(a, 10, 1);
    advance(1);
    expect(center.hits).toEqual([]);
    advance(1);
    expect(center.hits).toEqual([6]);
    expect(edge.hits).toEqual([1]);
    rad.createRadSite(a, 1200, 0);
    expect(rad.getRadLevel(a)).toBe(500);
    expect(rad.debugGetState().radLevelByTile.find(row => row[0] === 1)?.[2]).toBe(1208);
    advance(3);
    expect(center.hits).toEqual([6, 400]);
});

test('AC-6 level 500 expires before damage on its final frame', () => {
    const { a, b, rad, advance, victim } = fixture(15, 5);
    rad.createRadSite(a, 500, 1);
    advance(499);
    const { hits } = victim(a);
    advance(6);
    expect(rad.getRadSiteLevel(a)).toBeUndefined();
    expect(rad.getRadLevel(b)).toBeUndefined();
    expect(hits).toEqual([]);
});

test('AC-7 lethal hit removes passengers with no killer', () => {
    const { a, rad, advance, victim, deaths } = fixture();
    const { unit } = victim(a);
    unit.healthTrait.health = 1;
    unit.transportTrait = new TransportTrait(unit);
    const passenger = { position: {}, limboData: {} };
    unit.transportTrait.units.push(passenger);
    rad.createRadSite(a, 100, 1);
    advance(4);
    expect(deaths).toEqual([[unit, undefined, true], [passenger, undefined, true]]);
});
