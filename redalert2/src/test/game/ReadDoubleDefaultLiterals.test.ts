import { describe, expect, test } from 'bun:test';
// MoveTask <-> harvester tasks sit in an import cycle; loading HarvesterTrait first gives the app's order.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { CombatDamageRules } from '@/game/rules/CombatDamageRules';
import { GeneralRules } from '@/game/rules/GeneralRules';
import { LandRules } from '@/game/rules/LandRules';
import { SpeedType } from '@/game/type/SpeedType';

// Task yr-readdouble-default-literals (SPEC-RULES-20c, -20d). An absent ReadDouble key of a float32
// field keeps the RulesClass constructor's float32 constant (ReadDouble 0x5283D0 is called with the
// field itself as the default: `fld dword [esi+OFF]; fstp qword [esp]`).

function f32(bits: number): number {
    const view = new DataView(new ArrayBuffer(4));
    view.setUint32(0, bits);
    return view.getFloat32(0);
}

describe('absent [CombatDamage] bunker keys keep the constructor 1.0 (AC-1, AC-2)', () => {
    const bare = new CombatDamageRules().readIni(new IniFile('[CombatDamage]\n').getSection('CombatDamage') as any);

    test('AC-1: BunkerDamageMultiplier absent is 1.0 (Rules+0xF4C = 3F800000h, asm:1062445)', () => {
        expect(bare.bunkerDamageMultiplier).toBe(f32(0x3F800000));
    });

    test('AC-2: BunkerROFMultiplier absent is 1.0 (Rules+0xF50 = 3F800000h, asm:1062447)', () => {
        expect(bare.bunkerROFMultiplier).toBe(f32(0x3F800000));
    });

    test('a present stock value still wins: 1.3;1.5 reads float32 1.3', () => {
        const stock = new CombatDamageRules().readIni(
            new IniFile('[CombatDamage]\nBunkerDamageMultiplier=1.3;1.5\nBunkerROFMultiplier=1.3;1.5\n')
                .getSection('CombatDamage') as any);
        expect(stock.bunkerDamageMultiplier).toBe(Math.fround(1.3));
        expect(stock.bunkerROFMultiplier).toBe(Math.fround(1.3));
    });
});

describe('absent MaxLowPowerProductionSpeed keeps float32 0.9 (AC-3)', () => {
    test('AC-3: Rules+0x574 = 3F666666h (asm:1061779)', () => {
        const general = new GeneralRules();
        // ParadropPlane and the prerequisite lists are scaffolding GeneralRules.readIni refuses to go without.
        general.readIni(new IniFile([
            '[General]', 'MinLowPowerProductionSpeed=.5', 'ParadropPlane=PDPLANE',
            'PrerequisitePower=GAPOWR', 'PrerequisiteFactory=GAWEAP', 'PrerequisiteBarracks=GAPILE',
            'PrerequisiteRadar=GAAIRC', 'PrerequisiteTech=GATECH', 'PrerequisiteProc=GAREFN', '',
        ].join('\n')).getSection('General') as any);
        expect(general.maxLowPowerProductionSpeed).toBe(f32(0x3F666666));
        expect(general.maxLowPowerProductionSpeed).toBe(Math.fround(0.9));
        // The neighbours keep their constructor values too (asm:1061777, :1061780-1061781).
        expect(general.minLowPowerProductionSpeed).toBe(0.5);
        expect(general.lowPowerPenaltyModifier).toBe(1);
        expect(general.multipleFactory).toBe(1);
    });
});

describe('an empty [<Land>] speed key reads the pushed default 1.0 (AC-4, AC-5)', () => {
    function land(text: string): LandRules {
        return new LandRules().readIni(new IniFile(`[Road]\n${text}\n`).getSection('Road') as any);
    }

    test('AC-4: Track= (empty) reads 1.0 (`push 3FF00000h; push 0`, asm:1079579)', () => {
        expect(land('Track=').getSpeedModifier(SpeedType.Track)).toBe(1);
    });

    test('AC-5: an empty Track= does not make Foot impassable', () => {
        // Foot is absent, so only the port rule (Track 0 makes Foot impassable, LandRules) can zero it.
        expect(land('Track=').getSpeedModifier(SpeedType.Foot)).toBe(1);
    });

    test('Track=0 still reads 0 (present value wins over the default)', () => {
        expect(land('Track=0').getSpeedModifier(SpeedType.Track)).toBe(0);
    });
});
