import { describe, expect, test } from 'bun:test';
import { TiberiumTrait } from '@/game/gameobject/trait/TiberiumTrait';
import { OreOverlayTypes } from '@/game/map/OreOverlayTypes';
import { OverlayTibType } from '@/engine/type/OverlayTibType';
import { TiberiumType } from '@/engine/type/TiberiumType';
import { Rules } from '@/game/rules/Rules';
import { IniFile } from '@/data/IniFile';

// Task aboreus-tiberium-throws (yr-port 5.5ap).
// Retail TiberiumClass ini reader, Image= switch (jump table 0x721CF8) binds each
// tiberium to an overlay window: Image=1 -> OverlayTypes[102] (TIB01, 12+8 = 20
// frames), Image=2 -> [27] (GEM01, 12), Image=3 -> [127] (TIB2_01, 12+8),
// Image=4 -> [147] (TIB3_01, 12+8). TiberiumClass::FindIndex (0x5FDD20) maps an
// overlay index to the tiberium owning that window, and the cell pays that
// tiberium's Value (CellClass::GetContainedTiberiumValue 0x485020).

/** rulesmd.ini (retail 1.001) [Tiberiums] and the Value of each type. */
const TIBERIUM_INI = `
[Tiberiums]
0=Riparius
1=Cruentus
2=Vinifera
3=Aboreus

[Riparius]
Name=Tiberium Riparius
Image=1
Value=25

[Cruentus]
Name=Tiberium Cruentus
Image=2
Value=50

[Vinifera]
Name=Tiberium Vinifera
Image=3
Value=25

[Aboreus]
Name=Tiberium Aboreus
Image=4
Value=25
`;

/**
 * As MissionControlRules.test: every section reader of Rules.init stubbed except
 * readTiberiums, and readObjectTypes passed through for the [Tiberiums] list only.
 */
function rulesWithOnlyTiberiums(ini: string): Rules {
    const proto = Rules.prototype as any;
    const readers = Object.getOwnPropertyNames(proto)
        .filter((name) => /^(read|build)/.test(name) && name !== 'readTiberiums' && typeof proto[name] === 'function');
    const saved = readers.map((name) => [name, proto[name]] as const);
    const readObjectTypes = proto.readObjectTypes;
    for (const name of readers) proto[name] = () => {};
    proto.readObjectTypes = function (this: Rules, section: string, typeMap: Map<number, string>) {
        if (section === 'Tiberiums') readObjectTypes.call(this, section, typeMap);
    };
    try {
        return new Rules(new IniFile(ini));
    } finally {
        for (const [name, fn] of saved) proto[name] = fn;
    }
}

/** A tiberium cell carrying `bails` bails of overlay `overlayId`. */
function cell(overlayId: number, bails: number): TiberiumTrait {
    return new TiberiumTrait({ overlayId, value: bails - 1 } as any);
}

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const ABOREUS = range(147, 166); // TIB3_01..TIB3_20

describe('Aboreus cells harvest as ore (AC-1, AC-2)', () => {
    test('AC-1: every Aboreus overlay (TIB3_01..TIB3_20, 147..166) reports the ore type', () => {
        for (const id of ABOREUS) {
            expect(cell(id, 5).getTiberiumType()).toBe(TiberiumType.Ore);
        }
    });
    test('AC-2: collecting a bail from an Aboreus cell yields an ore bail', () => {
        for (const id of ABOREUS) {
            const trait = cell(id, 3);
            expect(trait.collectBail()).toBe(TiberiumType.Ore);
            expect(trait.getBailCount()).toBe(2);
        }
    });
});

describe('an Aboreus bail pays the ore Value, equal to [Aboreus] Value in retail (AC-3)', () => {
    test('AC-3: the collected bail pays the ore Value, equal to [Aboreus] Value=25 in retail', () => {
        const rules = rulesWithOnlyTiberiums(TIBERIUM_INI);
        const paid = rules.getTiberium(cell(147, 3).collectBail()!).value;
        expect(paid).toBe(rules.getTiberium(TiberiumType.Ore).value);
        expect(paid).toBe(rules.getTiberium(TiberiumType.Aboreus).value);
        expect(paid).toBe(25);
    });
});

describe('overlay index -> tiberium follows the retail Image windows (AC-4, AC-5)', () => {
    const cases: [string, number[], OverlayTibType][] = [
        ['GEM01..GEM12 -> Cruentus (gems)', range(27, 38), OverlayTibType.Gems],
        ['TIB01..TIB20 -> Riparius (ore)', range(102, 121), OverlayTibType.Ore],
        ['TIB2_01..TIB2_20 -> Vinifera', range(127, 146), OverlayTibType.Vinifera],
        ['TIB3_01..TIB3_20 -> Aboreus', ABOREUS, OverlayTibType.Aboreus],
    ];
    for (const [name, ids, type] of cases) {
        test(`AC-4: ${name}`, () => {
            expect(ids.map((id) => OreOverlayTypes.getOverlayTibType(id))).toEqual(ids.map(() => type));
        });
    }
    test('AC-5: LOBRDGE1..4 and DUMMYOLD (122..126) are not tiberium', () => {
        const ids = range(122, 126);
        expect(ids.map((id) => OreOverlayTypes.getOverlayTibType(id))).toEqual(ids.map(() => OverlayTibType.NotSpecial));
    });
});
