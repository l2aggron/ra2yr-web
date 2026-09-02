import { describe, expect, test } from 'bun:test';
import { ReturnOreTask } from '@/game/gameobject/task/harvester/ReturnOreTask';
import { Terrain } from '@/game/map/Terrain';
import { LandType } from '@/game/type/LandType';
import { SpeedType } from '@/game/type/SpeedType';

// Task yr-building-impassable-scope. Retail UnitClass::IsCellOccupied consults
// BuildingClass::IsCellImpassable (0x458A00) on two paths only: the mover is in
// radio contact with the building, or the building is UnitRepair / Bunker.
// Every other mover falls through to Move::NoMove and meets the WHOLE
// foundation. Radio contact maps onto Terrain's ignoredBlockers.

const noopSubscribe = { subscribe: () => {} };

interface Cell { rx: number; ry: number; landType: LandType; onBridgeLandType: undefined; terrainType: undefined }

/** A map that holds one building; every tile is clear ground. */
function world(buildings: any[]) {
    const cells = new Map<string, Cell>();
    const tileAt = (rx: number, ry: number): any => {
        const key = rx + ',' + ry;
        let cell = cells.get(key);
        if (!cell) {
            cell = { rx, ry, landType: LandType.Clear, onBridgeLandType: undefined, terrainType: undefined };
            cells.set(key, cell);
        }
        return cell;
    };
    const occupies = (obj: any, tile: any) =>
        tile.rx >= obj.tile.rx && tile.rx < obj.tile.rx + obj.art.foundation.width &&
        tile.ry >= obj.tile.ry && tile.ry < obj.tile.ry + obj.art.foundation.height;
    const terrain = new Terrain(
        { forEach: () => {} } as any,
        'temperate' as any,
        { isWithinBounds: () => true, onLocalResize: noopSubscribe } as any,
        {
            onChange: noopSubscribe,
            getObjectsOnTile: (tile: any) => buildings.filter((b) => occupies(b, tile)),
        } as any,
        { getLandRules: () => ({ getSpeedModifier: () => 1 }) } as any,
    );
    return { terrain, tileAt };
}

function building(foundation: { width: number; height: number }, rules: any, extra: any = {}) {
    return {
        tile: { rx: 10, ry: 20 },
        isTerrain: () => false,
        isBuilding: () => true,
        isDestroyed: false,
        rules: {
            invisibleInGame: false, leaveRubble: false, gate: false,
            unitRepair: false, bunker: false, refinery: false, weaponsFactory: false,
            numberImpassableRows: -1,
            ...rules,
        },
        art: { foundation },
        ...extra,
    };
}

/** Foundation cells a mover may enter; `link` is the mover's ignoredBlockers. */
function openCells(obj: any, link: any[] = [], isInfantry = false) {
    const { terrain, tileAt } = world([obj]);
    const open: { rx: number; ry: number }[] = [];
    for (let dy = 0; dy < obj.art.foundation.height; dy++) {
        for (let dx = 0; dx < obj.art.foundation.width; dx++) {
            const tile = tileAt(obj.tile.rx + dx, obj.tile.ry + dy);
            if (terrain.getPassableSpeed(tile, SpeedType.Track, isInfantry, false, link) > 0) {
                open.push({ rx: tile.rx, ry: tile.ry });
            }
        }
    }
    return open;
}

const gaweap = () => building({ width: 5, height: 3 }, { weaponsFactory: true, numberImpassableRows: 1 });
const garefn = () => building({ width: 4, height: 3 }, { refinery: true, numberImpassableRows: 3 });
const gadept = () => building({ width: 3, height: 3 }, { unitRepair: true, numberImpassableRows: 1 });

describe('a mover with no business at the building meets the whole foundation (AC-1)', () => {
    test('a passing tank cannot enter any cell of a 5x3 war factory', () => {
        expect(openCells(gaweap())).toEqual([]);
    });

    test('a passing tank cannot enter any cell of a 4x3 refinery', () => {
        expect(openCells(garefn())).toEqual([]);
    });
});

describe('the N-column rule applies to a mover linked to the building (AC-2)', () => {
    test('the unit leaving a war factory keeps every cell but the first column', () => {
        const factory = gaweap();
        const open = openCells(factory, [factory]);
        expect(open.length).toBe(12);
        expect(open.every((c) => c.rx > 10)).toBe(true);
    });

    test('the factory exit lane is open to it: spawn, internal rally, default rally', () => {
        const factory = gaweap();
        const { terrain, tileAt } = world([factory]);
        const f = factory.art.foundation;
        // FactoryTrait.computeWarFactoryExitCoords / ...InternalRallyCoords /
        // ...DefaultRallyCoords, verbatim.
        const lane = [
            { rx: 10 + Math.floor(f.width / 2), ry: 20 + Math.floor(f.height / 2) },
            { rx: 10 + f.width - 1, ry: 20 + Math.floor(f.height / 2) },
            { rx: 10 + f.width, ry: 20 + Math.floor(f.height / 2) },
        ];
        for (const { rx, ry } of lane) {
            expect(terrain.getPassableSpeed(tileAt(rx, ry), SpeedType.Track, false, false, [factory])).toBe(1);
        }
    });

    test('a harvester linked to a 4x3 refinery reaches the docking column only', () => {
        const refinery = garefn();
        const open = openCells(refinery, [refinery]);
        expect(open.length).toBe(3);
        expect(open.every((c) => c.rx === 13)).toBe(true);
        // ReturnOreTask.findRefineryDockingTile: (rx + width - 1, ry + h/2).
        expect(open).toContainEqual({ rx: 13, ry: 21 });
    });
});

describe('UnitRepair and Bunker buildings open to everyone (AC-3)', () => {
    test('a stranger may drive onto a 3x3 repair depot except its first column', () => {
        const open = openCells(gadept());
        expect(open.length).toBe(6);
        expect(open.every((c) => c.rx > 10)).toBe(true);
    });

    test('an empty tank bunker at N=0 is crossable by a stranger', () => {
        const natbnk = building({ width: 2, height: 2 }, { bunker: true, numberImpassableRows: 0 });
        expect(openCells(natbnk).length).toBe(4);
    });

    test('an occupied tank bunker is not', () => {
        const natbnk = building(
            { width: 2, height: 2 },
            { bunker: true, numberImpassableRows: 0 },
            { tankBunkerTrait: { isOccupied: () => true } },
        );
        expect(openCells(natbnk)).toEqual([]);
    });
});

describe('infantry is unaffected by the exception (AC-4)', () => {
    test('a GI refuses a repair depot it is not linked to, and one it is', () => {
        expect(openCells(gadept(), [], true)).toEqual([]);
        const depot = gadept();
        expect(openCells(depot, [depot], true).length).toBe(9);
    });
});

describe('the refinery docking pad is the column the key leaves open (AC-5)', () => {
    test('ReturnOreTask aims at (rx + width - 1, ry + height/2)', () => {
        const refinery = garefn();
        const { tileAt } = world([refinery]);
        const task = new ReturnOreTask({
            map: { tiles: { getByMapCoords: (x: number, y: number) => tileAt(x, y) }, tileOccupation: {} },
        } as any) as any;
        const pad = task.findRefineryDockingTile({
            tile: refinery.tile,
            getFoundation: () => refinery.art.foundation,
            rules: { enslaves: false },
        });
        expect({ rx: pad.rx, ry: pad.ry }).toEqual({ rx: 13, ry: 21 });
        // ... which is exactly what N=3 on a 4x3 refinery leaves open, so the
        // harvester's link is enough to reach it and nothing else opens up.
        expect(openCells(refinery, [refinery])).toContainEqual({ rx: pad.rx, ry: pad.ry });
    });
});
