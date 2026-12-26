import { expect, test } from 'bun:test';
import '@/game/gameobject/trait/HarvesterTrait';
import { ChronoSphereEffect } from '@/game/superweapon/ChronoSphereEffect';

/** Runs the first stage over a 3x3 block with one unit per cell and gives the cells in the order of the warp. */
function walk(objectsAt: (dx: number, dy: number) => any[]) {
    const tiles = new Map<string, any>();
    for (let rx = 4; rx <= 6; rx++) for (let ry = 4; ry <= 6; ry++) tiles.set(`${rx}_${ry}`, { rx, ry });
    const game: any = {
        rules: { general: { chronoDelay: 60 } },
        traits: { get: () => ({ addSuperweaponActivatedEvent() {} }) },
        map: { tiles: { getByMapCoords: (rx: number, ry: number) => tiles.get(`${rx}_${ry}`) },
            getGroundObjectsOnTile: (tile: any) => objectsAt(tile.rx - 5, tile.ry - 5).map((o) => Object.assign(o, { tile })) },
        destroyed: [] as any[],
        destroyObject(o: any) { o.isDisposed = true; this.destroyed.push(o); },
    };
    const center = tiles.get('5_5');
    const effect: any = new ChronoSphereEffect({} as any, { name: 'me' } as any, center, center);
    effect.objectsToTeleport ??= [];
    effect.onStart(game);
    return { game, order: effect.objectsToTeleport.map(({ obj }: any) => obj.at) };
}
function unit(at: any, organic = false): any {
    return { at, isUnit: () => true, isInfantry: () => false, isVehicle: () => false, onBridge: false, tileElevation: 0,
        rules: { organic }, invulnerableTrait: { isActive: () => false },
        unitOrderTrait: { getCurrentTask: () => undefined },
        warpedOutTrait: { isActive: () => false, setActive() {} } };
}

test('AC-1: the block is walked centre, E, NE, N, NW, W, SW, S, SE', () => {
    const { order } = walk((dx, dy) => [unit([dx, dy])]);
    expect(order).toEqual([[0, 0], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1], [1, 1]]);
});

test('AC-2: a Squid released from the centre onto a cell not yet walked dies there', () => {
    for (const exit of [[1, 0], [-1, 0]]) {
        const cells = new Map<string, any[]>();
        const squid = unit(exit, true);
        const ship = unit([0, 0]);
        ship.parasiteableTrait = { onChronoWarpLaunch() { cells.set(String(exit), [squid]); } };
        cells.set('0,0', [ship]);
        const { game, order } = walk((dx, dy) => cells.get(`${dx},${dy}`) ?? []);
        expect(game.destroyed).toEqual([squid]);
        expect(order).toEqual([[0, 0]]);
    }
});
