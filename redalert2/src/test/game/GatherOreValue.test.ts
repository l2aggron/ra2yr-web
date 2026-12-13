import { describe, expect, test } from 'bun:test';
// HarvesterTrait sits at the head of the task-module import cycle; importing it
// first reproduces the app's load order (see RetailFidelityRound2.test.ts).
import '@/game/gameobject/trait/HarvesterTrait';
import { GatherOreTask } from '@/game/gameobject/task/harvester/GatherOreTask';
import { TiberiumTrait } from '@/game/gameobject/trait/TiberiumTrait';
import { TiberiumType } from '@/engine/type/TiberiumType';
import { LandType } from '@/game/type/LandType';

// Task upstream-ore-cell-score, SPEC-HARV-29: the ring-1 ore pick scores a cell
// as bails x the tiberium type's Value (CellClass::GetContainedTiberiumValue
// 0x485020), and equal scores keep the retail visit order.

const VALUE = { [TiberiumType.Ore]: 25, [TiberiumType.Gems]: 50 };

type Cell = { type: TiberiumType; bails: number };

/**
 * `width`/`height` make getByMapCoords behave like TileCollection: it rejects
 * x < 0 / y < 0 / x >= width / y >= height and otherwise indexes
 * `x + y * width` (task tile-lookup-negative-wrap).
 */
type Scan = {
    farScan?: boolean; shortScan?: number; longScan?: number;
    start?: [number, number]; width?: number; height?: number;
};

/**
 * A dry harvester at (5,5); `cells` maps "rx,ry" to the tiberium on that cell.
 * Returns "rx,ry" of the picked cell, or undefined when the scan finds none.
 */
function scan(cells: Record<string, Cell>, opts: Scan = {}): string | undefined {
    const tileAt = new Map<string, any>();
    const tile = (rx: number, ry: number) => {
        const key = `${rx},${ry}`;
        if (!tileAt.has(key)) {
            tileAt.set(key, { rx, ry, z: 0, landType: cells[key] ? LandType.Tiberium : LandType.Clear });
        }
        return tileAt.get(key);
    };
    const game: any = {
        rules: {
            general: { harvesterLoadRate: 2, harvesterDumpRate: 0.016, tiberiumShortScan: opts.shortScan ?? 11, tiberiumLongScan: opts.longScan ?? 41 },
            getTiberium: (type: TiberiumType) => ({ value: VALUE[type] }),
        },
        map: {
            tileOccupation: {},
            mapBounds: { isWithinBounds: () => true },
            tiles: {
                getByMapCoords: (rx: number, ry: number) => {
                    if (rx < 0 || ry < 0) return undefined;
                    if (opts.width === undefined || opts.height === undefined) return tile(rx, ry);
                    if (rx >= opts.width || ry >= opts.height) return undefined;
                    const index = rx + ry * opts.width;
                    return tile(index % opts.width, Math.floor(index / opts.width));
                },
            },
            terrain: { getPassableSpeed: () => 1, getIslandIdMap: () => ({ get: () => 1 }) },
            getObjectsOnTile: (t: any) => {
                const cell = cells[`${t.rx},${t.ry}`];
                if (!cell) return [];
                const trait = {
                    getBailCount: () => cell.bails,
                    getTiberiumType: () => cell.type,
                };
                return [{ isOverlay: () => true, isTiberium: () => true, value: cell.bails - 1,
                    traits: { get: (ctor: any) => (ctor === TiberiumTrait ? trait : undefined) } }];
            },
        },
    };
    const unit: any = {
        rules: { movementZone: 0, speedType: 0 },
        isInfantry: () => false,
        onBridge: undefined,
        tile: tile(...(opts.start ?? [5, 5])),
    };
    const task: any = new GatherOreTask(game);
    const found = task.findClosestReachableOreSite(unit, unit.tile, opts.farScan ?? false);
    return found ? `${found.rx},${found.ry}` : undefined;
}

/** The short-scan pick of the SPEC-HARV-29 cases. */
function pick(cells: Record<string, Cell>): string | undefined {
    return scan(cells);
}

const GEM = TiberiumType.Gems;
const ORE = TiberiumType.Ore;

describe('AC-1 the ring-1 pick scores bails x Value', () => {
    test('1 gem bail (50) loses to 3 ore bails (75)', () => {
        expect(pick({ '6,5': { type: GEM, bails: 1 }, '4,5': { type: ORE, bails: 3 } })).toBe('4,5');
    });
    test('2 gem bails (100) beat 3 ore bails (75)', () => {
        expect(pick({ '6,5': { type: GEM, bails: 2 }, '4,5': { type: ORE, bails: 3 } })).toBe('6,5');
    });
});

describe('AC-2 equal scores keep the retail visit order', () => {
    test('SW (4,6) and NE (6,4) with equal bails: SW wins, so rx is retail X', () => {
        // Retail visits (x+j, y+r) at j = -1 (SW) before (x+r, y+j) at j = -1 (NE).
        expect(pick({ '4,6': { type: ORE, bails: 2 }, '6,4': { type: ORE, bails: 2 } })).toBe('4,6');
    });
    test('two ore cells with equal bails: N wins over S', () => {
        expect(pick({ '5,4': { type: ORE, bails: 2 }, '5,6': { type: ORE, bails: 2 } })).toBe('5,4');
    });
    test('1 gem bail ties 2 ore bails (50): the earlier-visited N wins over S', () => {
        expect(pick({ '5,6': { type: GEM, bails: 1 }, '5,4': { type: ORE, bails: 2 } })).toBe('5,4');
        expect(pick({ '5,4': { type: GEM, bails: 1 }, '5,6': { type: ORE, bails: 2 } })).toBe('5,4');
    });
});

// Task yr-harvester-scan-radii: retail FootClass::FindMoveTarget 0x4DD0A0
// (gamemd.exe.c:183619-183742) scans rings r = 1 .. N-1, keeps the cell with
// the highest GetContainedTiberiumValue on a ring (strict >, so the first-visited
// cell wins a tie) and stops after the first ring that holds a valid cell.

describe('ring bounds: ring N is outside the scan', () => {
    test('AC-7: the long scan with TiberiumLongScan=48 finds ore 47 cells away', () => {
        expect(scan({ '52,5': { type: ORE, bails: 1 } }, { farScan: true, longScan: 48 })).toBe('52,5');
    });
    test('AC-8: the long scan with TiberiumLongScan=48 does not find ore 48 cells away', () => {
        expect(scan({ '53,5': { type: ORE, bails: 1 } }, { farScan: true, longScan: 48 })).toBeUndefined();
    });
    test('AC-9: the short scan with TiberiumShortScan=6 finds ore 5 cells away', () => {
        expect(scan({ '0,10': { type: ORE, bails: 1 } }, { shortScan: 6 })).toBe('0,10');
    });
    test('AC-10: the short scan with TiberiumShortScan=6 does not find ore 6 cells away', () => {
        expect(scan({ '11,8': { type: ORE, bails: 1 } }, { shortScan: 6 })).toBeUndefined();
    });
});

describe('every ring scores bails x Value', () => {
    test('AC-11: on ring 1 of the long scan 2 gem bails at NW beat 1 ore bail at SE', () => {
        expect(scan({ '6,6': { type: ORE, bails: 1 }, '4,4': { type: GEM, bails: 2 } }, { farScan: true, longScan: 48 }))
            .toBe('4,4');
    });
    test('AC-12: on ring 2 of the short scan the richest cell wins', () => {
        expect(scan({
            '7,7': { type: ORE, bails: 1 },
            '3,4': { type: ORE, bails: 3 },
            '6,3': { type: GEM, bails: 2 },
            '7,5': { type: ORE, bails: 2 },
        }, { shortScan: 6 })).toBe('6,3');
    });
    test('AC-13: an equal score at (+2,-1) and (+2,+2) on ring 2 returns (+2,-1), the earlier retail visit', () => {
        expect(scan({ '7,7': { type: ORE, bails: 2 }, '7,4': { type: ORE, bails: 2 } }, { shortScan: 6 })).toBe('7,4');
        expect(scan({ '7,7': { type: ORE, bails: 2 }, '7,4': { type: ORE, bails: 2 } }, { farScan: true, longScan: 48 }))
            .toBe('7,4');
    });
    test('AC-14: a valid ring-1 cell wins over a richer ring-2 cell', () => {
        expect(scan({ '6,6': { type: ORE, bails: 1 }, '3,3': { type: GEM, bails: 10 } }, { shortScan: 6 })).toBe('6,6');
        expect(scan({ '6,6': { type: ORE, bails: 1 }, '3,3': { type: GEM, bails: 10 } }, { farScan: true, longScan: 48 }))
            .toBe('6,6');
    });
});

describe('cells off the map edge are skipped by their coordinates', () => {
    // A scan from (1,5) reaches x = -1 on ring 2; a flat x + y*width index would
    // map (-1,4) to (19,3) on a 20-wide map. Retail never reaches a real cell from
    // a negative coordinate (GetCellAt 0x5657A0), and neither does TileCollection,
    // so the ore at (19,3) is not found from (-1,4). The fake lookup above copies
    // that rule; a wrap brought back into TileCollection itself turns
    // TileLookupNegativeWrap.test.ts red, not this test.
    const edge = { start: [1, 5] as [number, number], width: 20, height: 20, shortScan: 6 };
    test('ore only at the wrap-around tile of a negative x is not found', () => {
        expect(scan({ '19,3': { type: ORE, bails: 1 } }, edge)).toBeUndefined();
    });
    test('control: ore on the real cell at x = 0 is found', () => {
        expect(scan({ '0,4': { type: ORE, bails: 1 } }, edge)).toBe('0,4');
    });
});
