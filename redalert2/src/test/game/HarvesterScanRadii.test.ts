import { describe, expect, test } from 'bun:test';
// HarvesterTrait sits at the head of the task-module import cycle; importing it
// first reproduces the app's load order (see RetailFidelityRound2.test.ts).
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { GeneralRules } from '@/game/rules/GeneralRules';

// Task yr-harvester-scan-radii: the ore scan radii come from [General]
// TiberiumShortScan / TiberiumLongScan, read by retail through ReadCoord
// (Rules+0x1778 / +0x177C, .text:0067028C-006702C5) and divided by 256 at
// every caller, so the value is whole cells. Constructor defaults 6 and 32
// (.text:00667638 / 00667642).

function generalRulesFrom(extra: string): GeneralRules {
    const rules = new GeneralRules();
    const base = 'ParadropPlane=PDPLANE\n' +
        ['Power', 'Factory', 'Barracks', 'Radar', 'Tech', 'Proc'].map((c) => `Prerequisite${c}=X\n`).join('');
    rules.readIni(new IniFile('[General]\n' + base + extra).getSection('General') as any);
    return rules;
}

describe('[General] ore scan radii', () => {
    // The exact stock line, retail rulesmd.ini:311 (kflow/sources/gamemd-decompile/cache/rulesmd.ini).
    test('AC-1: the stock TiberiumShortScan line yields 6', () => {
        expect(generalRulesFrom('TiberiumShortScan=6;//gs revert 3; sgc was 6 ; cell radius to scan when harvesting a single patch of Tiberium\n')
            .tiberiumShortScan).toBe(6);
    });
    test('AC-2: TiberiumLongScan=48 yields 48', () => {
        expect(generalRulesFrom('TiberiumLongScan=48\n').tiberiumLongScan).toBe(48);
    });
    test('AC-3: a missing TiberiumShortScan yields 6', () => {
        expect(generalRulesFrom('').tiberiumShortScan).toBe(6);
    });
    test('AC-4: a missing TiberiumLongScan yields 32', () => {
        expect(generalRulesFrom('').tiberiumLongScan).toBe(32);
    });
    test('AC-5: a fractional TiberiumLongScan=48.9 truncates to 48', () => {
        expect(generalRulesFrom('TiberiumLongScan=48.9\n').tiberiumLongScan).toBe(48);
    });
});
