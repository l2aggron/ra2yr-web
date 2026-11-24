import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { ObjectRules } from '@/game/rules/ObjectRules';
import { TechnoRules } from '@/game/rules/TechnoRules';

// SPEC-RULES-18. ObjectTypeClass::LoadExtras reads 'JumpjetAccel' and
// 'JumpjetTurnRate' (lower-case j). The stock rulesmd.ini writes
// JumpJetAccel=/JumpJetTurnRate= in 8 sections each ([JUMPJET] 3958-3959,
// [SHAD] 10527-10528, ...); the case-sensitive lookup (SPEC-RULES-17) never
// finds them, and the type keeps the TechnoTypeClass constructor's defaults
// (0x710AF0: TurnRate=4, Accel=2.0f).

const INI = `
[OLDACCEL]
JumpJetAccel=10
[OLDTURN]
JumpJetTurnRate=10
[NEWACCEL]
JumpjetAccel=7
[NEWTURN]
JumpjetTurnRate=7
`;
const rules = (name: string) =>
    new TechnoRules(ObjectType.Infantry, new IniFile(INI).getSection(name) as any, 0, {} as any);

describe('Jumpjet key spelling, as retail LoadExtras', () => {
    test('AC-5: JumpJetAccel= is ignored, the retail default 2 holds', () => {
        expect(rules('OLDACCEL').jumpjetAccel).toBe(2);
    });

    test('AC-6: JumpJetTurnRate= is ignored, the retail default 4 holds', () => {
        expect(rules('OLDTURN').jumpjetTurnRate).toBe(ObjectRules.iniRotToDegsPerTick(4));
    });

    test('AC-7: JumpjetAccel=7 is read', () => {
        expect(rules('NEWACCEL').jumpjetAccel).toBe(7);
    });

    test('AC-8: JumpjetTurnRate=7 is read', () => {
        expect(rules('NEWTURN').jumpjetTurnRate).toBe(ObjectRules.iniRotToDegsPerTick(7));
    });
});
