import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { Terrain } from '@/game/map/Terrain';
import { SpeedType } from '@/game/type/SpeedType';

// Task yr-war-factory-impassable-rows / hypothesis-impassable-rows-axis:
// retail BuildingClass::IsCellImpassable (gamemd.exe 0x458A00) blocks a cell
// while `cell.MapCoords.X < building.GetMapCoords().X + NumberImpassableRows`,
// so N counts COLUMNS along the foundation's width (rx), from the origin cell.
// The key is seeded -1 by the BuildingTypeClass ctor, so an absent key blocks
// the whole foundation and an explicit 0 blocks nothing; an occupied tank
// bunker blocks regardless of N.

const noopSubscribe = { subscribe: () => {} };

function makeTerrain() {
    return new Terrain(
        { forEach: () => {} } as any,
        'temperate' as any,
        { isWithinBounds: () => true, onLocalResize: noopSubscribe } as any,
        { onChange: noopSubscribe, getObjectsOnTile: () => [] } as any,
        {} as any,
    );
}

function building(foundation: { width: number; height: number }, rules: any, extra: any = {}) {
    return {
        tile: { rx: 10, ry: 20 },
        isTerrain: () => false,
        isBuilding: () => true,
        isDestroyed: false,
        rules: { invisibleInGame: false, leaveRubble: false, gate: false, weaponsFactory: false, bunker: false, numberImpassableRows: -1, ...rules },
        art: { foundation },
        ...extra,
    };
}

function foundationCells(obj: any, blocked: (tile: any) => boolean) {
    const cells: { rx: number; ry: number }[] = [];
    for (let dy = 0; dy < obj.art.foundation.height; dy++) {
        for (let dx = 0; dx < obj.art.foundation.width; dx++) {
            const tile = { rx: obj.tile.rx + dx, ry: obj.tile.ry + dy };
            if (blocked(tile)) {
                cells.push(tile);
            }
        }
    }
    return cells;
}

/**
 * Cells the N rule itself blocks, i.e. for a mover that gets the exception.
 * Which movers those are is the scope question, in PassabilityScope.test.ts.
 */
function ruleBlockedCells(obj: any): { rx: number; ry: number }[] {
    const terrain = makeTerrain() as any;
    return foundationCells(obj, (tile) => terrain.isFoundationCellBlocked(obj, tile, true));
}

/** Cells of the building's foundation that block a mover of the given kind. */
function blockedCells(obj: any, isInfantry = false): { rx: number; ry: number }[] {
    const terrain = makeTerrain() as any;
    return foundationCells(obj, (tile) =>
        terrain.isBlockerObject(obj, tile, false, SpeedType.Track, isInfantry));
}

describe('NumberImpassableRows counts columns along rx (AC-1)', () => {
    test('a 5x3 war factory at N=1 blocks its first column, 3 cells', () => {
        const gaweap = building({ width: 5, height: 3 }, { numberImpassableRows: 1, weaponsFactory: true });
        const blocked = ruleBlockedCells(gaweap);
        expect(blocked.length).toBe(3);
        expect(blocked.every((c) => c.rx === 10)).toBe(true);
    });

    test('a 4x3 refinery at N=3 blocks three columns, 9 cells', () => {
        const garefn = building({ width: 4, height: 3 }, { numberImpassableRows: 3, refinery: true });
        const blocked = ruleBlockedCells(garefn);
        expect(blocked.length).toBe(9);
        expect(blocked.every((c) => c.rx < 13)).toBe(true);
    });

    test('a 3x3 repair depot at N=1 blocks one column, 3 cells', () => {
        const gadept = building({ width: 3, height: 3 }, { numberImpassableRows: 1, unitRepair: true });
        expect(ruleBlockedCells(gadept).length).toBe(3);
    });
});

describe('absent versus explicit zero (AC-2)', () => {
    test('TechnoRules reads an absent key as -1 and an explicit 0 as 0', () => {
        const section = (ini: string, name: string) =>
            new TechnoRules(ObjectType.Building, new IniFile(ini).getSection(name)!, 0, {} as any);
        expect(section('[GAPOWR]\nCost=800\n', 'GAPOWR').numberImpassableRows).toBe(-1);
        expect(section('[NATBNK]\nNumberImpassableRows=0\n', 'NATBNK').numberImpassableRows).toBe(0);
        expect(section('[GAWEAP]\nNumberImpassableRows=1\n', 'GAWEAP').numberImpassableRows).toBe(1);
    });

    test('an absent key blocks the whole foundation', () => {
        const gaweap = building({ width: 5, height: 3 }, { weaponsFactory: true });
        expect(ruleBlockedCells(gaweap).length).toBe(15);
    });

    test('an explicit 0 blocks nothing', () => {
        const natbnk = building({ width: 2, height: 2 }, { numberImpassableRows: 0, bunker: true });
        expect(ruleBlockedCells(natbnk).length).toBe(0);
    });

    test('an occupied tank bunker blocks the whole foundation despite N=0', () => {
        const natbnk = building(
            { width: 2, height: 2 },
            { numberImpassableRows: 0, bunker: true },
            { tankBunkerTrait: { isOccupied: () => true } },
        );
        expect(ruleBlockedCells(natbnk).length).toBe(4);
    });
});

describe('infantry ignores the exception (AC-3)', () => {
    test('a 5x3 war factory at N=1 blocks all 15 cells for infantry', () => {
        const gaweap = building({ width: 5, height: 3 }, { numberImpassableRows: 1, weaponsFactory: true });
        expect(blockedCells(gaweap, true).length).toBe(15);
    });
});
