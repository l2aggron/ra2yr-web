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

/** A dry harvester at (5,5); `cells` maps "rx,ry" to the tiberium on that cell. */
function pick(cells: Record<string, Cell>): string {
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
            ai: { tiberiumNearScan: 10, tiberiumFarScan: 40 },
            getTiberium: (type: TiberiumType) => ({ value: VALUE[type] }),
        },
        map: {
            tileOccupation: {},
            mapBounds: { isWithinBounds: () => true },
            tiles: { getByMapCoords: (rx: number, ry: number) => tile(rx, ry) },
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
        tile: tile(5, 5),
    };
    const task: any = new GatherOreTask(game);
    const found = task.findClosestReachableOreSite(unit, unit.tile, false);
    return `${found.rx},${found.ry}`;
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
    test('two ore cells with equal bails: N wins over S', () => {
        expect(pick({ '5,4': { type: ORE, bails: 2 }, '5,6': { type: ORE, bails: 2 } })).toBe('5,4');
    });
    test('1 gem bail ties 2 ore bails (50): the earlier-visited N wins over S', () => {
        expect(pick({ '5,6': { type: GEM, bails: 1 }, '5,4': { type: ORE, bails: 2 } })).toBe('5,4');
        expect(pick({ '5,4': { type: GEM, bails: 1 }, '5,6': { type: ORE, bails: 2 } })).toBe('5,4');
    });
});
