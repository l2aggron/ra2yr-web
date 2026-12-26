import { describe, expect, spyOn, test } from 'bun:test';
// Same import-cycle workaround as BioReactor.test.ts.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { absorberPipFrames, garrisonPipFrames, samePips, selectionPips } from '@/engine/renderable/entity/occupantPips';

// AC-1..AC-8 of yr-occupy-pips. Retail: InfantryTypeClass::LoadFromINI 0x5240F5,
// pip table 0x81B958, TechnoClass::DrawPips 0x709A90.
const RULES = new IniFile(
    '[E1]\nName=GI\nOccupyPip=PersonBlue\n' +
    '[E2]\nName=Conscript\nOccupyPip=PersonRed\n' +
    '[INIT]\nName=Initiate\nOccupyPip=PersonPurple\n' +
    '[GGI]\nName=Guardian GI\n' +
    '[ODD]\nName=Odd\nOccupyPip=personblue\n' +
    '[BAD]\nName=Bad\nOccupyPip=Magenta\n' +
    '[NUM]\nName=Num\nOccupyPip=9\n',
);
let idx = 0;
function rulesFor(section: string): TechnoRules {
    return new TechnoRules(ObjectType.Infantry, RULES.getSection(section), idx++, {});
}
const man = (s: string) => ({ rules: rulesFor(s) });

describe('OccupyPip parsing', () => {
    test('AC-1 PersonBlue reads as frame 11', () => {
        expect(rulesFor('E1').occupyPip).toBe(11);
        expect(rulesFor('ODD').occupyPip).toBe(11);
    });
    test('AC-2 a missing key reads as 9 (PersonWhite)', () => {
        expect(rulesFor('GGI').occupyPip).toBe(9);
    });
    test('AC-3 an unknown name reads as 9', () => {
        expect(rulesFor('BAD').occupyPip).toBe(9);
    });
    test('a numeric value is an unknown name: a number 9, not "PersonWhite"', () => {
        const warn = spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const rules = rulesFor('NUM');
            expect(rules.occupyPip).toBe(9);
            expect(typeof rules.occupyPip).toBe('number');
            expect(warn.mock.calls.some((c) => String(c[0]).includes('OccupyPip "9"'))).toBe(true);
        } finally {
            warn.mockRestore();
        }
    });
});

describe('garrisonPipFrames', () => {
    test('AC-4 E1, E2, INIT give 11, 10, 12', () => {
        expect(garrisonPipFrames([man('E1'), man('E2'), man('INIT')], 3)).toEqual([11, 10, 12]);
    });
    test('AC-5 empty slots are frame 6', () => {
        expect(garrisonPipFrames([man('E1')], 4)).toEqual([11, 6, 6, 6]);
    });
    test('AC-6 GGI then E1 reads 9 then 11', () => {
        expect(garrisonPipFrames([man('GGI'), man('E1')], 2)).toEqual([9, 11]);
    });
    test('AC-7 swapping an occupant at the same count changes the key', () => {
        // The comparison that PipOverlay.computePipsDataKey runs.
        const row = (...units: ReturnType<typeof man>[]) => selectionPips({
            isBuilding: () => true, isInfantry: () => false, garrisonTrait: { units },
            rules: { spawnsNumber: 0, maxNumberOccupants: 5 },
        } as any, false);
        expect(samePips(row(man('E1'), man('E1')), row(man('E1'), man('E1')))).toBe(true);
        expect(samePips(row(man('E1'), man('E1')), row(man('E1'), man('E2')))).toBe(false);
        expect(samePips(row(), row(man('E1')))).toBe(false);
    });
    test('AC-8 the absorber shows 7 for occupied and 6 for empty slots', () => {
        expect(absorberPipFrames(2, 5)).toEqual([7, 7, 6, 6, 6]);
        expect(absorberPipFrames(0, 2)).toEqual([6, 6]);
    });
});
