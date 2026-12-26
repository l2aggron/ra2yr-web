import { describe, expect, test } from 'bun:test';
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TerrainType } from '@/engine/type/TerrainType';
import { TileOccupation } from '@/game/map/TileOccupation';
import { OverlayRules } from '@/game/rules/OverlayRules';
import { LandType } from '@/game/type/LandType';

// OverlayTypeClass ctor 0x5FE250 sets +0x2AC to 1, LoadFromINI overwrites it with the ini value.
const ini = new IniFile(`
[NOKEY]
Land=Railroad
[YES]
Land=Road
NoUseTileLandType=true
[NO]
Land=Road
NoUseTileLandType=false
`);
const rules = (name: string) => new OverlayRules(ObjectType.Overlay, ini.getSection(name), 0, {});

function landUnder(name: string): LandType {
    const tile: any = { rx: 1, ry: 1, z: 0, terrainType: TerrainType.Water, landType: LandType.Water };
    const occupation = new TileOccupation({ getAll: () => [tile], getInRectangle: () => [tile] } as any);
    const no = () => false;
    occupation.occupySingleTile(tile, {
        tile, tileElevation: 0, rules: rules(name), isOverlay: () => true, isBuilding: no, isTerrain: no, isAircraft: no, isInfantry: no,
        isVehicle: no, isSmudge: no, isTiberium: no, isBridge: no, isHighBridge: no, isLowBridge: no, isBridgePlaceholder: no,
    } as any);
    return tile.landType;
}

describe('NoUseTileLandType (overlay-nousetilelandtype-default)', () => {
    test('AC-1: absent reads true, yes reads true, no reads false', () => {
        expect(['NOKEY', 'YES', 'NO'].map((name) => rules(name).noUseTileLandType)).toEqual([true, true, false]);
    });
    test('AC-2: the overlay gives the cell its land unless the key is no', () => {
        expect(['NOKEY', 'YES', 'NO'].map(landUnder)).toEqual([LandType.Railroad, LandType.Road, LandType.Water]);
    });
});
