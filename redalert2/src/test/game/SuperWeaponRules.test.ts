import { describe, expect, test } from 'bun:test';
import { IniSection } from '@/data/IniSection';
import { SuperWeaponRules } from '@/game/rules/SuperWeaponRules';

// Task yr-yuri-superweapon-radius-preview, AC-1: [SW] LineMultiplier= drives
// the ring count of the armed-superweapon range indicator
// (TacticalClass::DrawPlacementCircles 0x6DBE20 reads it at SuperWeaponType+0xFC).
function rules(entries: Record<string, string>): SuperWeaponRules {
    const section = new IniSection('TEST');
    for (const [key, value] of Object.entries(entries)) {
        section.set(key, value);
    }
    return new SuperWeaponRules(0).readIni(section);
}

describe('SuperWeaponRules LineMultiplier', () => {
    test('reads LineMultiplier next to Range', () => {
        const parsed = rules({ Range: '5', LineMultiplier: '3' });
        expect(parsed.range).toBe(5);
        expect(parsed.lineMultiplier).toBe(3);
    });

    test('defaults LineMultiplier to 0 when the key is absent', () => {
        expect(rules({ Range: '1.4' }).lineMultiplier).toBe(0);
    });
});
