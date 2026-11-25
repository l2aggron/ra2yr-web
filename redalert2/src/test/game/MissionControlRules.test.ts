import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { MissionControlRules } from '@/game/rules/MissionControlRules';
import { Rules } from '@/game/rules/Rules';

// Task 5.3za yr-gattling-guard-pass-batches (AC-1, AC-2). Retail
// MissionClass::LoadFromINI (asm:754582; Rate and AARate at :754730-754763)
// reads Rate with the current value as its default and AARate with 0 as its
// default, and an AARate of 0 takes Rate. The MissionControlClass constructor
// (asm:754543, mislabelled MissionClass__FindName) sets both to .016.

/** Verbatim excerpt of kflow/sources/gamemd-decompile/cache/rulesmd.ini:30491-30494. */
const GUARD_INI = `
; Sit around and engage any enemy that wanders within weapon range.
[Guard]
Rate=.030
AARate=.016
`;

const section = (ini: string) => new IniFile(ini).getSection('Guard') as any;

describe('MissionControlRules reads [Guard] (AC-1, AC-2)', () => {
    test('AC-1: stock [Guard] gives rate .030 and aaRate .016', () => {
        const guard = new MissionControlRules().readIni(section(GUARD_INI));
        expect(guard.rate).toBe(0.03);
        expect(guard.aaRate).toBe(0.016);
    });
    test('AC-1: a tuned AARate is read as written', () => {
        expect(new MissionControlRules().readIni(section('[Guard]\nRate=.030\nAARate=.032\n')).aaRate).toBe(0.032);
    });
    test('AC-2: an absent AARate takes Rate', () => {
        expect(new MissionControlRules().readIni(section('[Guard]\nRate=.050\n')).aaRate).toBe(0.05);
    });
    test('AC-2: an AARate of 0 takes Rate', () => {
        expect(new MissionControlRules().readIni(section('[Guard]\nRate=.050\nAARate=0\n')).aaRate).toBe(0.05);
    });
    test('AC-2: with no keys at all both stay at the constructor .016', () => {
        const guard = new MissionControlRules().readIni(section('[Guard]\nRetaliate=yes\n'));
        expect(guard.rate).toBe(0.016);
        expect(guard.aaRate).toBe(0.016);
    });
});

describe('Rules reads [Guard] into rules.guardMission (AC-1)', () => {
    /** As VeteranScatter.test: every other section reader of Rules.init stubbed. */
    function rulesWithOnlyGuard(ini: string): Rules {
        const proto = Rules.prototype as any;
        const readers = Object.getOwnPropertyNames(proto)
            .filter((name) => /^(read|build)/.test(name) && name !== 'readGuardMission' && typeof proto[name] === 'function');
        const saved = readers.map((name) => [name, proto[name]] as const);
        for (const name of readers) proto[name] = () => {};
        try {
            return new Rules(new IniFile(ini));
        } finally {
            for (const [name, fn] of saved) proto[name] = fn;
        }
    }

    test('AC-1: a Rules built off the stock [Guard] section carries aaRate .016 and rate .030', () => {
        const rules = rulesWithOnlyGuard(GUARD_INI.replace('AARate=.016', 'AARate=.024'));
        expect((rules as any).guardMission.aaRate).toBe(0.024);
        expect((rules as any).guardMission.rate).toBe(0.03);
    });
    test('AC-2: a Rules built off an ini with no [Guard] keeps .016', () => {
        const rules = rulesWithOnlyGuard('[General]\nName=x\n');
        expect((rules as any).guardMission.aaRate).toBe(0.016);
    });
});
